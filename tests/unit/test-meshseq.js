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
const PLAYER = fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'meshseq-8d4254dd', 'sq1-player.js'), 'utf8');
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
  const frames = { pending: new Map(), next: 1, cancelled: 0 };
  const calls = { play: [], stop: [], fit: 0 };
  const clock = { t: 0 }; // every fake AudioContext reads this time
  class FakeAudioContext {
    constructor() { this.state = 'running'; }
    get currentTime() { return clock.t; }
    resume() { this.state = 'running'; return Promise.resolve(); }
  }
  const ctx = {
    console, Map, Promise, Math, Number, String, Array, Object, JSON, Error, Uint8Array, isFinite,
    TextDecoder, TextEncoder, // the player decodes a tune's message (meshseq 0.9, type 7) with these
    AudioContext: FakeAudioContext,
    setTimeout: () => 0,
    setInterval: (fn) => { intervals.push(fn); return intervals.length; },
    clearInterval: (id) => { intervals[id - 1] = null; },
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    requestAnimationFrame: (fn) => { const id = frames.next++; frames.pending.set(id, fn); return id; },
    cancelAnimationFrame: (id) => { if (frames.pending.delete(id)) frames.cancelled++; },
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
  const runFrames = () => { const due = [...frames.pending.values()]; frames.pending.clear(); due.forEach((f) => f(0)); };
  return { ctx, MS: ctx.MeshSeq, SQ1, calls, intervals, clock, frames, runFrames, fire: (t) => (listeners[t] || []).forEach((f) => f({})) };
}

function rejectText(SQ1, hex) {
  return 'sq1:' + SQ1.b91encode(Uint8Array.from(Buffer.from(hex, 'hex')));
}

const TUNES = VECTORS.filter((v) => v.text && !(v.expect && v.expect.error));
const REJECTS = VECTORS.filter((v) => v.expect && v.expect.error);
const keysIn = (h) => [...h.matchAll(/data-sq1="([^"]*)"/g)].map((m) => m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
const RINGTONE = TUNES.find((v) => v.name === 'demo: ringtone').text;

console.log('\n=== meshseq tunes ===');

test('the vectors are there: ' + TUNES.length + ' texts, ' + REJECTS.length + ' rejects', () => {
  assert.ok(TUNES.length >= 20 && REJECTS.length >= 5);
});

test('the vendored player is meshseq 1.1.0, in the folder meshseq.js loads', () => {
  const { ctx, MS } = sandbox();
  assert.strictEqual(ctx.SQ1.VERSION, '1.1.0');
  assert.strictEqual(MS.VENDOR_DIR, 'vendor/meshseq-8d4254dd/');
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
    // A voice group (extension 6, a chord lane) is one voice to the listener.
    const grouped = (v.expect.groups || []).reduce((n, g) => n + g.length - 1, 0);
    assert.strictEqual(info.voices, v.expect.voices.filter((x) => x.notes.length).length - grouped, v.name + ' voices');
    assert.strictEqual(info.message, v.expect.message || '', v.name + ' message');
    assert.strictEqual(info.drums, !!(v.expect.drums && JSON.stringify(v.expect.drums).match(/\d/)), v.name + ' drums');
  }
});

test('meshseq 1.1: vibrato (extension 11) reaches the song that is played', () => {
  const vibs = TUNES.filter((v) => (v.expect.voices || []).some((x) => x.vibrato));
  assert.ok(vibs.length >= 4, 'vectors with vibrato: ' + vibs.length);
  const { MS, SQ1 } = sandbox();
  for (const v of vibs) {
    assert.ok(MS.html(v.text), v.name + ': no player');
    const parts = SQ1.decodeText(v.text).parts;
    v.expect.voices.forEach((x, k) => {
      assert.strictEqual(JSON.stringify(parts[k].vib), JSON.stringify(x.vibrato), v.name + ' voice ' + (k + 1));
    });
  }
});

test('the ringtone demo: 0:03, 115 bpm, 1 voice, no drums', () => {
  const { MS } = sandbox();
  const h = MS.html(RINGTONE);
  assert.ok(/>0:03 · 115 bpm · 1 voice</.test(h), h);
  assert.ok(h.includes('data-sq1-action="toggle"') && h.includes('aria-label="Play tune"'));
  assert.ok(!h.includes('disabled'), 'controls disabled with the player loaded');
});

