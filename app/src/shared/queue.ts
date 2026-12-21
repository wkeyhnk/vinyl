/**
 * Moves one item in the play queue and keeps the currently playing index pointing
 * at the same track. Returns null when the move would be a no-op or is invalid.
 */
export function reorderQueueList<T>(
  queue: T[],
  queueIndex: number,
  fromIndex: number,
  toIndex: number
): { queue: T[]; queueIndex: number } | null {
  const len = queue.length
  if (len < 2 || fromIndex < 0 || fromIndex >= len) return null
  const target = Math.max(0, Math.min(len - 1, toIndex))
  if (target === fromIndex) return null
  const next = [...queue]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(target, 0, moved)
  let nextIndex = queueIndex
  if (queueIndex === fromIndex) {
    nextIndex = target
  } else if (fromIndex < queueIndex && target >= queueIndex) {
    nextIndex = queueIndex - 1
  } else if (fromIndex > queueIndex && target <= queueIndex) {
    nextIndex = queueIndex + 1
  }
  return { queue: next, queueIndex: nextIndex }
}
