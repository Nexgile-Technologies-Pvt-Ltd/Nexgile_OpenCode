/**
 * SCP-1's page of demands without React: what its address holds, what each failed call says, what an answer still needs,
 * a change of many demands with what takes it back, the sections to look at, and the form for the customer's Excel file.
 */
import { describe, expect, test } from 'bun:test'
import { ChangeDemandsBody, DEMAND_FILL_FIELDS, DEMAND_KINDS, DEMAND_LIMITS, DEMAND_LIST_KINDS, DEMAND_SOURCE_PROBLEMS, DEMAND_STATES, DemandQuery, FillDemandWorkbookBody, PlatformApiError } from '@nexgile/platform-client'
import { DEMAND_LIST_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../__tests__/fixtures'
import { DEMAND_SKILL_SOURCE } from '../ask-agent'
import { answerBody, followed } from '../DemandDialog'
import {
  CHANGE_KEYS, changeBatches, columnName, demandQuery, demandsHref, demandsProblem, FILL_KEYS, fileNameOf, fillBody, fillFault, fillFormOf, hasFilters, KIND_KEYS, LIST_KIND_KEYS, needsReason, NO_FILTERS, NOTE_KEYS, PENDING_KEYS, placeOf, placeSearch, REASON_KEYS, SEARCH_CHARS, sectionsShown, skippedBy, STATE_KEYS, undoBatches, unnamedPlaces, writtenOver,
  type DemandFilters,
} from '../model'
import { demandName } from '../parts'
import { column, demand, id, LIST, section, workbook } from './fixtures'

describe('words', () => {
  test('every state, kind, change and field has its English word', () => {
    const keys = [LIST_KIND_KEYS, STATE_KEYS, KIND_KEYS, CHANGE_KEYS, PENDING_KEYS, NOTE_KEYS, REASON_KEYS, FILL_KEYS].flatMap((m) => Object.values(m))
    for (const key of keys) expect(en(key)).not.toBe(key)
    expect(Object.keys(STATE_KEYS)).toEqual([...DEMAND_STATES])
    expect([Object.keys(KIND_KEYS), Object.keys(LIST_KIND_KEYS), Object.keys(FILL_KEYS)]).toEqual([[...DEMAND_KINDS], [...DEMAND_LIST_KINDS], [...DEMAND_FILL_FIELDS]])
  })
  test('the agent is given the built-in skill of demands', () => expect(DEMAND_SKILL_SOURCE).toBe(DEMAND_LIST_SOURCE))
  test('a demand without a number is called by how it begins', () => {
    expect(demandName(demand())).toBe('1.1')
    expect(demandName(demand({ number: null, text: '  Two\n words ' }))).toBe('Two words')
    expect([...demandName(demand({ number: null, text: '🏛️'.repeat(200) }))]).toHaveLength(60)
  })
})

describe('failed calls', () => {
  const failed = (code: string, details?: unknown, status = 422) => new PlatformApiError({ status, code: code as never, message: 'server words', requestId: 'r', details })
  const says = (error: unknown) => {
    const p = demandsProblem(error)
    expect(en(p.key, p.values), p.key).not.toBe(p.key)
    return en(p.key, p.values)
  }
  test('each reason a source is refused has a sentence of its own', () => {
    const all = DEMAND_SOURCE_PROBLEMS.map((problem) => says(failed('demands_refused', { problem, max: 20 * 1024 * 1024 })))
    expect(new Set(all).size).toBe(DEMAND_SOURCE_PROBLEMS.length)
    expect(says(failed('demands_refused', { problem: 'too_large', max: 20 * 1024 * 1024 }))).toContain('20')
    expect(says(failed('demands_refused', { problem: 'too_long' }))).toContain('2')
    // one this page does not know yet
    expect(says(failed('demands_refused', { problem: 'on the moon' }))).toBe(en('specs.demands.errors.refused'))
  })
  test('old, taken, turned off, full, and a field that is wrong', () => {
    expect(demandsProblem(failed('stale_revision', undefined, 409)).stale).toBe(true)
    expect(says(failed('name_taken', { reason: 'demand_taken' }, 409))).toBe(en('specs.demands.errors.taken'))
    expect(says(failed('feature_disabled', undefined, 403))).toBe(en('specs.demands.errors.turnedOff'))
    for (const [limit, max] of [['demand_lists_per_project', 50], ['demands_per_list', 2000], ['requirements_per_demand', 20]] as const) expect(says(failed('limit_reached', { limit, max }))).toMatch(/\d/)
    const wrong = (path: string) => demandsProblem(failed('validation_failed', [{ path, message: '' }], 400))
    expect(wrong('body.reason')).toEqual({ key: 'specs.demands.errors.needsReason', needsReason: true })
    expect([wrong('body.ownerUserId').key, wrong('body.anchor').key, wrong('body.name').key]).toEqual(['specs.demands.errors.owner', 'specs.demands.errors.place', 'specs.project.errors.invalidText'])
    for (const error of [new TypeError('offline'), failed('internal', undefined, 500), null]) expect(says(error)).not.toContain('server words')
  })
})

describe('the address', () => {
  const all: DemandFilters = { q: 'ten years', state: 'refused', kind: 'must', requirement: 'none', change: 'changed', owner: id(6), section: id(11) }
  test('holds the list, the view, the filters and the open demand; what is not one of them is left out', () => {
    expect(placeOf('')).toEqual({ list: null, view: 'demands', filters: NO_FILTERS, demand: null })
    const place = { list: LIST, view: 'waiting' as const, filters: all, demand: id(10) }
    expect(placeOf(placeSearch(place))).toEqual(place)
    expect(placeOf('?list=1&view=x&state=gone&kind=may&owner=me&section=2&demand=../../x&requirement=all&change=dropped')).toEqual(placeOf(''))
    expect([...placeOf(`?q=${encodeURIComponent('🏛'.repeat(300))}`).filters.q]).toHaveLength(SEARCH_CHARS)
    expect(placeSearch({ list: LIST, view: 'demands', filters: NO_FILTERS })).toBe(`?list=${LIST}`)
    expect(demandsHref('acme-dev', 'NEX', { list: null })).toBe('/o/acme-dev/specs/NEX/demands')
    expect(demandsHref('acme-dev', 'NEX', { list: LIST, demand: id(10) })).toBe(`/o/acme-dev/specs/NEX/demands?list=${LIST}&demand=${id(10)}`)
  })
  test('is what the API is asked for, and only what a view can be asked', () => {
    expect(demandQuery('demands', all, 'next')).toEqual({ view: 'listed', limit: DEMAND_LIMITS.page, q: 'ten years', state: 'refused', requirement: 'none', change: 'changed', ownerUserId: id(6), kind: 'must', sectionId: id(11), cursor: 'next' })
    expect(demandQuery('waiting', { ...all, q: '   ' })).toEqual({ view: 'waiting', limit: DEMAND_LIMITS.page, kind: 'must', sectionId: id(11) })
    for (const view of ['demands', 'waiting', 'declined', 'dropped'] as const) expect(DemandQuery.safeParse(demandQuery(view, all)).success).toBe(true)
    expect([hasFilters(NO_FILTERS), hasFilters({ ...NO_FILTERS, q: '  ' }), hasFilters({ ...NO_FILTERS, kind: 'must' })]).toEqual([false, false, true])
  })
})

describe('an answer', () => {
  test('met rests on a requirement or a reason; partly met and refused always need the reason', () => {
    const need = (isLinked: boolean, reason = '') => DEMAND_STATES.filter((s) => needsReason(s, reason, isLinked))
    expect(need(false)).toEqual(['met', 'partly_met', 'refused'])
    expect(need(true)).toEqual(['partly_met', 'refused'])
    expect(need(false, ' \n ')).toEqual(['met', 'partly_met', 'refused'])
    expect(need(false, 'Law')).toEqual([])
  })
  const before = demand({ state: 'refused', reason: 'Old', ownerUserId: id(6), dueOn: '2026-12-31', revision: 4 })
  const form = { state: 'refused' as const, kind: 'must' as const, reason: 'Old', answer: '', ownerUserId: id(6), dueOn: '2026-12-31' }
  test('only what changed is sent, from the revision that was shown', () => {
    expect(answerBody(before, form)).toBeNull()
    expect(answerBody(before, { ...form, reason: ' Old \n' })).toBeNull()
    expect(answerBody(before, { ...form, answer: ' Yes ', ownerUserId: '', dueOn: '' })).toEqual({ revision: 4, answer: 'Yes', ownerUserId: null, dueOn: null })
  })
  test('what the person did not touch follows a newer demand; what they wrote stays', () => {
    const now = { ...before, state: 'open' as const, reason: 'New', answer: 'Theirs', revision: 5 }
    expect(followed({ ...form, answer: 'Mine' }, before, now)).toEqual({ ...form, state: 'open', reason: 'New', answer: 'Mine' })
  })
})

describe('many at once', () => {
  const many = Array.from({ length: 450 }, (_, i) => demand({ id: id(1000 + i), revision: i + 1 }))
  test('450 demands are three requests, each with the revision that was shown; one undo has them all', () => {
    const bodies = changeBatches(many, { state: 'refused', reason: 'No' })
    expect(bodies.map((b) => b.changes.length)).toEqual([200, 200, 50])
    for (const b of bodies) expect(ChangeDemandsBody.safeParse(b).success).toBe(true)
    expect(bodies[2]!.changes[0]).toEqual({ demandId: many[400]!.id, revision: 401, state: 'refused', reason: 'No' })
    const undo = undoBatches(bodies.flatMap((b) => b.changes) as never)
    expect(undo.map((b) => [b.changes.length, b.isUndo])).toEqual([[200, true], [200, true], [50, true]])
    expect(changeBatches([], { state: 'met' })).toEqual([])
  })
  test('what was left out is counted by its reason', () => {
    expect(skippedBy([{ demandId: id(1), why: 'stale' }, { demandId: id(2), why: 'needs_reason' }, { demandId: id(3), why: 'stale' }])).toEqual({ stale: 2, needs_reason: 1 })
  })
})

test('sections: those nobody read, and those with places nobody named', () => {
  const [read, gap, left] = [section(), section({ id: id(12), places: 6, found: 3, declined: 1 }), section({ id: id(13), readBy: null, found: 0 })]
  const shown = (filter: 'all' | 'unread' | 'gaps') => sectionsShown([read, gap, left], filter).map((s) => s.id)
  expect([shown('all'), shown('unread'), shown('gaps')]).toEqual([[read.id, gap.id, left.id], [left.id], [gap.id]])
  // a person added demands by hand: more than the rules marked
  expect([unnamedPlaces(gap), unnamedPlaces(section({ places: 1, found: 5 }))]).toEqual([2, 0])
})

describe("the customer's Excel file", () => {
  test('columns by their letters', () => expect([1, 26, 27, 52, 702, 703, 16_384].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'ZZ', 'AAA', 'XFD']))
  test('starts as the file suggests; a column can be named once in a sheet, and one is needed', () => {
    const book = workbook()
    const form = fillFormOf(book)
    expect(fillFault(form)).toBeNull()
    form.sheets[0]!.columns.reason = 5
    expect(fillFault(form)).toEqual({ sheet: 'Demands', kind: 'twice', column: 5 })
    form.sheets[0]!.columns.reason = null
    form.sheets[0]!.columns.answer = null
    expect(fillFault(form)).toEqual({ sheet: null, kind: 'nothing' })
    // the file's own suggestion is not changed by the form
    expect(book.sheets[0]!.suggested.answer).toBe(5)
  })
  test('only sheets with a column are sent, and the API takes it', () => {
    const [one] = workbook().sheets
    const form = fillFormOf(workbook({ sheets: [one!, { ...one!, name: 'Other', suggested: { state: null, answer: null, requirement: null, reason: null } }] }))
    const body = fillBody(id(4), form)
    expect(body.sheets.map((s) => s.name)).toEqual(['Demands'])
    expect(FillDemandWorkbookBody.safeParse(body).success).toBe(true)
  })
  test('says how many cells are written over; a formula never is', () => {
    const sheet = { ...workbook().sheets[0]!, columns: [column({ filled: 10, formulas: 4 }), column({ column: 6, filled: 3 }), column({ column: 7, filled: 1, formulas: 2 })] }
    expect(writtenOver(sheet, { state: 5, answer: null, requirement: null, reason: null })).toEqual({ filled: 6, formulas: 4 })
    expect(writtenOver(sheet, { state: 7, answer: 6, requirement: null, reason: null })).toEqual({ filled: 3, formulas: 2 })
    expect(writtenOver(sheet, { state: null, answer: null, requirement: null, reason: null })).toEqual({ filled: 0, formulas: 0 })
  })
  test('the name of the file that comes back is a plain one', () => {
    expect(fileNameOf(`attachment; filename="Annex.xlsx"; filename*=UTF-8''Anlage%20%C3%84.xlsx`, 'x')).toBe('Anlage Ä.xlsx')
    expect(fileNameOf(`attachment; filename="Annex.xlsx"; filename*=UTF-8''%E0%A4%A`, 'x')).toBe('Annex.xlsx')
    expect(fileNameOf(`attachment; filename*=UTF-8''..%2F..%5Cevil%00.xlsx`, 'x')).toBe('.._.._evil_.xlsx')
    expect([fileNameOf(null, 'List.csv'), fileNameOf('attachment', 'List.csv')]).toEqual(['List.csv', 'List.csv'])
  })
})
