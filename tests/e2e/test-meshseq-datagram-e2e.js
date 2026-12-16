/**
 * meshseq tunes sent as channel data (GRP_DATA 0x0180), which the ingestor
 * stores with the text and sender of a chat tune (cmd/ingestor/meshseq_datagram.go):
 * they play inline in Channels, in the Packets detail pane (desktop and the
 * mobile sheet) and in the Live media window, like tunes sent as text.
 *
 * Runs on the fork's combined build (public/meshseq.js, public/live-media.js
 * and upstream PR #2557's GRP_DATA channel rows). Needs the fixture server
 * with test-fixtures/meshseq/datagram-seed.sql applied: #meshseq-dg holds
 * Dave's text message, Eve's (ringtone) and Peggy's (traveler) datagram
 * tunes, and Oscar's 0x0180 datagram in another app's format, which must
 * stay out of the channel and show no player.
 *
 * Usage: BASE_URL=http://localhost:13581 node tests/e2e/test-meshseq-datagram-e2e.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:13581';
const CHANNEL_URL = BASE + '/#/channels/' + encodeURIComponent('#meshseq-dg');
const FIXTURES = path.join(__dirname, '..', '..', 'test-fixtures', 'meshseq');

// The seed's rows by id: hash and the decoded_json the ingestor stored.
const ROWS = {};
const SEED = fs.readFileSync(path.join(FIXTURES, 'datagram-seed.sql'), 'utf8');
for (const m of SEED.matchAll(/VALUES \((-\d+),'([0-9a-fA-F]+)','([0-9a-f]+)',.*?,1,(\d),0,'(\{.*?\})',/g)) {
  ROWS[m[1]] = { raw: m[2], hash: m[3], type: Number(m[4]), decoded: JSON.parse(m[5].replace(/''/g, "'")) };
}
const EVE = ROWS['-1000302'];
const PEGGY = ROWS['-1000303'];
const OSCAR = ROWS['-1000304'];
const CASES = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'datagrams.json'), 'utf8')).cases;
const RINGTONE = CASES.find((c) => c.name === 'vector 35: demo: ringtone').text;

let passed = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.error('  ✗ ' + name + ': ' + e.message); }
}
function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }

(async () => {
  assert(EVE && PEGGY && OSCAR, 'datagram-seed.sql: rows -1000302..-1000304 not found');
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));

  console.log('\n=== meshseq datagram tunes E2E against ' + BASE + ' ===');

  const wrapPlay = () => page.evaluate(() => {
    window.__plays = 0;
    const p = window.SQ1.play;
    window.SQ1.play = function () { window.__plays++; return p.apply(this, arguments); };
  });
  const messages = () => page.evaluate(() => Array.from(document.querySelectorAll('.ch-msg')).map((m) => {
    const p = m.querySelector('.sq1-player');
    return {
      sender: m.querySelector('.ch-msg-sender').textContent.trim(),
      player: !!p,
      info: p ? p.querySelector('.sq1-info').textContent : null,
      code: p ? p.querySelector('.sq1-code').textContent : null,
    };
  }));

  await step('the seed is what the ingestor stores: GRP_DATA rows with the tune as text', async () => {
    assert(EVE.type === 6 && EVE.decoded.dataType === 384 && EVE.decoded.text === 'Eve: ' + RINGTONE, JSON.stringify(EVE.decoded));
    assert(OSCAR.type === 6 && !OSCAR.decoded.text, JSON.stringify(OSCAR.decoded));
  });

  await page.goto(CHANNEL_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('.sq1-player:not(.sq1-loading)').length === 2, null, { timeout: 15000 });

  await step('Channels: both datagram tunes are players under their senders; Oscar\'s datagram is not listed', async () => {
    const ms = await messages();
    const senders = ms.map((m) => m.sender);
    assert(JSON.stringify(senders) === JSON.stringify(['Dave', 'Eve', 'Peggy']), JSON.stringify(ms));
    const eve = ms[1];
    assert(eve.player && eve.info === '0:03 · 115 bpm · 1 voice' && eve.code === RINGTONE, JSON.stringify(eve));
    assert(ms[2].player && !ms[0].player, JSON.stringify(ms));
  });

  await step('Channels: Play plays a datagram tune', async () => {
    await wrapPlay();
    await page.evaluate(() => {
      const m = Array.from(document.querySelectorAll('.ch-msg')).find((x) => x.querySelector('.ch-msg-sender').textContent.trim() === 'Eve');
      m.querySelector('.sq1-player [data-sq1-action="toggle"]').click();
    });
    await page.waitForFunction(() => window.__plays > 0 && document.querySelector('.sq1-player.sq1-playing'), null, { timeout: 5000 });
    await page.evaluate(() => window.MeshSeq.stop());
  });

  const detail = () => page.evaluate(() => {
    const box = document.querySelector('.detail-message');
    const p = box && box.querySelector('.sq1-player');
    return {
      box: !!box, sq1: box ? box.classList.contains('has-sq1') : false, player: !!p,
      visible: !!(p && p.offsetParent !== null && p.getBoundingClientRect().height > 0),
      text: box ? box.textContent.trim().slice(0, 40) : null,
    };
  });

  await step('Packets: the datagram\'s detail pane shows "Eve:" and its player', async () => {
    await page.goto(BASE + '/#/packets/' + EVE.hash, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('.detail-message .sq1-player:not(.sq1-loading)'), null, { timeout: 15000 });
    const d = await detail();
    assert(d.sq1 && d.player && d.visible && d.text.indexOf('Eve:') === 0, JSON.stringify(d));
  });

  await step('Packets: another app\'s 0x0180 datagram shows no player', async () => {
    await page.goto(BASE + '/#/packets/' + OSCAR.hash, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.detail-hex, .hex-breakdown, #pktRight .detail, .packet-detail', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    const d = await detail();
    assert(!d.player && !d.sq1, JSON.stringify(d));
  });

  await step('Packets on a phone: the mobile sheet shows the datagram\'s player', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BASE + '/#/packets/' + PEGGY.hash, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const p = document.querySelector('.detail-message .sq1-player:not(.sq1-loading)');
      return p && p.offsetParent !== null;
    }, null, { timeout: 15000 });
    const d = await detail();
    assert(d.visible && d.text.indexOf('Peggy:') === 0, JSON.stringify(d));
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  await step('Live: a datagram tune from /ws is carded in the media window and plays by itself', async () => {
    await page.goto(BASE + '/#/live', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.removeItem('live-media');
      localStorage.setItem('live-controls-expanded', 'true');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#liveMediaToggle', { state: 'attached' });
    await page.click('#liveMediaToggle'); // trusted input, so sound may start
    await page.waitForFunction(() => document.querySelector('#liveMedia .live-media-sound[aria-pressed="true"]'));
    await page.evaluate(() => window.MeshSeq.load());
    await wrapPlay();
    // The packet as the server broadcasts it: decoded.payload is the stored decoded_json.
    await page.evaluate((row) => {
      const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
      const msg = { type: 'packet', data: {
        hash: row.hash, timestamp: now, first_seen: now, observation_count: 1, path_json: '[]', payload_type: 6, route_type: 1,
        raw_hex: row.raw, decoded: { header: { payloadTypeName: 'GRP_DATA' }, payload: row.decoded },
      } };
      wsListeners.forEach((fn) => fn(msg)); // eslint-disable-line no-undef
    }, EVE);
    await page.waitForFunction(() => window.__plays > 0, null, { timeout: 8000 });
    const cards = await page.evaluate(() => Array.from(document.querySelectorAll('#liveMedia .live-media-card')).map((c) => ({
      sender: (c.querySelector('.live-media-sender') || {}).textContent,
      player: !!c.querySelector('.sq1-player'),
    })));
    assert(cards.length === 1 && cards[0].sender === 'Eve' && cards[0].player, JSON.stringify(cards));
    await page.evaluate(() => window.MeshSeq.stop());
  });

  await step('no page errors', async () => {
    assert(pageErrors.length === 0, pageErrors.join('\n'));
  });

  await browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
