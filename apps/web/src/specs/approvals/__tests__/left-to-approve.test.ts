/** QAL-1: the end of a review waits for the person who looked at another page first. */
import { describe, expect, test } from 'bun:test'
import { dropLeftToApprove, isLeftToApprove, LEFT_KEY, LEFT_MOST, noteLeftToApprove } from '../left-to-approve'

const kept = () => {
  const values = new Map<string, string>()
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) }
}

describe('a review that ended with Approve', () => {
  test('is known for its page alone, until it is approved or put aside', () => {
    const store = kept()
    expect(isLeftToApprove('d1', store)).toBe(false)
    noteLeftToApprove('d1', store)
    noteLeftToApprove('d1', store)
    expect([isLeftToApprove('d1', store), isLeftToApprove('d2', store), store.values.size]).toEqual([true, false, 1])
    dropLeftToApprove('d1', store)
    dropLeftToApprove('d1', store)
    expect([isLeftToApprove('d1', store), store.values.size]).toEqual([false, 0])
  })

  test('is there after a reload, which knows only the storage', () => {
    const store = kept()
    noteLeftToApprove('d3', store)
    const words = [...store.values.entries()]
    dropLeftToApprove('d3', store)
    for (const [key, value] of words) store.setItem(key, value)
    expect(isLeftToApprove('d3', store)).toBe(true)
    dropLeftToApprove('d3', store)
    expect(isLeftToApprove('d3', store)).toBe(false)
  })

  test('without a storage, and without room, it is known as long as the page is open', () => {
    noteLeftToApprove('d4', null)
    expect(isLeftToApprove('d4', null)).toBe(true)
    dropLeftToApprove('d4', null)
    expect(isLeftToApprove('d4', null)).toBe(false)
    const none = { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('QuotaExceededError') }, removeItem: () => { throw new Error('SecurityError') } }
    noteLeftToApprove('d5', none)
    expect([isLeftToApprove('d5', none), isLeftToApprove('d6', none)]).toEqual([true, false])
    dropLeftToApprove('d5', none)
    expect(isLeftToApprove('d5', none)).toBe(false)
  })

  test('another tab reads it, and what one tab drops is dropped in the other', () => {
    const store = kept()
    noteLeftToApprove('d7', store)
    noteLeftToApprove('d8', store)
    expect(JSON.parse(store.values.get(LEFT_KEY)!)).toEqual(['d7', 'd8'])
    // the other tab has the storage alone, and writes to it
    store.setItem(LEFT_KEY, '["d8"]')
    expect([isLeftToApprove('d7', store), isLeftToApprove('d8', store)]).toEqual([false, true])
    dropLeftToApprove('d8', store)
    expect(store.values.size).toBe(0)
  })

  test('the oldest of many pages go, and what is no list is read as none', () => {
    const store = kept()
    for (let n = 0; n <= LEFT_MOST; n++) noteLeftToApprove(`m${n}`, store)
    expect([isLeftToApprove('m0', store), isLeftToApprove('m1', store), JSON.parse(store.values.get(LEFT_KEY)!).length]).toEqual([false, true, LEFT_MOST])
    for (const odd of ['', '{', '"m1"', '{"m1":1}', 'null', '[1,null]']) {
      store.setItem(LEFT_KEY, odd)
      expect(isLeftToApprove('m1', store)).toBe(false)
      noteLeftToApprove('m2', store)
      expect(JSON.parse(store.values.get(LEFT_KEY)!)).toEqual(['m2'])
    }
  })
})
