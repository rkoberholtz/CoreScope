/* meshseq.js: play meshseq `sq1:` tunes inside channel messages.
 *
 * meshseq (https://github.com/gurton-thego/meshseq, by gurton-thego) packs a
 * short piece of music into one MeshCore text message: `sq1:` + basE91. This
 * module turns such a message into a small player (Play/Stop, Loop, length,
 * tempo, voices). The text is hidden behind a Text button, with Copy, so it
 * can be sent again. Used by Channels (and its list preview, '[Tune]') and the
 * Packets detail pane.
 *
 * - Finding tunes starts with one indexOf('sq1:'), so ordinary messages cost
 *   nothing. A message that is one whole tune is cleaned the way the reference
 *   player does (curly quotes, "…", whitespace and invisible characters).
 *   Inside other text, a tune runs from `sq1:` to the next whitespace or the
 *   end of the message, taken literally: the format has no end marker and
 *   basE91 includes . , ! ? ) ", so punctuation typed straight after a tune is
 *   part of it (trimming would break real tunes ending in those). basE91 only,
 *   at most MAX_LEN characters, MAX_TUNES per message.
 * - The reference player (vendored, ~58 KB) loads only when a tune is on
 *   screen. A tune that doesn't decode stays as its text, with no controls;
 *   the text around a tune is formatted by the caller.
 * - Sound only on a click. One tune at a time: starting one stops another, and
 *   any navigation (hashchange) stops it. Channels redraws its whole list on
 *   each new message, so the state lives here, the markup is re-derived from
 *   it, and clicks reach it through one delegated listener.
 * - Decoded tunes are cached, at most CACHE_MAX (failures too).
 * - Each player shows the tune as a strip, as the meshseq site's overview
 *   does: a row of note blocks per voice, a row of drum hits, bar lines, and
 *   a playhead while it plays; under it, each voice's instrument by name.
 */
