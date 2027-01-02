/** What a person reads about the end of a real run, and what the form makes of what they write (EVA-6). */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { EndOfRun } from '@nexgile/agent-spec/make-tests'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { type Draft, draftOf, endLines, endOfDraft, fieldsOfAction, mainField, markOfRun, otherLines, resultsOf, resultWord, wrongIn } from '../end'
import { whyNotTyped } from '../../values'
import { aRun, CHOICES } from './made-up-runs'

beforeAll(() => { setupI18n() })
const t = i18n.t
const CAME: EndOfRun = { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-7001', amount: '1200.00' } }] }
const said = (end: EndOfRun, choices = CHOICES as typeof CHOICES | undefined) => endLines(t, end, choices).map(({ words, values }) => [words, ...values].join(' | '))

describe('how a run ended', () => {
  test('its result, and each thing that it did with what', () => {
    expect(said(CAME)).toEqual(['booked', 'Book the refund | Invoice: INV-7001 | Amount: 1,200.00'])
    expect(said({ result: 'refused' })).toEqual(['refused'])
    expect(said({ state: 'failed' })).toEqual(['failed'])
    expect(said({})).toEqual(['ended without a result'])
    expect(said({ result: 'booked', actions: [{ action: 'send-letter', times: 3 }, { action: 'book-refund', times: 0 }], text: 'Be kind.' })).toEqual(['booked', 'Send a letter (3 times)', 'Not: Book the refund', '“Be kind.”'])
  })
  test('what the newest version does not know any more keeps its id', () => {
    expect(said({ actions: [{ action: 'old-one', times: 1, with: { sum: 12, list: ['a'] } }] }, undefined)).toEqual(['ended without a result', 'old-one | sum: 12 | list: ["a"]'])
  })
  test('the short line says only what would be another one', () => {
    const other = (right: EndOfRun) => otherLines(t, CAME, right, CHOICES).map(({ words, values }) => [words, ...values].join(' | '))
    expect(other({ ...CAME, actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-7001', amount: '1.20' } }] })).toEqual(['Book the refund | Invoice: INV-7001 | Amount: 1.20'])
    expect(other({ result: 'refused' })).toEqual(['refused', 'Not: Book the refund'])
    expect(other({ ...CAME, text: 'Say it in one sentence.' })).toEqual(['“Say it in one sentence.”'])
    // the same end: then there is nothing shorter to say
    expect(other(CAME)).toEqual(['booked', 'Book the refund | Invoice: INV-7001 | Amount: 1,200.00'])
  })
  test('right, wrong, to be looked at, left out', () => {
    const right = aRun().said[0]!.decision
    expect(markOfRun(aRun())).toBe('open')
    expect(markOfRun(aRun({ because: 'was_wrong' }))).toBe('wrong')
    expect(markOfRun(aRun({ state: 'ready', because: null, right }))).toBe('right')
    expect(markOfRun(aRun({ state: 'ready', because: null, right: { result: 'refused' } }))).toBe('wrong')
    expect(markOfRun(aRun({ state: 'left_out', because: null }))).toBe('left out')
  })
})

describe('the form "right would be"', () => {
  test('it begins with what came out, and saved without a change it is the same', () => {
    const draft = draftOf(CAME, CHOICES)
    expect(draft).toEqual({ result: 'result:booked', actions: [{ action: 'book-refund', times: '1', typed: { invoiceId: 'INV-7001', amount: '1200.00' } }], text: '' })
    expect(wrongIn(draft, CHOICES, CAME)).toEqual([])
    expect(endOfDraft(draft, CHOICES, CAME)).toEqual(CAME)
  })
  test('values of every type come back as what they were, also of an action that is gone', () => {
    const came: EndOfRun = { state: 'waiting', actions: [{ action: 'gone', times: 2, with: { sum: 12, share: 0.5, isPaid: false, rows: [{ a: 1 }], who: { id: 7, name: 'Ella Winter' } } }] }
    const draft = draftOf(came, undefined)
    expect(fieldsOfAction(undefined, draft.actions[0]!, came).map(({ id, type }) => `${id}:${type}`)).toEqual(['sum:integer', 'share:number', 'isPaid:boolean', 'rows:array', 'who.id:integer', 'who.name:string'])
    expect(endOfDraft(draft, undefined, came)).toEqual(came)
    const other = { ...draft, actions: [{ ...draft.actions[0]!, typed: { ...draft.actions[0]!.typed, sum: '13', share: '0.25', isPaid: 'true', rows: '[]', 'who.name': 'Jonas Sommer' } }] }
    expect(endOfDraft(other, undefined, came).actions).toEqual([{ action: 'gone', times: 2, with: { sum: 13, share: 0.25, isPaid: true, rows: [], who: { id: 7, name: 'Jonas Sommer' } } }])
  })
  test('a number of an action that is gone: with a comma too, and 1.500 is asked again', () => {
    const came: EndOfRun = { state: 'waiting', actions: [{ action: 'gone', times: 1, with: { share: 1.125 } }] }
    const draft = draftOf(came, undefined)
    const typed = (share: string) => ({ ...draft, actions: [{ ...draft.actions[0]!, typed: { share } }] }) as Draft
    expect([wrongIn(draft, undefined, came), endOfDraft(draft, undefined, came)]).toEqual([[], came])
    for (const [share, is] of [['2,5', 2.5], ['1.1250', 1.125], ['-0,25', -0.25], ['1.200,50', 1200.5], ['1500', 1500]] as const) {
      expect([share, wrongIn(typed(share), undefined, came), endOfDraft(typed(share), undefined, came).actions]).toEqual([share, [], [{ action: 'gone', times: 1, with: { share: is } }]])
    }
    for (const share of ['1.500', '1,500', 'a half', '1e3']) expect([share, wrongIn(typed(share), undefined, came)]).toEqual([share, ['0.share']])
    expect(whyNotTyped({ type: 'number' }, '1.500')).toBe('"1.500" can mean 1.5000 or 1500. Write one of the two.')
  })
  test('another result, an amount as a person writes it, something more that is done, and words', () => {
    const draft = draftOf(CAME, CHOICES)
    const written = { result: 'result:refused', text: '  Ask for a photo first. ', actions: [{ ...draft.actions[0]!, typed: { ...draft.actions[0]!.typed, amount: '1.200,50 €', invoiceId: '' } }, { action: 'send-letter', times: '2', typed: {} }] } as Draft
    expect(wrongIn(written, CHOICES, CAME)).toEqual([])
    expect(endOfDraft(written, CHOICES, CAME)).toEqual({ result: 'refused', text: 'Ask for a photo first.', actions: [{ action: 'book-refund', times: 1, with: { amount: '1200.50' } }, { action: 'send-letter', times: 2 }] })
    expect(endOfDraft({ ...draft, result: 'state:done', actions: [] }, CHOICES, CAME)).toEqual({ state: 'done' })
  })
  test('what does not fit is named with its place', () => {
    const draft = draftOf(CAME, CHOICES)
    const written = { ...draft, actions: [{ ...draft.actions[0]!, times: '0', typed: { invoiceId: 'INV-7001', amount: 'a lot' } }, { action: 'send-letter', times: '1.5', typed: {} }] } as Draft
    expect(wrongIn(written, CHOICES, CAME)).toEqual(['0.times', '0.amount', '1.times'])
  })
  test('what a run can end with: its own result first, also one that is gone', () => {
    expect(resultsOf(CHOICES, { result: 'old' })).toEqual(['result:old', 'result:booked', 'result:refused', 'state:done', 'state:waiting', 'state:failed', 'state:overdue'])
    expect(resultsOf(undefined, {}).map((value) => resultWord(t, value))).toEqual(['ended without a result', 'waits for somebody or something', 'failed', 'took too long'])
  })
})

describe('the first column of the table', () => {
  test('is the longest text of these runs, with the title of its field', () => {
    expect(mainField([aRun(), aRun({ input: { invoiceId: 'INV-7002', letter: 'The lamp came in pieces. Jonas Sommer' } })], [CHOICES])).toMatchObject({ id: 'letter', title: 'Letter' })
    expect(mainField([aRun()], [])).toMatchObject({ id: 'letter', title: 'letter' })
  })
  test('runs with numbers only have none, and neither has an empty list', () => {
    expect(mainField([aRun({ input: { invoiceId: 'INV-7001', amount: '12.00' } })], [CHOICES])).toBeNull()
    expect(mainField([], [CHOICES])).toBeNull()
  })
})
