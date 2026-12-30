/** What the page "Check everything" says about what a check has found (RDY-3). */
import { WHYS } from '@nexgile/agent-connectors/proof'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { countsOf, differenceWords, endWords, inOrder, leftWords, nameOf, progressOf, refusedKey, type Result, whyWords } from '../check/words.ts'

const TEXTS = { en: textsOf('en'), de: textsOf('de') }
const { en, de } = TEXTS
const titled = (one: string, other: string) => ({ title: { en: one, de: other } })
const APP = {
  actions: { 'make-task': titled('Make a task', 'Eine Aufgabe anlegen'), 'read-task': titled('Read a task', 'Eine Aufgabe lesen') },
  starts: { 'task-finished': titled('A task was finished', 'Eine Aufgabe wurde fertig') },
  choices: { projects: titled('Projects', 'Projekte') },
  fields_of: { kinds: { ticket: { en: 'Ticket', de: 'Ticket' } } },
} as unknown as AppDescription
const ASKS = [{ name: 'colleague', title: { en: 'A colleague', de: 'Eine Kollegin' }, example: 'eddie@example.com' }]
const result = (more: Partial<Result> = {}): Result => ({ kind: 'action', name: 'make-task', state: 'works', why: null, about: null, differences: [], ms: 12, ...more }) as Result
type Difference = Result['differences'][number]
const difference = (what: Difference['what'], more: Partial<Difference> = {}): Difference => ({ what, line: null, at: 'task.title', ours: '', theirs: '', ...more })

describe('what was tried', () => {
  const all = [result({ kind: 'account', name: 'account' }), result(), result({ name: 'read-task', state: 'differs' }), result({ kind: 'start', name: 'task-finished', state: 'not_tried', why: 'before' }), result({ kind: 'choice', name: 'projects', state: 'refused', why: 'right_missing' }), result({ kind: 'fields', name: 'ticket' })]

  test('the sign-in counts nowhere, and what differs stands first', () => {
    expect(countsOf(all)).toEqual({ works: 2, refused: 1, differs: 1, not_tried: 1 })
    expect(inOrder(all).map(({ name }) => name)).toEqual(['read-task', 'make-task', 'task-finished', 'projects', 'ticket'])
  })
  test('how far it is: lists of fields that a company has made are none of the catalogue', () => {
    expect(progressOf(APP, all)).toEqual({ done: 4, count: 4 })
    expect(progressOf(APP, [])).toEqual({ done: 0, count: 4 })
  })
  test('each thing has its name in the language of the reader', () => {
    expect(all.slice(1).map((one) => nameOf(de, APP, one))).toEqual(['Eine Aufgabe anlegen', 'Eine Aufgabe lesen', 'Eine Aufgabe wurde fertig', 'Projekte', 'Felder von „Ticket“'])
    expect(nameOf(en, APP, { kind: 'fields', name: 'kinds' })).toBe('Kinds of records')
    expect(nameOf(en, APP, { kind: 'fields', name: 'one of its own' })).toBe('Fields of a kind that the company has added')
    // the catalogue of this Console is older than the Runtime
    expect(nameOf(en, APP, { kind: 'action', name: 'paint-task' })).toBe('paint-task')
  })
})

