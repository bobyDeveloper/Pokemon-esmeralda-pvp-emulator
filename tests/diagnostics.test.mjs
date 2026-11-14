import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDiagnostics, diagnostics } from '../public/js/diagnostics.js';

test('diagnostics is opt-in and separates completed GBA frames, renders, RAF and stalls', () => {
  assert.equal(diagnostics, null);
  let time = 0; const d = createDiagnostics(() => time);
  d.setRole('host'); d.raf(); d.input();
  time = 10; d.raf(); d.state(2);
  time = 20; d.state(2);
  time = 30; d.state(1); d.frame(); d.add('renders');
  time = 1000;
  const s = d.snapshot();
  assert.equal(s.gbaFps, 1); assert.equal(s.renderedFps, 1); assert.equal(s.rafFps, 2);
  assert.equal(s.stalledMs, 20); assert.equal(s.counters.stallEpisodes, 1);
  assert.equal(s.stallCallsPerSecond, 2); assert.deepEqual(s.states, [0, 1, 2, 0, 0]);
  assert.equal(s.inputToFrameMs.mean, 30); assert.equal(s.role, 'host');
  d.reset(); assert.equal(d.snapshot().counters.frames, undefined);
});

test('diagnostic framing counts original CLOCK/TRANSFER packets across arbitrary chunks without retaining payloads', () => {
  let time = 0; const d = createDiagnostics(() => time);
  const bytes = new Uint8Array([11,0,0,0,2,0,0,0,0,0,0,0,0,2,0, 19,0,0,0,3,...new Uint8Array(18)]);
  for (const [start, end] of [[0, 2], [2, 7], [7, 17], [17, bytes.length]]) d.wire('tx', bytes.subarray(start, end));
  time = 1000;
  const s = d.snapshot();
  assert.equal(s.wirePerSecond.txCLOCK, 1); assert.equal(s.wirePerSecond.txTRANSFER, 1);
  assert.equal(s.counters.txChunks, 4); assert.equal(s.counters.txBytes, bytes.length);
  assert.equal(JSON.stringify(s).includes('payload'), false);
});

test('diagnostics bounds stored data to aggregates and distinguishes CPU, input and queue costs', () => {
  let time = 0; const d = createDiagnostics(() => time);
  d.input(); time = 3; d.input(); time = 10; d.frame();
  d.transport(10, 1, 100); d.transport(0, 0, 0);
  d.rtt(30); d.rtt(40); time = 20; d.time('tickMs', 10);
  time = 1000;
  const s = d.snapshot();
  assert.equal(s.cpuPercent, 1); assert.equal(s.rttMs.mean, 35);
  assert.equal(s.inputToFrameMs.mean, 10); assert.equal(s.counters.queueMaxBytes, 10);
  assert.equal(s.counters.bufferedAmount, 0); assert.equal(s.counters.bufferedMaxBytes, 100);
});
