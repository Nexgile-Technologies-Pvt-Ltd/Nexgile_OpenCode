/** Which of several answers that are on their way may be shown (#2490). That a page uses it is in `host/test/mount.browser.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { answerOf } from '../../host/test/hook-answer'
import { newOrder, useInOrder } from '../useInOrder'

describe('newOrder', () => {
  test('each answer is shown when they come in the order of the questions', () => {
    const order = newOrder()
    const first = order.begin(), second = order.begin()
    expect([first(), second()]).toEqual([true, true])
  })
  test('an older answer is not shown once a newer one is there', () => {
    const order = newOrder()
    const first = order.begin(), second = order.begin(), third = order.begin()
    expect([second(), first(), third(), first(), second()]).toEqual([true, false, true, false, false])
  })
  test('the newest one may be asked again, for a reading of several steps', () => {
    const order = newOrder()
    const only = order.begin()
    expect([only(), only()]).toEqual([true, true])
  })
})

test('useInOrder gives one way to begin, and its first answer is shown', () => {
  const begin = answerOf(() => useInOrder('one'))
  const isToShow = begin()
  expect(isToShow()).toBe(true)
})
