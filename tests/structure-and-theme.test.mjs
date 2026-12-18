import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';

const read = (path) => readFile(new URL(`../dist/${path}`, import.meta.url), 'utf8');
const index = await read('index.html');
const sw = await read('sw.js');
const tokens = await read('css/tokens.css');
const maker = await read('js/webp-maker.js');

function loadThemeBoot(stored) {
  const documentElement = { dataset: {} };
  const context = {
    window: {},
    document: { documentElement },
    localStorage: { getItem: () => stored },
    Object
  };
  vm.runInNewContext(readFileSyncSource, context);
  return { theme: context.window.TEXTKIT_THEME, applied: documentElement.dataset.theme };
}
const readFileSyncSource = await read('js/theme-boot.js');

test('index.html keeps markup only: no inline styles or inline app script', () => {
  assert.doesNotMatch(index, /<style>/);
  assert.doesNotMatch(index, /<script type="module">/);
  assert.match(index, /<script type="module" src="\.\/js\/app\.js\?v=/);
});

test('every stylesheet and script is linked and cached by the service worker', async () => {
  const cssFiles = (await readdir(new URL('../dist/css/', import.meta.url))).filter((f) => f.endsWith('.css'));
  const jsFiles = (await readdir(new URL('../dist/js/', import.meta.url))).filter((f) => f.endsWith('.js'));
  for (const file of cssFiles) {
    assert.match(index, new RegExp(`href="\\./css/${file.replace('.', '\\.')}\\?v=`), `${file} is linked`);
    assert.ok(sw.includes(`'./css/${file}'`), `${file} is in APP_SHELL`);
  }
  for (const file of jsFiles) assert.ok(sw.includes(`'./js/${file}'`), `${file} is in APP_SHELL`);
});

test('release version is identical across config, cache, asset query strings and changelog', async () => {
  const version = (await read('js/config.js')).match(/version: '([\d.]+)'/)[1];
  assert.ok(sw.includes(`v${version}\``), 'CACHE_NAME');
  const sources = [index, await read('js/app.js'), await read('js/doc-md.js'), await read('js/webp-maker.js')];
  for (const source of sources) for (const [, v] of source.matchAll(/\?v=([\d.]+)/g)) assert.equal(v, version);
  const changelog = await read('js/changelog.js');
  assert.equal(changelog.match(/version: '([\d.]+)'/)[1], version);
});

test('theme boot normalizes stored values and keeps legacy light/dark settings', () => {
  assert.equal(loadThemeBoot('dark').applied, 'dark');
  assert.equal(loadThemeBoot('pink').applied, 'pink');
  assert.equal(loadThemeBoot('green').applied, 'green');
  assert.equal(loadThemeBoot('light').applied, 'light');
  assert.equal(loadThemeBoot(null).applied, 'light');
  assert.equal(loadThemeBoot('sepia').applied, 'light');
});

test('settings offers exactly the themes defined in theme-boot', () => {
  const { theme } = loadThemeBoot(null);
  const options = [...index.matchAll(/data-theme-option="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(options, Object.keys(theme.THEMES));
  assert.match(index, /role="radiogroup"/);
  assert.doesNotMatch(index, /id="themeToggle"/);
});

test('pink and green palettes use the confirmed muted colors', () => {
  const palettes = {
    pink: ['#faf3f6', '#f8e6ee', '#f5d6e3', '#f0bed4', '#e8a5c4', '#d68bae', '#ae708d', '#80566a', '#523744', '#2e2227'],
    green: ['#f1f7f2', '#e2f0e5', '#cde8d3', '#b0dbba', '#91cda0', '#73b886', '#5d956c', '#496f53', '#2f4735', '#1e2921']
  };
  const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];
  for (const [name, colors] of Object.entries(palettes)) {
    const block = tokens.split(`:root[data-theme="${name}"] {`)[1].split('}')[0].toLowerCase();
    steps.forEach((step, i) => assert.match(block, new RegExp(`--p${step}: ${colors[i]};`), `${name} ${step}`));
  }
});

test('frame selection swaps delete-all for clear-selection and delete-selected', () => {
  const actions = index.match(/<div class="webp-quickbar-actions">[\s\S]*?<\/div>/)[0];
  const order = ['sortFrames', 'clearFrameSelection', 'deleteSelectedFrames', 'deleteAllFrames'].map((id) => actions.indexOf(`id="${id}"`));
  assert.ok(order.every((position, i) => position > (order[i - 1] ?? -1)), 'button order');
  const body = maker.match(/function updateSelectionActions\(\) \{([\s\S]*?)\n  \}/)[1];
  assert.match(body, /clearSelectionButton\.hidden = !hasSelection/);
  assert.match(body, /deleteSelectedButton\.hidden = !hasSelection/);
  assert.match(body, /deleteAllButton\.hidden = hasSelection/);
  assert.match(maker, /function clearFrameSelection\(\) \{\s*state\.selectedIds\.clear\(\);/);
});
