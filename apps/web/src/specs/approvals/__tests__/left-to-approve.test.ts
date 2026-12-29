/** QAL-1: the end of a review waits for the person who looked at another page first. */
import { describe, expect, test } from 'bun:test'
import { dropLeftToApprove, isLeftToApprove, noteLeftToApprove } from '../left-to-approve'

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
})
