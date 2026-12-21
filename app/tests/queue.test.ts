import { describe, expect, it } from 'vitest'
import { reorderQueueList } from '../src/shared/queue'

describe('queue drag reorder', () => {
  const queue = ['a', 'b', 'c', 'd']

  it('moves a track down and keeps the playing track index attached to the same item', () => {
    // Playing "a" at index 0, drag it below "b"
    const down = reorderQueueList(queue, 0, 0, 2)
    expect(down?.queue).toEqual(['b', 'c', 'a', 'd'])
    expect(down?.queueIndex).toBe(2)
  })

  it('moves a track up without changing the playing index when it is elsewhere', () => {
    // Playing "a" at index 0, drag "d" above "b"
    const res = reorderQueueList(queue, 0, 3, 1)
    expect(res?.queue).toEqual(['a', 'd', 'b', 'c'])
    expect(res?.queueIndex).toBe(0)

    // Playing "c" at index 2, drag "d" from 3 to 0
    const moved = reorderQueueList(queue, 2, 3, 0)
    expect(moved?.queue).toEqual(['d', 'a', 'b', 'c'])
    expect(moved?.queueIndex).toBe(3)
  })

  it('shifts the playing index when another track crosses it', () => {
    // Playing "c" at index 2, drag "a" from 0 to 3
    const res = reorderQueueList(queue, 2, 0, 3)
    expect(res?.queue).toEqual(['b', 'c', 'd', 'a'])
    expect(res?.queueIndex).toBe(1)
  })

  it('ignores no-op and invalid drags', () => {
    expect(reorderQueueList(queue, 1, 2, 2)).toBeNull()
    expect(reorderQueueList(queue, 1, -1, 2)).toBeNull()
    expect(reorderQueueList(queue, 1, 9, 2)).toBeNull()
    expect(reorderQueueList(['only'], 0, 0, 0)).toBeNull()
  })
})
