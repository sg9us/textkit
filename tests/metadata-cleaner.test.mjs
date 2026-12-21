import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const index = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
const moduleSource = await readFile(new URL('../dist/js/metadata-cleaner.js', import.meta.url), 'utf8');
const workerSource = await readFile(new URL('../dist/js/image-cleaner-worker.js', import.meta.url), 'utf8');
const cleanerCss = await readFile(new URL('../dist/css/metadata-cleaner.css', import.meta.url), 'utf8');
const baseCss = await readFile(new URL('../dist/css/base.css', import.meta.url), 'utf8');
const serviceWorker = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8');

test('metadata cleaner is a fourth responsive tool tab with the required controls', () => {
  assert.equal((index.match(/class="tab(?: active)?"/g) || []).length, 4);
  assert.match(index, /id="metadataTab"[^>]*>메타데이터 제거</);
  for (const id of ['metadataDrop', 'metadataFiles', 'metadataProgress', 'metadataList', 'metadataZip', 'metadataClear']) {
    assert.match(index, new RegExp(`id="${id}"`));
  }
  assert.match(index, /이미지에 포함된 생성 프롬프트와 메타데이터를 제거하세요\./);
  assert.match(baseCss, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
});

test('metadata cleaner preserves the source safety and resource limits', () => {
  assert.match(moduleSource, /64 \* 1024 \* 1024/);
  assert.match(moduleSource, /256 \* 1024 \* 1024/);
  assert.match(moduleSource, /MAX_ENTRIES = 100/);
  assert.match(moduleSource, /PROCESS_TIMEOUT = 120000/);
  assert.match(workerSource, /MAX_PIXELS = 25_000_000/);
  assert.match(workerSource, /w > 16384 \|\| h > 16384/);
  assert.match(workerSource, /acTL' \|\| type==='fcTL' \|\| type==='fdAT/);
  assert.match(workerSource, /kind==='ANIM'\|\|kind==='ANMF'/);
  assert.match(workerSource, /alpha<254\?alpha&254:255/);
});

test('cleaner output names are unique PNG names and ZIP runs in-browser', () => {
  assert.match(moduleSource, /`\$\{stem\}_clean\.png`/);
  assert.match(moduleSource, /`\$\{stem\}_clean_\$\{\+\+suffix\}\.png`/);
  assert.match(moduleSource, /function zipBlob\(results\)/);
  assert.doesNotMatch(moduleSource, /fetch\(|XMLHttpRequest|https?:\/\//);
});

test('metadata assets are available to the offline service worker', () => {
  for (const asset of ['./css/metadata-cleaner.css', './js/metadata-cleaner.js', './js/image-cleaner-worker.js']) {
    assert.ok(serviceWorker.includes(`'${asset}'`));
  }
});

test('worker removes PNG text chunks and clears the hidden alpha low bit', async () => {
  const context = {
    self: {}, Blob, Response, CompressionStream, DecompressionStream,
    TextEncoder, Uint8Array, Uint32Array, DataView, String, Math, Error
  };
  vm.runInNewContext(workerSource, context);
  const core = context.CleanerCore;
  assert.ok(core);

  const original = await core.encodePNG(new Uint8Array([20, 40, 60, 253]), 1, 1);
  const encoder = new TextEncoder();
  const type = encoder.encode('tEXt');
  const data = encoder.encode('Comment\0NovelAI prompt');
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(type, 4);
  chunk.set(data, 8);
  view.setUint32(chunk.length - 4, core.crc32(chunk.subarray(4, chunk.length - 4)));
  const withMetadata = new Uint8Array(original.length + chunk.length);
  withMetadata.set(original.subarray(0, original.length - 12));
  withMetadata.set(chunk, original.length - 12);
  withMetadata.set(original.subarray(original.length - 12), original.length - 12 + chunk.length);

  const cleaned = await core.clean(withMetadata.buffer);
  const output = new Uint8Array(cleaned.buffer);
  assert.equal(new TextDecoder().decode(output).includes('NovelAI prompt'), false);
  const decoded = await core.decodePNG(output);
  assert.deepEqual(Array.from(decoded.rgba), [20, 40, 60, 252]);
  assert.equal(cleaned.width, 1);
  assert.equal(cleaned.height, 1);
});

test('worker rejects APNG before frame loss can occur', async () => {
  const context = {
    self: {}, Blob, Response, CompressionStream, DecompressionStream,
    TextEncoder, Uint8Array, Uint32Array, DataView, String, Math, Error
  };
  vm.runInNewContext(workerSource, context);
  const core = context.CleanerCore;
  const original = await core.encodePNG(new Uint8Array([0, 0, 0, 255]), 1, 1);
  const encoder = new TextEncoder();
  const type = encoder.encode('acTL');
  const data = new Uint8Array(8);
  const chunk = new Uint8Array(20);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(type, 4);
  chunk.set(data, 8);
  view.setUint32(16, core.crc32(chunk.subarray(4, 16)));
  const apng = new Uint8Array(original.length + chunk.length);
  apng.set(original.subarray(0, original.length - 12));
  apng.set(chunk, original.length - 12);
  apng.set(original.subarray(original.length - 12), original.length - 12 + chunk.length);
  await assert.rejects(() => core.clean(apng.buffer), /애니메이션 PNG/);
});

