/* meshseq.js: play meshseq `sq1:` tunes inside channel messages.
 *
 * meshseq (https://github.com/gurton-thego/meshseq, by gurton-thego) packs a
 * short piece of music into one MeshCore text message: `sq1:` + basE91. This
 * module turns such a message into a small player (Play/Stop, Loop, length,
 * tempo, voices). The text is hidden behind a Text button, with Copy, so it
 * can be sent again. Used by Channels (and its list preview, '[Tune]') and the
 * Packets detail pane.
 *
 * - Detection is one linear string check, so ordinary messages cost nothing:
 *   the whole message must be `sq1:` + basE91, after the same cleanup the
 *   reference player applies (curly quotes, "…", whitespace and invisible
 *   characters), at most MAX_LEN characters.
 * - The reference player (vendored, ~58 KB) loads only when such a message is
 *   on screen. A message that doesn't decode keeps its text, with no controls.
 * - Sound only on a click. One tune at a time: starting one stops another, and
 *   any navigation (hashchange) stops it. Channels redraws its whole list on
 *   each new message, so the state lives here, the markup is re-derived from
 *   it, and clicks reach it through one delegated listener.
 * - Decoded tunes are cached, at most CACHE_MAX (failures too).
 */
(function (root) {
  'use strict';

  var PREFIX = 'sq1:';
  var MAX_LEN = 512;
  var CACHE_MAX = 64;
  var VENDOR_DIR = 'vendor/meshseq-d87f75d7/';
  var PLAYER_FILE = 'sq1-player.js';
  // Phosphor icons (no emoji: tests/unit/test-issue-1648-m6-final-sweep.js).
  function icon(name) {
    return '<svg class="ph-icon" aria-hidden="true"><use href="/icons/phosphor-sprite.svg#' + name + '"/></svg>';
  }
  var ICON_PLAY = icon('ph-play');
  var ICON_STOP = icon('ph-square-fill');
  var ICON_TUNE = icon('ph-music-note');
  var B91_BODY = /^[A-Za-z0-9!#$%&()*+,.\/:;<=>?@\[\]^_`{|}~"]+$/;

  // The reference player's cleanText (sq1-player.js), so both accept the same text.
  function cleanText(t) {
    return String(t).replace(/[“”„‟″ʺ]/g, '"').replace(/…/g, '...')
      .replace(/[\s​-‍⁠﻿]+/g, '');
  }

  /** The cleaned `sq1:` text when the whole message is one tune, else null. */
  function detect(text) {
    if (typeof text !== 'string' || text.length > MAX_LEN * 2) return null;
    var t = text.trim();
    if (t.slice(0, PREFIX.length) !== PREFIX) return null;
    var c = cleanText(t);
    if (c.length <= PREFIX.length || c.length > MAX_LEN) return null;
    return B91_BODY.test(c.slice(PREFIX.length)) ? c : null;
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ── decode cache (LRU) ────────────────────────────────────────────────────
  // key -> { song, info } or { error }
  var cache = new Map();
  var loopPref = new Map(); // key -> boolean, the viewer's Loop choice
  var textOpen = new Set(); // keys whose text the viewer opened (Text); cleared on navigation

  function remember(key, value) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    while (cache.size > CACHE_MAX) {
      var oldest = cache.keys().next().value;
      cache.delete(oldest);
      loopPref.delete(oldest);
      textOpen.delete(oldest);
    }
    return value;
  }

  /** What the player shows: length, tempo, voices, drums, whether it loops. */
  function infoOf(SQ1, song) {
    var steps = SQ1.songLength(song);
    var spq = Number(song.spq) || 4;
    var bpm = Number(song.bpm) || 120;
    var voices = (song.parts || []).filter(function (p) { return p.notes && p.notes.length; }).length;
    // Any hit in the running order: the main pattern can be empty while the
    // arrangement's other patterns play.
    var drums = !!song.drums && SQ1.drumEvents(song, steps).length > 0;
    return { seconds: steps / spq * 60 / bpm, bpm: bpm, voices: voices, drums: drums, loop: !!song.loop };
  }

  /** Cached decode; null while the player isn't loaded. */
  function decoded(key) {
    if (cache.has(key)) return remember(key, cache.get(key));
    var SQ1 = root.SQ1;
    if (!SQ1) return null;
    try {
      var song = SQ1.decodeText(key);
      return remember(key, { song: song, info: infoOf(SQ1, song) });
    } catch (e) {
      return remember(key, { error: String(e && e.message || e) });
    }
  }

  function formatLength(sec) {
    if (!isFinite(sec) || sec < 0) return '';
    var s = Math.round(sec);
    if (s >= 3600) return Math.floor(s / 3600) + ':' + pad2(Math.floor(s / 60) % 60) + ':' + pad2(s % 60);
    return Math.floor(s / 60) + ':' + pad2(s % 60);
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function infoText(info) {
    var parts = [formatLength(info.seconds), info.bpm + ' bpm',
      info.voices + (info.voices === 1 ? ' voice' : ' voices')];
    if (info.drums) parts.push('drums');
    return parts.join(' · ');
  }

  function loopOn(key) {
    if (loopPref.has(key)) return loopPref.get(key);
    var d = cache.get(key);
    return !!(d && d.info && d.info.loop);
  }

  // ── markup ────────────────────────────────────────────────────────────────

  /**
   * The player for a message body, or null when it isn't one tune (or is one
   * that doesn't decode): the caller then shows the text as usual.
   */
  function html(text) {
    var key = detect(text);
    if (!key) return null;
    var d = decoded(key);
    if (d && d.error) return null;
    if (!d) load();
    var playing = !!(active && active.key === key);
    var loop = loopOn(key);
    var open = textOpen.has(key);
    return '<div class="sq1-player' + (playing ? ' sq1-playing' : '') + (d ? '' : ' sq1-loading') + '" data-sq1="' + esc(key) + '">' +
      '<div class="sq1-row">' +
        '<button type="button" class="sq1-btn sq1-toggle" data-sq1-action="toggle" aria-pressed="' + playing + '"' +
          (d ? '' : ' disabled') + ' aria-label="' + (playing ? 'Stop tune' : 'Play tune') + '">' + (playing ? ICON_STOP : ICON_PLAY) + '</button>' +
        '<span class="sq1-title">' + ICON_TUNE + ' Tune</span>' +
        '<span class="sq1-info">' + (d ? esc(infoText(d.info)) : 'loading…') + '</span>' +
        '<button type="button" class="sq1-btn sq1-loop" data-sq1-action="loop" aria-pressed="' + loop + '"' +
          (d ? '' : ' disabled') + ' title="Play it again when it ends">Loop</button>' +
        '<button type="button" class="sq1-btn sq1-text-btn" data-sq1-action="text" aria-expanded="' + open + '"' +
          ' title="Show the sq1: text, to copy and send it again">Text</button>' +
      '</div>' +
      '<div class="sq1-text"' + (open ? '' : ' hidden') + '>' +
        '<code class="sq1-code">' + esc(key) + '</code>' +
        '<button type="button" class="sq1-btn sq1-copy" data-sq1-action="copy">Copy</button>' +
      '</div>' +
      '</div>';
  }

  /** The channel list's preview of a message: '[Tune]' for one tune, else the text. */
  function previewText(text) {
    return detect(text) ? '[Tune]' : text;
  }

  /**
   * For the Packets detail pane: a decoded channel message ({text, sender})
   * that is one tune, as "Sender:" and its player; null otherwise. The text
   * of a channel message is "Sender: body".
   */
  function detailHtml(decoded) {
    if (!decoded || typeof decoded.text !== 'string') return null;
    var text = decoded.text;
    var sender = decoded.sender ? String(decoded.sender) : '';
    var body = sender && text.indexOf(sender + ': ') === 0 ? text.slice(sender.length + 2) : text;
    var player = html(body);
    if (!player) return null;
    return (body !== text ? esc(sender) + ':' : '') + player;
  }

  /** Draws a rendered detail pane's message box as the tune's player, when it is one. */
  function drawDetail(panel, decoded) {
    var h = detailHtml(decoded);
    var box = h && panel && panel.querySelector ? panel.querySelector('.detail-message > div') : null;
    if (box) box.innerHTML = h;
  }

  // Bring every player on the page in line with the state (after a load, a
  // play or stop): fill in the details, or turn one that didn't decode back
  // into plain text.
  function paint() {
    var doc = root.document;
    if (!doc || !doc.querySelectorAll) return;
    var els = doc.querySelectorAll('.sq1-player[data-sq1]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var key = el.getAttribute('data-sq1');
      var d = decoded(key);
      if (d && d.error) {
        var code = doc.createElement('span');
        code.textContent = key;
        el.replaceWith(code);
        continue;
      }
      var playing = !!(active && active.key === key);
      el.classList.toggle('sq1-playing', playing);
      el.classList.toggle('sq1-loading', !d);
      var btn = el.querySelector('.sq1-toggle');
      var loopBtn = el.querySelector('.sq1-loop');
      var info = el.querySelector('.sq1-info');
      if (btn) {
        btn.disabled = !d;
        btn.innerHTML = playing ? ICON_STOP : ICON_PLAY; // constant markup only
        btn.setAttribute('aria-pressed', String(playing));
        btn.setAttribute('aria-label', playing ? 'Stop tune' : 'Play tune');
      }
      if (loopBtn) {
        loopBtn.disabled = !d;
        loopBtn.setAttribute('aria-pressed', String(loopOn(key)));
      }
      if (info && d) info.textContent = infoText(d.info);
      var open = textOpen.has(key);
      var textBtn = el.querySelector('.sq1-text-btn');
      var textBox = el.querySelector('.sq1-text');
      if (textBtn) textBtn.setAttribute('aria-expanded', String(open));
      if (textBox) textBox.hidden = !open;
    }
  }

  // ── loading the reference player ─────────────────────────────────────────
  var loading = null;
  function load() {
    if (root.SQ1) return Promise.resolve(root.SQ1);
    if (loading) return loading;
    var doc = root.document;
    if (!doc || !doc.createElement) return Promise.resolve(null);
    loading = new Promise(function (resolve, reject) {
      var s = doc.createElement('script');
      s.src = VENDOR_DIR + PLAYER_FILE;
      s.async = true;
      s.onload = function () { resolve(root.SQ1 || null); };
      s.onerror = function () { reject(new Error('Failed to load ' + s.src)); };
      doc.head.appendChild(s);
    }).then(function (SQ1) {
      paint();
      return SQ1;
    }).catch(function (err) {
      console.warn('[meshseq] player unavailable:', err.message);
      loading = null; // try again on the next tune drawn
      return null;
    });
    return loading;
  }

  // ── playback ──────────────────────────────────────────────────────────────
  var ctx = null;    // one AudioContext, made on the first click
  var active = null; // { key, out, timer }

  function audioContext() {
    if (ctx) return ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: 'playback' }); } catch (_) { ctx = new AC(); }
    return ctx;
  }

  function stop() {
    if (!active) return;
    var a = active;
    active = null;
    if (a.timer) clearInterval(a.timer);
    try { root.SQ1.stop(a.out); } catch (_) {}
    paint();
  }

  // Start key from its first note; called from a click (the AudioContext must
  // be made or resumed inside one). Resolves when the first pass is scheduled.
  function play(key) {
    var d = decoded(key);
    var SQ1 = root.SQ1;
    if (!d || d.error || !SQ1) return Promise.resolve(false);
    stop();
    var ac = audioContext();
    if (!ac) return Promise.resolve(false);
    var resumed = ac.state === 'suspended' && ac.resume ? ac.resume() : Promise.resolve();
    var out = SQ1.output(ac);
    var mine = { key: key, out: out, timer: null };
    active = mine;
    paint();
    return Promise.resolve(resumed).then(function () {
      return Promise.resolve(SQ1.fit(out, d.song)).catch(function () {});
    }).then(function () {
      if (active !== mine) return false; // stopped, or another tune started meanwhile
      var end = SQ1.play(ac, d.song, out);
      mine.timer = setInterval(function () {
        if (active !== mine) return;
        if (ac.currentTime > end - 0.5 && loopOn(key)) end = SQ1.play(ac, d.song, out, end);
        else if (ac.currentTime >= end) stop();
      }, 100);
      return true;
    });
  }

  function toggle(key) {
    if (active && active.key === key) { stop(); return Promise.resolve(false); }
    return play(key);
  }

  function setLoop(key, on) {
    loopPref.set(key, !!on);
    paint();
  }

  function setText(key, open) {
    if (open) textOpen.add(key); else textOpen.delete(key);
    paint();
  }

  // Copy key to the clipboard. The Clipboard API needs a secure context
  // (https or localhost); over plain http select the text and use the older
  // copy command, and when that is refused too leave it selected for the
  // viewer's own Ctrl+C. Resolves to 'copied' or 'selected'; the button says which.
  function copy(key, btn) {
    var nav = root.navigator;
    var viaApi = root.isSecureContext && nav && nav.clipboard && nav.clipboard.writeText
      ? nav.clipboard.writeText(key).then(function () { return 'copied'; }, function () { return null; })
      : Promise.resolve(null);
    return viaApi.then(function (how) {
      if (!how) how = selectAndCopy(btn) ? 'copied' : 'selected';
      if (btn) flash(btn, how === 'copied' ? 'Copied' : 'Selected: press Ctrl+C');
      return how;
    });
  }

  // Selects the code next to btn; true when the browser's copy command copied it.
  function selectAndCopy(btn) {
    var doc = root.document;
    var code = btn && btn.parentNode && btn.parentNode.querySelector ? btn.parentNode.querySelector('.sq1-code') : null;
    if (!doc || !code || !doc.createRange || !root.getSelection) return false;
    var range = doc.createRange();
    range.selectNodeContents(code);
    var sel = root.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    try { return !!(doc.execCommand && doc.execCommand('copy')); } catch (_) { return false; }
  }

  function flash(btn, label) {
    btn.textContent = label;
    setTimeout(function () { btn.textContent = 'Copy'; }, 1500);
  }

  // One delegated listener for every player, whatever redraws them.
  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-sq1-action]') : null;
    if (!t) return;
    var player = t.closest('.sq1-player[data-sq1]');
    if (!player) return;
    e.preventDefault();
    e.stopPropagation();
    var key = player.getAttribute('data-sq1');
    if (t.getAttribute('data-sq1-action') === 'toggle') toggle(key);
    else if (t.getAttribute('data-sq1-action') === 'text') setText(key, !textOpen.has(key));
    else if (t.getAttribute('data-sq1-action') === 'copy') copy(key, t);
    else setLoop(key, !loopOn(key));
  }

  if (root.document && root.document.addEventListener) root.document.addEventListener('click', onClick);
  if (root.addEventListener) {
    root.addEventListener('hashchange', stop);
    root.addEventListener('hashchange', function () { textOpen.clear(); });
  }

  root.MeshSeq = {
    detect: detect,
    html: html,
    previewText: previewText,
    setText: setText,
    copy: copy,
    detailHtml: detailHtml,
    drawDetail: drawDetail,
    load: load,
    play: play,
    stop: stop,
    toggle: toggle,
    setLoop: setLoop,
    playingKey: function () { return active ? active.key : null; },
    // Tests
    _infoOf: infoOf,
    _formatLength: formatLength,
    _cacheSize: function () { return cache.size; },
    _reset: function () { stop(); cache.clear(); loopPref.clear(); textOpen.clear(); loading = null; ctx = null; },
    MAX_LEN: MAX_LEN,
    CACHE_MAX: CACHE_MAX,
    VENDOR_DIR: VENDOR_DIR,
  };
})(typeof window !== 'undefined' ? window : this);
