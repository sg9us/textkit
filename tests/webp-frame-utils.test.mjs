import test from 'node:test';
import assert from 'node:assert/strict';
import { reorderFramesAtInsertion } from '../dist/js/webp-frame-utils.js';

const frames = () => [
  { id: 'a', delay: 100 },
  { id: 'b', delay: 220 },
  { id: 'c', delay: 340 },
  { id: 'd', delay: 460 },
  { id: 'e', delay: 580 },
];

test('moves non-contiguous selected frames to the front in relative order', () => {
  const result = reorderFramesAtInsertion(frames(), ['b', 'd'], 0);
  assert.deepEqual(result.map(({ id }) => id), ['b', 'd', 'a', 'c', 'e']);
  assert.deepEqual(result.map(({ delay }) => delay), [220, 460, 100, 340, 580]);
});

test('moves non-contiguous selected frames behind the last frame', () => {
  const result = reorderFramesAtInsertion(frames(), ['b', 'd'], 5);
  assert.deepEqual(result.map(({ id }) => id), ['a', 'c', 'e', 'b', 'd']);
  assert.deepEqual(result.map(({ delay }) => delay), [100, 340, 580, 220, 460]);
});

test('moves only the dragged unselected frame', () => {
  const result = reorderFramesAtInsertion(frames(), ['c'], 0);
  assert.deepEqual(result.map(({ id }) => id), ['c', 'a', 'b', 'd', 'e']);
  assert.equal(result.find(({ id }) => id === 'c').delay, 340);
});

test('preserves frame objects and delays when moving a selected group into the middle', () => {
  const source = frames();
  const result = reorderFramesAtInsertion(source, ['a', 'd'], 3);
  assert.deepEqual(result.map(({ id }) => id), ['b', 'c', 'a', 'd', 'e']);
  assert.equal(result[2], source[0]);
  assert.equal(result[3], source[3]);
});
