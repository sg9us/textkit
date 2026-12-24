import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createStoredZip, frameZipName, isAnimatedWebP, parseAnimatedWebP } from '../dist/js/webp-animation.js';

const index = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
const maker = await readFile(new URL('../dist/js/webp-maker.js', import.meta.url), 'utf8');

const ascii = (text) => Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
const u24 = (value) => Uint8Array.of(value & 255, value >>> 8 & 255, value >>> 16 & 255);
const u32 = (value) => Uint8Array.of(value & 255, value >>> 8 & 255, value >>> 16 & 255, value >>> 24 & 255);
const concat = (parts) => {
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
};
const chunk = (type, payload) => concat([ascii(type), u32(payload.length), payload, ...(payload.length & 1 ? [Uint8Array.of(0)] : [])]);

function animatedFixture() {
  const vp8x = concat([Uint8Array.of(0x12, 0, 0, 0), u24(319), u24(239)]);
  const anim = Uint8Array.of(0, 0, 0, 0, 0, 0);
  const frame = ({ x, y, width, height, delay, flags }) => chunk('ANMF', concat([
    u24(x / 2), u24(y / 2), u24(width - 1), u24(height - 1), u24(delay), Uint8Array.of(flags),
    chunk('VP8L', Uint8Array.of(0x2f, 0, 0, 0, 0))
  ]));
  const body = concat([
    chunk('VP8X', vp8x),
    chunk('ANIM', anim),
    frame({ x: 0, y: 0, width: 320, height: 240, delay: 120, flags: 0 }),
    frame({ x: 20, y: 40, width: 100, height: 80, delay: 450, flags: 3 })
  ]);
  return concat([ascii('RIFF'), u32(body.length + 4), ascii('WEBP'), body]);
}

test('animated WebP parser preserves canvas, frame placement, timing and composition flags', () => {
  const bytes = animatedFixture();
  assert.equal(isAnimatedWebP(bytes), true);
  const parsed = parseAnimatedWebP(bytes);
  assert.deepEqual({ width: parsed.width, height: parsed.height }, { width: 320, height: 240 });
  assert.equal(parsed.frames.length, 2);
  assert.deepEqual(parsed.frames.map(({ x, y, width, height, delay, disposeToBackground, noBlend }) => ({ x, y, width, height, delay, disposeToBackground, noBlend })), [
    { x: 0, y: 0, width: 320, height: 240, delay: 120, disposeToBackground: false, noBlend: false },
    { x: 20, y: 40, width: 100, height: 80, delay: 450, disposeToBackground: true, noBlend: true }
  ]);
});

test('frame ZIP names preserve the current order with zero-padded prefixes', () => {
  const names = ['z.webp', 'a.png', '중복 이름.jpg'].map((name, index, all) => frameZipName({ name }, index, all.length));
  assert.deepEqual(names, ['001_z.png', '002_a.png', '003_중복 이름.png']);
});

test('stored ZIP contains UTF-8 names and uncompressed PNG data', async () => {
  const zip = await createStoredZip([
    { name: '001_frame.png', blob: new Blob([Uint8Array.of(1, 2, 3)]) },
    { name: '002_프레임.png', blob: new Blob([Uint8Array.of(4, 5)]) }
  ]);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'PK\x03\x04');
  assert.ok(new TextDecoder().decode(bytes).includes('002_프레임.png'));
});

test('Animated WebP extraction and PNG save controls are integrated into the existing maker', () => {
  assert.match(index, /정적·Animated WebP/);
  assert.match(index, /id="webpImportProgress"/);
  assert.match(index, /id="saveFramesZip"[^>]*>전체 프레임 ZIP 저장</);
  assert.match(maker, /extractAnimatedWebPFrames/);
  assert.match(maker, /data-save-frame>PNG 저장/);
  assert.match(maker, /frameZipName\(state\.frames\[index\], index, state\.frames\.length\)/);
  assert.match(maker, /const delay = animated \? asset\.delay : 1200/);
});