describe('why something was not tried or refused', () => {
  test('each reason has its words in both languages', () => {
    for (const why of Object.keys(WHYS) as Array<NonNullable<Result['why']>>) {
      const said = [en, de].map((texts) => whyWords(texts, APP, ASKS, result({ state: 'not_tried', why }))!)
      expect(new Set(said).size).toBe(2)
      for (const words of said) expect(words).toMatch(/^[^{}]{10,}$/)
    }
  })
  test('and what it is about: the step before it, what nobody has said, or what the account lacks', () => {
    const about = (why: NonNullable<Result['why']>, what: string, texts = en) => whyWords(texts, APP, ASKS, result({ state: 'not_tried', why, about: what }))
    expect(about('before', 'make-task')).toBe('something before it did not work (Make a task)')
    expect(about('not_told', 'colleague', de)).toEndWith('(Eine Kollegin)')
    expect(about('thing_missing', 'a kind of date')).toBe('the account has nothing to try it with (a kind of date)')
    expect(about('thing_missing', 'a kind of date', de)).toEndWith('(eine Terminart)')
  })
  test('one that works needs none, unless nothing came that it could tell', () => {
    expect(whyWords(en, APP, ASKS, result())).toBeNull()
    expect(whyWords(en, APP, ASKS, result({ isOnlyAsked: true }))).toBe('and nothing came that it could tell')
  })
})

describe('in what a real answer is not as our copy', () => {
  test.each([
    [difference('missing', { theirs: '' }), '“task.title” is missing.'],
    [difference('missing', { theirs: 'name, label' }), '“task.title” is missing. It could be called “name” or “label” now.'],
    [difference('kind', { ours: 'number', theirs: 'text' }), '“task.title” is a text, and in our copy a number.'],
    [difference('kind', { ours: 'number|empty', theirs: 'yes_no' }), '“task.title” is yes or no, and in our copy a number or empty.'],
    [difference('kind', { at: '', ours: 'list', theirs: 'object' }), 'The answer is an object with fields, and in our copy a list.'],
    [difference('empty'), '“task.title” can be empty, and in our copy it never is.'],
    [difference('status', { at: null, ours: '200', theirs: '203' }), 'The status is 203, and in our copy 200.'],
    [difference('refusal', { at: null, ours: '404', theirs: '410 GONE' }), 'It says no with 410 GONE, and our copy with 404.'],
    [difference('refusal', { at: null, theirs: '400' }), 'It says no (400), and our copy takes it.'],
    [difference('taken', { at: null, ours: 'not_found' }), 'It takes what our copy refuses with not_found.'],
    [difference('slow', { at: null, ours: '10 s', theirs: '12 s' }), 'An answer took 12 s. We expect it within 10 s.'],
    [difference('late', { at: null, ours: '2 min', theirs: '4 min' }), 'What was done shows only after 4 min. We expect it within 2 min.'],
    [difference('result'), 'It says yes, and afterwards “task.title” is not as it was sent.'],
    [difference('result', { at: null }), 'It says yes, and afterwards the answer is not as it was sent.'],
  ])('%p', (one, words) => {
    expect(differenceWords(en, one)).toBe(words)
    expect(differenceWords(de, one)).toMatch(/^[^{}]{10,}$/)
    expect(differenceWords(de, one)).not.toBe(words)
  })
  test('letters that turn the direction of a line show as what they are', () => {
    expect(differenceWords(en, difference('missing', { at: 'a\u202Eb' }))).not.toContain('\u202E')
  })
})

test('how it ended, and what is left', () => {
  expect(endWords(en, { why: null }, 'Todoist')).toBe('The check is over.')
  expect(endWords(de, { why: 'sign_in' }, 'Todoist')).toStartWith('Todoist ')
  const left = { action: 'make-task', name: 'Nexgile check 1 a task', at: null, isForGood: false, account: 'Eddie' }
  const now = (made: number) => ({ made }) as never
  expect(leftWords(en, { now: now(3), left: [left, left] })).toBe('2 things are left over there')
  expect(leftWords(en, { now: now(3), left: [] })).toBe('Nothing of what the check has made is left over there.')
  expect(leftWords(en, { now: now(0), left: [] })).toBeNull()
  expect(leftWords(en, { now: null, left: [] })).toBeNull()
})

test('a refusal that is none of a check keeps its own words', () => {
  expect(refusedKey('at_work')).toBe('connections.check.no.at_work')
  expect(refusedKey('not_in_sync')).toBeNull()
  expect(refusedKey(null)).toBeNull()
})
