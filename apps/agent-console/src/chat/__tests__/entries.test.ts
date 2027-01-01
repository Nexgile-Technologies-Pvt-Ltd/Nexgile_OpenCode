import { expect, test } from 'bun:test'
import { timesIn } from '../../runs/times.ts'
import { daysAbove, entriesOf } from '../entries.ts'
import { answer, approval, person, question } from './made-up.ts'

/** `2: One | a1 | Two`: which answer it is, and what stands in it. */
const shown = (...messages: Parameters<typeof entriesOf>[0]) => entriesOf(messages).map((entry) => (entry.by === 'person' ? `you ${entry.message.turn}` : `${entry.message.turn}: ${entry.blocks.map((block) => (block.kind === 'text' ? block.text : block.asked.id)).join(' | ')}`))
const text = (words: string) => ({ kind: 'text' as const, text: words })
const at = (second: number): string => new Date(Date.UTC(2026, 11, 28, 9, 0, second)).toISOString()

test('a card stands where the answer had come to when the person was asked', () => {
  const words = 'I look first. It is booked.'
  expect(shown(person(1), answer(1, { parts: [text(words), approval({ from: 13 })] }))).toEqual(['you 1', '1: I look first. | a1 | It is booked.'])
  // before the first word, behind the last one, and further than the answer that was kept
  expect(shown(answer(1, { parts: [text(words), approval({ from: 0 })] }))).toEqual([`1: a1 | ${words}`])
  for (const from of [words.length, 900]) expect(shown(answer(1, { parts: [text(words), approval({ from })] }))).toEqual([`1: ${words} | a1`])
  expect(shown(answer(1, { state: 'waits', parts: [approval()] }))).toEqual(['1: a1'])
  expect(shown(answer(1, { state: 'works', parts: [] }))).toEqual(['1: '])
})

test('two cards at the same place stand in the order in which they were asked, whatever their kind', () => {
  const [first, second] = [question({ id: 'q1', from: 3, at: at(1) }), approval({ id: 'a1', from: 3, at: at(2) })]
  expect(shown(answer(1, { parts: [text('One Two'), second, first] }))).toEqual(['1: One | q1 | a1 | Two'])
})

test('what comes after a later message stands behind the answer to it, as a message of its own', () => {
  const one = answer(1, { parts: [text('I ask first.It is booked.'), approval({ from: 12, at: at(1), endedAt: at(9) })], later: [{ from: 12, after: 2 }] })
  const all = entriesOf([person(1), one, person(2), answer(2), person(3), answer(3)])
  expect(shown(person(1), one, person(2), answer(2), person(3), answer(3))).toEqual(['you 1', '1: I ask first. | a1', 'you 2', '2: Answer 2', '1: It is booked.', 'you 3', '3: Answer 3'])
  expect(all.flatMap((entry) => (entry.by === 'agent' && entry.message.turn === 1 ? [[entry.isFirst, entry.isLast]] : []))).toEqual([[true, false], [false, true]])
  expect(new Set(all.map(({ key }) => key)).size).toBe(all.length)
})

test('a second card that is asked for after the first was answered stands behind the later message too', () => {
  const parts = [text('First.'), approval({ id: 'a1', from: 6, at: at(1), endedAt: at(5) }), approval({ id: 'a2', from: 6, at: at(6) })]
  const one = answer(1, { state: 'waits', parts, later: [{ from: 6, after: 2 }] })
  expect(shown(person(1), one, person(2), answer(2))).toEqual(['you 1', '1: First. | a1', 'you 2', '2: Answer 2', '1: a2'])
  // two that were asked at once stay together, also when the first is over
  const both = answer(1, { state: 'waits', parts: [parts[0]!, parts[1]!, approval({ id: 'a2', from: 6, at: at(1) })], later: [{ from: 6, after: 2 }] })
  expect(shown(person(1), both, person(2), answer(2))).toEqual(['you 1', '1: First. | a1 | a2', 'you 2', '2: Answer 2', '1: '])
})

test('an answer with several cuts, and one whose later message is on another page', () => {
  const cut = (...later: Array<{ from: number; after: number }>) => answer(1, { parts: [text('One.Two.Three.')], later })
  expect(shown(person(1), cut({ from: 4, after: 2 }, { from: 8, after: 3 }), person(2), answer(2), person(3), answer(3))).toEqual(['you 1', '1: One.', 'you 2', '2: Answer 2', '1: Two.', 'you 3', '3: Answer 3', '1: Three.'])
  expect(shown(person(1), cut({ from: 4, after: 2 }, { from: 8, after: 9 }), person(2), answer(2))).toEqual(['you 1', '1: One.', '1: Three.', 'you 2', '2: Answer 2', '1: Two.'])
  expect(shown(person(1), cut({ from: 40, after: 2 }), person(2), answer(2))).toEqual(['you 1', '1: One.Two.Three.', 'you 2', '2: Answer 2', '1: '])
})

test('the day stands above a message when it is another one than before, and above the first one when that is not of today', () => {
  const on = <Of extends { at: string }>(message: Of, moment: string): Of => ({ ...message, at: moment })
  const [evening, night, morning] = ['2026-12-31T22:54:00Z', '2026-12-31T23:01:00Z', '2027-01-01T07:00:00Z']
  const talk = [on(person(1), evening), on(answer(1, { parts: [text('I ask first.It is booked.'), approval({ from: 12 })], later: [{ from: 12, after: 3 }] }), evening), on(person(2), night), on(answer(2), night), on(person(3), morning), on(answer(3), morning)]
  const above = (timeZone: string, now: string, language: 'en' | 'de' = 'en') => [...daysAbove(entriesOf(talk), timesIn(language, timeZone, evening, morning), Date.parse(now))]
  // the piece of the first answer that came on the next day stands with the message before it
  expect(above('UTC', morning)).toEqual([['1', 'Thursday, 31 December 2026'], ['5', 'Friday, 1 January 2027']])
  expect(above('UTC', evening)).toEqual([['5', 'Friday, 1 January 2027']])
  // in Berlin it was midnight between the first two
  expect(above('Europe/Berlin', morning, 'de')).toEqual([['1', 'Donnerstag, 31. Dezember 2026'], ['3', 'Freitag, 1. Januar 2027']])
  // one day, and nobody has to read which when it is today
  expect(above('Pacific/Honolulu', morning)).toEqual([])
  expect(above('Pacific/Honolulu', '2027-01-03T12:00:00Z')).toEqual([['1', 'Thursday, 31 December 2026']])
  expect([...daysAbove([], timesIn('en', 'UTC', evening, morning), Date.parse(morning))]).toEqual([])
})
