import { expect, test } from 'bun:test'
import { meanOfVotes, writeShare } from '../index.ts'

const CLASSES = ['order', 'question', 'other']

test('a share is written with two digits and never says more than was found', () => {
  expect([0, 0.004, 0.29, 0.555, 0.9999, 1, 1.2, -0.1].map(writeShare)).toEqual(['0.00', '0.00', '0.29', '0.55', '0.99', '1.00', '1.00', '0.00'])
})

test('the mean of several votes is the score, whatever the numbers of one vote come to together', () => {
  const mean = meanOfVotes([{ class: 'order', shares: { order: 90, question: 10 } }, { class: 'question', shares: { order: 1, question: 3 } }, { class: 'order', shares: { order: 1 } }], CLASSES)
  expect(mean.map((one) => [one.class, writeShare(one.share)])).toEqual([['order', '0.71'], ['question', '0.28'], ['other', '0.00']])
})

test('a vote without a number counts for the class that it chose', () => {
  for (const shares of [{}, { order: 0, question: 0 }, { order: -5 }, { order: Number.POSITIVE_INFINITY }] as Record<string, number>[]) {
    expect(meanOfVotes([{ class: 'other', shares }], CLASSES)[0]).toEqual({ class: 'other', share: 1 })
  }
})

test('of two classes that are equally sure, the one that was chosen more often comes first, and then the first one of the package', () => {
  const same = { order: 50, question: 50 }
  expect(meanOfVotes([{ class: 'question', shares: same }], CLASSES).map((one) => one.class)).toEqual(['question', 'order', 'other'])
  expect(meanOfVotes([{ class: 'question', shares: same }, { class: 'order', shares: same }], CLASSES).map((one) => one.class)).toEqual(['order', 'question', 'other'])
  // 0.1 + 0.2 is not 0.3 in the arithmetic of a computer, and that decides nothing
  expect(meanOfVotes([{ class: 'question', shares: { order: 0.3, question: 0.1 + 0.2 } }], CLASSES)[0]!.class).toBe('question')
  expect(meanOfVotes([{ class: 'order', shares: { order: 0.3, question: 0.1 + 0.2 } }], CLASSES)[0]!.class).toBe('order')
})

test('a class of which a vote names nothing, and a name that is no class', () => {
  expect(meanOfVotes([{ class: 'order', shares: { order: 1, elsewhere: 9, constructor: 5 } as Record<string, number> }], CLASSES).map(({ share }) => share)).toEqual([1, 0, 0])
  expect(() => meanOfVotes([], CLASSES)).toThrow(RangeError)
})
