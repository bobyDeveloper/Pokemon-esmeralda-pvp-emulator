import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { startBrowser, cdpSocket, page, until, origin } from './browser.mjs';
import { harness, room } from './link-harness.mjs';

// Actual RTC + pinned WASM. The only simulation is a FIFO delivery delay in
// each native DataChannel.send; no alternate emulator, signaling or SIO bytes.
const label = process.env.BENCH_LABEL ?? 'current';
assert.match(label, /^[\w-]+$/);
const duration = Number(process.env.BENCH_DURATION_MS ?? 5000);
assert.ok(duration >= 2000 && duration <= 15000);
const rtts = process.env.BENCH_RTTS ? process.env.BENCH_RTTS.split(',').map(Number) : [0, 10, 30, 80];
assert.ok(rtts.every(n => Number.isFinite(n) && n >= 0 && n <= 200));
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname), 'Benchmark is restricted to local servers');
assert.equal((await (await fetch(origin + '/api/health')).json()).ok, true, 'Start Netlify Dev first');
// Separate browser processes keep BOTH players foreground. Two tabs in one
// Chrome can throttle the hidden tab's RAF to ~1 Hz despite timer flags.
const browsers = await Promise.all([startBrowser(), startBrowser()]);
const controls = await Promise.all(browsers.map(b => cdpSocket(b.address)));
const [browser] = browsers, [control] = controls;
const results = { label, browser: await control.call('Browser.getVersion'), duration, cases: [], solo: [] };

async function configure(client, rtt) {
  await client.evaluate(`(() => {
    const originalAdopt = h.link.adoptChannel.bind(h.link);
    h.link.adoptChannel = (session, channel) => {
      originalAdopt(session, channel);
      if (!${rtt}) return;
      const nativeSend = channel.send.bind(channel);
      const nativeBuffered = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, 'bufferedAmount').get;
      let pending = 0;
      const timers = new Set();
      Object.defineProperty(channel, 'bufferedAmount', { get: () => nativeBuffered.call(channel) + pending });
      channel.send = data => {
        const length = typeof data === 'string' ? data.length : data.byteLength;
        pending += length;
        const timer = setTimeout(() => {
          timers.delete(timer); pending -= length;
          if (channel.readyState !== 'open') return;
          nativeSend(data);
          if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) channel.dispatchEvent(new Event('bufferedamountlow'));
        }, ${rtt} / 2);
        timers.add(timer);
      };
      channel.addEventListener('close', () => { for (const timer of timers) clearTimeout(timer); pending = 0; }, { once: true });
    };
    const start = h.emulator.startLink;
    h.emulator.startLink = options => { h.diagnostic.reset(); h.intense = null; return start(options); };
    const tick = Module._netlink_tick;
    Module._netlink_tick = () => {
      const result = tick();
      if (!h.intense && h.word(0x800) === 0xcafe) h.intense = h.diagnostic.snapshot();
      return result;
    };
  })()`);
}

