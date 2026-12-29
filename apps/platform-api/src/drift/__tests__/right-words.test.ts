/** QAL-2: which words an answer says to be right, and what would bring the wrong value back into them. */
import { describe, expect, test } from 'bun:test'
import { isIn } from '../differences/contrary.ts'
import { bringsBack, rightAbout, rightWordsOf } from '../differences/right-words.ts'
import type { PlaceRow } from '../differences/store.ts'

const place = (position: number, o: Partial<PlaceRow>): PlaceRow => ({
  differenceId: 'd', position, kind: 'requirement', documentId: 'doc', specId: null, anchor: null, anchorText: null, repositoryId: null, commit: null, path: null, lineFrom: null, lineTo: null, names: [], shapes: [],
  says: null, value: null, since: null, byUserId: null, byName: null, changedAt: null, goneAt: null, ...o,
})
const row = { id: 'd', number: 3, state: 'code_wrong', rightPosition: 1, beforeMerge: false } as const
const LAPSE = 'A contract is lapsed when it is more than 60 days late and two reminders have been written.'
const FIRST = 'A contract exactly 60 days late is not lapsed; lapse starts on the 61st day late.'
const places = [
  place(1, { anchor: 'REQ-PRL-005', says: LAPSE, value: 'More than 60 days late' }),
  place(2, { anchor: 'REQ-PRL-008', says: FIRST, value: 'Lapse starts on the 61st day late' }),
  place(3, { kind: 'design', documentId: 'design', anchor: '#lapse', says: 'It lapses after 90 days.', value: '90 days' }),
  place(4, { kind: 'code', documentId: null, path: 'PRMDUE02.cbl', says: 'IF WS-DAYS-LATE > 45 AND POL-REMINDERS >= 2', value: 'More than 45 days late (lapse starts on the 46th day late)' }),
]

describe('the words that an answer says to be right', () => {
  test('are the right side and each text that says the same, with the numbers of the code that are wrong', () => {
    const words = rightWordsOf(row, places)
    expect(words.map((w) => [w.difference.number, w.documentId, w.anchor, [...w.wrong!].sort()])).toEqual([[3, 'doc', 'REQ-PRL-005', ['45', '46']], [3, 'doc', 'REQ-PRL-008', ['45', '46']]])
    // the reminders are in the code and in the rule: they are no part of what is wrong
    expect(rightWordsOf(row, [places[0]!, { ...places[3]!, value: null }])[0]!.wrong).toEqual(new Set(['45']))
    // other answers, one before the merge, and a right side that is gone say nothing
    for (const other of [{ ...row, state: 'text_wrong' }, { ...row, state: 'open' }, { ...row, beforeMerge: true }, { ...row, rightPosition: 5 }] as const) expect(rightWordsOf(other, places)).toEqual([])
    expect(rightWordsOf(row, places.map((p) => (p.position === 2 ? { ...p, goneAt: new Date() } : p))).map((w) => w.anchor)).toEqual(['REQ-PRL-005'])
  })

  test('a rule is one of them by its ID, else by its words', () => {
    const words = rightWordsOf(row, places)
    expect(rightAbout(words, { ref: 'REQ-PRL-008', text: 'anything' }).map((w) => w.anchor)).toEqual(['REQ-PRL-008'])
    expect(rightAbout(words, { ref: null, text: LAPSE.replace('60 days', '**60 days**') }).map((w) => w.anchor)).toEqual(['REQ-PRL-005'])
    expect(rightAbout(words, { ref: 'REQ-PRL-009', text: 'Something else.' })).toEqual([])
  })

  test('only what writes the wrong value, or takes the words out, brings it back', () => {
    const [w] = rightWordsOf(row, places)
    expect(bringsBack(w!, LAPSE, LAPSE.replace('60', '45'))).toBe(true)
    expect(bringsBack(w!, LAPSE, LAPSE.replace('more than 60', 'at least 46'))).toBe(true)
    expect(bringsBack(w!, LAPSE, null)).toBe(true)
    expect(bringsBack(w!, LAPSE, LAPSE.replace('A contract', 'A policy'))).toBe(false)
    expect(bringsBack(w!, LAPSE, LAPSE.replace('two reminders', 'three reminders'))).toBe(false)
    expect(bringsBack(w!, LAPSE.replace('60', '45'), 'More than 45 days late.')).toBe(false)
    // no number tells the sides apart: nobody can say which change is harmless
    const words = { wrong: null }
    expect(bringsBack(words, 'The customer is told by letter.', 'The customer is told by mail.')).toBe(true)
    expect(bringsBack(words, 'The customer is told by letter.', 'The customer is **told** by letter.')).toBe(false)
  })

  test('a suggestion is in them by its words and what stands before it', () => {
    const [lapse, first] = rightWordsOf(row, places)
    const at = (before: string, prefix: string, documentId = 'doc') => ({ before, prefix, documentId })
    expect(isIn(lapse!, at('60 days', 'REQ-PRL-005: A contract is lapsed when it is more than '))).toBe(true)
    expect(isIn(first!, at('60 days late is not lapsed; lapse starts on the 61st', 'REQ-PRL-008: A contract exactly '))).toBe(true)
    // the same words in another sentence, or in another document
    expect(isIn(lapse!, at('60 days', 'REQ-PRL-011: A letter is kept for '))).toBe(false)
    expect(isIn(lapse!, at('60 days', 'A contract is lapsed when it is more than ', 'other'))).toBe(false)
    // the whole line, and one that adds words
    expect(isIn(lapse!, at(`- REQ-PRL-005: ${LAPSE}`, ''))).toBe(true)
    expect(isIn(lapse!, at('', 'A contract is lapsed when it is more than '))).toBe(false)
  })
})
