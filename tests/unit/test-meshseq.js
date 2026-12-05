/* test-meshseq.js: meshseq `sq1:` tunes in channel messages (public/meshseq.js).
 *
 * Runs the real public/meshseq.js and the vendored reference player in a vm
 * sandbox, against meshseq's own test vectors (test-fixtures/meshseq):
 *   - detection: every vector's text, phone-mangled text, and what it refuses
 *   - every vector decodes through the module to the vector's tempo and length
 *   - the reject vectors (and garbage) stay text: html() returns null
 *   - markup escapes the text (basE91 has " < > &)
 *   - the decode cache stays within CACHE_MAX
 *   - playback (stubbed Web Audio): one tune at a time, Loop, a tune that
 *     ends, navigation stops it
 *   - perf: detection over 10,000 ordinary messages
 *
 * Runs via: node tests/unit/test-meshseq.js
 */
'use strict';
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = fs.readFileSync(path.join(ROOT, 'public', 'meshseq.js'), 'utf8');
const PLAYER = fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'meshseq-d87f75d7', 'sq1-player.js'), 'utf8');
const VECTORS = JSON.parse(fs.readFileSync(path.join(ROOT, 'test-fixtures', 'meshseq', 'test-vectors.json'), 'utf8')).vectors;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); }
  catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}

// A sandbox with the player loaded (as the browser has it after load()), a
// window that records listeners, captured intervals and a fake AudioContext.
function sandbox(extra) {
  const listeners = {};
  const intervals = [];
  const calls = { play: [], stop: [], fit: 0 };
  const clock = { t: 0 }; // every fake AudioContext reads this time
  class FakeAudioContext {
    constructor() { this.state = 'running'; }
    get currentTime() { return clock.t; }
    resume() { this.state = 'running'; return Promise.resolve(); }
  }
  const ctx = {
    console, Map, Promise, Math, Number, String, Array, Object, JSON, Error, Uint8Array, isFinite,
    AudioContext: FakeAudioContext,
    setTimeout: () => 0,
    setInterval: (fn) => { intervals.push(fn); return intervals.length; },
    clearInterval: (id) => { intervals[id - 1] = null; },
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
  };
  Object.assign(ctx, extra || {});
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(PLAYER, ctx);
  // Stub the sound, keep the real decoder.
  const SQ1 = ctx.SQ1;
  let outs = 0;
  SQ1.output = () => ({ id: ++outs });
  SQ1.fit = () => { calls.fit++; return Promise.resolve(); };
  SQ1.play = (ac, song, out, when) => { calls.play.push({ out: out.id, when }); return (when || 0) + 3; };
  SQ1.stop = (out) => { calls.stop.push(out.id); };
  vm.runInContext(SRC, ctx);
  return { ctx, MS: ctx.MeshSeq, SQ1, calls, intervals, clock, fire: (t) => (listeners[t] || []).forEach((f) => f({})) };
}

function rejectText(SQ1, hex) {
  return 'sq1:' + SQ1.b91encode(Uint8Array.from(Buffer.from(hex, 'hex')));
}

const TUNES = VECTORS.filter((v) => v.text);
const REJECTS = VECTORS.filter((v) => v.expect && v.expect.error);
const RINGTONE = TUNES.find((v) => v.name === 'demo: ringtone').text;

console.log('\n=== meshseq tunes ===');

test('the vectors are there: ' + TUNES.length + ' texts, ' + REJECTS.length + ' rejects', () => {
  assert.ok(TUNES.length >= 20 && REJECTS.length >= 5);
});

test('detect accepts every vector text, and surrounding space', () => {
  const { MS } = sandbox();
  for (const v of TUNES) assert.ok(MS.detect(v.text), v.name);
  assert.ok(MS.detect('  ' + RINGTONE + '\n'));
});

test('detect cleans phone-mangled text the way the player does', () => {
  const { MS, SQ1 } = sandbox();
  const mangled = TUNES.find((v) => v.name === 'phone-mangled text').text;
  assert.strictEqual(MS.detect(mangled), SQ1.cleanText(mangled));
  assert.strictEqual(MS.detect('sq1:#fKAy c7W0​pXd1Em&+“uJPY”'), 'sq1:#fKAyc7W0pXd1Em&+"uJPY"');
});