try {
  // An actual single-player CPU/input/audio baseline, independent of RAF FPS.
  const solo = await page(browser);
  try {
    await harness(solo, 'probe', 0x11, true);
    for (const speed of [1, 2]) {
      // Optional separate warm-run profile: preserve the cold before/after
      // evidence instead of silently discarding its first-frame compilation.
      if (process.env.BENCH_WARM === '1') {
        await solo.evaluate(`h.emulator.setSpeed(${speed}); h.emulator.resume()`); await delay(2000);
      }
      await solo.evaluate(`h.emulator.setSpeed(${speed}); h.emulator.resume(); h.diagnostic.reset()`);
      for (let i = 0; i < 12; i++) {
        await delay(90);
        await solo.evaluate(`h.emulator.setButton('A', ${i % 2 === 0})`);
      }
      await delay(duration);
      results.solo.push({ speed, ...await solo.evaluate('h.diagnostic.snapshot()') });
    }
  } finally { await solo.evaluate('globalThis.h?.emulator.destroy()').catch(() => {}); await solo.close(); }

  for (const rtt of process.env.BENCH_SOLO_ONLY === '1' ? [] : rtts) {
    for (const fixture of ['probe', 'linktest']) {
      const clients = await Promise.all(browsers.map(b => page(b)));
      try {
        await Promise.all(clients.map((c, i) => harness(c, fixture, i ? 0x22 : 0x11, true)));
        await Promise.all(clients.map(c => configure(c, rtt)));
        await room(...clients);
        await Promise.all(clients.map(c => until(c, "h.link.session?.attached && h.emulator.getState().link !== 'handshake'")));
        if (fixture === 'linktest') {
          await Promise.all(clients.map(c => until(c, 'done()', 27000)));
          for (const client of clients) {
            const snap = await client.evaluate('h.snapshot()');
            assert.equal(snap.irq, 16);
            assert.deepEqual(snap.log, Array.from({ length: 16 }, (_, n) => 0xa000 | n));
            assert.deepEqual(snap.log1, Array.from({ length: 16 }, (_, n) => 0xb000 | n));
          }
        }
        await Promise.all(clients.map(c => c.evaluate('h.diagnostic.reset()')));
        await delay(duration);
        const peers = await Promise.all(clients.map(c => c.evaluate(`({
          ...h.diagnostic.snapshot(), intense: h.intense, core: h.snapshot().debug,
          crcMismatch: Module._netlink_crc_mismatch(), errors: h.errors,
        })`)));
        assert.ok(peers.every(p => p.crcMismatch === 0 && p.errors.length === 0));
        assert.ok(peers.every(p => (p.counters.queueMaxBytes ?? 0) <= 1048576));
        assert.ok(peers.every(p => (p.counters.bufferedMaxBytes ?? 0) < 131072));
        const soloFrames = await Promise.all(clients.map(c => c.evaluate('h.metrics.calls._loop_tick ?? 0')));
        await clients[0].evaluate('h.link.disconnect()');
        await until(clients[1], "!h.link.getState().active && h.emulator.getState().link === 'inactive'");
        for (const [i, client] of clients.entries()) {
          await until(client, `(h.metrics.calls._loop_tick ?? 0) > ${soloFrames[i]}`);
          assert.equal(await client.evaluate(`h.emulator.exportSave().bytes.every(b => b === ${i ? 0x22 : 0x11})`), true);
          assert.deepEqual(await client.evaluate('h.errors'), []);
          assert.deepEqual(client.errors, []);
        }
        assert.ok(await clients[1].evaluate('h.metrics.peerDone > 0'), 'Original BYE reached peer');
        results.cases.push({ targetRttMs: rtt, fixture, peers, bye: true, savesIntact: true });
        await writeFile(resolve(`artifacts/performance-${label}.json`), JSON.stringify(results, null, 2));
        console.log(JSON.stringify({ rtt, fixture, peers: peers.map(p => ({ role: p.role, gbaFps: p.gbaFps,
          renderedFps: p.renderedFps, stalledPercent: p.stalledPercent, cpuPercent: p.cpuPercent,
          stallsPerSecond: p.stallCallsPerSecond, rttMs: p.rttMs, clockTx: p.wirePerSecond.txCLOCK })) }));
      } finally {
        for (const client of clients) {
          await client.evaluate('h.link.destroy().then(() => { h.multiplayer.disconnect(); h.emulator.destroy(); })').catch(() => {});
          await client.close();
        }
      }
    }
  }
  await writeFile(resolve(`artifacts/performance-${label}.json`), JSON.stringify(results, null, 2));
  console.log(`Benchmark saved: artifacts/performance-${label}.json`);
} finally {
  for (const [i, controller] of controls.entries()) {
    await controller.call('Browser.close').catch(() => {}); controller.socket.close(); browsers[i].child.kill();
  }
}
