/* Live page media window: pictures (MCOimg, public/mco-image.js) and meshseq
 * tunes (public/meshseq.js) sent on the mesh, newest first, with tunes playing
 * by themselves one after another.
 *
 * live.js calls onPacket() for every packet its WebSocket delivers, so a tune
 * plays each time it is sent: in a background tab, while the view is paused,
 * and whatever the Live filters hide. VCR replay doesn't come through the
 * WebSocket and stays silent. The observations of one packet share its hash
 * and count once; the same tune sent again is a new packet and plays again.
 *
 * Both renderers are optional: without CSMcoImage (upstream PR #2557) the
 * window shows tunes only. Browsers allow sound only after a click: the Media
 * toggle's click turns it on; after a reload the panel's Sound button does.
 */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'live-media';
  var MAX_CARDS = 20;   // cards kept in the panel
  var MAX_QUEUE = 50;   // tunes waiting to play; past this the oldest waiting is dropped
  var SEEN_MAX = 500;   // packet hashes remembered for dedupe
  var BUSY_RETRY_MS = 500; // a tune the viewer started by hand plays out first
  var DUCK_RELEASE_MS = 1500; // packet sounds return this long after the last tune

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function icon(name) {
    return '<svg class="ph-icon" aria-hidden="true"><use href="/icons/phosphor-sprite.svg#' + name + '"/></svg>';
  }

  // ── pure ──────────────────────────────────────────────────────────────────

  /**
   * The media in a packet, or null: { hash, sender, channel, ts, body, tunes,
   * image }. body is the message without its "Sender: " prefix; tunes the
   * cleaned sq1: keys in it; image whether the body is an MCOimg picture.
   * Cheap for ordinary packets: a type check and the renderers' own fast paths.
   */
  function mediaOf(pkt, MS, MCO) {
    var p = pkt && pkt.decoded && pkt.decoded.payload;
    var text = p && p.text;
    if (typeof text !== 'string' || !text) return null;
    var sender = typeof p.sender === 'string' ? p.sender : '';
    var body = sender && text.indexOf(sender + ': ') === 0 ? text.slice(sender.length + 2) : text;
    var image = !!(MCO && MCO.detect(body));
    var tunes = !image && MS ? MS.findTunes(body).map(function (t) { return t.key; }) : [];
    if (!image && !tunes.length) return null;
    var ts = new Date(pkt.timestamp || pkt.first_seen || pkt.created_at || Date.now()).getTime();
    return {
      hash: pkt.hash || null,
      sender: sender,
      channel: typeof p.channel === 'string' ? p.channel : '',
      ts: isFinite(ts) ? ts : Date.now(),
      body: body,
      tunes: tunes,
      image: image,
    };
  }

  function timeText(ts) {
    var d = new Date(ts);
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
  }

  /** One card's markup. */
  function cardHtml(m, MS, MCO) {
    // The hash makes each card its own player, also when two carry the same tune.
    var body = m.image ? MCO.placeholderHtml(m.body, esc) : (MS.html(m.body, esc, m.hash) || esc(m.body));
    return '<div class="live-media-card"' + (m.hash ? ' data-hash="' + esc(m.hash) + '"' : '') + '>' +
      '<div class="live-media-meta">' +
        (m.sender ? '<span class="live-media-sender">' + esc(m.sender) + '</span>' : '') +
        (m.channel ? '<span class="live-media-channel">' + esc(m.channel) + '</span>' : '') +
        '<time class="live-media-time">' + timeText(m.ts) + '</time>' +
      '</div>' +
      '<div class="live-media-body">' + body + '</div>' +
      '</div>';
  }

  /** Remembers hashes, oldest forgotten first. add() is true for a new one. */
  function seenSet(max) {
    var seen = new Map();
    return {
      add: function (h) {
        if (!h) return true;
        if (seen.has(h)) return false;
        seen.set(h, 1);
        if (seen.size > max) seen.delete(seen.keys().next().value);
        return true;
      },
      clear: function () { seen.clear(); },
      size: function () { return seen.size; },
    };
  }

  // ── state ─────────────────────────────────────────────────────────────────

  var panel = null;   // #liveMedia
  var listEl = null;
  var soundBtn = null;
  var toggleEl = null;
  var headerWatch = null; // stops following the Live header's height
  var offPlaying = null;  // unsubscribes from MeshSeq.onPlayingChange
  var duckTimer = null;
  var enabled = false;
  var soundOn = false; // the viewer allowed sound in this page (a click)
  var seen = seenSet(SEEN_MAX);
  var queue = [];
  var playing = null;  // the key the queue is playing
  var retryTimer = null;
  var gen = 0;         // bumped by unmount and by turning sound off

  function storage() {
    try { return root.localStorage || null; } catch (_) { return null; }
  }
  function storedEnabled() {
    var s = storage();
    try { return !!(s && s.getItem(STORAGE_KEY) === 'true'); } catch (_) { return false; }
  }
  function store(on) {
    var s = storage();
    try { if (s) s.setItem(STORAGE_KEY, String(on)); } catch (_) {}
  }

  function deps() { return { MS: root.MeshSeq || null, MCO: root.CSMcoImage || null }; }

  // ── the queue ─────────────────────────────────────────────────────────────

  // A message's tunes, each with the slot of its player on the card (the
  // message hash and its place, as MeshSeq.html numbers them).
  function enqueue(keys, hash) {
    if (!soundOn || !root.MeshSeq) return;
    for (var i = 0; i < keys.length; i++) queue.push({ key: keys[i], slot: hash ? hash + '#' + i : null });
    while (queue.length > MAX_QUEUE) queue.shift();
    pump();
  }

  function pump() {
    if (playing || !queue.length || !soundOn) return;
    var MS = root.MeshSeq;
    if (!MS) return;
    if (MS.playingKey()) { // the viewer is playing one by hand: let it finish
      if (!retryTimer) retryTimer = root.setTimeout(function () { retryTimer = null; pump(); }, BUSY_RETRY_MS);
      return;
    }
    var next = queue.shift();
    var key = next.key;
    var mine = gen;
    playing = key;
    Promise.resolve(MS.load()).then(function () {
      if (mine !== gen) return false;
      return MS.playOnce(key, next.slot);
    }).catch(function () { return false; }).then(function () {
      if (mine !== gen) return;
      playing = null;
      pump();
    });
  }

  function clearQueue() {
    gen++;
    queue = [];
    if (retryTimer) { root.clearTimeout(retryTimer); retryTimer = null; }
    var was = playing;
    playing = null;
    if (was && root.MeshSeq && root.MeshSeq.playingKey() === was) root.MeshSeq.stop();
  }

  // ── quieting the packet sounds (MeshAudio, the Audio toggle) ─────────────
  // While a tune plays the packet sounds fade out; they come back
  // DUCK_RELEASE_MS after the last one, so queued tunes keep them out.

  function meshAudio() {
    return root.MeshAudio && typeof root.MeshAudio.setDucked === 'function' ? root.MeshAudio : null;
  }

  function onPlaying(key) {
    var A = meshAudio();
    if (!A) return;
    if (duckTimer) { root.clearTimeout(duckTimer); duckTimer = null; }
    if (key) { A.setDucked(true); return; }
    duckTimer = root.setTimeout(function () { duckTimer = null; A.setDucked(false); }, DUCK_RELEASE_MS);
  }

  function releaseDuck() {
    if (duckTimer) { root.clearTimeout(duckTimer); duckTimer = null; }
    var A = meshAudio();
    if (A) A.setDucked(false);
  }

  // ── the panel ─────────────────────────────────────────────────────────────

  function paintSound() {
    if (!soundBtn) return;
    soundBtn.setAttribute('aria-pressed', String(soundOn));
    soundBtn.innerHTML = icon('ph-speaker-high') + (soundOn ? ' Sound on' : ' Sound off'); // constant markup only
    soundBtn.title = soundOn ? 'Tunes play as they arrive. Click to stop them.' : 'Click to play tunes as they arrive';
  }

  function show(on) {
    if (panel) panel.classList.toggle('hidden', !on);
  }

  /** Turn sound on from a click; resolves whether the browser allowed it. */
  function soundUp() {
    var MS = root.MeshSeq;
    if (!MS) return Promise.resolve(false);
    var mine = gen;
    return Promise.resolve(MS.unlock()).then(function (ok) {
      if (mine !== gen || !enabled) return false;
      soundOn = !!ok;
      paintSound();
      return soundOn;
    });
  }

  function soundDown() {
    soundOn = false;
    clearQueue();
    // A tune the viewer started by hand keeps the packet sounds out until it ends.
    if (!(root.MeshSeq && root.MeshSeq.playingKey())) releaseDuck();
    paintSound();
  }

  /** The Media toggle (or the panel's close button). Call from the click. */
  function setEnabled(on) {
    on = !!on;
    enabled = on;
    store(on);
    if (toggleEl) toggleEl.checked = on;
    show(on);
    if (on) return soundUp();
    soundDown();
    return Promise.resolve(false);
  }

  function isEnabled() { return enabled; }

  /**
   * Keep the panel below the Live header in a top corner: the header is 27 px
   * tall folded and wraps its toggles when expanded. Publishes its bottom as
   * --live-header-bottom on the panel (live.css), as live.js does for the VCR
   * bar. Returns a function that stops following it.
   */
  function followHeader(panelEl, header) {
    if (!panelEl || !header) return null;
    function publish() {
      var bottom = (header.offsetTop || 0) + (header.offsetHeight || 0);
      if (bottom > 0) panelEl.style.setProperty('--live-header-bottom', bottom + 'px');
    }
    publish();
    var ro = null;
    if (typeof root.ResizeObserver === 'function') {
      try { ro = new root.ResizeObserver(publish); ro.observe(header); } catch (_) { ro = null; }
    }
    root.addEventListener('resize', publish);
    return function () {
      if (ro) ro.disconnect();
      root.removeEventListener('resize', publish);
    };
  }

  /**
   * Bind the panel. panelEl holds .panel-content; opts.toggle is the Media
   * checkbox, opts.header the Live header to keep below. Shows the panel when
   * the stored setting is on (sound then waits for a click on Sound).
   */
  function mount(panelEl, opts) {
    unmount();
    opts = opts || {};
    panel = panelEl || null;
    toggleEl = opts.toggle || null;
    enabled = storedEnabled();
    if (toggleEl) toggleEl.checked = enabled;
    if (root.MeshSeq && root.MeshSeq.onPlayingChange) offPlaying = root.MeshSeq.onPlayingChange(onPlaying);
    if (!panel) return;
    headerWatch = followHeader(panel, opts.header || null);
    var content = panel.querySelector('.panel-content');
    var header = panel.querySelector('.panel-header');
    var doc = root.document;
    soundBtn = doc.createElement('button');
    soundBtn.type = 'button';
    soundBtn.className = 'live-media-sound';
    soundBtn.addEventListener('click', function () {
      if (soundOn) soundDown(); else soundUp();
    });
    if (header) header.insertBefore(soundBtn, header.querySelector('.feed-hide-btn'));
    listEl = content;
    if (listEl) listEl.innerHTML = '<div class="live-media-empty">Pictures and tunes sent on the mesh show up here.</div>';
    var close = panel.querySelector('.feed-hide-btn');
    if (close) close.addEventListener('click', function () { setEnabled(false); });
    paintSound();
    show(enabled);
  }

  function unmount() {
    clearQueue();
    soundOn = false;
    enabled = false;
    seen.clear();
    if (soundBtn && soundBtn.parentNode) soundBtn.parentNode.removeChild(soundBtn);
    if (headerWatch) { headerWatch(); headerWatch = null; }
    if (offPlaying) { offPlaying(); offPlaying = null; releaseDuck(); }
    panel = listEl = soundBtn = toggleEl = null;
  }

  function addCard(m) {
    if (!listEl) return;
    var d = deps();
    var empty = listEl.querySelector('.live-media-empty');
    if (empty) listEl.removeChild(empty);
    listEl.insertAdjacentHTML('afterbegin', cardHtml(m, d.MS, d.MCO));
    var card = listEl.firstElementChild;
    while (listEl.children.length > MAX_CARDS) listEl.removeChild(listEl.lastElementChild);
    if (m.image && d.MCO) d.MCO.hydrate(card);
  }

  /** Every packet the Live WebSocket delivers. */
  function onPacket(pkt) {
    if (!enabled) return;
    var d = deps();
    if (!d.MS && !d.MCO) return;
    var m = mediaOf(pkt, d.MS, d.MCO);
    if (!m || !seen.add(m.hash)) return;
    addCard(m);
    if (m.tunes.length) enqueue(m.tunes, m.hash);
  }

  root.LiveMedia = {
    mount: mount,
    unmount: unmount,
    setEnabled: setEnabled,
    isEnabled: isEnabled,
    onPacket: onPacket,
    // Tests
    _mediaOf: mediaOf,
    _cardHtml: cardHtml,
    _seenSet: seenSet,
    _state: function () { return { enabled: enabled, soundOn: soundOn, queue: queue.slice(), playing: playing }; },
    STORAGE_KEY: STORAGE_KEY,
    MAX_CARDS: MAX_CARDS,
    MAX_QUEUE: MAX_QUEUE,
  };
})(typeof window !== 'undefined' ? window : this);
