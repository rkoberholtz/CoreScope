'use strict';
// Unit tests for scope-geometry.js on its own: the geometry the region
// contours draw with, loaded without scope-contours.js, so it is proven to
// stand alone.
const REPO_ROOT = require('path').resolve(__dirname, '..', '..');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (e) { failed++; console.log(`  ❌ ${name}: ${e.message}`); }
}

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, 'public', 'scope-geometry.js'), 'utf8'), sandbox);
const G = sandbox.window.ScopeGeometry;

const O = { lat: 45.0, lon: -100.0 };
function offset(p, eastM, northM) {
  return { lat: p.lat + northM / 111320, lon: p.lon + eastM / (111320 * Math.cos(p.lat * Math.PI / 180)) };
}
// Metres east/north of O, the way the module projects.
function local(pt) {
  return [(pt[1] - O.lon) * 111320 * Math.cos(O.lat * Math.PI / 180), (pt[0] - O.lat) * 111320];
}
function metres(a, b) { const p = local(a), q = local(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); }
function area(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = local(ring[j]), b = local(ring[i]);
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}
const plain = (r) => JSON.parse(JSON.stringify(r));
const circ = (p, r) => G.circle(p.lat, p.lon, r);
const circles = (pts, r) => pts.map(p => circ(p, r));
const inside = (rings, p) => G.inRings(rings, p.lat, p.lon);
// Seeded random numbers, so a failure reproduces.
function prng(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return x / 4294967296; }; }
// Does a ring cross itself (two edges that are not neighbours intersect)?
function selfCrosses(ring) {
  const pts = ring.map(local), n = pts.length;
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = pts[j], d = pts[(j + 1) % n];
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
    }
  }
  return false;
}

console.log('\n=== scope-geometry.js ===');

test('loads on its own and exposes its API, and nothing of the octagons', () => {
  assert.ok(G, 'window.ScopeGeometry not defined');
  for (const fn of ['circle', 'wrapShapes', 'contourShapes', 'inRings', 'ringsBounds']) assert.strictEqual(typeof G[fn], 'function', fn);
  for (const gone of ['octagon', 'roundedOctagon', 'tube', 'linkShapes', 'outline', 'inAny', 'scopeHull', 'roundOut']) assert.strictEqual(G[gone], undefined, gone);
  assert.strictEqual(G.mPerDeg, 111320);
  assert.strictEqual(G.wrapGapM, 15000);
});

test('circle: the same radius every way', () => {
  const c = circ(O, 4000);
  assert.strictEqual(c.uniform, true);
  assert.strictEqual(c.minExt, 4000); assert.strictEqual(c.maxExt, 4000);
  assert.ok(Array.from(c.ext).every(v => v === 4000));
});

test('a lone circle wraps to itself: one anticlockwise ring at its radius', () => {
  for (const r of [500, 4000, 30000]) {
    const rings = G.wrapShapes([circ(O, r)]);
    assert.strictEqual(rings.length, 1, r + ' m');
    const d = rings[0].map(p => metres(p, [O.lat, O.lon]));
    assert.ok(Math.min(...d) > r * 0.995 && Math.max(...d) < r * 1.005, r + ' m: ' + Math.min(...d).toFixed(0) + '-' + Math.max(...d).toFixed(0));
    assert.ok(area(rings[0]) > 0, 'anticlockwise');
  }
});

test('wrapShapes joins circles closer than the gap and leaves farther ones apart', () => {
  // 4 km circles: 20 km apart is a 12 km gap, 30 km apart a 22 km one.
  assert.strictEqual(G.wrapShapes(circles([O, offset(O, 20000, 0)], 4000)).length, 1);
  assert.strictEqual(G.wrapShapes(circles([O, offset(O, 30000, 0)], 4000)).length, 2);
});

test('two joined circles are joined at their full width, within 30 m of their edge', () => {
  const b = offset(O, 20000, 0);
  const rings = G.wrapShapes(circles([O, b], 4000));
  for (const n of [0, 3800, -3800]) assert.ok(inside(rings, offset(O, 10000, n)), 'middle at ' + n);
  for (const n of [4200, -4200]) assert.ok(!inside(rings, offset(O, 10000, n)), 'past the edge at ' + n);
  // Round the far sides the outline is the circles' own edge.
  for (const p of rings[0]) {
    const x = local(p)[0];
    if (x > 0 && x < 20000) continue;
    const d = Math.min(metres(p, [O.lat, O.lon]), metres(p, [b.lat, b.lon]));
    assert.ok(Math.abs(d - 4000) < 30, 'cap ' + d.toFixed(0) + ' m');
  }
});

