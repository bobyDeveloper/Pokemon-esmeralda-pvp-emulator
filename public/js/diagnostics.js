// Opt-in aggregates only: never retain ROM identities, names, SIO words or saves.
export function createDiagnostics(now = () => performance.now()) {
  let started, counters, states, tx, rx, stalledAt = null, stallMs = 0;
  let lastRaf = null, inputAt = null, role = 'solo', core = null;
  const parser = () => ({ header: 0, size: 0, left: 0, kind: false });
  function reset() {
    started = now(); counters = {}; states = [0, 0, 0, 0, 0];
    tx = parser(); rx = parser(); stalledAt = null; stallMs = 0;
    lastRaf = inputAt = null; core = null;
  }
  reset();
  const add = (key, value = 1) => { counters[key] = (counters[key] ?? 0) + value; };
  const maximum = (key, value) => { counters[key] = Math.max(counters[key] ?? 0, value); };
  function suspend() {
    if (stalledAt !== null) { stallMs += now() - stalledAt; stalledAt = null; }
    lastRaf = inputAt = null;
  }
  function snapshot() {
    const elapsedMs = Math.max(1, now() - started);
    const stalledMs = stallMs + (stalledAt === null ? 0 : now() - stalledAt);
    const rate = key => (counters[key] ?? 0) * 1000 / elapsedMs;
    const cpuMs = ['soloMs', 'tickMs', 'feedMs', 'drainMs', 'audioMs', 'canvasMs', 'notifyMs'].reduce((s, k) => s + (counters[k] ?? 0), 0);
    return { elapsedMs, role, gbaFps: rate('frames'), renderedFps: rate('renders'), rafFps: rate('raf'),
      stallCallsPerSecond: states[2] * 1000 / elapsedMs, stalledMs, stalledPercent: 100 * stalledMs / elapsedMs,
      cpuPercent: 100 * cpuMs / elapsedMs, states: states.slice(), counters: { ...counters }, core,
      chunksPerSecond: { tx: rate('txChunks'), rx: rate('rxChunks') },
      wirePerSecond: Object.fromEntries(['txCLOCK', 'rxCLOCK', 'txTRANSFER', 'rxTRANSFER', 'txREPLY', 'rxREPLY'].map(k => [k, rate(k)])),
      rttMs: { last: counters.rttLastMs ?? null, mean: counters.rttCount ? counters.rttTotalMs / counters.rttCount : null, max: counters.rttMaxMs ?? null },
      inputToFrameMs: { mean: counters.inputSamples ? counters.inputFrameMs / counters.inputSamples : null, max: counters.inputFrameMaxMs ?? null },
    };
  }
  return { now, reset, snapshot, suspend, add, maximum,
    gauge(key, value) { counters[key] = value; },
    core(value) { core = value; },
    time(key, start) { const elapsed = now() - start; add(key, elapsed); maximum(`${key}Max`, elapsed); },
    setRole(value) { role = value; },
    raf() {
      const time = now(); add('raf');
      if (lastRaf !== null) { add('rafIntervalMs', time - lastRaf); maximum('rafGapMaxMs', time - lastRaf); }
      lastRaf = time;
    },
    state(value) {
      states[value]++;
      if (value === 2 && stalledAt === null) { stalledAt = now(); add('stallEpisodes'); }
      else if (value !== 2 && stalledAt !== null) { stallMs += now() - stalledAt; stalledAt = null; }
    },
    input() { inputAt ??= now(); },
    frame() {
      add('frames');
      if (inputAt !== null) {
        const latency = now() - inputAt; add('inputSamples'); add('inputFrameMs', latency); maximum('inputFrameMaxMs', latency); inputAt = null;
      }
    },
    rtt(value) { add('rttCount'); add('rttTotalMs', value); counters.rttLastMs = value; maximum('rttMaxMs', value); },
    transport(queued, packets, buffered) {
      counters.queuedBytes = queued; counters.queuedPackets = packets; counters.bufferedAmount = buffered;
      maximum('queueMaxBytes', queued); maximum('queueMaxPackets', packets); maximum('bufferedMaxBytes', buffered);
    },
    wire(direction, bytes) {
      // Streaming framing counter handles split headers/payloads without copying
      // or recording their contents. The core alone validates the protocol.
      const p = direction === 'tx' ? tx : rx;
      add(`${direction}Bytes`, bytes.length); add(`${direction}Chunks`);
      for (let i = 0; i < bytes.length;) {
        if (p.left) {
          if (p.kind) {
            const names = ['', 'HELLO', 'CLOCK', 'TRANSFER', 'REPLY', 'BYE'];
            if (names[bytes[i]]) add(direction + names[bytes[i]]);
            p.kind = false;
          }
          const count = Math.min(p.left, bytes.length - i); p.left -= count; i += count;
        } else {
          p.header |= bytes[i++] << (8 * p.size++);
          if (p.size === 4) {
            if (p.header < 1 || p.header > 64) { add('invalidFraming'); p.header = p.size = 0; return; }
            p.left = p.header; p.header = p.size = 0; p.kind = true;
          }
        }
      }
    },
  };
}

export const diagnostics = new URLSearchParams(globalThis.location?.search ?? '').get('diagnostics') === '1' ? createDiagnostics() : null;
if (diagnostics && globalThis.document) {
  // No observers, timers, HUD or global API on the ordinary production path.
  globalThis.emeraldDiagnostics = diagnostics;
  const hud = document.createElement('aside'); hud.className = 'performance-monitor';
  const output = document.createElement('output');
  const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Reiniciar medidas';
  reset.addEventListener('click', () => diagnostics.reset());
  const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar métricas';
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(diagnostics.snapshot(), null, 2)); copy.textContent = 'Copiado'; }
    catch { copy.textContent = 'Usa emeraldDiagnostics.snapshot()'; }
  });
  hud.append(output, reset, document.createTextNode(' · '), copy); document.body.append(hud);
  setInterval(() => {
    const s = diagnostics.snapshot();
    output.textContent = `${s.role} · GBA ${s.gbaFps.toFixed(1)} · vídeo ${s.renderedFps.toFixed(1)} · CPU ${s.cpuPercent.toFixed(0)}% · espera ${s.stalledPercent.toFixed(0)}% · RTT ${s.rttMs.last?.toFixed(1) ?? '—'} ms · cola ${s.counters.bufferedAmount ?? 0} B`;
  }, 1000);
}
