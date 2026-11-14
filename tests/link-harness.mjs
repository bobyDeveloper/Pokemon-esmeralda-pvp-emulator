import { readFile } from 'node:fs/promises';
import { gbaProbe } from './gba-probe.mjs';
import { until } from './browser.mjs';

const base64 = bytes => Buffer.from(bytes).toString('base64');
export async function harness(client, fixture, saveByte, profiled = false) {
  const rom = fixture === 'probe' ? gbaProbe() : await readFile(new URL(`./fixtures/link/${fixture}.gba`, import.meta.url));
  await client.evaluate(`(async () => {
    const { createEmulator } = await import('/js/emulator.js');
    const { Multiplayer } = await import('/js/multiplayer.js');
    const { Link } = await import('/js/link.js');
    const decode = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
    const { createDiagnostics } = await import('/js/diagnostics.js');
    const diagnostic = ${profiled} ? createDiagnostics() : null;
    const records = new Map();
    const errors = [];
    const storage = { get: async id => records.get(id), put: async (id, name, bytes) => {
      const updatedAt = Date.now(); records.set(id, { bytes: bytes.slice(), updatedAt }); return updatedAt;
    }};
    const emulator = createEmulator({ canvas: document.querySelector('canvas'), storage,
      onStateChange: () => {}, onError: error => errors.push(error.message), diagnostics: diagnostic });
    await emulator.unlockAudio();
    try { await emulator.loadRom(new File([decode('${base64(gbaProbe())}')], 'probe.gba')); }
    catch (error) { throw new Error(error.message + ': ' + (error.cause?.stack ?? error.cause)); }
    emulator.pause();
    // Isolated MEMFS diagnostics: headerless upstream fixtures cannot enter the
    // production file picker. No app IndexedDB is ever opened by this harness.
    FS.writeFile('rom.gba', decode('${base64(rom)}'));
    FS.writeFile('rom.sav', new Uint8Array(32768).fill(${saveByte}));
    Module.ccall('initFromEmscripten', null, ['string'], ['rom.gba']);
    const metrics = { calls: {}, ticks: {}, sent: 0, received: 0, peerDone: 0, attaches: [], speculative: [], order: [], pointers: new Set() };
    for (const key of ['_netlink_attach', '_netlink_set_speculative', '_netlink_init', '_netlink_tick', '_netlink_feed', '_netlink_drain', '_netlink_exit', '_netlink_peer_done', '_loop_tick', '_malloc', '_free', '_initFromEmscripten']) {
      const original = Module[key];
      Module[key] = (...args) => {
        metrics.calls[key] = (metrics.calls[key] ?? 0) + 1;
        if (key === '_netlink_attach') metrics.attaches.push(args);
        if (key === '_netlink_set_speculative') metrics.speculative.push(args[0]);
        if (key === '_netlink_exit') metrics.order.push('exit');
        if (key === '_free') metrics.pointers.delete(args[0]);
        const result = original(...args);
        if (key === '_malloc') metrics.pointers.add(result);
        if (key === '_netlink_feed') metrics.received += args[1];
        if (key === '_netlink_drain' && result > 0) { metrics.sent += result; metrics.order.push('drain'); }
        if (key === '_netlink_tick') metrics.ticks[result] = (metrics.ticks[result] ?? 0) + 1;
        if (key === '_netlink_peer_done' && result) metrics.peerDone++;
        return result;
      };
    }
    const multiplayer = new Multiplayer();
    const link = new Link({ multiplayer, emulator, diagnostics: diagnostic });
    const signals = [];
    const send = multiplayer.sendSignal.bind(multiplayer);
    multiplayer.sendSignal = data => { signals.push(data); return send(data); };
    const word = offset => (Module._wasm_ew16(offset) | Module._wasm_ew16(offset + 2) << 16) >>> 0;
    window.h = { emulator, multiplayer, link, errors, records, metrics, signals, word, diagnostic,
      snapshot: () => ({ core: emulator.getState(), link: link.getState(), room: multiplayer.getState(),
        done: word(0x800), role: word(0x804), irq: word(0x808),
        log: Array.from({length: 16}, (_, i) => Module._wasm_ew16(i * 2)),
        log32: Array.from({length: 16}, (_, i) => word(i * 4)),
        log1: Array.from({length: 16}, (_, i) => Module._wasm_ew16(0x400 + i * 2)),
        debug: Module.UTF8ToString(Module._netlink_debug()), metrics: { ...metrics, pointers: [...metrics.pointers] }, errors }) };
    window.done = () => h.snapshot().done === 0xcafe;
  })()`);
}

export async function available(client, expression) {
  await client.evaluate(`(async () => { for (let n = 0; n < 15; n++) {
    try { await ${expression}; return; } catch (e) { if (e.code !== 'RATE_LIMIT') throw e; await new Promise(r => setTimeout(r, 2100)); }
  } throw new Error('Room quota did not refill'); })()`);
}

export async function room(host, guest, connect = true) {
  await available(host, 'h.multiplayer.createRoom()');
  const code = await host.evaluate('h.multiplayer.getState().room.code');
  await available(guest, `h.multiplayer.joinRoom('${code}')`);
  await until(host, 'h.multiplayer.getState().room?.players === 2');
  if (connect) {
    await host.evaluate('h.link.connect()');
    await guest.evaluate('h.link.connect()');
  }
}