test('reject vectors and damaged text stay text (or play as meshseq\'s own chat rule plays them)', () => {
  const { MS, SQ1 } = sandbox();
  for (const v of REJECTS) {
    const t = v.text || rejectText(SQ1, v.hex);
    assert.throws(() => SQ1.decodeText(t), v.name + ': the player decodes it');
    // In a chat message meshseq tries a token once more without a final . , ) ! ? : "
    // ("a text with a character too many" ends in "."): whatever it finds, we find.
    const found = [...SQ1.findSequences(t)].map((x) => x.text);
    assert.deepStrictEqual(keysIn(MS.html(t) || ''), found.map((x) => SQ1.cleanText(x)), v.name);
  }
  assert.strictEqual(MS.html(RINGTONE.slice(0, 12)), null, 'cut off');
  assert.throws(() => SQ1.decodeText(RINGTONE + 'A'));
  assert.strictEqual(MS.html(RINGTONE + 'A'), null, 'not canonical: a character too many');
});

test('the text clean-up drops exactly what the player drops (meshseq 0.11 list)', () => {
  const { MS, SQ1 } = sandbox();
  const odd = '\u0009\u000B\u001C\u001F\u0085\u00A0\u1680\u2000\u200B\u200D\u2028\u202F\u205F\u2060\u3000\uFEFF\u200E\u00AD';
  const t = 'sq1:#fKAy' + odd + 'c7W0pXd1Em&+“uJPY”…';
  assert.strictEqual(MS._cleanText(t), SQ1.cleanText(t));
});