(function (root) {
  'use strict';

  var PREFIX = 'sq1:';
  var MAX_LEN = 512;
  var MAX_SCAN = MAX_LEN * 8; // longer messages are not scanned
  var MAX_TUNES = 4;
  var CACHE_MAX = 64;
  var VENDOR_DIR = 'vendor/meshseq-b6d3bd3d/';
  var PLAYER_FILE = 'sq1-player.js';
  // Seconds before a pass ends that the next one is scheduled: the player renders
  // a pass ahead of time and needs about this long (meshseq README, 0.8.1).
  var LOOP_AHEAD = 2;
  // Phosphor icons (no emoji: tests/unit/test-issue-1648-m6-final-sweep.js).
  function icon(name) {
    return '<svg class="ph-icon" aria-hidden="true"><use href="/icons/phosphor-sprite.svg#' + name + '"/></svg>';
  }
  var ICON_PLAY = icon('ph-play');
  var ICON_STOP = icon('ph-square-fill');
  var ICON_TUNE = icon('ph-music-note');
  var B91_BODY = /^[A-Za-z0-9!#$%&()*+,.\/:;<=>?@\[\]^_`{|}~"]+$/;
  // SQ1.play starts a pass this far ahead when given no start time.
  var PLAY_LEAD = 0.05;
  var VOICE_COLORS = 10; // --sq1-voice-1 .. --sq1-voice-10, then round again
  // The General MIDI names, as the meshseq site lists them (site/index.html, GM).
  var GM_NAMES = [
    'acoustic grand piano', 'bright piano', 'electric grand', 'honky-tonk piano', 'electric piano 1',
    'electric piano 2', 'harpsichord', 'clavinet', 'celesta', 'glockenspiel', 'music box', 'vibraphone', 'marimba',
    'xylophone', 'tubular bells', 'dulcimer', 'drawbar organ', 'percussive organ', 'rock organ', 'church organ',
    'reed organ', 'accordion', 'harmonica', 'tango accordion', 'nylon guitar', 'steel guitar', 'jazz guitar',
    'clean guitar', 'muted guitar', 'overdriven guitar', 'distortion guitar', 'guitar harmonics', 'acoustic bass',
    'finger bass', 'pick bass', 'fretless bass', 'slap bass 1', 'slap bass 2', 'synth bass 1', 'synth bass 2',
    'violin', 'viola', 'cello', 'contrabass', 'tremolo strings', 'pizzicato strings', 'harp', 'timpani', 'strings 1',
    'strings 2', 'synth strings 1', 'synth strings 2', 'choir aahs', 'voice oohs', 'synth voice', 'orchestra hit',
    'trumpet', 'trombone', 'tuba', 'muted trumpet', 'french horn', 'brass section', 'synth brass 1', 'synth brass 2',
    'soprano sax', 'alto sax', 'tenor sax', 'baritone sax', 'oboe', 'english horn', 'bassoon', 'clarinet', 'piccolo',
    'flute', 'recorder', 'pan flute', 'blown bottle', 'shakuhachi', 'whistle', 'ocarina', 'square lead',
    'sawtooth lead', 'calliope lead', 'chiff lead', 'charang lead', 'voice lead', 'fifths lead', 'bass + lead',
    'new age pad', 'warm pad', 'polysynth pad', 'choir pad', 'bowed pad', 'metallic pad', 'halo pad', 'sweep pad',
    'rain', 'soundtrack', 'crystal', 'atmosphere', 'brightness', 'goblins', 'echoes', 'sci-fi', 'sitar', 'banjo',
    'shamisen', 'koto', 'kalimba', 'bagpipe', 'fiddle', 'shanai', 'tinkle bell', 'agogo', 'steel drums', 'woodblock',
    'taiko drum', 'melodic tom', 'synth drum', 'reverse cymbal', 'guitar fret noise', 'breath noise', 'seashore',
    'bird tweet', 'telephone ring', 'helicopter', 'applause', 'gunshot'
  ];

  // The reference player's cleanText (sq1-player.js, meshseq 0.11: exactly the
  // spec's list), so both accept the same text.
  function cleanText(t) {
    return String(t).replace(/[\u201C\u201D\u201E\u201F\u2033\u02BA]/g, '"').replace(/\u2026/g, '...')
      .replace(/[\u0009-\u000D\u001C-\u0020\u0085\u00A0\u1680\u2000-\u200D\u2028-\u2029\u202F\u205F-\u2060\u3000\uFEFF]+/g, '');
  }

  // What ends a tune in a chat message, as the player's findSequences has it.
  var TOKEN_SPACE = /[\u0009-\u000D\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/;
  // A tune that doesn't decode is tried once more without one of these at its end.
  var TRAILING = /[.,)!?:"]$/;

  /** The cleaned `sq1:` text when the whole message is one tune, else null. */
  function detect(text) {
    if (typeof text !== 'string' || text.length > MAX_LEN * 2) return null;
    var t = text.trim();
    if (t.slice(0, PREFIX.length) !== PREFIX) return null;
    var c = cleanText(t);
    if (c.length <= PREFIX.length || c.length > MAX_LEN) return null;
    return B91_BODY.test(c.slice(PREFIX.length)) ? c : null;
  }

  // A whitespace-free token inside other text: its cleaned key, or null.
  function tokenKey(raw) {
    var c = cleanText(raw);
    if (c.slice(0, PREFIX.length) !== PREFIX || c.length <= PREFIX.length + 3 || c.length > MAX_LEN) return null;
    return B91_BODY.test(c.slice(PREFIX.length)) ? c : null;
  }

  /**
   * The tunes in a message, in order: [{start, end, key, raw}], where
   * text.slice(start, end) is the tune as written (raw) and key its cleaned
   * form. As meshseq's own SQ1.findSequences (0.11): a tune starts with
   * `sq1:` at the start of the message or after whitespace and runs to the
   * next whitespace; one that doesn't decode is tried once more without a
   * final . , ) ! ? : or ", which then stays text. Before the player has
   * loaded that can't be known: a tune ending in one of those carries the cut
   * form as alt, and paint() switches to it if the whole doesn't decode.
   * A message that starts with a tune and has whitespace in it may be one
   * tune a phone split (meshseq's cleanup removes whitespace): it is taken
   * whole only when the player is loaded, its first tune isn't at the start
   * and the whole decodes, so words after a tune are never swallowed into it.
   */
  function findTunes(text) {
    if (typeof text !== 'string' || text.length > MAX_SCAN || text.indexOf(PREFIX) < 0) return [];
    var out = [];
    var from = 0;
    var at;
    while (out.length < MAX_TUNES && (at = text.indexOf(PREFIX, from)) >= 0) {
      from = at + PREFIX.length;
      if (at > 0 && !TOKEN_SPACE.test(text.charAt(at - 1))) continue; // inside a word
      var end = at;
      while (end < text.length && !TOKEN_SPACE.test(text.charAt(end))) end++;
      from = end;
      var tune = tuneAt(text, at, end);
      if (tune) out.push(tune);
    }
    var t = text.trim();
    if (t.slice(0, PREFIX.length) === PREFIX && /\s/.test(t) && root.SQ1) {
      var whole = detect(text);
      var firstOk = out[0] && out[0].start === text.indexOf(PREFIX);
      if (whole && !firstOk && decodes(whole)) return [{ start: 0, end: text.length, key: whole, raw: t }];
    }
    return out;
  }

  // The tune written at text[at, end), or null.
  function tuneAt(text, at, end) {
    var raw = text.slice(at, end);
    var key = tokenKey(raw);
    var cut = TRAILING.test(raw) ? tokenKey(raw.slice(0, -1)) : null;
    var whole = key && { start: at, end: end, key: key, raw: raw };
    var shorter = cut && { start: at, end: end - 1, key: cut, raw: raw.slice(0, -1) };
    if (!root.SQ1) { // not known yet which decodes
      if (whole && shorter) whole.alt = cut;
      return whole || shorter;
    }
    if (whole && decodes(key)) return whole;
    return shorter && decodes(cut) ? shorter : null;
  }

  function decodes(key) {
    var d = decoded(key);
    return !!(d && !d.error);
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ── decode cache (LRU) ────────────────────────────────────────────────────
  // key -> { song, info } or { error }
  var cache = new Map();
  // A slot is one player on the page: its message's id and the tune's place in
  // it, or the tune itself when the caller gave no id. The same tune sent in
  // two messages is two slots, each with its own play, Loop and Text state.
  var loopPref = new Map(); // slot -> boolean, the viewer's Loop choice
  var textOpen = new Set(); // slots whose text the viewer opened (Text); cleared on navigation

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

  /**
   * What the player shows: length, tempo, voices, drums, whether it loops, and
   * the tune's message (meshseq extension 7; '' without one).
   */
  function infoOf(SQ1, song) {
    var steps = SQ1.songLength(song);
    var spq = Number(song.spq) || 4;
    var bpm = Number(song.bpm) || 120;
    // Any hit in the running order: the main pattern can be empty while the
    // arrangement's other patterns play.
    var drums = !!song.drums && SQ1.drumEvents(song, steps).length > 0;
    // meshseq 0.11: a pass under a second isn't looped, even with the loop bit.
    var canLoop = SQ1.loops ? SQ1.loops(Object.assign({}, song, { loop: true })) : true;
    return { seconds: steps / spq * 60 / bpm, bpm: bpm, voices: voiceCount(song), drums: drums,
      loop: SQ1.loops ? SQ1.loops(song) : !!song.loop, canLoop: canLoop,
      message: song.message ? String(song.message) : '' };
  }

  // Voices with notes, a voice group (extension 6: one chord part, the editor's
  // chord lane) counting once, as the player's mix counts it (SQ1.mixOf).
  function voiceCount(song) {
    var parts = song.parts || [];
    var has = function (k) { return !!(parts[k] && parts[k].notes && parts[k].notes.length); };
    var n = 0;
    for (var k = 0; k < parts.length; k++) if (has(k)) n++;
    (song.groups || []).forEach(function (ks) {
      var on = ks.filter(has).length;
      if (on > 1) n -= on - 1;
    });
    return n;
  }

  /** A General MIDI program's name; the top bit is ignored, as the player does. */
  function gmName(program) {
    return GM_NAMES[(Number(program) || 0) & 0x7F];
  }

  /**
   * What the strip draws: per row (a voice with notes; a voice group, the
   * editor's chord lane, as one row, as voiceCount counts it) its notes and
   * instrument; the steps with a drum hit; the length and the bar.
   */
  function rollOf(SQ1, song) {
    var parts = song.parts || [];
    var has = function (k) { return !!(parts[k] && parts[k].notes && parts[k].notes.length); };
    var groupOf = {};
    (song.groups || []).forEach(function (ks) {
      var on = ks.filter(has);
      if (on.length > 1) on.forEach(function (k) { groupOf[k] = on; });
    });
    var rows = [];
    var done = {};
    for (var k = 0; k < parts.length; k++) {
      if (!has(k) || done[k]) continue;
      var ks = groupOf[k] || [k];
      var notes = [];
      ks.forEach(function (j) {
        done[j] = true;
        parts[j].notes.forEach(function (n) { notes.push({ s: n.s, l: n.l, p: n.p }); });
      });
      rows.push({ notes: notes, name: gmName(parts[k].voice), chords: ks.length > 1 });
    }
    var steps = SQ1.songLength(song);
    var hits = {};
    if (song.drums) SQ1.drumEvents(song, steps).forEach(function (e) { hits[e[0]] = true; });
    var drums = Object.keys(hits).map(Number).sort(function (a, b) { return a - b; });
    var bar = SQ1.barSteps ? SQ1.barSteps(song) : 4 * (Number(song.spq) || 4);
    return { steps: steps, bar: bar, rows: rows, drums: drums };
  }

  /** Cached decode; null while the player isn't loaded. */
  function decoded(key) {
    if (cache.has(key)) return remember(key, cache.get(key));
    var SQ1 = root.SQ1;
    if (!SQ1) return null;
    try {
      var song = SQ1.decodeText(key);
      return remember(key, { song: song, info: infoOf(SQ1, song), roll: rollOf(SQ1, song) });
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

  function loopOn(key, slot) {
    var d = cache.get(key);
    if (slot == null) slot = key;
    if (d && d.info && !d.info.canLoop) return false;
    if (loopPref.has(slot)) return loopPref.get(slot);
    return !!(d && d.info && d.info.loop);
  }

  // ── markup ────────────────────────────────────────────────────────────────

  /**
   * A message body with its tunes drawn as players, or null when it has none
   * that decode (the caller then shows the text as usual). The text around
   * the tunes goes through formatText (default: HTML-escaped). id names the
   * message (its packet hash), so that the same tune in two messages plays,
   * loops and opens on its own.
   */
  function html(text, formatText, id) {
    var tunes = findTunes(text);
    if (!tunes.length) return null;
    var fmt = typeof formatText === 'function' ? formatText : esc;
    var out = '';
    var pos = 0;
    for (var i = 0; i < tunes.length; i++) {
      var slot = id != null && id !== '' ? id + '#' + i : tunes[i].key;
      var player = playerHtml(tunes[i].key, tunes[i].raw, tunes[i].alt, slot);
      if (!player) continue; // doesn't decode: stays part of the text around it
      out += around(fmt, text.slice(pos, tunes[i].start)) + player;
      pos = tunes[i].end;
    }
    if (!pos) return null;
    return out + around(fmt, text.slice(pos));
  }

  function around(fmt, part) {
    return part.trim() ? '<span class="sq1-around">' + fmt(part) + '</span>' : '';
  }

  // One tune's player; null when it is known not to decode.
  function playerHtml(key, raw, alt, slot) {
    var d = decoded(key);
    if (d && d.error) return null;
    if (!d) load(); else paintSoon();
    if (slot == null) slot = key;
    var playing = isPlaying(key, slot);
    var loop = loopOn(key, slot);
    var open = textOpen.has(slot);
    return '<div class="sq1-player' + (playing ? ' sq1-playing' : '') + (d ? '' : ' sq1-loading') + '" data-sq1="' + esc(key) + '" data-sq1-slot="' + esc(slot) + '" data-sq1-raw="' + esc(raw) + '"' +
      (alt ? ' data-sq1-alt="' + esc(alt) + '"' : '') + '>' +
      '<div class="sq1-row">' +
        '<button type="button" class="sq1-btn sq1-toggle" data-sq1-action="toggle" aria-pressed="' + playing + '"' +
          (d ? '' : ' disabled') + ' aria-label="' + (playing ? 'Stop tune' : 'Play tune') + '">' + (playing ? ICON_STOP : ICON_PLAY) + '</button>' +
        '<span class="sq1-title">' + ICON_TUNE + ' Tune</span>' +
        '<span class="sq1-info">' + (d ? esc(infoText(d.info)) : 'loading…') + '</span>' +
        '<button type="button" class="sq1-btn sq1-loop" data-sq1-action="loop" aria-pressed="' + loop + '"' +
          (d && d.info.canLoop ? '' : ' disabled') + ' title="' + loopTitle(d) + '">Loop</button>' +
        '<button type="button" class="sq1-btn sq1-text-btn" data-sq1-action="text" aria-expanded="' + open + '"' +
          ' title="Show the sq1: text, to copy and send it again">Text</button>' +
      '</div>' +
      messageHtml(d) +
      '<div class="sq1-roll"><canvas aria-hidden="true"></canvas><i class="sq1-head"' + (playing ? '' : ' hidden') + '></i></div>' +
      '<div class="sq1-voices">' + (d ? voicesHtml(d.roll) : '') + '</div>' +
      '<div class="sq1-text"' + (open ? '' : ' hidden') + '>' +
        '<code class="sq1-code">' + esc(key) + '</code>' +
        '<button type="button" class="sq1-btn sq1-copy" data-sq1-action="copy">Copy</button>' +
      '</div>' +
      '</div>';
  }

  function loopTitle(d) {
    return d && !d.info.canLoop ? 'Too short to loop (under a second)' : 'Play it again when it ends';
  }

  // The instruments under the strip, each in its row's colour.
  function voicesHtml(roll) {
    var out = roll.rows.map(function (r, i) {
      return '<span class="sq1-voice" style="--vc: var(--sq1-voice-' + (i % VOICE_COLORS + 1) + ')">' +
        esc(r.name) + (r.chords ? ' (chords)' : '') + '</span>';
    });
    if (roll.drums.length) out.push('<span class="sq1-voice sq1-voice-drums">drums</span>');
    return out.join('');
  }

  // The tune's message line: plain text (the player has cleaned it of line
  // breaks, control characters and direction overrides). Always drawn, hidden
  // while empty, so paint() can fill it once the player loads.
  function messageHtml(d) {
    var m = d && d.info ? d.info.message : '';
    return '<div class="sq1-message" dir="auto"' + (m ? '' : ' hidden') + '>' + esc(m) + '</div>';
  }

  /**
   * The channel list's preview of a message: each tune reads '[Tune]'. From
   * the text alone; once the player has loaded, a token that doesn't decode
   * stays as written.
   */
  function previewText(text) {
    var tunes = findTunes(text);
    if (!tunes.length) return text;
    var out = '';
    var pos = 0;
    for (var i = 0; i < tunes.length; i++) {
      if (root.SQ1 && !decodes(tunes[i].key)) continue;
      out += text.slice(pos, tunes[i].start) + '[Tune]';
      // Not known yet whether a final . , ) ! ? : or " is the tune's or typed after
      // it: usually typed after it, so it stays text.
      pos = tunes[i].alt ? tunes[i].end - 1 : tunes[i].end;
    }
    return out + text.slice(pos);
  }

  /**
   * For the Packets detail pane: a decoded channel message ({text, sender})
   * with a tune, as "Sender:" and the body with its players; null otherwise.
   * The text of a channel message is "Sender: body".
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

  /**
   * Draws a rendered detail pane's message box as the tune's player, when it
   * is one, and marks the card has-sq1: the mobile bottom sheet hides
   * .detail-message (its header has the text) but must show a player.
   */
  function drawDetail(panel, decoded) {
    var h = detailHtml(decoded);
    var box = h && panel && panel.querySelector ? panel.querySelector('.detail-message > div') : null;
    if (!box) return;
    box.innerHTML = h;
    panel.querySelector('.detail-message').classList.add('has-sq1');
  }

  // ── the strip ─────────────────────────────────────────────────────────────

  /**
   * Draws roll on canvas at its laid-out width: bar lines, a row of note
   * blocks per voice, then a row of drum ticks. colors: { voices: [...],
   * drums, grid }. Returns false when there was nothing to do: not laid out
   * yet, or already drawn at this width.
   */
  function drawRoll(canvas, roll, colors, ratio) {
    var w = canvas.clientWidth;
    if (!w || (canvas._sq1Roll === roll && canvas._sq1Width === w)) return false;
    var rows = roll.rows.length + (roll.drums.length ? 1 : 0);
    // rows tall enough to show the melody: each note at its pitch within its row
    var rh = rows <= 2 ? 16 : rows <= 4 ? 11 : Math.max(4, Math.floor(44 / rows));
    var drumH = roll.drums.length ? Math.min(rh, 6) : 0;
    var noteRows = roll.rows.length;
    var h = Math.max(14, noteRows * rh + drumH + 6);
    var dpr = ratio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.height = h + 'px';
    var g = canvas.getContext('2d');
    if (!g) return false;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    var steps = Math.max(1, roll.steps);
    var sk = w / steps; // pixels per step
    var top = (h - noteRows * rh - drumH) / 2;
    // bar lines, as many as stay a few pixels apart
    var every = 1;
    while (every * roll.bar * sk < 5) every *= 2;
    g.fillStyle = colors.grid;
    g.globalAlpha = 0.6;
    for (var st = roll.bar * every; st < steps; st += roll.bar * every) g.fillRect(Math.round(st * sk), 0, 1, h);
    g.globalAlpha = 1;
    var gap = sk >= 4 ? 1.5 : 0.5; // notes side by side stay apart
    roll.rows.forEach(function (r, i) {
      g.fillStyle = colors.voices[i % colors.voices.length];
      var lo = Infinity, hi = -Infinity;
      r.notes.forEach(function (n) { if (n.p < lo) lo = n.p; if (n.p > hi) hi = n.p; });
      var nh = hi > lo && rh >= 8 ? 3 : rh - 1; // one pitch, or no room: the whole row
      r.notes.forEach(function (n) {
        var y = top + i * rh + (nh < rh - 1 ? (hi - n.p) / (hi - lo) * (rh - 1 - nh) : 0);
        g.fillRect(n.s * sk, y, Math.max(1, Math.min(n.l * sk - gap, w - n.s * sk)), nh);
      });
    });
    if (drumH) {
      g.fillStyle = colors.drums;
      var y = top + noteRows * rh;
      roll.drums.forEach(function (s) { g.fillRect(s * sk, y, Math.max(1, Math.min(sk - 0.5, w - s * sk)), drumH - 1); });
    }
    canvas._sq1Roll = roll;
    canvas._sq1Width = w;
    return true;
  }

  // The theme's strip colours (style.css), read once per paint.
  function stripColors() {
    var cs = root.getComputedStyle ? root.getComputedStyle(root.document.documentElement) : null;
    var v = function (name, dflt) { var x = cs ? cs.getPropertyValue(name).trim() : ''; return x || dflt; };
    var voices = [];
    for (var i = 1; i <= VOICE_COLORS; i++) voices.push(v('--sq1-voice-' + i, 'gray'));
    return { voices: voices, drums: v('--sq1-drums', 'gray'), grid: v('--border', 'silver') };
  }

  /** How far through the pass sounding at now the playhead is, 0..1. passes: [[start, end], ...]. */
  function headFraction(now, passes) {
    var p = null;
    for (var i = 0; i < passes.length; i++) if (passes[i][0] <= now) p = passes[i];
    if (!p) return 0;
    var len = p[1] - p[0];
    return len > 0 ? Math.max(0, Math.min(1, (now - p[0]) / len)) : 0;
  }

  // One animation-frame loop moves the playing tune's playheads; it ends
  // when the tune does (paint cancels it).
  var headFrame = 0;
  function startHeads() {
    if (headFrame || !active || !root.requestAnimationFrame) return;
    var step = function () {
      headFrame = 0;
      if (!active) return;
      moveHeads();
      headFrame = root.requestAnimationFrame(step);
    };
    headFrame = root.requestAnimationFrame(step);
  }
  function stopHeads() {
    if (headFrame && root.cancelAnimationFrame) root.cancelAnimationFrame(headFrame);
    headFrame = 0;
  }
  function moveHeads() {
    var doc = root.document;
    if (!doc || !doc.querySelectorAll || !ctx || !active) return;
    var f = headFraction(ctx.currentTime, active.passes);
    var els = doc.querySelectorAll('.sq1-player.sq1-playing .sq1-roll');
    for (var i = 0; i < els.length; i++) {
      var head = els[i].querySelector('.sq1-head');
      if (!head) continue;
      head.hidden = false;
      head.style.transform = 'translateX(' + Math.round(f * els[i].clientWidth) + 'px)';
    }
  }

  // Players drawn by markup (a list redrawn, a card added) get their strips on
  // the next frame: one paint for all of them.
  var paintQueued = false;
  function paintSoon() {
    if (paintQueued) return;
    paintQueued = true;
    var later = root.requestAnimationFrame || function (fn) { return setTimeout(fn, 0); };
    later(function () { paintQueued = false; paint(); });
  }

  // Bring every player on the page in line with the state (after a load, a
  // play or stop): fill in the details, or turn one that didn't decode back
  // into plain text.
  function paint() {
    if (!active) stopHeads();
    var doc = root.document;
    if (!doc || !doc.querySelectorAll) return;
    var els = doc.querySelectorAll('.sq1-player[data-sq1]');
    var colors = null;
    var dpr = root.devicePixelRatio || 1;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var key = el.getAttribute('data-sq1');
      var slot = slotOf(el);
      var d = decoded(key);
      if (d && d.error) {
        // Before the player loaded: a tune ending in . , ) ! ? : or " plays without it.
        var alt = el.getAttribute('data-sq1-alt');
        var raw = el.getAttribute('data-sq1-raw') || key;
        var ad = alt ? decoded(alt) : null;
        if (ad && !ad.error) {
          el.insertAdjacentHTML('afterend', '<span class="sq1-around">' + esc(raw.slice(-1)) + '</span>');
          el.outerHTML = playerHtml(alt, raw.slice(0, -1), null, slot !== key ? slot : null); // keeps a message's slot
          continue;
        }
        var code = doc.createElement('span');
        code.textContent = el.getAttribute('data-sq1-raw') || key;
        el.replaceWith(code);
        continue;
      }
      var playing = isPlaying(key, slot);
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
        loopBtn.disabled = !d || !d.info.canLoop;
        loopBtn.title = loopTitle(d);
        loopBtn.setAttribute('aria-pressed', String(loopOn(key, slot)));
      }
      if (info && d) info.textContent = infoText(d.info);
      var msg = el.querySelector('.sq1-message');
      if (msg && d) {
        msg.textContent = d.info.message;
        msg.hidden = !d.info.message;
      }
      var open = textOpen.has(slot);
      var textBtn = el.querySelector('.sq1-text-btn');
      var textBox = el.querySelector('.sq1-text');
      if (textBtn) textBtn.setAttribute('aria-expanded', String(open));
      if (textBox) textBox.hidden = !open;
      var canvas = el.querySelector('.sq1-roll canvas');
      if (canvas && d) {
        if (!colors) colors = stripColors();
        drawRoll(canvas, d.roll, colors, dpr);
      }
      var head = el.querySelector('.sq1-head');
      if (head && !playing) head.hidden = true;
      var voices = el.querySelector('.sq1-voices');
      if (voices && d && !voices.firstChild) voices.innerHTML = voicesHtml(d.roll); // escaped names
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
  var active = null; // { key, slot, out, timer, once, onEnd }

  function isPlaying(key, slot) {
    return !!(active && active.key === key && active.slot === (slot == null ? key : slot));
  }

  // A drawn player's slot (one drawn before slots existed: its tune).
  function slotOf(el) {
    return el.getAttribute('data-sq1-slot') || el.getAttribute('data-sq1');
  }

  function audioContext() {
    if (ctx) return ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: 'playback' }); } catch (_) { ctx = new AC(); }
    return ctx;
  }

  // Make or resume the AudioContext. Call it from a click: a page may start
  // sound later on its own (Live's media window) only once this has run.
  function unlock() {
    var ac = audioContext();
    if (!ac) return Promise.resolve(false);
    var resumed = ac.state === 'suspended' && ac.resume ? ac.resume() : null;
    return Promise.resolve(resumed).then(function () { return true; }, function () { return false; });
  }

  function stop() { finish('stopped'); }

  // End the active tune; a playOnce caller hears why ('ended' or 'stopped').
  function finish(why) {
    if (!active) return;
    var a = active;
    active = null;
    if (a.timer) clearInterval(a.timer);
    try { root.SQ1.stop(a.out); } catch (_) {}
    paint();
    notify(null); // before onEnd, so a queue's next tune reads as a change back to playing
    if (a.onEnd) a.onEnd(why);
  }

  // Listeners told the key when a tune starts and null when it ends, however
  // it ends. Live's media window quiets the packet sounds with it.
  var playingListeners = [];
  function onPlayingChange(fn) {
    playingListeners.push(fn);
    return function () { playingListeners = playingListeners.filter(function (f) { return f !== fn; }); };
  }
  function notify(key) {
    playingListeners.slice().forEach(function (fn) {
      try { fn(key); } catch (e) { console.warn('[meshseq] playing listener:', e && e.message); }
    });
  }

  // Start key from its first note, in the player at opts.slot (default: the
  // tune); called from a click (the AudioContext must be made or resumed
  // inside one). Resolves when the first pass is scheduled.
  function play(key, opts) {
    opts = opts || {};
    var slot = opts.slot == null ? key : opts.slot;
    var d = decoded(key);
    var SQ1 = root.SQ1;
    if (!d || d.error || !SQ1) return Promise.resolve(false);
    stop();
    var ac = audioContext();
    if (!ac) return Promise.resolve(false);
    var resumed = ac.state === 'suspended' && ac.resume ? ac.resume() : Promise.resolve();
    var out = SQ1.output(ac);
    var mine = { key: key, slot: slot, out: out, timer: null, passes: [], once: !!opts.once, onEnd: opts.onEnd || null };
    active = mine;
    paint();
    notify(key);
    return Promise.resolve(resumed).then(function () {
      return Promise.resolve(SQ1.fit(out, d.song)).catch(function () {});
    }).then(function () {
      if (active !== mine) return false; // stopped, or another tune started meanwhile
      var t0 = ac.currentTime;
      var end = SQ1.play(ac, d.song, out);
      mine.passes.push([Math.min(t0 + PLAY_LEAD, end), end]);
      mine.timer = setInterval(function () {
        if (active !== mine) return;
        if (!mine.once && ac.currentTime > end - LOOP_AHEAD && loopOn(key, slot)) {
          var from = end;
          end = SQ1.play(ac, d.song, out, from);
          mine.passes.push([from, end]);
          if (mine.passes.length > 2) mine.passes.shift();
        } else if (ac.currentTime >= end) finish('ended');
      }, 100);
      startHeads();
      return true;
    });
  }

  /**
   * Play key once, whatever its Loop setting. Resolves 'ended' when it has
   * played through, 'stopped' when Stop, another tune or navigation ends it
   * first, and false when it can't play (doesn't decode, no player loaded, no
   * Web Audio). For pages that play tunes one after another; slot is the
   * player it plays in (see html), default the tune.
   */
  function playOnce(key, slot) {
    return new Promise(function (resolve) {
      play(key, { once: true, onEnd: resolve, slot: slot }).then(function (started) {
        if (!started) resolve(false); // no-op when onEnd already said 'stopped'
      });
    });
  }

  function toggle(key, slot) {
    if (isPlaying(key, slot)) { stop(); return Promise.resolve(false); }
    return play(key, { slot: slot });
  }

  function setLoop(key, on, slot) {
    loopPref.set(slot == null ? key : slot, !!on);
    paint();
  }

  function setText(key, open, slot) {
    var s = slot == null ? key : slot;
    if (open) textOpen.add(s); else textOpen.delete(s);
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
    var slot = slotOf(player);
    if (t.getAttribute('data-sq1-action') === 'toggle') toggle(key, slot);
    else if (t.getAttribute('data-sq1-action') === 'text') setText(key, !textOpen.has(slot), slot);
    else if (t.getAttribute('data-sq1-action') === 'copy') copy(key, t);
    else setLoop(key, !loopOn(key, slot), slot);
  }

  if (root.document && root.document.addEventListener) root.document.addEventListener('click', onClick);
  if (root.addEventListener) {
    var resizeTimer = null;
    root.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(paint, 150); // strips are redrawn at their new width
    });
    root.addEventListener('hashchange', stop);
    root.addEventListener('hashchange', function () { textOpen.clear(); });
  }

  root.MeshSeq = {
    detect: detect,
    html: html,
    findTunes: findTunes,
    previewText: previewText,
    setText: setText,
    copy: copy,
    detailHtml: detailHtml,
    drawDetail: drawDetail,
    load: load,
    play: play,
    playOnce: playOnce,
    onPlayingChange: onPlayingChange,
    unlock: unlock,
    stop: stop,
    toggle: toggle,
    setLoop: setLoop,
    playingKey: function () { return active ? active.key : null; },
    // Tests
    _infoOf: infoOf,
    _formatLength: formatLength,
    _cleanText: cleanText,
    _rollOf: rollOf,
    _gmName: gmName,
    _drawRoll: drawRoll,
    _headFraction: headFraction,
    _passes: function () { return active ? active.passes.map(function (p) { return p.slice(); }) : []; },
    _cacheSize: function () { return cache.size; },
    _reset: function () { stop(); cache.clear(); loopPref.clear(); textOpen.clear(); loading = null; ctx = null; },
    MAX_LEN: MAX_LEN,
    MAX_TUNES: MAX_TUNES,
    CACHE_MAX: CACHE_MAX,
    VENDOR_DIR: VENDOR_DIR,
  };
})(typeof window !== 'undefined' ? window : this);
