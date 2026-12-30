import { describe, expect, test } from 'bun:test'
import { isReadEmpty, isUnread, type ListNow, whileRead } from '../use-again'

const list = (now: Partial<ListNow> = {}): ListNow => ({ status: 'ready', items: [], more: false, ...now })

describe('what a list says while it is read', () => {
  test('nobody knows what is in it: at first, with other filters, and after an error', () => {
    for (const now of [list({ status: 'loading' }), whileRead(list(), false), whileRead(list({ status: 'error' }), true)]) {
      expect(isUnread(now)).toBe(true)
      expect(isReadEmpty(now)).toBe(false)
    }
  })

  test('one that was read and is empty says so while it is read once more', () => {
    const now = whileRead(list(), true)
    expect(now.status).toBe('loading')
    expect([isUnread(now), isReadEmpty(now)]).toEqual([false, true])
    // other filters while it is read once more: what it says is not about them
    expect(isUnread(whileRead(now, false))).toBe(true)
  })

  test('one with rows keeps them, whoever reads it and why', () => {
    for (const isAgain of [true, false]) {
      const now = whileRead(list({ items: [1, 2] }), isAgain)
      expect(now.items).toEqual([1, 2])
      expect([isUnread(now), isReadEmpty(now)]).toEqual([false, false])
    }
  })

  test('an error is not an empty list, and is no longer said while the list is read', () => {
    const failed = { ...list({ status: 'error' }), problem: 'down' }
    expect([isUnread(failed), isReadEmpty(failed)]).toEqual([false, false])
    expect(whileRead(failed, true).problem).toBeNull()
  })
})
