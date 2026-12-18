export function reorderFramesAtInsertion(frames, movingIds, insertionIndex) {
  if (!Array.isArray(frames) || !Number.isInteger(insertionIndex)) return frames;
  const movingSet = new Set(movingIds);
  if (!movingSet.size) return frames;

  const indexed = frames.map((frame, index) => ({ frame, index }));
  const moving = indexed.filter(({ frame }) => movingSet.has(frame.id));
  if (!moving.length) return frames;

  const remaining = indexed.filter(({ frame }) => !movingSet.has(frame.id)).map(({ frame }) => frame);
  const removedBefore = moving.filter(({ index }) => index < insertionIndex).length;
  const targetIndex = Math.max(0, Math.min(insertionIndex - removedBefore, remaining.length));
  remaining.splice(targetIndex, 0, ...moving.map(({ frame }) => frame));
  return remaining;
}
