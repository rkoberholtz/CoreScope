/* test-map-page-overlays.js: a page's own overlays in the layers menu
 * (MC_attachAutoTiles opts.pageOverlays, map-tile-providers.js).
 *
 * Runs the real Leaflet and the real public/map-tile-providers.js in jsdom:
 *   - the entry is listed in the Overlays group, after the tile overlays,
 *     labelled and titled, checked as `on` says
 *   - the group is there with no tile overlay at all
 *   - a click calls onChange and never writes 'mc-tile-overlays'
 *   - the list rebuilt when the config arrives keeps the entry and its state
 *   - destroy does not call onChange (the page tearing its map down)
 *   - bad entries are skipped; maps without a picker list none
 *
 * Runs via: node tests/e2e/test-map-page-overlays.js (needs jsdom: not in test-all.sh,
 * whose job has no npm install; listed under domIntegration)
 */
'use strict';
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const LEAFLET = fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'leaflet-1.9.4', 'leaflet.js'), 'utf8');
const TILES = fs.readFileSync(path.join(ROOT, 'public', 'map-tile-providers.js'), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✅ ' + name); }
  catch (e) { failed++; console.log('  ❌ ' + name + ': ' + e.message); }
}

// One page: Leaflet + the tile module, a map, and the calls onChange got.
function page(opts) {
  opts = opts || {};
  const dom = new JSDOM('<!doctype html><div id="m" style="width:400px;height:300px"></div>',
    { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  if (opts.mapCfg) w.MC_MAP_CFG = opts.mapCfg;
  w.eval(LEAFLET);
  w.eval(TILES);
  const map = w.L.map(w.document.getElementById('m')).setView([40, -75], 9);
  const calls = [];
  const entries = opts.entries || [{ id: 'region-contours', label: 'Region contours', title: 'Where each scope is',
    on: !!opts.on, onChange: (on) => calls.push(on) }];
  const tiles = w.MC_attachAutoTiles(map, { controlPosition: opts.noPicker ? undefined : 'topleft', pageOverlays: entries });
  const box = () => w.document.querySelector('[data-page-overlay-id="region-contours"]');
  return { w, map, calls, tiles, box };
}

function groupLabels(w) {
  const g = w.document.querySelector('fieldset.mc-tile-overlays');
  if (!g) return null;
  return Array.from(g.querySelectorAll('label')).map(l => l.textContent.trim());
}

console.log('\n=== Page overlays in the layers menu ===');

test('listed in the Overlays group with its label and title, even with no tile overlay', () => {
  const p = page();
  assert.deepStrictEqual(groupLabels(p.w), ['Region contours']);
  assert.strictEqual(p.box().title, 'Where each scope is');
  assert.strictEqual(p.box().querySelector('input').checked, false);
});

test('starts ticked when on', () => {
  const p = page({ on: true });
  assert.strictEqual(p.box().querySelector('input').checked, true);
  assert.deepStrictEqual(p.calls, [], 'restoring is not a user change');
});

test('listed after the tile overlays', () => {
  const p = page({ mapCfg: { tiles: { custom: [{ id: 'labels', label: 'My labels', overlay: true,
    url: 'https://tiles.example.org/{z}/{x}/{y}.png', attribution: 'x' }] } } });
  assert.deepStrictEqual(groupLabels(p.w), ['My labels', 'Region contours']);
});

test('a click calls onChange and leaves the shared overlay preference alone', () => {
  const p = page();
  p.box().querySelector('input').click();
  assert.deepStrictEqual(p.calls, [true]);
  p.box().querySelector('input').click();
  assert.deepStrictEqual(p.calls, [true, false]);
  assert.strictEqual(p.w.localStorage.getItem('mc-tile-overlays'), null);
});

test('the list rebuilt when the config arrives keeps the entry and its state', () => {
  const p = page();
  p.box().querySelector('input').click();
  p.w.MC_MAP_CFG = { tiles: {} };
  p.w.MC_initTileRegistry(true); // fires mc-tile-provider-changed {fromConfig}
  assert.ok(p.box(), 'entry still listed');
  assert.strictEqual(p.box().querySelector('input').checked, true);
  p.box().querySelector('input').click();
  assert.deepStrictEqual(p.calls, [true, false], 'one call per click after the rebuild');
});

test('destroy removes the entry without calling onChange', () => {
  const p = page({ on: true });
  p.tiles.destroy();
  assert.deepStrictEqual(p.calls, []);
  assert.strictEqual(p.box(), null);
});

test('bad entries are skipped; a map without a picker lists none', () => {
  const bad = page({ entries: [{ id: 'Bad Id', label: 'x', onChange() {} }, { id: 'ok', label: '', onChange() {} },
    { id: 'nofn', label: 'x' }, null] });
  assert.strictEqual(bad.w.document.querySelector('[data-page-overlay-id]'), null);
  const none = page({ noPicker: true });
  assert.strictEqual(none.w.document.querySelector('.leaflet-control-layers'), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
