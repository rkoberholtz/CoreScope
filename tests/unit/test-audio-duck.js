/**
 * MeshAudio.setDucked (public/audio.js): the Live page's packet sounds step
 * aside while a meshseq tune plays (live-media.js). Real audio.js in a vm
 * sandbox (no npm deps); a fake AudioContext records what the master gain is
 * told, and a counting voice stands in for the voice modules.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'audio.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); }
  catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}

function sandbox(storeInit) {
  const store = Object.assign({}, storeInit || {});
  const writes = [];
  const gains = [];
  class Param {
    constructor() { this._v = 1; this.calls = []; }
    get value() { return this._v; }
    set value(v) { this._v = v; this.calls.push(['value', v]); }
    cancelScheduledValues(t) { this.calls.push(['cancel', t]); }
    setTargetAtTime(v, t, tc) { this.calls.push(['target', v, t, tc]); this._v = v; }
  }
  class AC {
    constructor() { this.state = 'running'; this.currentTime = 5; this.destination = {}; }
    createGain() { const g = { gain: new Param(), connect() {} }; gains.push(g); return g; }
    resume() { this.state = 'running'; }
  }
  const w = {
    console, Math, Number, String, Array, Object, JSON, Error, parseInt, parseFloat, isNaN, setTimeout: () => 0,
    AudioContext: AC,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { writes.push(k); store[k] = String(v); },
    },
    document: { createElement: () => ({}), body: { appendChild() {} } },
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext(SRC, w);
  const MA = w.MeshAudio;
  let notes = 0;
  MA.registerVoice('count', { name: 'count', play: () => { notes++; return 0.1; } });
  const pkt = { raw_hex: '1500aabbccdd', decoded: { header: { payloadTypeName: 'GRP_TXT' } } };
  return { MA, store, writes, gains, pkt, notes: () => notes, gain: () => gains[0].gain };
}

console.log('\n=== MeshAudio duck ===');

test('duck fades the master gain to 0; unduck fades back to the user\'s volume', () => {
  const s = sandbox({ 'live-audio-volume': '0.6' });
  s.MA.restore();
  s.MA.setEnabled(true);
  assert.strictEqual(s.gain().value, 0.6);
  s.MA.setDucked(true);
  assert.ok(s.MA.isDucked());
  assert.deepStrictEqual(s.gain().calls.slice(-2), [['cancel', 5], ['target', 0, 5, 0.1]]);
  s.MA.setDucked(false);
  assert.ok(!s.MA.isDucked());
  assert.deepStrictEqual(s.gain().calls.slice(-2), [['cancel', 5], ['target', 0.6, 5, 0.1]]);
});

test('no packet notes start while ducked', () => {
  const s = sandbox();
  s.MA.setEnabled(true);
  s.MA.sonifyPacket(s.pkt);
  assert.strictEqual(s.notes(), 1);
  s.MA.setDucked(true);
  s.MA.sonifyPacket(s.pkt);
  assert.strictEqual(s.notes(), 1, 'a note started while ducked');
  s.MA.setDucked(false);
  s.MA.sonifyPacket(s.pkt);
  assert.strictEqual(s.notes(), 2);
});

test('volume changed while ducked: kept and shown, applied on unduck', () => {
  const s = sandbox();
  s.MA.setEnabled(true);
  s.MA.setDucked(true);
  s.MA.setVolume(0.8);
  assert.strictEqual(s.MA.getVolume(), 0.8, 'the slider would read the ducked gain');
  assert.strictEqual(s.gain().value, 0, 'the gain came back up while ducked');
  assert.strictEqual(s.store['live-audio-volume'], '0.8');
  s.MA.setDucked(false);
  assert.deepStrictEqual(s.gain().calls.slice(-1), [['target', 0.8, 5, 0.1]]);
});

test('getVolume during a tune is the user\'s volume, not 0', () => {
  const s = sandbox({ 'live-audio-volume': '0.45' });
  s.MA.restore();
  s.MA.setEnabled(true);
  s.MA.setDucked(true);
  assert.strictEqual(s.MA.getVolume(), 0.45);
});

test('ducking writes nothing to localStorage', () => {
  const s = sandbox();
  s.MA.setEnabled(true);
  const before = s.writes.length;
  s.MA.setDucked(true);
  s.MA.setDucked(false);
  assert.strictEqual(s.writes.length, before, s.writes.slice(before).join());
});

test('audio switched on during a tune starts silent', () => {
  const s = sandbox();
  s.MA.setDucked(true);
  s.MA.setEnabled(true);
  assert.strictEqual(s.gain().value, 0);
  s.MA.setDucked(false);
  assert.deepStrictEqual(s.gain().calls.slice(-1), [['target', 0.3, 5, 0.1]]);
});

test('ducking before any audio exists is harmless, and repeated calls do nothing more', () => {
  const s = sandbox();
  s.MA.setDucked(true);
  s.MA.setDucked(true);
  s.MA.setDucked(false);
  assert.strictEqual(s.gains.length, 0, 'made an AudioContext');
  s.MA.setEnabled(true);
  s.MA.setDucked(true);
  const n = s.gain().calls.length;
  s.MA.setDucked(true);
  assert.strictEqual(s.gain().calls.length, n);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
