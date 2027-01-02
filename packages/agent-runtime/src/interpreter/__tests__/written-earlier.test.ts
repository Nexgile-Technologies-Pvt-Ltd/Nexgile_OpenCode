import { expect, test } from 'bun:test'
import { WrittenEarlier } from '../written-earlier.ts'

const [MONDAY, WEDNESDAY, FRIDAY] = ['2027-01-04T09:00:00.000Z', '2027-01-06T09:00:00.000Z', '2027-01-08T09:00:00.000Z']
const LETTER = 'Dear Ada,\nwe come tomorrow between 9 and 11.\nYours, the lamp shop'
const after = (...outputs: Array<[output: Parameters<WrittenEarlier['add']>[0], at: string]>) => {
  const all = new WrittenEarlier()
  for (const [output, at] of outputs) all.add(output, new Date(at))
  return (text: string) => all.of({ subject: 'Your lamp', text }, new Date(FRIDAY))
}
const from = (at: string, words = 'tomorrow') => ({ at: FRIDAY, earlier: [{ path: '/text', words, at }] })

test('a letter has the day on which its agent wrote it, also with words around it', () => {
  const of = after([{ letter: LETTER, lines: ['It is packed today.'] }, MONDAY])
  expect(of(LETTER)).toEqual(from(MONDAY))
  expect(of(`Hello Kim,\n${LETTER}\nIt is a lamp.`)).toEqual(from(MONDAY))
  expect(of('We write again. Dear Ada, we come tomorrow between 9 and 11.')).toEqual(from(MONDAY))
  expect(of('It is packed today.')).toEqual(from(MONDAY, 'today'))
})

test('words that the step puts there itself are from now', () => {
  const of = after([LETTER, MONDAY])
  expect(of('Your parcel comes tomorrow.')).toEqual({ at: FRIDAY })
  expect(of('tomorrow')).toEqual({ at: FRIDAY })
  expect(of('It is on its way.')).toEqual({ at: FRIDAY })
  expect(new WrittenEarlier().of({ text: LETTER }, new Date(FRIDAY))).toEqual({ at: FRIDAY })
})

test('of two that say the same, the newest one counts, and each word has its own', () => {
  expect(after([LETTER, MONDAY], [LETTER, WEDNESDAY])(LETTER)).toEqual(from(WEDNESDAY))
  expect(after([LETTER, MONDAY], [{ reason: 'A person called them today.' }, WEDNESDAY])(`${LETTER}\nA person called them today.`)).toEqual({
    at: FRIDAY, earlier: [{ path: '/text', words: 'tomorrow', at: MONDAY }, { path: '/text', words: 'today', at: WEDNESDAY }],
  })
})

test('a text that somebody has written anew is from now', () => {
  expect(after([LETTER, MONDAY])('Dear Ada, a colleague comes to you tomorrow, in the afternoon.')).toEqual({ at: FRIDAY })
})
