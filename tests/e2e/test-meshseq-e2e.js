/**
 * meshseq tunes (public/meshseq.js) in Channels and the Packets detail pane.
 *
 * Needs the fixture server with test-fixtures/meshseq/e2e-seed.sql applied:
 * #meshseq-e2e holds a plain message (Dave), the ringtone demo (Eve), the
 * traveler demo (Frank), a cut-off sq1 that must stay text (Grace), the
 * loop-flag vector (Heidi), a tune with a message (Kim), one with a chord
 * group (Liam), the ringtone again (Nina), and tunes inside other text: after a reply prefix
 * (Ivan, "@Eve listen: sq1:…"), with text on both sides (Judy) and with "!"
 * typed straight after it (Mia, meshseq 0.11: the "!" stays text). Real Web Audio in Chromium; SQ1.play and SQ1.stop
 * are wrapped to count calls.
 *
 * Usage: BASE_URL=http://localhost:13581 node tests/e2e/test-meshseq-e2e.js
 */
'use strict';
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:13581';
const CHANNEL_URL = BASE + '/#/channels/' + encodeURIComponent('#meshseq-e2e');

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
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
  // localhost is a secure context: Copy uses the Clipboard API, which the test reads back.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));

  console.log('\n=== meshseq tunes E2E against ' + BASE + ' ===');

  // The player of the message sent by `sender`, as data.
  const playerOf = (sender) => page.evaluate((who) => {
    const msg = Array.from(document.querySelectorAll('.ch-msg')).find((m) => m.querySelector('.ch-msg-sender').textContent.trim() === who);
    if (!msg) return null;
    const p = msg.querySelector('.sq1-player');
    return {
      player: !!p,
      bubble: msg.querySelector('.ch-msg-bubble').textContent.trim(),
      info: p ? p.querySelector('.sq1-info').textContent : null,
      playing: p ? p.classList.contains('sq1-playing') : null,
      pressed: p ? p.querySelector('.sq1-toggle').getAttribute('aria-pressed') : null,
      label: p ? p.querySelector('.sq1-toggle').getAttribute('aria-label') : null,
      loop: p ? p.querySelector('.sq1-loop').getAttribute('aria-pressed') : null,
      disabled: p ? p.querySelector('.sq1-toggle').disabled : null,
      textShown: p ? !p.querySelector('.sq1-text').hidden && p.querySelector('.sq1-code').offsetParent !== null : null,
      textExpanded: p ? p.querySelector('.sq1-text-btn').getAttribute('aria-expanded') : null,
      code: p ? p.querySelector('.sq1-code').textContent : null,
      message: p ? p.querySelector('.sq1-message').textContent : null,
      messageShown: p ? !p.querySelector('.sq1-message').hidden : null,
    };
  }, sender);
  const click = (sender, action) => page.evaluate(({ who, act }) => {
    const msg = Array.from(document.querySelectorAll('.ch-msg')).find((m) => m.querySelector('.ch-msg-sender').textContent.trim() === who);
    msg.querySelector('.sq1-player [data-sq1-action="' + act + '"]').click();
  }, { who: sender, act: action });
  // The strip of the player in el (a selector, or a sender's message): painted pixels, instruments, playhead.
  const stripOf = (sender, sel) => page.evaluate(({ who, sel }) => {
    const root = sel ? document.querySelector(sel)
      : Array.from(document.querySelectorAll('.ch-msg')).find((m) => m.querySelector('.ch-msg-sender').textContent.trim() === who);
    const p = root && root.querySelector('.sq1-player');
    const c = p && p.querySelector('.sq1-roll canvas');
    if (!c || !c.width) return { drawn: 0 };
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let drawn = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i] > 0) drawn++;
    const head = p.querySelector('.sq1-head');
    return {
      drawn, width: c.width, cssWidth: c.clientWidth,
      voices: Array.from(p.querySelectorAll('.sq1-voice')).map((v) => v.textContent),
      dot: getComputedStyle(p.querySelector('.sq1-voice'), '::before').backgroundColor,
      head: head.hidden ? null : head.style.transform,
    };
  }, { who: sender, sel: sel || null });

  await step('a channel without tunes never loads the player', async () => {
    await page.goto(BASE + '/#/channels/' + encodeURIComponent('#wardriving'), { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ch-msg', { timeout: 10000 });
    const s = await page.evaluate(() => ({ helper: typeof window.MeshSeq, player: typeof window.SQ1,
      scripts: document.querySelectorAll('script[src*="meshseq-"]').length, ui: document.querySelectorAll('.sq1-player').length }));
    assert(s.helper === 'object', 'meshseq.js not loaded');
    assert(s.player === 'undefined' && s.scripts === 0 && s.ui === 0, JSON.stringify(s));
  });

  await page.goto(CHANNEL_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('.sq1-player:not(.sq1-loading)').length === 9, null, { timeout: 15000 });
  // Count what the page asks of the player.
  await page.evaluate(() => {
    window.__sq1 = { play: 0, stop: 0 };
    const p = window.SQ1.play, s = window.SQ1.stop;
    window.SQ1.play = function () { window.__sq1.play++; return p.apply(this, arguments); };
    window.SQ1.stop = function () { window.__sq1.stop++; return s.apply(this, arguments); };
    // Every oscillator the player makes (it renders ahead in an OfflineAudioContext).
    window.__oscs = [];
    const osc = BaseAudioContext.prototype.createOscillator;
    BaseAudioContext.prototype.createOscillator = function () { const o = osc.apply(this, arguments); window.__oscs.push(o); return o; };
  });

  await step('whole-message tunes become players with their length, tempo and voices', async () => {
    const eve = await playerOf('Eve');
    assert(eve.player && eve.info === '0:03 · 115 bpm · 1 voice', JSON.stringify(eve));
    assert(eve.label === 'Play tune' && eve.pressed === 'false' && !eve.disabled, JSON.stringify(eve));
    const frank = await playerOf('Frank');
    assert(frank.player && / bpm · \d+ voices?/.test(frank.info), JSON.stringify(frank));
    assert((await playerOf('Heidi')).loop === 'true', 'the loop-flag tune does not start with Loop on');
    assert((await playerOf('Eve')).loop === 'false', 'a tune without the flag starts with Loop on');
  });

  await step('meshseq 0.9: a tune\'s message shows under it; a chord group is one voice', async () => {
    const kim = await playerOf('Kim');
    assert(kim.player && kim.messageShown && kim.message === 'happy birthday · bob 🎂', JSON.stringify(kim));
    const eve = await playerOf('Eve');
    assert(!eve.messageShown && eve.message === '', 'a tune without a message shows one: ' + JSON.stringify(eve));
    const liam = await playerOf('Liam');
    assert(liam.player && liam.info === '0:04 · 120 bpm · 3 voices · drums', JSON.stringify(liam));
  });

  await step('the text is hidden at first, and the player loaded once', async () => {
    const eve = await playerOf('Eve');
    assert(eve.textShown === false && eve.textExpanded === 'false', JSON.stringify(eve));
    assert(eve.code === 'sq1:#fKAyc7W0pXd1Em&+"uJPY"', eve.code);
    const n = await page.evaluate(() => document.querySelectorAll('script[src*="meshseq-8d4254dd/sq1-player.js"]').length);
    assert(n === 1, 'player script tags: ' + n);
  });

  await step('Text shows it; it stays open across a redraw; Copy copies it exactly', async () => {
    await click('Eve', 'text');
    let eve = await playerOf('Eve');
    assert(eve.textShown === true && eve.textExpanded === 'true', JSON.stringify(eve));
    assert((await playerOf('Frank')).textShown === false, 'another tune opened too');
    await page.evaluate(() => window._channelsRefreshMessagesForTest && window._channelsRefreshMessagesForTest());
    await page.waitForTimeout(500);
    assert((await playerOf('Eve')).textShown === true, 'closed by the redraw');
    await click('Eve', 'copy');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.sq1-copy')).some((b) => b.textContent === 'Copied'), null, { timeout: 3000 });
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert(clip === 'sq1:#fKAyc7W0pXd1Em&+"uJPY"', 'clipboard: ' + clip);
    await click('Eve', 'text');
    eve = await playerOf('Eve');
    assert(eve.textShown === false && eve.textExpanded === 'false', 'not hidden again');
  });

  await step('a tune inside text: the text around it stays, one player, reply prefix kept', async () => {
    const msg = (who) => page.evaluate((w) => {
      const m = Array.from(document.querySelectorAll('.ch-msg')).find((x) => x.querySelector('.ch-msg-sender').textContent.trim() === w);
      const b = m.querySelector('.ch-msg-bubble');
      return {
        players: b.querySelectorAll('.sq1-player').length,
        around: Array.from(b.querySelectorAll('.sq1-around')).map((x) => x.textContent),
        reply: b.querySelector('.ch-reply-target') ? b.querySelector('.ch-reply-target').textContent : null,
        aroundVisible: Array.from(b.querySelectorAll('.sq1-around')).every((x) => x.offsetParent !== null),
      };
    }, who);
    const ivan = await msg('Ivan');
    assert(ivan.players === 1 && ivan.reply === '@Eve' && JSON.stringify(ivan.around) === '["listen: "]' && ivan.aroundVisible, JSON.stringify(ivan));
    const judy = await msg('Judy');
    assert(judy.players === 1 && JSON.stringify(judy.around) === '["party line "," enjoy!"]' && judy.aroundVisible, JSON.stringify(judy));
    // Copy takes only the tune, not the words around it.
    await click('Judy', 'text');
    await click('Judy', 'copy');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.sq1-copy')).some((b) => b.textContent === 'Copied'), null, { timeout: 3000 });
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert(clip.startsWith('sq1:') && !/party|enjoy|\s/.test(clip), 'clipboard: ' + clip);
    await click('Judy', 'text');
  });

  await step('meshseq 0.11: a "!" typed straight after a tune comes off it and stays text', async () => {
    // Drawn before the player loaded (a loading player that carried the cut form), then switched.
    const mia = await page.evaluate(() => {
      const m = Array.from(document.querySelectorAll('.ch-msg')).find((x) => x.querySelector('.ch-msg-sender').textContent.trim() === 'Mia');
      const b = m.querySelector('.ch-msg-bubble');
      const p = b.querySelector('.sq1-player');
      return {
        players: b.querySelectorAll('.sq1-player').length,
        around: Array.from(b.querySelectorAll('.sq1-around')).map((x) => x.textContent),
        key: p && p.getAttribute('data-sq1'), loading: p && p.classList.contains('sq1-loading'),
        drawn: p && p.querySelector('.sq1-roll canvas').width > 0,
        text: b.textContent.replace(/\s+/g, ' '),
      };
    });
    assert(mia.players === 1 && !mia.loading && mia.drawn, JSON.stringify(mia));
    assert(JSON.stringify(mia.around) === '["tiptoe for you: ","!"]', JSON.stringify(mia.around));
    assert(/^sq1:/.test(mia.key) && !mia.key.endsWith('!'), mia.key);
    assert(await page.evaluate((k) => { try { window.SQ1.decodeText(k); return true; } catch (_) { return false; } }, mia.key), 'the key does not decode');
  });

  await step('the channel list previews the last tune as [Tune]', async () => {
    const row = await page.evaluate(() => {
      const r = Array.from(document.querySelectorAll('.ch-item, .ch-row')).find((x) => x.textContent.includes('#meshseq-e2e'));
      const p = r && r.querySelector('.ch-item-preview, .ch-row-preview');
      return p ? p.textContent.trim() : null;
    });
    assert(row === 'Mia: tiptoe for you: [Tune]!', 'preview: ' + row);
  });

  await step('a cut-off tune and plain text stay text', async () => {
    const grace = await playerOf('Grace');
    assert(grace && !grace.player && grace.bubble.startsWith('sq1:'), JSON.stringify(grace));
    const dave = await playerOf('Dave');
    assert(dave && !dave.player && dave.bubble === 'plain text next to the tunes', JSON.stringify(dave));
  });

  await step('each player shows its notes as a strip and names its instruments', async () => {
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.sq1-roll canvas')).every((c) => c.width > 0), null, { timeout: 5000 });
    const frank = await stripOf('Frank');
    assert(frank.drawn > 200 && frank.width >= frank.cssWidth, JSON.stringify(frank));
    assert(JSON.stringify(frank.voices) === JSON.stringify(['slap bass 2', 'nylon guitar', 'drums']), JSON.stringify(frank.voices));
    assert(frank.dot && frank.dot !== 'rgba(0, 0, 0, 0)', 'no colour dot: ' + frank.dot);
    assert(frank.head === null, 'a playhead before playing');
    const eve = await stripOf('Eve');
    assert(eve.drawn > 0 && JSON.stringify(eve.voices) === JSON.stringify(['sawtooth lead']), JSON.stringify(eve));
    const liam = await stripOf('Liam');
    assert(liam.voices.includes('electric piano 1 (chords)') && liam.voices.length === 4, JSON.stringify(liam.voices));
  });

  await step('Play starts the tune: real audio running, the button shows Stop', async () => {
    await click('Eve', 'toggle');
    await page.waitForFunction(() => window.__sq1.play > 0, null, { timeout: 5000 });
    const eve = await playerOf('Eve');
    assert(eve.playing && eve.pressed === 'true' && eve.label === 'Stop tune', JSON.stringify(eve));
    assert(await page.evaluate(() => window.MeshSeq.playingKey() === 'sq1:#fKAyc7W0pXd1Em&+"uJPY"'));
  });

  await step('one tune at a time: playing another stops the first', async () => {
    const stops = await page.evaluate(() => window.__sq1.stop);
    await click('Frank', 'toggle');
    await page.waitForFunction(() => window.__sq1.play > 1, null, { timeout: 5000 });
    assert(!(await playerOf('Eve')).playing, 'Eve still playing');
    assert((await playerOf('Frank')).playing, 'Frank not playing');
    assert(await page.evaluate((n) => window.__sq1.stop === n + 1, stops), 'the first tune was not stopped');
  });

  await step('meshseq 1.1: Frank\'s tune (traveler) plays with its vibrato, 5.5 Hz', async () => {
    const rates = await page.evaluate(() => window.__oscs.map((o) => o.frequency.value));
    assert(rates.length > 0 && rates.includes(5.5), 'no 5.5 Hz modulator among ' + rates.length + ' oscillators');
  });

  await step('redrawing the list (new messages) keeps the playing state', async () => {
    await page.evaluate(() => window._channelsRefreshMessagesForTest && window._channelsRefreshMessagesForTest());
    await page.waitForTimeout(500);
    const frank = await playerOf('Frank');
    assert(frank.playing && frank.label === 'Stop tune', JSON.stringify(frank));
    assert((await stripOf('Frank')).drawn > 200, 'the redrawn strip is blank');
  });

  await step('while a tune plays its playhead moves across the strip; only on that player', async () => {
    const a = await stripOf('Frank');
    await page.waitForTimeout(400);
    const b = await stripOf('Frank');
    assert(a.head && b.head && a.head !== b.head, 'the playhead did not move: ' + a.head + ' / ' + b.head);
    const x = (t) => Number(/translateX\((\d+)px\)/.exec(t)[1]);
    assert(x(b.head) > x(a.head) && x(b.head) <= b.cssWidth, a.head + ' → ' + b.head);
    assert((await stripOf('Eve')).head === null, 'a playhead on a tune that is not playing');
  });

  await step('Loop toggles, and Stop stops', async () => {
    await click('Frank', 'loop');
    assert((await playerOf('Frank')).loop === 'true');
    await click('Frank', 'toggle');
    assert(!(await playerOf('Frank')).playing);
    assert(await page.evaluate(() => window.MeshSeq.playingKey() === null));
    await page.waitForTimeout(100);
    assert((await stripOf('Frank')).head === null, 'the playhead stayed after Stop');
  });

  await step('the same tune in two messages: play, Loop and Text belong to the one clicked', async () => {
    await click('Eve', 'toggle');
    await page.waitForFunction(() => window.MeshSeq.playingKey() !== null, null, { timeout: 5000 });
    let eve = await playerOf('Eve'), nina = await playerOf('Nina');
    assert(eve.playing && !nina.playing && nina.label === 'Play tune', JSON.stringify({ eve, nina }));
    await page.waitForTimeout(300);
    assert((await stripOf('Nina')).head === null, 'a playhead on the copy that is not playing');
    await click('Nina', 'toggle');
    await page.waitForTimeout(200);
    eve = await playerOf('Eve'); nina = await playerOf('Nina');
    assert(nina.playing && !eve.playing, 'clicking the copy did not move playback to it: ' + JSON.stringify({ eve: eve.playing, nina: nina.playing }));
    await click('Nina', 'loop');
    await click('Nina', 'text');
    eve = await playerOf('Eve'); nina = await playerOf('Nina');
    assert(nina.loop === 'true' && eve.loop === 'false', 'Loop: ' + nina.loop + ' / ' + eve.loop);
    assert(nina.textShown && !eve.textShown, 'Text: ' + nina.textShown + ' / ' + eve.textShown);
    await click('Nina', 'toggle');
    await click('Nina', 'loop');
    await click('Nina', 'text');
    assert(await page.evaluate(() => window.MeshSeq.playingKey() === null));
  });

  await step('a click on a player does not open the sender or change the page', async () => {
    const url = page.url();
    await click('Eve', 'toggle');
    await page.waitForTimeout(200);
    assert(page.url() === url, page.url());
    assert(!(await page.$('#chNodePanel.open, .ch-node-panel.open')), 'node panel opened');
  });

  await step('leaving the page stops the tune', async () => {
    assert(await page.evaluate(() => window.MeshSeq.playingKey() !== null), 'not playing before navigating');
    await page.goto(BASE + '/#/packets', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    assert(await page.evaluate(() => window.MeshSeq.playingKey() === null), 'still playing after navigating');
  });

  await step('Packets detail: "Eve:" and the player, which plays', async () => {
    const hash = await page.evaluate(async () => {
      const r = await fetch('/api/channels/' + encodeURIComponent('#meshseq-e2e') + '/messages?limit=50');
      const d = await r.json();
      const m = (d.messages || []).find((x) => x.sender === 'Eve');
      return m && m.packetHash;
    });
    assert(hash, 'no packet hash for Eve');
    await page.goto(BASE + '/#/packets/' + hash, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.detail-message .sq1-player:not(.sq1-loading)', { timeout: 15000 });
    const d = await page.$eval('.detail-message', (el) => ({ text: el.textContent, info: el.querySelector('.sq1-info').textContent,
      hidden: el.querySelector('.sq1-text').hidden }));
    assert(/Eve:/.test(d.text) && d.info === '0:03 · 115 bpm · 1 voice' && d.hidden === true, JSON.stringify(d));
    // Strips are painted on the frame after the player's markup.
    await page.waitForFunction(() => {
      const c = document.querySelector('.detail-message .sq1-roll canvas');
      return c && c.width && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((x) => x > 0);
    }, null, { timeout: 5000 });
    const strip = await stripOf(null, '.detail-message');
    assert(strip.drawn > 0 && JSON.stringify(strip.voices) === JSON.stringify(['sawtooth lead']), 'no strip in the detail pane: ' + JSON.stringify(strip));
    await page.click('.detail-message .sq1-text-btn');
    assert(await page.$eval('.detail-message .sq1-text', (el) => !el.hidden), 'Text did not open in the detail pane');
    await page.click('.detail-message .sq1-toggle');
    await page.waitForFunction(() => window.MeshSeq.playingKey() !== null, null, { timeout: 5000 });
    await page.click('.detail-message .sq1-toggle');
    assert(await page.evaluate(() => window.MeshSeq.playingKey() === null));
  });

  await step('Packets detail: a tune inside text keeps the text around it', async () => {
    const hash = await page.evaluate(async () => {
      const r = await fetch('/api/channels/' + encodeURIComponent('#meshseq-e2e') + '/messages?limit=50');
      const d = await r.json();
      const m = (d.messages || []).find((x) => x.sender === 'Judy');
      return m && m.packetHash;
    });
    assert(hash, 'no packet hash for Judy');
    await page.goto(BASE + '/#/packets/' + hash, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.detail-message .sq1-player:not(.sq1-loading)', { timeout: 15000 });
    const d = await page.$eval('.detail-message', (el) => ({ text: el.textContent,
      around: Array.from(el.querySelectorAll('.sq1-around')).map((x) => x.textContent), players: el.querySelectorAll('.sq1-player').length }));
    assert(/^\s*Judy:/.test(d.text) && d.players === 1 && JSON.stringify(d.around) === '["party line "," enjoy!"]', JSON.stringify(d));
  });

  await step('Packets detail on a phone: the bottom sheet shows the player (its plain text card stays hidden)', async () => {
    const hashes = await page.evaluate(async () => {
      const r = await fetch('/api/channels/' + encodeURIComponent('#meshseq-e2e') + '/messages?limit=50');
      const d = await r.json();
      const of = (s) => { const m = (d.messages || []).find((x) => x.sender === s); return m && m.packetHash; };
      return { eve: of('Eve'), dave: of('Dave') };
    });
    assert(hashes.eve && hashes.dave, JSON.stringify(hashes));
    const phone = await context.newPage();
    phone.on('pageerror', (e) => pageErrors.push(e.stack || e.message));
    await phone.setViewportSize({ width: 390, height: 844 });
    try {
      await phone.goto(BASE + '/#/packets/' + hashes.eve, { waitUntil: 'domcontentloaded' });
      await phone.waitForSelector('#mobileDetailSheet.open .detail-message .sq1-player:not(.sq1-loading)', { state: 'visible', timeout: 15000 });
      const box = await phone.$eval('#mobileDetailSheet .detail-message .sq1-toggle', (el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; });
      assert(box.w > 0 && box.h > 0, 'play button not laid out: ' + JSON.stringify(box));
      await phone.goto(BASE + '/#/packets/' + hashes.dave, { waitUntil: 'domcontentloaded' });
      await phone.waitForFunction(() => /Dave/.test((document.querySelector('#mobileDetailSheet .detail-message') || {}).textContent || ''), null, { timeout: 15000 });
      const shown = await phone.$eval('#mobileDetailSheet .detail-message', (el) => getComputedStyle(el).display);
      assert(shown === 'none', 'plain message card shown on mobile: ' + shown);
    } finally {
      await phone.close();
    }
  });

  await step('no page errors', async () => {
    assert(pageErrors.length === 0, pageErrors.join(' | '));
  });

  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
