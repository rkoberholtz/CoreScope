/**
 * Live page media window (public/live-media.js), in a vm sandbox with a
 * minimal DOM (CI's unit step has no node_modules), with the real
 * meshseq.js and the real reference decoder; the sound is stubbed (SQ1.play
 * returns an end 3 s after its start, and a fake clock moves time). MCOimg
 * is a stand-in for public/mco-image.js (upstream PR #2557), which this
 * branch doesn't carry: the window uses it only through detect,
 * placeholderHtml and hydrate.
 *
 *   - which packets are media, and the card markup (escaped)
 *   - off by default; one card per packet (its observations share a hash),
 *     the same tune sent again is a new card and plays again
 *   - tunes queue and play one after another, each once
 *   - Sound off stops and clears; a tune the viewer plays by hand plays out
 *   - a restored setting shows the panel but waits for a click for sound
 *   - caps: 20 cards, 50 waiting tunes (oldest dropped)
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const MESHSEQ = read('public/meshseq.js');
// The vendored player's folder is named after its meshseq commit: follow meshseq.js.
const PLAYER = read('public/' + /var VENDOR_DIR = '([^']+)'/.exec(MESHSEQ)[1] + 'sq1-player.js');
const SRC = read('public/live-media.js');
const VECTORS = JSON.parse(read('test-fixtures/meshseq/test-vectors.json')).vectors;
const tune = (name) => VECTORS.find((v) => v.name === name).text;
const RINGTONE = tune('demo: ringtone');
const LOOPED = tune('loop flag');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push({ name, fn }); }

// ── a minimal DOM: what live-media.js and meshseq.js touch (no jsdom: CI's
// unit step runs without node_modules) ──────────────────────────────────────
class ClassList {
  constructor(el) { this.el = el; }
  get list() { return this.el.className.split(/\s+/).filter(Boolean); }
  contains(c) { return this.list.includes(c); }
  add(c) { if (!this.contains(c)) this.el.className = this.list.concat(c).join(' '); }
  remove(c) { this.el.className = this.list.filter((x) => x !== c).join(' '); }
  toggle(c, on) { if (on === undefined) on = !this.contains(c); if (on) this.add(c); else this.remove(c); return on; }
}
class El {
  constructor(tag, className, html) {
    this.tagName = String(tag).toUpperCase();
    this.className = className || '';
    this.html = html || null;      // markup inserted as a string: read, not parsed
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.listeners = {};
    this.classList = new ClassList(this);
    const props = {};
    this.style = { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: (k) => props[k] || '' };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  click() { (this.listeners.click || []).forEach((fn) => fn({ target: this })); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    c.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    return c;
  }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  set innerHTML(h) { this.children = []; this._inner = h; if (h) this.appendChild(fromHtml(h)); }
  get innerHTML() { return this._inner || ''; }
  insertAdjacentHTML(where, h) { assert.strictEqual(where, 'afterbegin'); this.insertBefore(fromHtml(h), this.children[0]); }
  get textContent() { return this.html ? this.html.replace(/<[^>]*>/g, '') : ''; }
  set textContent(t) { this.html = String(t); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const cls = sel.replace(/^\./, '');
    const out = [];
    const walk = (el) => {
      for (const c of el.children) {
        if (c.classList.contains(cls)) out.push(c);
        if (c.html) out.push(...htmlMatches(c.html, cls));
        walk(c);
      }
    };
    if (this.html) out.push(...htmlMatches(this.html, cls));
    walk(this);
    return out;
  }
}
// The outer element of a markup string; its class read from the first tag.
function fromHtml(h) {
  const m = /^<(\w+)[^>]*?class="([^"]*)"/.exec(h);
  return new El(m ? m[1] : 'div', m ? m[2] : '', h);
}
// Elements with class `cls` inside markup: their own markup, up to the next '<'.
function htmlMatches(h, cls) {
  const out = [];
  const re = new RegExp('<(\\w+)[^>]*class="([^"]*)"[^>]*>', 'g');
  let m;
  while ((m = re.exec(h))) {
    if (m.index === 0) continue; // the element itself
    if (m[2].split(/\s+/).includes(cls)) out.push(new El(m[1], m[2], h.slice(re.lastIndex).split('<')[0]));
  }
  return out;
}

function panelDom() {
  const panel = new El('div', 'live-overlay live-media hidden');
  const header = panel.appendChild(new El('div', 'panel-header'));
  header.appendChild(new El('button', 'panel-corner-btn'));
  header.appendChild(new El('button', 'feed-hide-btn'));
  panel.appendChild(new El('div', 'panel-content'));
  const toggle = new El('input');
  toggle.checked = false;
  return { panel, toggle };
}

function page(opts) {
  opts = opts || {};
  const { panel, toggle } = panelDom();
  const clock = { t: 0 };
  const intervals = [];
  const timeouts = [];
  const calls = { play: [], stop: 0, unlock: 0, hydrate: [], duck: [] };
  const store = {};
  const doc = {
    createElement: (t) => new El(t),
    querySelectorAll: () => [], // meshseq's paint(): no players to repaint in this DOM
    addEventListener() {},
    head: new El('head'),
  };
  const w = {
    console, Map, Set, Promise, Math, Number, String, Array, Object, JSON, Error, Uint8Array, isFinite, Date,
    TextDecoder, TextEncoder,
    document: doc,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    setInterval: (fn) => { intervals.push(fn); return intervals.length; },
    clearInterval: (id) => { intervals[id - 1] = null; },
    setTimeout: (fn) => { timeouts.push(fn); return timeouts.length; },
    clearTimeout: (id) => { timeouts[id - 1] = null; },
    addEventListener() {},
    removeEventListener() {},
    AudioContext: opts.noAudio ? undefined : class {
      constructor() { this.state = opts.suspended ? 'suspended' : 'running'; }
      get currentTime() { return clock.t; }
      resume() { calls.unlock++; this.state = 'running'; return Promise.resolve(); }
    },
  };
  w.window = w;
  w.globalThis = w;
  if (opts.stored) w.localStorage.setItem('live-media', 'true');
  vm.createContext(w);
  vm.runInContext(PLAYER, w);
  w.SQ1.output = () => ({});
  w.SQ1.fit = () => Promise.resolve();
  w.SQ1.play = (ac, song, out, when) => { calls.play.push(when); return (when || clock.t) + 3; };
  w.SQ1.stop = () => { calls.stop++; };
  vm.runInContext(MESHSEQ, w);
  if (!opts.noMco) {
    w.CSMcoImage = {
      detect: (t) => (/^im3?:[A-Za-z0-9]+$/.test(String(t).trim()) ? { format: 'im' } : null),
      placeholderHtml: (t, e) => '<span class="mco-image" data-mco-state="pending">' + e(t) + '</span>',
      hydrate: (el) => { calls.hydrate.push(el); return Promise.resolve(1); },
    };
  }
  if (opts.audio) {
    let ducked = false;
    w.MeshAudio = { setDucked: (on) => { calls.duck.push(on); ducked = on; }, isDucked: () => ducked };
  }
  vm.runInContext(SRC, w);
  const LM = w.LiveMedia;
  LM.mount(panel, { toggle });
  // Run the meshseq pass timer, as its setInterval would.
  const tick = () => intervals.forEach((f) => f && f());
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  const list = panel.querySelector('.panel-content');
  const cards = () => list.children.filter((c) => c.classList.contains('live-media-card'));
  const runTimeouts = () => timeouts.forEach((f, i) => { if (f) { timeouts[i] = null; f(); } });
  const ducked = () => !!(w.MeshAudio && w.MeshAudio.isDucked());
  return { w, LM, MS: w.MeshSeq, doc, panel, toggle, clock, calls, tick, settle, cards, timeouts, runTimeouts, ducked };
}

let n = 0;
function pkt(text, opts) {
  opts = opts || {};
  return {
    hash: opts.hash || ('h' + (++n)),
    timestamp: '2026-12-07T21:30:05Z',
    decoded: { header: { payloadTypeName: opts.type || 'GRP_TXT' },
      payload: { text: (opts.sender ? opts.sender + ': ' : '') + text, sender: opts.sender, channel: opts.channel === undefined ? '#test' : opts.channel,
        decryptionStatus: 'decrypted' } },
  };
}

// Play the current tune to its end (a pass is 3 s).
async function finishTune(s) {
  s.clock.t += 3.5;
  s.tick();
  await s.settle();
}

console.log('\n=== Live media window ===');

test('mediaOf: tunes and pictures, the sender prefix taken off; anything else is null', () => {
  const s = page();
  const m = s.LM._mediaOf(pkt('listen: ' + RINGTONE, { sender: 'Eve', hash: 'abc' }), s.MS, s.w.CSMcoImage);
  assert.deepStrictEqual([m.hash, m.sender, m.channel, m.body, m.image], ['abc', 'Eve', '#test', 'listen: ' + RINGTONE, false]);
  assert.deepStrictEqual(Array.from(m.tunes), [s.MS.detect(RINGTONE)]);
  const img = s.LM._mediaOf(pkt('im:abc123', { sender: 'Zed', type: 'GRP_DATA' }), s.MS, s.w.CSMcoImage);
  assert.ok(img.image && img.tunes.length === 0, JSON.stringify(img));
  for (const p of [pkt('hello there', { sender: 'Eve' }), { decoded: { payload: { name: 'Repeater' } } },
    { decoded: {} }, null, pkt('sq1:', { sender: 'Eve' })]) {
    assert.strictEqual(s.LM._mediaOf(p, s.MS, s.w.CSMcoImage), null, JSON.stringify(p));
  }
  assert.strictEqual(s.LM._mediaOf(pkt('im:abc123'), s.MS, null), null, 'a picture without mco-image.js');
});

test('card markup escapes the sender, the channel and the text around a tune', () => {
  const s = page();
  const m = s.LM._mediaOf(pkt('<b>hi</b> ' + RINGTONE, { sender: 'Eve<img src=x>', channel: '#a"b' }), s.MS, null);
  const h = s.LM._cardHtml(m, s.MS, null);
  assert.ok(!/<img|<b>/.test(h), h);
  assert.ok(h.includes('Eve&lt;img src=x&gt;') && h.includes('#a&quot;b') && h.includes('&lt;b&gt;hi&lt;/b&gt;'), h);
  assert.ok(h.includes('class="sq1-player"'), 'no player: ' + h);
});

test('off by default: no panel, no cards, nothing plays', async () => {
  const s = page();
  assert.ok(s.panel.classList.contains('hidden') && !s.toggle.checked);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  assert.strictEqual(s.cards().length, 0);
  assert.strictEqual(s.calls.play.length, 0);
});

test('on: a tune gets a card and plays by itself; its other observations add nothing', async () => {
  const s = page();
  assert.strictEqual(await s.LM.setEnabled(true), true);
  assert.ok(!s.panel.classList.contains('hidden') && s.toggle.checked);
  assert.strictEqual(s.w.localStorage.getItem('live-media'), 'true');
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve', hash: 'same' }));
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve', hash: 'same' })); // another observer heard it
  await s.settle();
  assert.strictEqual(s.cards().length, 1);
  assert.strictEqual(s.calls.play.length, 1, 'did not play once');
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(RINGTONE));
  assert.ok(s.cards()[0].html.includes('data-sq1="' + s.MS.detect(RINGTONE).replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"'), 'card has no player for it');
  assert.ok(/class="sq1-roll"><canvas/.test(s.cards()[0].html) && s.cards()[0].html.includes('sawtooth lead'), 'card has no notes strip');
});

test('tunes queue and play one after another, each once, and every send plays', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(LOOPED, { sender: 'Heidi' })); // has the loop flag: still once
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' })); // sent again: a new packet
  await s.settle();
  assert.strictEqual(s.cards().length, 3);
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(LOOPED), 'first in, first played');
  assert.strictEqual(s.LM._state().queue.length, 2);
  s.clock.t = 2.5; // within LOOP_AHEAD of the end: a looping tune would schedule again
  s.tick();
  assert.strictEqual(s.calls.play.length, 1, 'looped');
  await finishTune(s);
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(RINGTONE), 'second did not start');
  await finishTune(s);
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(RINGTONE), 'the resend did not play');
  assert.strictEqual(s.calls.play.length, 3);
  await finishTune(s);
  assert.strictEqual(s.MS.playingKey(), null);
  assert.strictEqual(s.LM._state().playing, null);
});

test('the same tune in two cards: each card is its own player, and the queue plays in the card it came from', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve', hash: 'pa' }));
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve', hash: 'pb' }));
  await s.settle();
  const slots = s.cards().map((c) => (c.html.match(/data-sq1-slot="([^"]*)"/) || [])[1]);
  assert.deepStrictEqual(slots, ['pb#0', 'pa#0'], 'cards newest first, a slot per message');
  const playingIn = (hash) => /sq1-playing/.test(s.MS.html(RINGTONE, null, hash));
  assert.ok(playingIn('pa') && !playingIn('pb'), 'first card: ' + playingIn('pa') + ', second: ' + playingIn('pb'));
  await finishTune(s);
  assert.ok(playingIn('pb') && !playingIn('pa'), 'after the first: ' + playingIn('pa') + ' / ' + playingIn('pb'));
});

test('two tunes in one message both play, in order', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(RINGTONE + ' then ' + LOOPED, { sender: 'Eve' }));
  await s.settle();
  assert.strictEqual(s.cards().length, 1);
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(RINGTONE));
  await finishTune(s);
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(LOOPED));
});

test('Sound off stops the tune and drops the waiting ones; cards still come; Sound on plays new ones', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  s.LM.onPacket(pkt(LOOPED, { sender: 'Heidi' }));
  await s.settle();
  const btn = s.panel.querySelector('.live-media-sound');
  assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
  btn.click();
  await s.settle();
  assert.strictEqual(btn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(s.MS.playingKey(), null, 'still playing');
  assert.strictEqual(s.LM._state().queue.length, 0);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  assert.strictEqual(s.cards().length, 3);
  assert.strictEqual(s.calls.play.length, 1, 'played with sound off');
  btn.click();
  await s.settle();
  s.LM.onPacket(pkt(LOOPED, { sender: 'Heidi' }));
  await s.settle();
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(LOOPED));
});

test('a tune the viewer plays by hand plays out before the queue goes on', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  await s.MS.toggle(s.MS.detect(LOOPED)); // the viewer clicks Play on another card
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(LOOPED), 'the queue cut off the viewer\'s tune');
  s.timeouts.forEach((f, i) => { if (f) { s.timeouts[i] = null; f(); } }); // the retry: still busy
  await s.settle();
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(LOOPED));
  s.MS.stop();
  s.timeouts.forEach((f, i) => { if (f) { s.timeouts[i] = null; f(); } });
  await s.settle();
  assert.strictEqual(s.MS.playingKey(), s.MS.detect(RINGTONE), 'the queue did not go on');
});

test('a stored setting shows the panel; sound waits for a click on Sound', async () => {
  const s = page({ stored: true, suspended: true });
  assert.ok(!s.panel.classList.contains('hidden') && s.toggle.checked && s.LM.isEnabled());
  const btn = s.panel.querySelector('.live-media-sound');
  assert.strictEqual(btn.getAttribute('aria-pressed'), 'false');
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  assert.strictEqual(s.cards().length, 1);
  assert.strictEqual(s.calls.play.length, 0, 'played without a click');
  btn.click();
  await s.settle();
  assert.strictEqual(s.calls.unlock, 1, 'Sound did not resume the AudioContext');
  assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
});

test('without Web Audio the window still shows cards, and Sound stays off', async () => {
  const s = page({ noAudio: true });
  assert.strictEqual(await s.LM.setEnabled(true), false);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  assert.strictEqual(s.cards().length, 1);
  assert.strictEqual(s.panel.querySelector('.live-media-sound').getAttribute('aria-pressed'), 'false');
});

test('close: off, stored off, toggle unchecked, panel hidden, tune stopped', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  s.panel.querySelector('.feed-hide-btn').click();
  await s.settle();
  assert.ok(s.panel.classList.contains('hidden') && !s.toggle.checked && !s.LM.isEnabled());
  assert.strictEqual(s.w.localStorage.getItem('live-media'), 'false');
  assert.strictEqual(s.MS.playingKey(), null);
});

test('unmount (leaving Live) stops and forgets, and keeps the stored setting', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  s.LM.onPacket(pkt(LOOPED, { sender: 'Heidi' }));
  await s.settle();
  s.LM.unmount();
  await s.settle();
  assert.strictEqual(s.MS.playingKey(), null);
  assert.deepStrictEqual(Array.from(s.LM._state().queue), []);
  assert.strictEqual(s.w.localStorage.getItem('live-media'), 'true');
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  await s.settle();
  assert.strictEqual(s.calls.play.length, 1, 'played after unmount');
});

test('packet sounds fade out while tunes play, stay out between queued tunes, come back 1.5 s after the last', async () => {
  const s = page({ audio: true });
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
  s.LM.onPacket(pkt(LOOPED, { sender: 'Heidi' }));
  await s.settle();
  assert.ok(s.ducked(), 'not ducked while a tune plays');
  await finishTune(s); // the second tune starts within the release window
  assert.ok(s.ducked() && !s.calls.duck.includes(false), 'came back up between queued tunes: ' + s.calls.duck);
  await finishTune(s);
  assert.ok(s.ducked(), 'came back up at once, not after 1.5 s');
  s.runTimeouts();
  assert.ok(!s.ducked(), 'still ducked after the release');
});

test('a tune played by hand on a card also quiets the packet sounds', async () => {
  const s = page({ audio: true });
  await s.LM.setEnabled(true);
  await s.MS.toggle(s.MS.detect(RINGTONE));
  assert.ok(s.ducked());
});

test('Sound off, close and leaving Live bring packet sounds back at once', async () => {
  for (const how of ['sound', 'close', 'unmount']) {
    const s = page({ audio: true });
    await s.LM.setEnabled(true);
    s.LM.onPacket(pkt(RINGTONE, { sender: 'Eve' }));
    await s.settle();
    assert.ok(s.ducked(), how + ': not ducked');
    if (how === 'sound') s.panel.querySelector('.live-media-sound').click();
    else if (how === 'close') s.panel.querySelector('.feed-hide-btn').click();
    else s.LM.unmount();
    await s.settle();
    assert.ok(!s.ducked(), how + ': still ducked');
  }
});

test('after unmount, tunes no longer touch the packet sounds', async () => {
  const s = page({ audio: true });
  s.LM.unmount();
  await s.MS.toggle(s.MS.detect(RINGTONE));
  assert.ok(!s.ducked(), 'a listener outlived the page');
});

test('a picture gets a card, drawn by mco-image.js', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  s.LM.onPacket(pkt('im:abc123', { sender: 'Zed', type: 'GRP_DATA' }));
  await s.settle();
  assert.strictEqual(s.cards().length, 1);
  assert.strictEqual(s.calls.hydrate.length, 1);
  assert.strictEqual(s.calls.hydrate[0], s.cards()[0]);
  assert.ok(s.cards()[0].querySelector('.mco-image'), 'no placeholder');
  assert.strictEqual(s.calls.play.length, 0);
});

test('caps: 20 cards, newest first; 50 waiting tunes, the oldest waiting dropped', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  for (let i = 0; i < 60; i++) s.LM.onPacket(pkt(RINGTONE, { sender: 'S' + i }));
  await s.settle();
  assert.strictEqual(s.cards().length, s.LM.MAX_CARDS);
  assert.strictEqual(s.cards()[0].querySelector('.live-media-sender').textContent, 'S59');
  const st = s.LM._state();
  assert.strictEqual(st.queue.length, s.LM.MAX_QUEUE, 'queue not capped');
});

test('the panel follows the Live header\'s bottom, and stops when unmounted', () => {
  const s = page();
  const header = new El('div');
  let h = 27;
  Object.defineProperty(header, 'offsetTop', { get: () => 64 });
  Object.defineProperty(header, 'offsetHeight', { get: () => h });
  const observers = [];
  s.w.ResizeObserver = class { constructor(fn) { this.fn = fn; this.on = true; observers.push(this); } observe() {} disconnect() { this.on = false; } };
  s.LM.mount(s.panel, { toggle: s.toggle, header });
  assert.strictEqual(s.panel.style.getPropertyValue('--live-header-bottom'), '91px');
  h = 77; // the toggles unfolded
  observers[0].fn();
  assert.strictEqual(s.panel.style.getPropertyValue('--live-header-bottom'), '141px');
  s.LM.unmount();
  assert.strictEqual(observers[0].on, false, 'still observing after unmount');
});

test('dedupe remembers at most SEEN_MAX hashes', () => {
  const s = page();
  const seen = s.LM._seenSet(3);
  ['a', 'b', 'c', 'd'].forEach((h) => assert.ok(seen.add(h)));
  assert.strictEqual(seen.size(), 3);
  assert.ok(seen.add('a'), 'the oldest was not forgotten');
  assert.ok(!seen.add('d'));
});

test('perf: 20,000 ordinary packets through onPacket while on', async () => {
  const s = page();
  await s.LM.setEnabled(true);
  const pkts = [];
  for (let i = 0; i < 20000; i++) pkts.push(i % 2 ? pkt('hello number ' + i, { sender: 'Eve' }) : { hash: 'x' + i, decoded: { payload: { name: 'R' + i } } });
  const t0 = process.hrtime.bigint();
  for (const p of pkts) s.LM.onPacket(p);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log('    20,000 packets: ' + ms.toFixed(1) + ' ms');
  assert.ok(ms < 200 * (process.env.CI ? 4 : 1), ms + ' ms');
  assert.strictEqual(s.cards().length, 0);
});

(async () => {
  for (const t of queue) {
    try { await t.fn(); passed++; console.log('  ✅ ' + t.name); }
    catch (e) { failed++; console.log('  ❌ ' + t.name + ': ' + e.message); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
