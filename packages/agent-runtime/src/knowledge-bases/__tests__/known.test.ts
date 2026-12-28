/** The numbers of a measurement, counted here by hand first (KBS-5). */
import { describe, expect, test } from 'bun:test'
import type { Mark, MeasuredShort } from '../../store/index.ts'
import { comparedWith, isSameText, numbersOf, placesOf, saidOfPart, timeOf } from '../known.ts'
import { questionIn } from '../measurer.ts'

const row = (question: string, place: number | null, more: Partial<MeasuredShort> = {}): MeasuredShort => ({ question, way: 0, place, wrongPlace: null, why: null, lacks: null, ms: 10, ...more })

describe('The numbers', () => {
  test('of ten questions, as somebody counts them by hand', () => {
    const rows = [
      row('a', 1, { ms: 10 }), row('b', 1, { ms: 20 }), row('c', 2, { ms: 30 }), row('d', 5, { ms: 40 }),
      // in the answer, and too far down
      row('e', 6, { ms: 50 }), row('f', null, { ms: 60 }),
      // these do not count: the document is gone, its text is another one, nobody has said what is right
      row('g', null, { why: 'gone', ms: 70 }), row('h', null, { why: 'text_gone', ms: 80 }), row('i', null, { why: 'not_marked', wrongPlace: 1, ms: 90 }),
      row('j', 1, { wrongPlace: 6, lacks: 'meaning: away', ms: 1000 }),
    ]
    // counted: a to f and j are 7. Among the first five: a, b, c, d, j are 5. First: a, b, j are 3
    expect(numbersOf(rows)).toEqual({ counted: 7, among: 5, first: 3, wrong: 1, gone: 2, notMarked: 1, lacking: 1, p50: 50, p95: 1000 })
  })

  test('of nothing are nothing, and never a share of nothing', () => {
    expect(numbersOf([])).toEqual({ counted: 0, among: 0, first: 0, wrong: 0, gone: 0, notMarked: 0, lacking: 0, p50: null, p95: null })
  })

  test('of the time are one of the times that were measured, with as many below them as they say', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => 100 - i)
    expect([timeOf(hundred, 0.5), timeOf(hundred, 0.95), timeOf([7], 0.95), timeOf([9, 1], 0.5), timeOf([], 0.5)]).toEqual([50, 95, 7, 1, null])
    // 10 comes before 9 in the alphabet, and not here
    expect(timeOf([10, 9, 100], 0.5)).toBe(10)
  })
})

describe('Two measurements', () => {
  const all = () => true
  test('differ by the questions that went out of the first five, or came into them', () => {
    const before = [row('a', 1), row('b', 5), row('c', 3), row('d', null), row('e', 6), row('f', 2)]
    const now = [row('a', 5), row('b', 6), row('c', null), row('d', 4), row('e', 6), row('f', 2)]
    expect(comparedWith(before, now, all)).toEqual({ lost: ['b', 'c'], won: ['d'] })
  })

  test('say nothing of a question that only one of them has asked in full, or that somebody has changed', () => {
    const before = [row('taken out', 1), row('away', 1), row('was away', null, { lacks: 'meaning: away' }), row('changed', 1), row('not there', 1)]
    const now = [row('taken out', null, { why: 'gone' }), row('away', null, { lacks: 'meaning: away' }), row('was away', 1), row('changed', null), row('new', null)]
    expect(comparedWith(before, now, (question) => question !== 'changed')).toEqual({ lost: [], won: [] })
  })
})

describe('A part that somebody has marked', () => {
  const RULE = 'A guest gets the money back within 14 days, when the room was not used and the desk has heard of it before noon.'
  const mark = (more: Partial<Mark> = {}): Mark => ({ name: 'refunds', title: 'Refunds', place: '', passage: RULE, isRight: true, ...more })

  test('is known again in longer and shorter parts, and after somebody has corrected a word', () => {
    expect(isSameText(RULE, `# Refunds\n\nWho pays what.\n\n${RULE} Ask the desk.`)).toBe(true)
    expect(isSameText(RULE, 'when the room was not used and the desk has heard of it')).toBe(true)
    expect(isSameText(RULE, RULE.replace('14', '10').toUpperCase())).toBe(true)
    // cut in another way: one part has the first two thirds
    expect(isSameText(RULE, `Before that. ${RULE.slice(0, 75)}`)).toBe(true)
  })

  test('is not taken for a text about the same thing', () => {
    expect(isSameText(RULE, 'The desk gives a guest another room when the first one was used, and the money for the parking comes back.')).toBe(false)
    expect(isSameText(RULE, 'refund')).toBe(false)
    expect(isSameText('', RULE)).toBe(false)
    expect(isSameText('14', '1400 days')).toBe(false)
    // nothing but signs has no words, and is the same only as itself
    expect([isSameText('***', '***'), isSameText('***', '---')]).toEqual([true, false])
  })

  test('is right or wrong in its document, and in each other one with the same text', () => {
    const marks = [mark(), mark({ passage: 'Dogs are not allowed in the breakfast room.', isRight: false }), mark({ name: 'parking', passage: null })]
    expect(saidOfPart(marks, { names: ['refunds'], text: RULE })).toBe('right')
    expect(saidOfPart(marks, { names: ['copy', 'refunds'], text: RULE })).toBe('right')
    expect(saidOfPart(marks, { names: ['others'], text: RULE })).toBeNull()
    expect(saidOfPart(marks, { names: ['refunds'], text: 'Dogs are not allowed in the breakfast room.' })).toBe('wrong')
    expect(saidOfPart(marks, { names: ['parking'], text: 'Anything of it' })).toBe('right')
    // what was said of the text itself wins over what was said of the whole document
    expect(saidOfPart([mark({ passage: null }), mark({ isRight: false })], { names: ['refunds'], text: RULE })).toBe('wrong')
  })

  test('has the place of the first one of its kind', () => {
    expect(placesOf([null, 'wrong', 'right', 'right', 'wrong'])).toEqual({ place: 3, wrongPlace: 2 })
    expect([placesOf([]), placesOf([null, null])]).toEqual([{ place: null, wrongPlace: null }, { place: null, wrongPlace: null }])
  })
})

test('Of what a model has written, one question is taken and nothing else', () => {
  expect(questionIn('When do I get my money back?')).toBe('When do I get my money back?')
  expect(questionIn('\n  1. "When do I get my money back?"\n2. And who pays?')).toBe('When do I get my money back?')
  expect(questionIn('Frage: „Wann bekomme ich mein Geld zurück?“')).toBe('Wann bekomme ich mein Geld zurück?')
  expect(['NONE', 'none.', ' ', '', '"NONE"', 'x'.repeat(1001)].map(questionIn)).toEqual([null, null, null, null, null, null])
})