test('detect refuses anything that is not one whole tune', () => {
  const { MS } = sandbox();
  for (const t of ['', 'sq1:', 'SQ1:#fKAyc7W0', 'hi ' + RINGTONE, RINGTONE + ' nice!\\', 'sq1:abc\\def', 'sq1:abc\'def',
    'sq1:' + 'A'.repeat(MS.MAX_LEN), 'im3:abc', null, undefined, 42, {}]) {
    assert.strictEqual(MS.detect(t), null, JSON.stringify(t));
  }
  assert.ok(MS.detect('sq1:' + 'A'.repeat(MS.MAX_LEN - 4)), 'MAX_LEN itself is allowed');
});

test('spaces inside are ignored, as meshseq does: the same text the player decodes', () => {
  const { MS, SQ1 } = sandbox();
  const t = RINGTONE + ' nice';
  assert.strictEqual(MS.detect(t), SQ1.cleanText(t));
});

test('every vector decodes through the module to its tempo and length', () => {
  const { MS, SQ1 } = sandbox();
  for (const v of TUNES) {
    const h = MS.html(v.text);
    assert.ok(h, v.name + ': no player');
    const song = SQ1.decodeText(v.text);
    assert.strictEqual(SQ1.songLength(song), v.expect.length_steps, v.name + ' length');
    const info = MS._infoOf(SQ1, song);
    assert.strictEqual(info.bpm, v.expect.bpm, v.name + ' bpm');
    assert.ok(h.includes(info.bpm + ' bpm'), v.name + ': ' + h);
    assert.strictEqual(info.loop, !!v.expect.loop, v.name + ' loop');
    assert.strictEqual(info.voices, v.expect.voices.filter((x) => x.notes.length).length, v.name + ' voices');
    assert.strictEqual(info.drums, !!(v.expect.drums && JSON.stringify(v.expect.drums).match(/\d/)), v.name + ' drums');
  }
});

test('the ringtone demo: 0:03, 115 bpm, 1 voice, no drums', () => {
  const { MS } = sandbox();
  const h = MS.html(RINGTONE);
  assert.ok(/>0:03 · 115 bpm · 1 voice</.test(h), h);
  assert.ok(h.includes('data-sq1-action="toggle"') && h.includes('aria-label="Play tune"'));
  assert.ok(!h.includes('disabled'), 'controls disabled with the player loaded');
});

test('reject vectors and damaged text stay text', () => {
  const { MS, SQ1 } = sandbox();
  for (const v of REJECTS) {
    const t = rejectText(SQ1, v.hex);
    assert.ok(MS.detect(t), v.name + ': not even detected');
    assert.strictEqual(MS.html(t), null, v.name);
  }
  assert.strictEqual(MS.html(RINGTONE.slice(0, 12)), null, 'cut off');
});

