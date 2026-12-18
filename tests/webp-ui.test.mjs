import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const index = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
const maker = await readFile(new URL('../dist/js/webp-maker.js', import.meta.url), 'utf8');

test('WebP frame controls support selection and image replacement without move buttons', () => {
  assert.match(index, /id="frameReplacementFile"/);
  assert.match(maker, /data-select-frame/);
  assert.match(maker, /data-replace-image>이미지 교체/);
  assert.doesNotMatch(maker, /data-move=|moveFrame\(/);
});

test('last-frame delay controls and logic are removed', () => {
  assert.doesNotMatch(index, /lastDelay|applyLastDelay|마지막 DELAY|마지막에 적용/);
  assert.doesNotMatch(maker, /lastDelay|applyLast|마지막 프레임에 DELAY/);
});

test('replacement keeps structural frame fields while replacing the image asset', () => {
  assert.match(maker, /Object\.assign\(frame, asset\)/);
  assert.doesNotMatch(maker, /frame\.delay\s*=.*replaceFrameImage/);
  assert.match(maker, /순서와 DELAY는 유지됩니다/);
});