test('a tune under a second doesn\'t loop, even when it asks to (meshseq 0.11)', () => {
  const { MS, SQ1 } = sandbox();
  const song = SQ1.decodeText(MS.detect(TUNES.find((v) => v.name === 'loop flag').text));
  assert.strictEqual(MS._infoOf(SQ1, song).loop, true);
  song.bpm = 400; // the same steps, under a second
  song.parts.forEach((p) => { p.notes = p.notes.filter((n) => n.s < 8); });
  assert.ok(SQ1.passSeconds(song) < 1, 'not short enough: ' + SQ1.passSeconds(song));
  const info = MS._infoOf(SQ1, song);
  assert.strictEqual(info.loop, false, 'loops');
  assert.strictEqual(info.canLoop, false, 'Loop offered');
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

test('a chord group counts as one voice (meshseq 0.9, extension 6)', () => {
  const { MS } = sandbox();
  const v = TUNES.find((x) => x.name === 'extension 6: voice groups');
  const h = MS.html(v.text);
  assert.ok(/ · 3 voices( · drums)?</.test(h), '6 voices, 4 of them one chord part: ' + h);
});

test('a tune\'s message shows under it as plain text; none, an empty hidden line (meshseq 0.9, extension 7)', () => {
  const { MS, SQ1 } = sandbox();
  const v = TUNES.find((x) => x.name === 'extension 7: message');
  const h = MS.html(v.text);
  assert.ok(h.includes('<div class="sq1-message" dir="auto">happy birthday · bob 🎂</div>'), h);
  assert.ok(MS.html(RINGTONE).includes('<div class="sq1-message" dir="auto" hidden></div>'), MS.html(RINGTONE));
  const song = SQ1.decodeText(RINGTONE);
  song.message = '<img src=x onerror=1>&"\'';
  const hostile = SQ1.encodeText(song);
  const hh = MS.html(hostile);
  assert.ok(hh.includes('>&lt;img src=x onerror=1&gt;&amp;&quot;&#39;</div>'), hh);
  assert.ok(!hh.includes('<img'), 'markup from the message: ' + hh);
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
  assert.strictEqual(MS.previewText('hello ' + RINGTONE), 'hello [Tune]', 'a tune inside text');
  assert.strictEqual(MS.previewText('a sq1:hello b'), 'a sq1:hello b', 'a token that does not decode stays as written');
  assert.strictEqual(MS.previewText('Mon 67F Light Rain'), 'Mon 67F Light Rain');
});

// The mobile bottom sheet hides .detail-message (upstream #1471): a card with a tune is marked so it stays shown.
function detailPanel() {
  const classes = new Set();
  const box = { innerHTML: 'orig' };
  const card = { classList: { add: (c) => classes.add(c), contains: (c) => classes.has(c) } };
  const panel = { querySelector: (sel) => (sel === '.detail-message > div' ? box : sel === '.detail-message' ? card : null) };
  return { panel, box, classes };
}

test('drawDetail marks the card with a tune has-sq1, and leaves plain text unmarked', () => {
  const { MS } = sandbox();
  const tune = detailPanel();
  MS.drawDetail(tune.panel, { text: 'Eve: ' + RINGTONE, sender: 'Eve' });
  assert.ok(/class="sq1-player/.test(tune.box.innerHTML), 'no player drawn');
  assert.ok(tune.classes.has('has-sq1'), 'card not marked');
  const plain = detailPanel();
  MS.drawDetail(plain.panel, { text: 'Dave: hello', sender: 'Dave' });
  assert.strictEqual(plain.box.innerHTML, 'orig');
  assert.strictEqual(plain.classes.size, 0);
});

// ── tunes inside other text ──
const TRAVELER = TUNES.find((v) => v.name === 'demo: traveler').text;
const playersIn = (h) => (h.match(/class="sq1-player/g) || []).length;

test('a tune after text: the text stays, escaped, before one player', () => {
  const { MS } = sandbox();
  const h = MS.html('to get you <all> in the holiday spirit: ' + RINGTONE);
  assert.ok(h.startsWith('<span class="sq1-around">to get you &lt;all&gt; in the holiday spirit: </span><div class="sq1-player"'), h);
  assert.strictEqual(playersIn(h), 1);
  assert.deepStrictEqual(keysIn(h), [MS.detect(RINGTONE)]);
});

test('a tune first, in the middle, two tunes; word:sq1: with no space is not a tune (meshseq 0.11)', () => {
  const { MS } = sandbox();
  let h = MS.html(RINGTONE + ' nice one');
  assert.ok(playersIn(h) === 1 && h.endsWith('<span class="sq1-around"> nice one</span>'), h);
  h = MS.html('listen ' + RINGTONE + ' and enjoy');
  assert.ok(playersIn(h) === 1 && h.includes('>listen </span>') && h.includes('> and enjoy</span>'), h);
  h = MS.html('one ' + RINGTONE + ' two ' + TRAVELER);
  assert.strictEqual(playersIn(h), 2);
  assert.deepStrictEqual(keysIn(h), [MS.detect(RINGTONE), MS.detect(TRAVELER)]);
  assert.strictEqual(MS.html('spirit:' + RINGTONE), null, 'a tune inside a word');
  assert.strictEqual(MS.findTunes('xsq1:#fKAyc7W0pXd1Em&+"uJPY"').length, 0);
});

test('the text around goes through the caller\'s formatter', () => {
  const { MS } = sandbox();
  const h = MS.html('@[Bob] ' + RINGTONE, (t) => '<b>' + t + '</b>');
  assert.ok(h.startsWith('<span class="sq1-around"><b>@[Bob] </b></span>'), h);
});

test('punctuation typed right after a tune: tried once more without it, and kept as text', () => {
  const { MS } = sandbox();
  for (const p of ['.', ',', ')', '!', '?', ':', '"']) {
    const msg = 'wow ' + RINGTONE + p + ' ok';
    const f = MS.findTunes(msg);
    assert.strictEqual(f.length, 1, p);
    assert.strictEqual(f[0].key, MS.detect(RINGTONE), p);
    assert.strictEqual(msg.slice(f[0].end, f[0].end + 1), p, p + ' swallowed');
    assert.ok(MS.html(msg).includes('<span class="sq1-around">' + (p === '"' ? '&quot;' : p) + ' ok</span>'), p + ': not kept as text');
  }
  assert.strictEqual(MS.findTunes('wow ' + RINGTONE + ';').length, 0, '; is not one of them');
  assert.strictEqual(MS.findTunes('wow ' + RINGTONE + '!!').length, 0, 'only one character comes off');
});

test('tunes in a message: the same as meshseq\'s own SQ1.findSequences', () => {
  const { MS, SQ1 } = sandbox();
  const msgs = [];
  for (const v of TUNES.filter((x) => x.text === SQ1.cleanText(x.text))) { // phone-mangled ones: see 'split by a phone'
    msgs.push(v.text, 'listen: ' + v.text, v.text + '!', '(' + v.text + ')', 'x' + v.text, v.text + '. and ' + RINGTONE + '?');
  }
  for (const v of REJECTS) if (v.text) msgs.push('see ' + v.text + ' ok');
  for (const m of msgs) {
    const ours = MS.findTunes(m).filter((x) => !x.alt).map((x) => [x.start, x.end]);
    const theirs = SQ1.findSequences(m).slice(0, MS.MAX_TUNES).map((x) => [x.start, x.end]);
    assert.deepStrictEqual(ours, theirs, JSON.stringify(m.slice(0, 50)));
  }
});

test('before the player loads, a tune ending in punctuation carries the cut form to try', () => {
  const ctx = { console, Map, Promise, Math, Number, String, Array, Object, JSON, Error, setTimeout: () => 0, addEventListener() {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const f = ctx.MeshSeq.findTunes('wow ' + RINGTONE + '! and ' + TRAVELER);
  assert.strictEqual(f.length, 2);
  assert.strictEqual(f[0].raw, RINGTONE + '!');
  assert.strictEqual(f[0].alt, ctx.MeshSeq.detect(RINGTONE));
  assert.strictEqual(f[1].alt, undefined);
  assert.strictEqual(ctx.MeshSeq.previewText('wow ' + RINGTONE + '!'), 'wow [Tune]!', 'preview swallowed the "!"');
  const h = ctx.MeshSeq.html('wow ' + RINGTONE + '!');
  assert.ok(h.includes('data-sq1-alt="' + RINGTONE.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"'), h);
});

test('words after a whole tune are never swallowed into it', () => {
  const { MS } = sandbox();
  const f = MS.findTunes(RINGTONE + ' nice');
  assert.strictEqual(f[0].key, MS.detect(RINGTONE));
  assert.strictEqual(f[0].end, RINGTONE.length);
});

test('a tune split by a phone is still taken whole', () => {
  const { MS } = sandbox();
  const split = 'sq1:#fKAy c7W0pXd1Em&+"uJPY"';
  const f = MS.findTunes(split);
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].key, MS.detect(RINGTONE));
  assert.ok(!MS.html(split).includes('sq1-around'), 'part of the tune shown as text');
});

test('sq1:hello inside a sentence, or no sq1: at all, stays text', () => {
  const { MS } = sandbox();
  assert.strictEqual(MS.html('try sq1:hello there'), null);
  assert.strictEqual(MS.html('nothing to see'), null);
  assert.strictEqual(MS.findTunes('nothing to see').length, 0);
  assert.strictEqual(MS.findTunes('a sq1:ab b').length, 0, 'too short to be a tune');
});

test('before the player loads: a loading player that keeps the raw text', () => {
  const ctx = { console, Map, Promise, Math, Number, String, Array, Object };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const h2 = ctx.MeshSeq.html('hi sq1:#fKAyc7W0pXd1Em&+\u201cuJPY\u201d');
  assert.ok(h2.includes('data-sq1-raw="sq1:#fKAyc7W0pXd1Em&amp;+\u201cuJPY\u201d"'), h2);
  assert.ok(h2.includes('data-sq1="sq1:#fKAyc7W0pXd1Em&amp;+&quot;uJPY&quot;"'), 'key not cleaned: ' + h2);
  assert.ok(h2.includes('sq1-loading') && h2.startsWith('<span class="sq1-around">hi </span>'), h2);
});

test('once the player loads, a tune that does not decode becomes its raw text again', () => {
  const replaced = [];
  const el = {
    attrs: { 'data-sq1': 'sq1:helloworld', 'data-sq1-raw': 'sq1:hello\u201cworld' },
    getAttribute(k) { return this.attrs[k] || null; },
    replaceWith(n) { replaced.push(n); },
  };
  const document = {
    querySelectorAll: () => [el],
    createElement: () => ({ textContent: '' }),
    addEventListener() {},
  };
  const ctx = { console, Map, Promise, Math, Number, String, Array, Object, JSON, Error, Uint8Array, isFinite, document, setTimeout: () => 0 };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  vm.runInContext(PLAYER, ctx); // the player arrives after the first draw
  ctx.MeshSeq.setLoop('anything', true); // any state change repaints
  assert.strictEqual(replaced.length, 1, 'not swapped');
  assert.strictEqual(replaced[0].textContent, 'sq1:hello\u201cworld', 'not the raw text');
});

test('once the player loads, a drawn player fills in its message', () => {
  const text = TUNES.find((x) => x.name === 'extension 7: message').text;
  const msg = { textContent: '', hidden: true };
  const el = {
    attrs: { 'data-sq1': text, 'data-sq1-raw': text },
    getAttribute(k) { return this.attrs[k] || null; },
    classList: { toggle() {} },
    querySelector: (sel) => (sel === '.sq1-message' ? msg : null),
  };
  const document = { querySelectorAll: () => [el], addEventListener() {} };
  const ctx = { console, Map, Promise, Math, Number, String, Array, Object, JSON, Error, Uint8Array, isFinite,
    TextDecoder, TextEncoder, document, setTimeout: () => 0 };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  assert.ok(ctx.MeshSeq.html(text).includes('<div class="sq1-message" dir="auto" hidden></div>'), 'loading: no empty line');
  vm.runInContext(PLAYER, ctx); // the player arrives after the first draw
  ctx.MeshSeq.setLoop('anything', true); // any state change repaints
  assert.strictEqual(msg.textContent, 'happy birthday · bob 🎂');
  assert.strictEqual(msg.hidden, false);
});

test('detailHtml: "Sender:" and the player for a channel message, null otherwise', () => {
  const { MS } = sandbox();
  const h = MS.detailHtml({ text: 'Eve <x>: ' + RINGTONE, sender: 'Eve <x>' });
  assert.ok(h && h.startsWith('Eve &lt;x&gt;:<div class="sq1-player"'), h);
  const bare = MS.detailHtml({ text: RINGTONE });
  assert.ok(bare && bare.startsWith('<div class="sq1-player"'), 'no sender: ' + bare);
  assert.strictEqual(MS.detailHtml({ text: 'Eve: hello', sender: 'Eve' }), null);
  const other = MS.detailHtml({ text: 'Bob: ' + RINGTONE, sender: 'Eve' });
  assert.ok(other && other.startsWith('<span class="sq1-around">Bob: </span><div class="sq1-player"'), 'a prefix that is not the sender stays text: ' + other);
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


// ── the notes strip: what each voice plays, and its instrument ────────────────

test('the strip has a row per voice the info line counts, chord groups as one row', () => {
  const { MS, SQ1 } = sandbox();
  for (const v of TUNES) {
    const key = MS.detect(v.text);
    if (!key) continue;
    let song;
    try { song = SQ1.decodeText(key); } catch (_) { continue; }
    const roll = MS._rollOf(SQ1, song);
    const info = MS._infoOf(SQ1, song);
    assert.strictEqual(roll.rows.length, info.voices, v.name + ': rows');
    assert.ok(roll.rows.every((r) => r.notes.length > 0), v.name + ': an empty row');
    assert.strictEqual(roll.steps, SQ1.songLength(song), v.name + ': length');
    const hits = new Set(song.drums ? SQ1.drumEvents(song, roll.steps).map((e) => e[0]) : []);
    assert.deepStrictEqual(roll.drums, [...hits].sort((a, b) => a - b), v.name + ': drum steps');
  }
});

test('a voice group is one row holding all its voices\' notes, marked as chords', () => {
  const { MS, SQ1 } = sandbox();
  const song = SQ1.decodeText(MS.detect(TUNES.find((x) => x.name === 'extension 6: voice groups').text));
  const roll = MS._rollOf(SQ1, song);
  const group = song.groups.find((ks) => ks.filter((k) => song.parts[k].notes.length).length > 1);
  const row = roll.rows.find((r) => r.chords);
  assert.ok(row, 'no chord row');
  assert.strictEqual(row.notes.length, group.reduce((n, k) => n + song.parts[k].notes.length, 0));
  assert.strictEqual(row.name, MS._gmName(song.parts[group[0]].voice));
});

test('each row is named by its General MIDI instrument', () => {
  const { MS, SQ1 } = sandbox();
  assert.strictEqual(MS._gmName(0), 'acoustic grand piano');
  assert.strictEqual(MS._gmName(38), 'synth bass 1');
  assert.strictEqual(MS._gmName(127), 'gunshot');
  assert.strictEqual(MS._gmName(128 + 38), 'synth bass 1', 'a program over 127 wraps, as the player masks it');
  assert.strictEqual(MS._gmName('x'), 'acoustic grand piano');
  const song = SQ1.decodeText(MS.detect(RINGTONE));
  const roll = MS._rollOf(SQ1, song);
  const voiced = song.parts.filter((p) => p.notes.length);
  assert.deepStrictEqual(roll.rows.map((r) => r.name), voiced.map((p) => MS._gmName(p.voice)));
});

test('the player carries the strip and names its instruments, each in its row\'s colour', () => {
  const { MS, SQ1 } = sandbox();
  const h = MS.html(TRAVELER);
  const roll = MS._rollOf(SQ1, SQ1.decodeText(MS.detect(TRAVELER)));
  assert.ok(/<div class="sq1-roll"><canvas aria-hidden="true"><\/canvas><i class="sq1-head" hidden><\/i><\/div>/.test(h), 'no strip');
  const names = [...h.matchAll(/<span class="sq1-voice"[^>]*--vc: var\(--sq1-voice-(\d+)\)">([^<]*)<\/span>/g)];
  assert.deepStrictEqual(names.map((m) => m[2]), [...roll.rows].map((r) => r.name + (r.chords ? ' (chords)' : '')));
  assert.deepStrictEqual(names.map((m) => m[1]), [...roll.rows].map((r, i) => String(i + 1)));
  assert.ok(names.length >= 2);
  assert.ok(h.includes('<span class="sq1-voice sq1-voice-drums">drums</span>'), 'no drums');
  assert.ok(!MS.html(RINGTONE).includes('sq1-voice-drums') || MS._rollOf(SQ1, SQ1.decodeText(MS.detect(RINGTONE))).drums.length);
});

function fakeCanvas(width) {
  const rects = [];
  const g = {
    fillStyle: '', globalAlpha: 1,
    setTransform() {}, clearRect() {},
    fillRect(x, y, w, h) { rects.push({ x, y, w, h, style: this.fillStyle }); },
  };
  return { clientWidth: width, width: 0, height: 0, style: {}, getContext: () => g, rects };
}
const COLORS = { voices: ['v1', 'v2', 'v3'], drums: 'dr', grid: 'gr' };

test('drawing: a block per note in its row\'s colour, a tick per drum step, bar lines', () => {
  const { MS, SQ1 } = sandbox();
  const song = SQ1.decodeText(MS.detect(TRAVELER));
  const roll = MS._rollOf(SQ1, song);
  assert.ok(roll.rows.length >= 2 && roll.drums.length > 0, 'pick a tune with two voices and drums');
  const c = fakeCanvas(300);
  assert.strictEqual(MS._drawRoll(c, roll, COLORS, 1), true);
  roll.rows.forEach((r, i) => {
    assert.strictEqual(c.rects.filter((x) => x.style === COLORS.voices[i % 3]).length, r.notes.length, 'row ' + i);
  });
  assert.strictEqual(c.rects.filter((x) => x.style === 'dr').length, roll.drums.length);
  assert.ok(c.rects.some((x) => x.style === 'gr'), 'no bar lines');
  assert.ok(c.rects.every((x) => x.x >= 0 && x.x + x.w <= 300.5), 'drawn past the edge');
  assert.strictEqual(c.width, 300);
  assert.ok(c.height > 0 && c.style.height, 'no height');
});

test('drawing: a row shows the melody, each note at its pitch (higher is higher up)', () => {
  const { MS, SQ1 } = sandbox();
  const roll = MS._rollOf(SQ1, SQ1.decodeText(MS.detect(RINGTONE)));
  const c = fakeCanvas(300);
  MS._drawRoll(c, roll, COLORS, 1);
  const notes = roll.rows[0].notes;
  const blocks = c.rects.filter((x) => x.style === 'v1');
  assert.strictEqual(blocks.length, notes.length);
  const hi = notes.reduce((m, n, i) => (n.p > notes[m].p ? i : m), 0);
  const lo = notes.reduce((m, n, i) => (n.p < notes[m].p ? i : m), 0);
  assert.ok(notes[hi].p > notes[lo].p, 'pick a tune with a melody');
  assert.ok(blocks[hi].y < blocks[lo].y, 'the highest note is not above the lowest');
  notes.forEach((n, i) => { if (n.p === notes[hi].p) assert.strictEqual(blocks[i].y, blocks[hi].y); });
});

test('drawing: only again when the width or the tune changes; hi-dpi sized', () => {
  const { MS, SQ1 } = sandbox();
  const roll = MS._rollOf(SQ1, SQ1.decodeText(MS.detect(RINGTONE)));
  const c = fakeCanvas(200);
  assert.strictEqual(MS._drawRoll(c, roll, COLORS, 2), true);
  assert.strictEqual(c.width, 400, 'not sized for the pixel ratio');
  const n = c.rects.length;
  assert.strictEqual(MS._drawRoll(c, roll, COLORS, 2), false);
  assert.strictEqual(c.rects.length, n, 'redrew the same thing');
  c.clientWidth = 250;
  assert.strictEqual(MS._drawRoll(c, roll, COLORS, 2), true);
  assert.strictEqual(MS._drawRoll(c, MS._rollOf(SQ1, SQ1.decodeText(MS.detect(TRAVELER))), COLORS, 2), true);
  const hidden = fakeCanvas(0);
  assert.strictEqual(MS._drawRoll(hidden, roll, COLORS, 1), false, 'drew while not laid out');
});

test('the playhead\'s place: through the pass that is sounding, clamped', () => {
  const { MS } = sandbox();
  const f = MS._headFraction;
  assert.strictEqual(f(1, [[1, 4]]), 0);
  assert.strictEqual(f(2.5, [[1, 4]]), 0.5);
  assert.strictEqual(f(0.2, [[1, 4]]), 0, 'before the start');
  assert.strictEqual(f(9, [[1, 4]]), 1, 'past the end');
  assert.strictEqual(f(5.5, [[1, 4], [4, 7]]), 0.5, 'the second pass');
  assert.strictEqual(f(3, [[1, 4], [4, 7]]), 2 / 3, 'still the first pass');
  assert.strictEqual(f(3, []), 0);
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

  atest('the same tune in two messages: playing, Loop and Text belong to the one clicked', async () => {
    const { MS } = sandbox();
    const key = MS.detect(RINGTONE);
    const slotOf = (h) => (h.match(/data-sq1-slot="([^"]*)"/) || [])[1];
    const a = MS.html(RINGTONE, null, 'pkt-a');
    const b = MS.html(RINGTONE, null, 'pkt-b');
    assert.ok(slotOf(a) && slotOf(b) && slotOf(a) !== slotOf(b), 'slots: ' + slotOf(a) + ' / ' + slotOf(b));
    assert.strictEqual(await MS.toggle(key, slotOf(a)), true);
    assert.ok(/sq1-playing/.test(MS.html(RINGTONE, null, 'pkt-a')), 'the clicked one is not playing');
    assert.ok(!/sq1-playing/.test(MS.html(RINGTONE, null, 'pkt-b')), 'the other copy shows as playing');
    assert.strictEqual(await MS.toggle(key, slotOf(b)), true, 'clicking the other copy should play it, not stop');
    assert.ok(/sq1-playing/.test(MS.html(RINGTONE, null, 'pkt-b')) && !/sq1-playing/.test(MS.html(RINGTONE, null, 'pkt-a')));
    MS.stop();
    MS.setText(key, true, slotOf(a));
    MS.setLoop(key, true, slotOf(a));
    const a2 = MS.html(RINGTONE, null, 'pkt-a'), b2 = MS.html(RINGTONE, null, 'pkt-b');
    assert.ok(/aria-expanded="true"/.test(a2) && /aria-expanded="false"/.test(b2), 'Text opened on both');
    assert.ok(/data-sq1-action="loop" aria-pressed="true"/.test(a2) && /data-sq1-action="loop" aria-pressed="false"/.test(b2), 'Loop set on both');
    // no id: the tune itself is the slot, as before
    const plain = MS.html(RINGTONE);
    assert.strictEqual(slotOf(plain), key.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  });

  atest('navigation (hashchange) stops the tune', async () => {
    const s = sandbox();
    await s.MS.toggle(s.MS.detect(RINGTONE));
    s.fire('hashchange');
    assert.strictEqual(s.MS.playingKey(), null);
    assert.strictEqual(s.calls.stop.length, 1);
  });

  atest('the playhead moves on animation frames only while a tune plays', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    assert.strictEqual(s.frames.pending.size, 0, 'a frame before any tune');
    await s.MS.toggle(key);
    assert.strictEqual(s.frames.pending.size, 1, 'no frame while playing');
    s.runFrames();
    s.runFrames();
    assert.strictEqual(s.frames.pending.size, 1, 'frames piled up');
    await s.MS.toggle(s.MS.detect(TRAVELER)); // another tune: still one loop
    assert.strictEqual(s.frames.pending.size, 1, 'two loops for two tunes');
    s.MS.stop();
    assert.strictEqual(s.frames.pending.size, 0, 'Stop left a frame');
    s.runFrames();
    assert.strictEqual(s.frames.pending.size, 0);
  });

  atest('the playhead stops at the end, and on navigation', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    await s.MS.toggle(key);
    s.clock.t = 3.1;
    s.intervals[0]();
    assert.strictEqual(s.frames.pending.size, 0, 'left running at the end');
    await s.MS.toggle(key);
    s.fire('hashchange');
    assert.strictEqual(s.frames.pending.size, 0, 'left running after navigation');
  });

  atest('the passes the playhead follows: the first from its start, each loop pass, the last two kept', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    s.MS.setLoop(key, true);
    await s.MS.toggle(key);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(s.MS._passes())), [[0.05, 3]]); // SQ1.play starts 0.05 s ahead; the fake ends at 3
    for (const t of [1.1, 4.1, 7.1]) { s.clock.t = t; s.intervals[0](); }
    assert.deepStrictEqual(JSON.parse(JSON.stringify(s.MS._passes())), [[6, 9], [9, 12]]);
    s.MS.stop();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(s.MS._passes())), []);
  });

  atest('Loop can\'t make a tune under a second loop: the button is off and no second pass is scheduled', async () => {
    const s = sandbox();
    const song = s.SQ1.decodeText(s.MS.detect(TUNES.find((v) => v.name === 'loop flag').text));
    song.bpm = 400;
    song.parts.forEach((p) => { p.notes = p.notes.filter((n) => n.s < 8); });
    const key = s.SQ1.encodeText(song);
    assert.ok(s.SQ1.passSeconds(s.SQ1.decodeText(key)) < 1);
    const h = s.MS.html(key);
    assert.ok(/class="sq1-btn sq1-loop"[^>]* disabled title="Too short to loop/.test(h), h);
    s.MS.setLoop(key, true); // as if clicked anyway
    await s.MS.toggle(key);
    s.clock.t = 1.5;
    s.intervals[0]();
    assert.strictEqual(s.calls.play.length, 1, 'looped');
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

  atest('Loop schedules the next pass 2 s ahead, so the player can render its opening (meshseq 0.8.1)', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    s.MS.html(key);
    s.MS.setLoop(key, true);
    await s.MS.toggle(key);
    const tick = s.intervals[0];
    s.clock.t = 0.9; // the first pass ends at 3
    tick();
    assert.strictEqual(s.calls.play.length, 1, 'scheduled more than 2 s ahead');
    s.clock.t = 1.1;
    tick();
    assert.deepStrictEqual(s.calls.play.map((p) => p.when), [undefined, 3], 'not scheduled 2 s ahead');
    tick();
    assert.strictEqual(s.calls.play.length, 2, 'scheduled the same pass twice');
  });

  atest('playOnce plays a tune once, even with Loop on, and resolves "ended" at its end', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    s.MS.html(key);
    s.MS.setLoop(key, true);
    let result = null;
    const p = s.MS.playOnce(key).then((r) => { result = r; });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(s.MS.playingKey(), key, 'not playing');
    const tick = s.intervals[0];
    s.clock.t = 2.5;
    tick();
    assert.strictEqual(s.calls.play.length, 1, 'looped a playOnce tune');
    s.clock.t = 3.1;
    tick();
    await p;
    assert.strictEqual(result, 'ended');
    assert.strictEqual(s.MS.playingKey(), null);
  });

  atest('playOnce resolves "stopped" on Stop, on another tune, and on navigation', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    const other = s.MS.detect(TUNES.find((v) => v.name === 'loop flag').text);
    const settle = () => new Promise((r) => setImmediate(r));
    let p = s.MS.playOnce(key);
    await settle();
    s.MS.stop();
    assert.strictEqual(await p, 'stopped');
    p = s.MS.playOnce(key);
    await settle();
    await s.MS.toggle(other);
    assert.strictEqual(await p, 'stopped');
    p = s.MS.playOnce(key);
    await settle();
    s.fire('hashchange');
    assert.strictEqual(await p, 'stopped');
  });

  atest('playOnce of a tune that does not decode resolves false and plays nothing', async () => {
    const s = sandbox();
    assert.strictEqual(await s.MS.playOnce('sq1:helloworld'), false);
    assert.strictEqual(s.calls.play.length, 0);
  });

  atest('unlock makes and resumes the AudioContext (from a click, for autoplay later)', async () => {
    let made = 0;
    let resumed = 0;
    class AC {
      constructor() { made++; this.state = 'suspended'; }
      resume() { resumed++; this.state = 'running'; return Promise.resolve(); }
    }
    const s = sandbox({ AudioContext: AC });
    assert.strictEqual(await s.MS.unlock(), true);
    assert.strictEqual(await s.MS.unlock(), true);
    assert.strictEqual(made, 1, 'one AudioContext');
    assert.strictEqual(resumed, 1, 'resumed only while suspended');
    const none = sandbox({ AudioContext: undefined });
    assert.strictEqual(await none.MS.unlock(), false);
  });

  atest('onPlayingChange: the key when a tune starts, null when it ends, is stopped, replaced or left', async () => {
    const s = sandbox();
    const key = s.MS.detect(RINGTONE);
    const other = s.MS.detect(TUNES.find((v) => v.name === 'loop flag').text);
    const seen = [];
    const off = s.MS.onPlayingChange((k) => seen.push(k));
    await s.MS.toggle(key);
    s.clock.t = 3.1;
    s.intervals.forEach((f) => f && f()); // the pass ends
    await s.MS.toggle(key);
    s.MS.stop();
    await s.MS.toggle(key);
    await s.MS.toggle(other); // replaces it
    s.fire('hashchange');
    assert.deepStrictEqual(seen, [key, null, key, null, key, null, other, null]);
    off();
    await s.MS.toggle(key);
    assert.strictEqual(seen.length, 8, 'called after unsubscribing');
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

  atest('perf: findTunes over 10,000 ordinary and 1,000 mixed messages', async () => {
    const { MS } = sandbox();
    const msgs = [];
    for (let i = 0; i < 10000; i++) msgs.push('Message number ' + i + ' about the weather and the mesh, nothing to play here at all');
    const plain = TUNES.filter((v) => !/\s/.test(v.text)); // a tune with spaces in it is only whole as a whole message
    for (let i = 0; i < 1000; i++) msgs.push('listen to this one: ' + plain[i % plain.length].text + ' enjoy');
    const t0 = process.hrtime.bigint();
    let n = 0;
    for (const m of msgs) n += MS.findTunes(m).length;
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log('     findTunes: ' + msgs.length + ' messages in ' + ms.toFixed(1) + ' ms');
    assert.ok(n >= 1000, 'found ' + n);
    assert.ok(ms < 100, ms + ' ms (target 100)');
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
