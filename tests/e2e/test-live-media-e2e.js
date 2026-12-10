/**
 * Live page media window (public/live-media.js) in Chromium with real Web
 * Audio. Packets go through app.js's WebSocket listeners (wsListeners), in
 * the shape the server broadcasts for a decrypted channel message (captured
 * from /ws: data.decoded.payload.{text, sender, channel}, data.hash,
 * data.timestamp), so live.js's handler, the window and meshseq.js all run
 * as they do for a real packet. SQ1.play is wrapped to count passes.
 *
 * The picture step runs where public/mco-image.js is loaded (the fork's
 * combined build, upstream PR #2557) and is skipped otherwise.
 *
 * Needs any fixture server: BASE_URL=http://localhost:13581 node tests/e2e/test-live-media-e2e.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:13581';
const LIVE_URL = BASE + '/#/live';
const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'test-fixtures', 'meshseq', 'test-vectors.json'), 'utf8')).vectors;
const tune = (name) => VECTORS.find((v) => v.name === name).text;
const RINGTONE = tune('demo: ringtone'); // 0:03
const LOOPED = tune('loop flag');        // 0:03, loop flag set

let passed = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.error('  ✗ ' + name + ': ' + e.message); }
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--autoplay-policy=user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));

  console.log('\n=== Live media window E2E against ' + BASE + ' ===');

  let seq = 0;
  // Deliver a decrypted channel message as the server's /ws does.
  const send = (sender, body, hash) => page.evaluate(({ sender, body, hash }) => {
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const msg = { type: 'packet', data: {
      hash, timestamp: now, first_seen: now, observation_count: 1, path_json: '[]', payload_type: 5, route_type: 1,
      raw_hex: '1500' + Array.from(hash).map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
      decoded: { header: { payloadTypeName: 'GRP_TXT' },
        payload: { type: 'CHAN', channel: '#media-e2e', decryptionStatus: 'decrypted', text: sender + ': ' + body, sender } },
    } };
    wsListeners.forEach((fn) => fn(msg)); // eslint-disable-line no-undef
  }, { sender, body, hash: hash || ('e2e' + Date.now().toString(16) + (++seq)) });
  const state = () => page.evaluate(() => {
    const panel = document.getElementById('liveMedia');
    const sound = panel && panel.querySelector('.live-media-sound');
    return {
      loaded: typeof window.LiveMedia === 'object',
      toggle: document.getElementById('liveMediaToggle').checked,
      shown: !!panel && !panel.classList.contains('hidden'),
      sound: sound ? sound.getAttribute('aria-pressed') : null,
      cards: Array.from(document.querySelectorAll('#liveMedia .live-media-card')).map((c) => ({
        sender: (c.querySelector('.live-media-sender') || {}).textContent,
        playing: !!c.querySelector('.sq1-player.sq1-playing'),
      })),
      playing: window.MeshSeq ? window.MeshSeq.playingKey() : null,
      passes: window.__plays || 0,
      audio: window.__sq1ctx ? window.__sq1ctx.state : null,
    };
  });
  const wrapPlay = () => page.evaluate(() => {
    window.__plays = 0;
    const p = window.SQ1.play;
    window.SQ1.play = function (ac) { window.__plays++; window.__sq1ctx = ac; return p.apply(this, arguments); };
  });

  await page.goto(LIVE_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.removeItem('live-media');
    localStorage.setItem('live-controls-expanded', 'true'); // the toggles in view, to click them
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#liveMediaToggle', { state: 'attached' });

  await step('off by default: toggle unchecked, panel hidden, packets add nothing', async () => {
    const s = await state();
    assert(s.loaded && !s.toggle && !s.shown, JSON.stringify(s));
    await send('Eve', RINGTONE);
    const s2 = await state();
    assert(s2.cards.length === 0 && s2.playing === null, JSON.stringify(s2));
  });

  await step('the toggle opens the panel and turns sound on', async () => {
    // A real click (trusted input): it is what lets the page start sound later.
    await page.click('#liveMediaToggle');
    await page.waitForFunction(() => document.querySelector('#liveMedia .live-media-sound[aria-pressed="true"]'));
    const s = await state();
    assert(s.toggle && s.shown && s.sound === 'true', JSON.stringify(s));
    await page.evaluate(() => window.MeshSeq.load());
    await wrapPlay();
  });

  await step('a tune plays by itself with real audio; another observation adds nothing', async () => {
    await send('Eve', RINGTONE, 'e2e-same');
    await send('Eve', RINGTONE, 'e2e-same');
    // playingKey is set as play() starts; the first pass is scheduled only after
    // the AudioContext resumes and the player fits the tune: wait for that pass.
    await page.waitForFunction(() => window.__plays > 0, null, { timeout: 5000 });
    const s = await state();
    assert(s.cards.length === 1 && s.cards[0].sender === 'Eve' && s.cards[0].playing, JSON.stringify(s));
    assert(s.passes === 1 && s.audio === 'running', JSON.stringify(s));
    // the card's player shows the tune's notes, its instrument and a moving
    // playhead (shown on the first animation frame after the pass starts)
    await page.waitForFunction(() => {
      const p = document.querySelector('#liveMedia .sq1-player');
      const c = p && p.querySelector('.sq1-roll canvas');
      return c && c.width > 0 && !p.querySelector('.sq1-head').hidden;
    }, null, { timeout: 5000 });
    const strip = await page.$eval('#liveMedia .sq1-player', (p) => {
      const c = p.querySelector('.sq1-roll canvas');
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let drawn = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 0) drawn++;
      return { drawn, fits: c.clientWidth <= p.clientWidth, voices: p.querySelector('.sq1-voices').textContent, head: !p.querySelector('.sq1-head').hidden };
    });
    assert(strip.drawn > 0 && strip.fits && strip.voices === 'sawtooth lead' && strip.head, JSON.stringify(strip));
  });

  await step('the next tune and a resend of the first queue, and play in turn, each once', async () => {
    await send('Heidi', LOOPED);
    await send('Eve', RINGTONE); // sent again: a new packet
    let s = await state();
    assert(s.cards.length === 3 && s.cards[0].sender === 'Eve' && s.cards[1].sender === 'Heidi', 'newest first: ' + JSON.stringify(s.cards));
    assert(s.cards[2].playing, 'the first tune stopped: ' + JSON.stringify(s));
    await page.waitForFunction(() => window.__plays === 2, null, { timeout: 8000 });
    s = await state();
    assert(s.cards[1].playing && s.cards[1].sender === 'Heidi', 'Heidi not playing: ' + JSON.stringify(s));
    await page.waitForFunction(() => window.__plays === 3, null, { timeout: 8000 });
    s = await state();
    assert(s.cards[0].playing, 'the resend not playing: ' + JSON.stringify(s));
    await page.waitForFunction(() => window.MeshSeq.playingKey() === null, null, { timeout: 8000 });
    assert((await state()).passes === 3, 'the looping tune played more than once');
  });

  await step('Sound off stops the tune; new tunes get cards but stay quiet', async () => {
    await send('Eve', RINGTONE);
    await page.waitForFunction(() => window.MeshSeq.playingKey() !== null);
    await page.click('#liveMedia .live-media-sound');
    let s = await state();
    assert(s.sound === 'false' && s.playing === null, JSON.stringify(s));
    const before = s.passes;
    await send('Heidi', LOOPED);
    await page.waitForTimeout(400);
    s = await state();
    assert(s.cards.length === 5 && s.passes === before && s.playing === null, JSON.stringify(s));
    await page.click('#liveMedia .live-media-sound');
    await page.waitForFunction(() => document.querySelector('#liveMedia .live-media-sound[aria-pressed="true"]'));
  });

  await step('packet sounds (Audio) fade out while a tune plays and come back 1.5 s after it', async () => {
    await page.click('#liveAudioToggle');
    await page.waitForFunction(() => window.MeshAudio.isEnabled() && window.MeshAudio.getVoiceName());
    await page.evaluate(() => {
      window.__notes = 0;
      const v = window._meshAudioVoices[window.MeshAudio.getVoiceName()];
      const p = v.play;
      v.play = function () { window.__notes++; return p.apply(this, arguments); };
    });
    await send('Dave', 'plain traffic before the tune');
    await page.waitForFunction(() => window.__notes > 0, null, { timeout: 5000 }); // the packet path sounds
    await send('Eve', RINGTONE);
    await page.waitForFunction(() => window.MeshSeq.playingKey() !== null, null, { timeout: 5000 });
    assert(await page.evaluate(() => window.MeshAudio.isDucked()), 'not ducked while the tune plays');
    const before = await page.evaluate(() => window.__notes);
    await send('Dave', 'traffic during the tune');
    await send('Dave', 'more traffic during the tune');
    await page.waitForTimeout(500);
    assert(await page.evaluate(() => window.__notes) === before, 'packet notes started during the tune');
    assert(await page.evaluate(() => window.MeshAudio.getVolume()) > 0, 'the volume reads 0 during the tune');
    await page.waitForFunction(() => window.MeshSeq.playingKey() === null, null, { timeout: 8000 });
    assert(await page.evaluate(() => window.MeshAudio.isDucked()), 'came back before the 1.5 s release');
    await page.waitForFunction(() => !window.MeshAudio.isDucked(), null, { timeout: 4000 });
    await page.click('#liveAudioToggle'); // leave Audio as it was
  });

  await step('a picture gets a card and is drawn (where mco-image.js is loaded)', async () => {
    const has = await page.evaluate(() => !!window.CSMcoImage);
    if (!has) { console.log('    (skipped: no mco-image.js in this build)'); return; }
    const img = await page.evaluate(async () => {
      const r = await fetch('/api/channels/' + encodeURIComponent('#mcoimg-e2e') + '/messages?limit=50').catch(() => null);
      const d = r && r.ok ? await r.json() : {};
      const m = (d.messages || []).find((x) => window.CSMcoImage.detect(x.text));
      return m ? m.text : null;
    });
    assert(img, 'no picture message in #mcoimg-e2e (apply test-fixtures/mcoimg/e2e-seed.sql)');
    await send('Zed', img);
    await page.waitForSelector('#liveMedia .live-media-card .mco-image[data-mco-state="drawn"]', { timeout: 15000 });
  });

  await step('the setting is remembered; after a reload sound waits for a click', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#liveMedia .live-media-sound', { state: 'attached' });
    const s = await state();
    assert(s.toggle && s.shown && s.sound === 'false', JSON.stringify(s));
    await page.evaluate(() => window.MeshSeq.load());
    await wrapPlay();
    await send('Eve', RINGTONE);
    await page.waitForTimeout(400);
    assert((await state()).passes === 0, 'played without a click');
    await page.click('#liveMedia .live-media-sound');
    await send('Eve', RINGTONE);
    await page.waitForFunction(() => window.MeshSeq.playingKey() !== null, null, { timeout: 5000 });
  });

  await step('leaving Live stops the tune', async () => {
    await page.evaluate(() => { location.hash = '#/channels'; });
    await page.waitForFunction(() => window.MeshSeq.playingKey() === null);
    await page.goto(LIVE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#liveMedia', { state: 'attached' });
  });

  await step('the panel sits below the Live header, unfolded and folded', async () => {
    const gap = () => page.evaluate(() => document.getElementById('liveMedia').getBoundingClientRect().top -
      document.getElementById('liveHeader').getBoundingClientRect().bottom);
    for (const expanded of ['true', 'false']) {
      await page.evaluate((e) => localStorage.setItem('live-controls-expanded', e), expanded);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#liveMedia .live-media-sound', { state: 'attached' });
      await page.waitForTimeout(500);
      const g = await gap();
      assert(g >= 0 && g < 40, 'expanded=' + expanded + ': gap ' + g);
    }
    await page.evaluate(() => localStorage.setItem('live-controls-expanded', 'true'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#liveMedia .feed-hide-btn');
  });

  await step('close turns it off and keeps it off', async () => {
    await page.click('#liveMedia .feed-hide-btn');
    let s = await state();
    assert(!s.toggle && !s.shown, JSON.stringify(s));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#liveMediaToggle', { state: 'attached' });
    s = await state();
    assert(!s.toggle && !s.shown, 'on again after reload: ' + JSON.stringify(s));
  });

  await step('no page errors', async () => {
    assert(pageErrors.length === 0, pageErrors.join(' | '));
  });

  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
