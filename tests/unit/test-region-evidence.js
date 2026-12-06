/**
 * region-evidence.js: the one implementation of "does this node have
 * evidence for a region scope", shared by the map's region filter (map.js)
 * and the region contours (scope-contours.js).
 *
 * Run: node tests/unit/test-region-evidence.js
 */
'use strict';
const vm = require('vm');
const fs = require('fs');
const assert = require('assert');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}: ${e.message}`); }
}

function load(files) {
  const ctx = { window: {}, setTimeout, clearTimeout, URLSearchParams, escapeHtml: (s) => String(s) };
  vm.createContext(ctx);
  files.forEach((f) => vm.runInContext(fs.readFileSync('public/' + f, 'utf8'), ctx, { filename: f }));
  return ctx.window;
}

const RE = load(['region-evidence.js']).RegionEvidence;
const plain = (o) => JSON.parse(JSON.stringify(o));

console.log('\nregion-evidence.js\n');

test('loads on its own and exposes the helpers', () => {
  assert.ok(RE, 'window.RegionEvidence missing');
  assert.strictEqual(typeof RE.normRegion, 'function');
  assert.strictEqual(typeof RE.nodeRegionEvidence, 'function');
});

test('normRegion strips one leading # and nothing else', () => {
  assert.strictEqual(RE.normRegion('#nyc'), 'nyc');
  assert.strictEqual(RE.normRegion('nyc'), 'nyc');
  assert.strictEqual(RE.normRegion('##x'), '#x');
  assert.strictEqual(RE.normRegion('NYC'), 'NYC');
  assert.strictEqual(RE.normRegion(null), '');
  assert.strictEqual(RE.normRegion(undefined), '');
});

test('nodeRegionEvidence reports declared and observed separately', () => {
  const n = { declared_regions: ['be'], transported_scopes: ['#de'] };
  assert.deepStrictEqual(plain(RE.nodeRegionEvidence(n, '#be')), { declared: true, observed: false });
  assert.deepStrictEqual(plain(RE.nodeRegionEvidence(n, 'de')), { declared: false, observed: true });
  assert.deepStrictEqual(plain(RE.nodeRegionEvidence(n, 'fr')), { declared: false, observed: false });
});

test('nodeRegionEvidence tolerates missing or malformed fields', () => {
  assert.deepStrictEqual(plain(RE.nodeRegionEvidence(null, 'be')), { declared: false, observed: false });
  assert.deepStrictEqual(plain(RE.nodeRegionEvidence({}, 'be')), { declared: false, observed: false });
  assert.deepStrictEqual(plain(RE.nodeRegionEvidence({ declared_regions: 'be' }, 'be')), { declared: false, observed: false });
  assert.deepStrictEqual(plain(RE.nodeRegionEvidence({ declared_regions: ['be'] }, '')), { declared: false, observed: false });
});

test('scope-contours.js uses this implementation, not a copy of its own', () => {
  const w = load(['region-evidence.js', 'scope-geometry.js', 'scope-contours.js']);
  assert.strictEqual(w.ScopeContours.normRegion, w.RegionEvidence.normRegion);
  assert.strictEqual(w.ScopeContours.nodeRegionEvidence, w.RegionEvidence.nodeRegionEvidence);
  const src = fs.readFileSync('public/scope-contours.js', 'utf8') + fs.readFileSync('public/map.js', 'utf8');
  assert.ok(!/function normRegion\s*\(s\)\s*\{\s*s =/.test(src), 'a copy of normRegion is back');
  assert.ok(!/function nodeRegionEvidence\(n, region\)\s*\{\s*var want/.test(src), 'a copy of nodeRegionEvidence is back');
});

test('index.html loads it before map.js and scope-contours.js', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const at = (f) => html.indexOf('src="' + f + '?v=__BUST__"');
  assert.ok(at('region-evidence.js') > 0, 'region-evidence.js not loaded with ?v=__BUST__');
  assert.ok(at('region-evidence.js') < at('scope-contours.js'));
  assert.ok(at('region-evidence.js') < at('map.js'));
});

console.log('\n' + passed + '/' + (passed + failed) + ' tests passed');
process.exit(failed > 0 ? 1 : 0);
