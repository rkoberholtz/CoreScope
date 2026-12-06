/**
 * The region contours' palette (--mc-reach-1..8 in style.css) is themeable
 * like every other colour: the customizer maps it (theme.regionScope1..8),
 * writes an override onto documentElement, and lists the eight colours in
 * its Theme tab, each showing the stylesheet's value until it is changed.
 *
 * Run: node tests/unit/test-scope-contours-theme.js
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

// The stylesheet's palette, as getComputedStyle reports it.
const SHEET = {};
for (let i = 1; i <= 8; i++) SHEET['--mc-reach-' + i] = ' #0' + i + '0' + i + '0' + i;

function loadCustomizer(theme) {
  const storage = {};
  const localStorage = {
    getItem(k) { return k in storage ? storage[k] : null; },
    setItem(k, v) { storage[k] = String(v); },
    removeItem(k) { delete storage[k]; },
    clear() { for (const k in storage) delete storage[k]; },
  };
  const cssProps = {};
  const el = () => ({
    id: '', textContent: '', innerHTML: '', className: '',
    setAttribute: () => {}, appendChild: () => {}, style: {}, addEventListener: () => {},
    querySelectorAll: () => [], querySelector: () => null,
  });
  const ctx = {
    window: { addEventListener: () => {}, dispatchEvent: () => {}, SITE_CONFIG: {}, _SITE_CONFIG_ORIGINAL_HOME: null },
    document: {
      readyState: 'loading',
      createElement: el,
      head: { appendChild: () => {} },
      getElementById: () => null,
      addEventListener: () => {},
      querySelectorAll: () => [],
      querySelector: () => null,
      body: { style: { setProperty: () => {} } },
      documentElement: {
        style: {
          setProperty: (k, v) => { cssProps[k] = v; },
          removeProperty: (k) => { delete cssProps[k]; },
          getPropertyValue: (k) => cssProps[k] || '',
        },
        dataset: { theme },
        getAttribute: () => theme,
      },
    },
    console, localStorage,
    setTimeout: (fn) => fn(), clearTimeout: () => {},
    Date, Math, Array, Object, JSON, String, Number, Boolean,
    parseInt, parseFloat, isNaN, Infinity, NaN, undefined,
    MutationObserver: class { observe() {} },
    HashChangeEvent: class {},
    CustomEvent: class CustomEvent { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
    // An override on documentElement wins over the stylesheet, as in a browser.
    getComputedStyle: () => ({ getPropertyValue: (k) => cssProps[k] || SHEET[k] || '' }),
  };
  ctx.window.localStorage = localStorage;
  ctx.window.getComputedStyle = ctx.getComputedStyle;
  ctx.self = ctx.window;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/payload-labels.js', 'utf8'), ctx, { filename: 'payload-labels.js' });
  vm.runInContext(fs.readFileSync('public/customize-v2.js', 'utf8'), ctx, { filename: 'customize-v2.js' });
  return { api: ctx.window._customizerV2, cssProps, ls: localStorage };
}

console.log('\nRegion contour colours in the customizer\n');

test('THEME_CSS_MAP maps regionScope1..8 to --mc-reach-1..8', () => {
  const { api } = loadCustomizer('light');
  for (let i = 1; i <= 8; i++) {
    assert.strictEqual(api.THEME_CSS_MAP['regionScope' + i], '--mc-reach-' + i);
  }
});

test('every --mc-reach-N the stylesheet defines is mapped', () => {
  const css = fs.readFileSync('public/style.css', 'utf8');
  const defined = Array.from(new Set(css.match(/--mc-reach-\d+(?=\s*:)/g) || []));
  assert.ok(defined.length > 0, 'style.css defines no --mc-reach-N');
  const { api } = loadCustomizer('light');
  const mapped = Object.values(api.THEME_CSS_MAP);
  defined.forEach((v) => assert.ok(mapped.includes(v), v + ' is not in THEME_CSS_MAP'));
});

test('an override is written onto documentElement (light and dark)', () => {
  let r = loadCustomizer('light');
  r.ls.setItem('cs-theme-overrides', JSON.stringify({ theme: { regionScope3: '#abcdef' } }));
  r.api.init({});
  assert.strictEqual(r.cssProps['--mc-reach-3'], '#abcdef');
  r = loadCustomizer('dark');
  r.ls.setItem('cs-theme-overrides', JSON.stringify({ themeDark: { regionScope8: '#112233' } }));
  r.api.init({});
  assert.strictEqual(r.cssProps['--mc-reach-8'], '#112233');
});

test('the Theme tab lists the eight colours with the stylesheet values', () => {
  const { api } = loadCustomizer('light');
  api.init({});
  const html = api.renderTheme();
  assert.ok(/Region contours/.test(html), 'no Region contours group');
  for (let i = 1; i <= 8; i++) {
    const m = new RegExp('data-cv2-field="theme\\.regionScope' + i + '" value="([^"]*)"').exec(html);
    assert.ok(m, 'no picker for regionScope' + i);
    assert.strictEqual(m[1], SHEET['--mc-reach-' + i].trim());
  }
});

test('the Theme tab shows an override instead of the stylesheet value', () => {
  const { api, ls } = loadCustomizer('light');
  ls.setItem('cs-theme-overrides', JSON.stringify({ theme: { regionScope2: '#a1b2c3' } }));
  api.init({});
  const m = /data-cv2-field="theme\.regionScope2" value="([^"]*)"/.exec(api.renderTheme());
  assert.ok(m);
  assert.strictEqual(m[1], '#a1b2c3');
});

test('clearing the override puts the stylesheet colour back without a reload', () => {
  const { api, cssProps, ls } = loadCustomizer('light');
  ls.setItem('cs-theme-overrides', JSON.stringify({ theme: { regionScope5: '#123456' } }));
  api.init({});
  assert.strictEqual(cssProps['--mc-reach-5'], '#123456');
  api.clearOverride('theme', 'regionScope5');
  api.runPipeline();
  assert.strictEqual(cssProps['--mc-reach-5'], undefined, 'the old override is still on documentElement');
});

test('a light-only override does not follow into dark mode', () => {
  const { api, cssProps } = loadCustomizer('dark');
  api.init({});
  cssProps['--mc-reach-1'] = '#654321'; // left by the light theme
  api.applyCSS({ theme: {}, themeDark: {} }, {});
  assert.strictEqual(cssProps['--mc-reach-1'], undefined);
});

console.log('\n' + passed + '/' + (passed + failed) + ' tests passed');
process.exit(failed > 0 ? 1 : 0);
