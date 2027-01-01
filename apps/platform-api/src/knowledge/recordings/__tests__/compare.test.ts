/** SWI-3 (#2273): how the words of a written-down recording are counted (bench/recordings). A wrong count would say that the models are good when they are not. */
import { expect, test } from 'bun:test'
import { inWords, rightSpeakers, rightWords, wordsOf } from '../../../../bench/recordings/compare.ts'

test('capitals, punctuation and digits are no mistakes', () => {
  expect(wordsOf('Up to €1,250, the shop decides.')).toEqual(['up', 'to', 'one', 'thousand', 'two', 'hundred', 'fifty', 'euros', 'the', 'shop', 'decides'])
  expect([0, 14, 90, 305, 21_000].map(inWords)).toEqual(['zero', 'fourteen', 'ninety', 'three hundred five', 'twenty one thousand'])
  expect(rightWords('Fourteen days, then ninety euros.', '14 days then €90')).toEqual({ said: 5, right: 1, other: 0, missing: 0, added: 0 })
})

test('another word, a missing one and one that nobody said each count once', () => {
  expect(rightWords('who checks the discount today', 'poo checks discount today please')).toEqual({ said: 5, right: 1 - 3 / 5, other: 1, missing: 1, added: 1 })
  expect(rightWords('a b', '')).toMatchObject({ right: 0, missing: 2 })
  expect(rightWords('', '').right).toBe(1)
})

test('a speaker is the person who spoke most of their lines, whatever they are called', () => {
  const said = [{ who: 0, start: 0, end: 10, text: '' }, { who: 1, start: 10, end: 20, text: '' }, { who: 0, start: 20, end: 30, text: '' }]
  expect(rightSpeakers(said, [{ start: 0, end: 10, who: 'Speaker 1' }, { start: 10, end: 20, who: 'Speaker 2' }, { start: 20, end: 30, who: 'Speaker 1' }])).toBe(1)
  expect(rightSpeakers(said, [{ start: 0, end: 30, who: 'Speaker 1' }])).toBeCloseTo(2 / 3)
})