test('the gap is measured between edges, not between centres', () => {
  // 30 km apart, but 8 km circles: a 14 km gap.
  assert.strictEqual(G.wrapShapes(circles([O, offset(O, 30000, 0)], 8000)).length, 1);
});

test('the middle of a group is filled, and a bay narrower than 15 km too', () => {
  const tri = [O, offset(O, 12000, 0), offset(O, 6000, 10000)];
  const rings = G.wrapShapes(circles(tri, 1000));
  assert.strictEqual(rings.length, 1);
  assert.ok(inside(rings, offset(O, 6000, 3300)), 'the middle of the triangle is outside');
  // A U of members 6 km apart, 12 km across (a 10 km gap): its bay is filled.
  const u = [[0, 0], [6000, 0], [12000, 0], [0, 6000], [12000, 6000], [0, 12000], [12000, 12000]].map(p => offset(O, p[0], p[1]));
  assert.ok(inside(G.wrapShapes(circles(u, 1000)), offset(O, 6000, 9000)), 'the bay is outside');
});

test('contourShapes is the bare union: it does not fill the gap the wrap does', () => {
  const pts = [O, offset(O, 20000, 0)];
  const mid = offset(O, 10000, 0);
  assert.strictEqual(G.contourShapes(circles(pts, 4000)).length, 2);
  assert.ok(!inside(G.contourShapes(circles(pts, 4000)), mid));
  assert.ok(inside(G.wrapShapes(circles(pts, 4000)), mid));
});

test('the wrap holds every member\'s whole circle', () => {
  const rnd = prng(11);
  const shapes = [];
  for (let i = 0; i < 25; i++) shapes.push(circ(offset(O, (rnd() - 0.5) * 60000, (rnd() - 0.5) * 60000), 1000 + rnd() * 9000));
  const wrap = G.wrapShapes(shapes);
  for (const s of shapes) {
    for (let k = 0; k < 16; k++) {
      const t = 2 * Math.PI * k / 16, q = offset(s, Math.cos(t) * s.maxExt * 0.98, Math.sin(t) * s.maxExt * 0.98);
      assert.ok(inside(wrap, q), 'a point of a member\'s circle is outside the wrap');
    }
  }
});

test('wrap rings never cross themselves', () => {
  const rnd = prng(3);
  const shapes = [];
  for (let i = 0; i < 40; i++) shapes.push(circ(offset(O, (rnd() - 0.5) * 70000, (rnd() - 0.5) * 70000), 1000 + rnd() * 6000));
  const rings = G.wrapShapes(shapes);
  assert.ok(rings.length >= 1);
  rings.forEach((r, i) => assert.ok(!selfCrosses(r), 'ring ' + i + ' crosses itself'));
});

test('co-located and collinear members do not break the wrap', () => {
  assert.strictEqual(G.wrapShapes(circles([O, O, O], 1000)).length, 1);
  const line = [0, 10000, 20000, 30000].map(x => offset(O, x, 0));
  assert.strictEqual(G.wrapShapes(circles(line, 1000)).length, 1, 'collinear members 8 km apart should be one area');
  assert.deepStrictEqual(plain(G.wrapShapes([])), []);
});

test('inRings is even-odd (a hole is outside) and ringsBounds boxes the rings', () => {
  const outer = G.wrapShapes([circ(O, 4000)])[0], hole = G.wrapShapes([circ(O, 1000)])[0];
  assert.ok(!inside([outer, hole], O), 'inside the hole');
  assert.ok(inside([outer, hole], offset(O, 2500, 0)));
  assert.ok(!inside([outer, hole], offset(O, 0, 9000)));
  const box = plain(G.ringsBounds([outer]));
  assert.ok(box[0] < O.lat && box[2] > O.lat && box[1] < O.lon && box[3] > O.lon);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