test('the markup escapes the text', () => {
  const { MS, SQ1 } = sandbox();
  const t = TUNES.map((v) => v.text).find((x) => /[<>&"]/.test(x) && MS.html(x));
  assert.ok(t, 'a vector with < > & or "');
  const h = MS.html(t);
  const code = h.slice(h.indexOf('<code class="sq1-code">') + 23, h.indexOf('</code>'));
  assert.ok(!/[<>"]/.test(code) && !/&(?!amp;|lt;|gt;|quot;|#39;)/.test(code), code);
  assert.strictEqual(code.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'), SQ1.cleanText(t));
});

test('the text is hidden behind Text; opening it survives a redraw, navigation closes it', () => {
  const s = sandbox();
  const key = s.MS.detect(RINGTONE);
  let h = s.MS.html(RINGTONE);
  assert.ok(h.includes('<div class="sq1-text" hidden>') && h.includes('data-sq1-action="text" aria-expanded="false"'), h);
  assert.ok(h.includes('data-sq1-action="copy"'), 'no Copy button');
  s.MS.setText(key, true);
  h = s.MS.html(RINGTONE);
  assert.ok(h.includes('<div class="sq1-text">') && h.includes('aria-expanded="true"'), 'not open after setText: ' + h);
  assert.ok(!s.MS.html(TUNES[0].text).includes('aria-expanded="true"'), 'another tune opened too');
  s.fire('hashchange');
  assert.ok(s.MS.html(RINGTONE).includes('<div class="sq1-text" hidden>'), 'still open after navigating');
});

test('previewText: [Tune] for a tune, the text otherwise', () => {
  const { MS } = sandbox();
  assert.strictEqual(MS.previewText(RINGTONE), '[Tune]');
  assert.strictEqual(MS.previewText(TUNES.find((v) => v.name === 'phone-mangled text').text), '[Tune]');
  assert.strictEqual(MS.previewText('hello ' + RINGTONE), 'hello ' + RINGTONE);
  assert.strictEqual(MS.previewText('Mon 67F Light Rain'), 'Mon 67F Light Rain');
});

test('detailHtml: "Sender:" and the player for a channel message, null otherwise', () => {
  const { MS } = sandbox();
  const h = MS.detailHtml({ text: 'Eve <x>: ' + RINGTONE, sender: 'Eve <x>' });
  assert.ok(h && h.startsWith('Eve &lt;x&gt;:<div class="sq1-player"'), h);
  const bare = MS.detailHtml({ text: RINGTONE });
  assert.ok(bare && bare.startsWith('<div class="sq1-player"'), 'no sender: ' + bare);
  assert.strictEqual(MS.detailHtml({ text: 'Eve: hello', sender: 'Eve' }), null);
  assert.strictEqual(MS.detailHtml({ text: 'Bob: ' + RINGTONE, sender: 'Eve' }), null, 'a prefix that is not the sender is not stripped');
  assert.strictEqual(MS.detailHtml(null), null);
  assert.strictEqual(MS.detailHtml({}), null);
});

test('the decode cache keeps at most CACHE_MAX tunes', () => {
  const { MS, SQ1 } = sandbox();
  for (let i = 0; i < 200; i++) MS.html(rejectText(SQ1, '44' + i.toString(16).padStart(4, '0') + 'ff'));
  for (const v of TUNES) MS.html(v.text);
  assert.ok(MS._cacheSize() <= MS.CACHE_MAX, 'cache ' + MS._cacheSize());
});

test('without the player loaded: the player shows loading, disabled', () => {
  const ctx = { console, Map, Promise, Math, Number, String, Array, Object };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const h = ctx.MeshSeq.html(RINGTONE);
  assert.ok(h.includes('sq1-loading') && h.includes('loading…') && h.includes('disabled'), h);
});

(async () => {
  const atests = [];
  function atest(name, fn) { atests.push([name, fn]); }

  atest('one tune at a time: playing another stops the first', async () => {
    const { MS, calls } = sandbox();
    const a = MS.detect(RINGTONE);
    const b = MS.detect(TUNES[0].text);
    MS.html(a); MS.html(b);
    assert.strictEqual(await MS.toggle(a), true);
    assert.strictEqual(MS.playingKey(), a);
    assert.strictEqual(await MS.toggle(b), true);
    assert.strictEqual(MS.playingKey(), b);
    assert.deepStrictEqual(calls.stop, [1], 'the first tune was not stopped');
    assert.strictEqual(calls.play.length, 2);
    assert.strictEqual(calls.fit, 2, 'fit not called before play');
    await MS.toggle(b);
    assert.strictEqual(MS.playingKey(), null);
    assert.deepStrictEqual(calls.stop, [1, 2]);
  });

  atest('navigation (hashchange) stops the tune', async () => {
    const s = sandbox();
    await s.MS.toggle(s.MS.detect(RINGTONE));
    s.fire('hashchange');
    assert.strictEqual(s.MS.playingKey(), null);
    assert.strictEqual(s.calls.stop.length, 1);
  });

  atest('a tune that does not loop stops at its end; Loop plays it again', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    s.MS.html(key);
    await s.MS.toggle(key);
    assert.strictEqual(s.intervals.length, 1, 'no pass timer');
    const tick = s.intervals[0];
    // The fake play() returns an end 3 s after its start.
    s.MS.setLoop(key, true);
    s.clock.t = 2.6;
    tick();
    assert.deepStrictEqual(s.calls.play.map((p) => p.when), [undefined, 3], 'Loop did not schedule the next pass at the end');
    s.MS.setLoop(key, false);
    s.clock.t = 5.9;
    tick();
    assert.strictEqual(s.MS.playingKey(), key, 'stopped before its end');
    s.clock.t = 6.1;
    tick();
    assert.strictEqual(s.MS.playingKey(), null, 'kept playing past its end without Loop');
    assert.strictEqual(s.calls.play.length, 2);
  });

  atest('a stop before the first pass is scheduled never starts it', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    const p = s.MS.toggle(key);
    s.MS.stop();
    assert.strictEqual(await p, false);
    assert.strictEqual(s.calls.play.length, 0);
  });

  // A Copy button next to its code, in a stub document that records selection.
  function copyStubs(execOk) {
    const sel = { ranges: [], removeAllRanges() { this.ranges = []; }, addRange(r) { this.ranges.push(r); } };
    const code = { className: 'sq1-code' };
    const btn = { textContent: 'Copy', parentNode: { querySelector: (q) => (q === '.sq1-code' ? code : null) } };
    const document = {
      execCalls: 0,
      createRange: () => ({ node: null, selectNodeContents(n) { this.node = n; } }),
      execCommand(cmd) { this.execCalls++; return cmd === 'copy' && execOk; },
    };
    return { sel, code, btn, document, getSelection: () => sel };
  }

  atest('Copy: the Clipboard API in a secure context', async () => {
    const written = [];
    const st = copyStubs(false);
    const s = sandbox({ isSecureContext: true, navigator: { clipboard: { writeText: (t) => { written.push(t); return Promise.resolve(); } } },
      document: st.document, getSelection: st.getSelection });
    const key = s.MS.detect('  ' + RINGTONE);
    assert.strictEqual(await s.MS.copy(key, st.btn), 'copied');
    assert.deepStrictEqual(written, ['sq1:#fKAyc7W0pXd1Em&+"uJPY"']);
    assert.strictEqual(st.btn.textContent, 'Copied');
    assert.strictEqual(st.document.execCalls, 0);
  });

  atest('Copy over plain http: selects the text and uses the copy command', async () => {
    const st = copyStubs(true);
    const s = sandbox({ isSecureContext: false, navigator: {}, document: st.document, getSelection: st.getSelection });
    assert.strictEqual(await s.MS.copy(s.MS.detect(RINGTONE), st.btn), 'copied');
    assert.strictEqual(st.sel.ranges.length, 1);
    assert.strictEqual(st.sel.ranges[0].node, st.code, 'the code was not selected');
    assert.strictEqual(st.btn.textContent, 'Copied');
  });

  atest('Copy refused everywhere: the text stays selected for Ctrl+C', async () => {
    const st = copyStubs(false);
    const s = sandbox({ isSecureContext: true, navigator: { clipboard: { writeText: () => Promise.reject(new Error('denied')) } },
      document: st.document, getSelection: st.getSelection });
    assert.strictEqual(await s.MS.copy(s.MS.detect(RINGTONE), st.btn), 'selected');
    assert.strictEqual(st.sel.ranges[0].node, st.code);
    assert.strictEqual(st.btn.textContent, 'Selected: press Ctrl+C');
  });

  atest('perf: detection over 10,000 ordinary messages and 1,000 tunes', async () => {
    const { MS } = sandbox();
    const msgs = [];
    for (let i = 0; i < 10000; i++) msgs.push('Message number ' + i + ' about the weather and the mesh, nothing to play here at all');
    for (let i = 0; i < 1000; i++) msgs.push(TUNES[i % TUNES.length].text);
    const t0 = process.hrtime.bigint();
    let n = 0;
    for (const m of msgs) if (MS.detect(m)) n++;
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log('     detect: ' + msgs.length + ' messages in ' + ms.toFixed(1) + ' ms');
    assert.strictEqual(n, 1000);
    assert.ok(ms < 100, ms + ' ms (target 100)');
  });

  for (const [name, fn] of atests) {
    try { await fn(); passed++; console.log('  ✅ ' + name); }
    catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
