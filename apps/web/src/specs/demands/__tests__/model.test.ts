/**
 * SCP-1's page of demands without React: what its address holds, what each failed call says, what an answer still needs,
 * a change of many demands with what takes it back, the sections to look at, and the form for the customer's Excel file.
 * SCP-2: the address of what stands outside the contract, and what a clause of a contract says.
 */
import { describe, expect, test } from 'bun:test'
import { ChangeDemandsBody, CLAUSE_DELIVERIES, CONTRACT_SCOPE_MARKS, CONTRACT_SCOPE_TYPES, DEMAND_FILL_FIELDS, DEMAND_KINDS, DEMAND_LIMITS, DEMAND_LIST_KINDS, DEMAND_SOURCE_PROBLEMS, DEMAND_STATES, DemandQuery, FillDemandWorkbookBody, PlatformApiError, UpdateDemandBody } from '@nexgile/platform-client'
import { DEMAND_LIST_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { en } from '../../__tests__/fixtures'
import { DEMAND_SKILL_SOURCE } from '../ask-agent'
import { clauseFaults, clauseFormOf, firstFault } from '../clause'
import { answerBody, followed, meets } from '../DemandDialog'
import {
  CHANGE_KEYS, changeBatches, columnName, DELIVERY_FILTERS, DELIVERY_KEYS, demandQuery, demandsHref, demandsProblem, emptyRowsKey, FILL_KEYS, fillBody, fillFault, fillFormOf, hasFilters, isOverdue, KIND_KEYS, LIST_KIND_KEYS, MARK_KEYS, needsReason, nextOf, NO_FILTERS, NOTE_KEYS, OUTSIDE_VIEWS, outsideHref, ownersFor, PENDING_KEYS, placeOf, placeSearch, REASON_KEYS, saysMore, SCOPE_TYPE_KEYS, SEARCH_CHARS, sectionsShown, skippedBy, STATE_KEYS, stateKey, statesOf, todayOf, undoBatches, unnamedPlaces, whyEmpty, withoutReason, writtenOver,
  type DemandFilters,
} from '../model'
import { fileNameOf } from '../../file-name'
import { demandName } from '../parts'
import { clause, column, demand, id, LIST, outside, section, workbook } from './fixtures'

describe('words', () => {
  test('every state, kind, change and field has its English word', () => {
    const keys = [LIST_KIND_KEYS, STATE_KEYS, KIND_KEYS, CHANGE_KEYS, PENDING_KEYS, NOTE_KEYS, REASON_KEYS, FILL_KEYS, DELIVERY_KEYS, MARK_KEYS, SCOPE_TYPE_KEYS].flatMap((m) => Object.values(m))
    for (const key of keys) expect(en(key)).not.toBe(key)
    expect(Object.keys(STATE_KEYS)).toEqual([...DEMAND_STATES])
    expect([Object.keys(KIND_KEYS), Object.keys(LIST_KIND_KEYS), Object.keys(FILL_KEYS)]).toEqual([[...DEMAND_KINDS], [...DEMAND_LIST_KINDS], [...DEMAND_FILL_FIELDS]])
    expect([Object.keys(DELIVERY_KEYS), Object.keys(MARK_KEYS), Object.keys(SCOPE_TYPE_KEYS)]).toEqual([[...CLAUSE_DELIVERIES], [...CONTRACT_SCOPE_MARKS], [...CONTRACT_SCOPE_TYPES]])
  })
  test('a list made without a file is not told to read its sections', () => {
    const none = { isFiltered: false, hasFiles: false }
    expect(en(emptyRowsKey('demands', { ...none, hasFiles: true }))).toContain('Read the sections')
    expect(en(emptyRowsKey('demands', none))).toContain('by hand')
    expect(en(emptyRowsKey('waiting', none))).toBe(en('specs.demands.rows.noneWaiting'))
    expect(en(emptyRowsKey('demands', { ...none, isFiltered: true }))).toBe(en('specs.demands.rows.noMatch'))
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
    expect(['body.accepted.on', 'people[1]', 'body.people', 'changeRequest'].map((path) => wrong(path).key)).toEqual(['specs.demands.errors.acceptedLater', 'specs.demands.errors.people', 'specs.demands.errors.people', 'specs.demands.errors.changeRequest'])
    for (const error of [new TypeError('offline'), failed('internal', undefined, 500), null]) expect(says(error)).not.toContain('server words')
  })
})

describe('the address', () => {
  const all: DemandFilters = { q: 'ten years', state: 'refused', kind: 'must', requirement: 'none', change: 'changed', owner: id(6), section: id(11), delivery: 'in_work', control: 'proof_too_old', gap: 'proof_ended' }
  test('holds the list, the view, the filters and the open demand; what is not one of them is left out', () => {
    expect(placeOf('')).toEqual({ list: null, outside: null, type: null, view: 'demands', filters: NO_FILTERS, demand: null })
    const place = { list: LIST, outside: null, type: null, view: 'waiting' as const, filters: all, demand: id(10) }
    expect(placeOf(placeSearch(place))).toEqual(place)
    expect(placeOf('?list=1&view=x&state=gone&kind=may&owner=me&section=2&demand=../../x&requirement=all&change=dropped&delivery=soon&type=person')).toEqual(placeOf(''))
    expect([...placeOf(`?q=${encodeURIComponent('🏛'.repeat(300))}`).filters.q]).toHaveLength(SEARCH_CHARS)
    expect(placeSearch({ list: LIST, view: 'demands', filters: NO_FILTERS })).toBe(`?list=${LIST}`)
    expect(demandsHref('acme-dev', 'NEX', { list: null })).toBe('/o/acme-dev/specs/NEX/demands')
    expect(demandsHref('acme-dev', 'NEX', { list: LIST, demand: id(10) })).toBe(`/o/acme-dev/specs/NEX/demands?list=${LIST}&demand=${id(10)}`)
  })
  test('without a list it can show what stands outside the contract, by mark and kind', () => {
    for (const view of OUTSIDE_VIEWS) expect(placeOf(placeSearch({ list: null, outside: view, type: 'work_item' }))).toMatchObject({ list: null, outside: view, type: 'work_item' })
    expect(placeSearch({ list: null, outside: 'open' })).toBe('?outside=open')
    expect(placeOf('?outside=all').outside).toBeNull()
    // a list is one page, and this is another
    expect(placeOf(`?list=${LIST}&outside=open`)).toMatchObject({ list: LIST, outside: null })
    expect([outside(), outside({ type: 'feature', ref: 'billing' }), outside({ type: 'work_item', ref: 'NEX-7' })].map((i) => outsideHref('acme-dev', 'NEX', i))).toEqual(['/o/acme-dev/specs/NEX/s/dark-mode', '/o/acme-dev/specs/NEX/features/billing', '/o/acme-dev/specs/NEX/items/NEX-7'])
  })
  test('is what the API is asked for, and only what a view can be asked', () => {
    expect(demandQuery('demands', all, 'next')).toEqual({ view: 'listed', limit: DEMAND_LIMITS.page, q: 'ten years', state: 'refused', requirement: 'none', change: 'changed', ownerUserId: id(6), deliverable: 'named', delivery: 'in_work', kind: 'must', sectionId: id(11), cursor: 'next' })
    // each number above the rows shows as many rows as it says
    expect(DELIVERY_FILTERS.map((delivery) => demandQuery('demands', { ...NO_FILTERS, delivery }).delivery)).toEqual([undefined, ...CLAUSE_DELIVERIES])
    expect(demandQuery('demands', { ...NO_FILTERS, delivery: 'named' }).deliverable).toBe('named')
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
  test('of a control, a person says only whether it is relevant, and why it is not', () => {
    expect(statesOf(true).filter((s) => needsReason(s, '', false, true))).toEqual(['not_a_demand'])
    expect(needsReason('not_a_demand', 'No cards', false, true)).toBe(false)
    expect(statesOf(true)).toEqual(['open', 'not_a_demand'])
    expect(statesOf(false)).toEqual([...DEMAND_STATES])
    // a state from before the list was a regulation's keeps its word
    expect(DEMAND_STATES.map((s) => en(stateKey(s, true)))).toEqual(['Relevant', 'Met', 'Partly met', 'Refused', 'Not relevant'])
  })
  const before = demand({ state: 'refused', reason: 'Old', ownerUserId: id(6), dueOn: '2026-12-31', revision: 4 })
  const form = { title: '', state: 'refused' as const, kind: 'must' as const, reason: 'Old', answer: '', ownerUserId: id(6), dueOn: '2026-12-31', ...clauseFormOf(null) }
  test('only what changed is sent, from the revision that was shown', () => {
    expect(answerBody(before, form)).toBeNull()
    expect(answerBody(before, { ...form, reason: ' Old \n' })).toBeNull()
    expect(answerBody(before, { ...form, answer: ' Yes ', ownerUserId: '', dueOn: '' })).toEqual({ revision: 4, answer: 'Yes', ownerUserId: null, dueOn: null })
    // SCP-7: the title of a control; an empty one takes it away
    expect(answerBody(before, { ...form, title: ' Backups ' })).toEqual({ revision: 4, title: 'Backups' })
    expect(answerBody({ ...before, title: 'Backups' }, form)).toEqual({ revision: 4, title: null })
  })
  test('an answer to a list for named people can belong to each of them, a member of the project or not', () => {
    const members = [{ userId: id(1), name: 'Mia' }, { userId: id(2), name: 'Eddie' }]
    expect(ownersFor(null, members, 'Unnamed')).toBe(members)
    expect(ownersFor([{ userId: id(2), name: 'Eddie' }, { userId: id(3), name: 'Colin' }, { userId: id(4), name: null }], members, 'Unnamed')).toEqual([{ userId: id(3), name: 'Colin' }, { userId: id(2), name: 'Eddie' }, { userId: id(4), name: 'Unnamed' }])
  })
  test('the next demand is found when the open one left the filter', () => {
    const [a, b, c] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(nextOf('a', ['a', 'b', 'c'], [a, b, c])).toBe(b)
    expect(nextOf('a', ['a', 'b', 'c'], [b, c])).toBe(b)
    expect(nextOf('a', ['a', 'b', 'c'], [c])).toBe(c)
    expect([nextOf('c', ['a', 'b', 'c'], [a, b, c]), nextOf('a', ['a', 'b'], []), nextOf('x', ['a', 'b'], [a, b]), nextOf(null, ['a'], [a])]).toEqual([undefined, undefined, undefined, undefined])
  })
  test('what the person did not touch follows a newer demand; what they wrote stays', () => {
    const now = { ...before, state: 'open' as const, reason: 'New', answer: 'Theirs', revision: 5 }
    expect(followed({ ...form, answer: 'Mine' }, before, now)).toEqual({ ...form, state: 'open', reason: 'New', answer: 'Mine' })
    // the reason somebody else gave for their state says nothing of mine, and mine nothing of theirs
    expect(followed({ ...form, state: 'met' }, before, now)).toMatchObject({ state: 'met', reason: 'Old', answer: 'Theirs' })
    expect(followed({ ...form, reason: 'Mine' }, before, now)).toMatchObject({ state: 'refused', reason: 'Mine' })
  })
  test('two who changed the same of a demand are asked when they save; who changed something else is not', () => {
    const now = { ...before, state: 'open' as const, answer: 'Theirs', revision: 5 }
    expect([meets(form, before, now), meets({ ...form, dueOn: '2027-01-31' }, before, now), meets({ ...form, answer: 'Theirs' }, before, now)]).toEqual([false, false, false])
    expect(meets({ ...form, answer: 'Mine' }, before, now)).toBe(true)
    // a state and its reason are one
    expect([meets({ ...form, reason: 'Mine' }, before, now), meets({ ...form, state: 'met' }, before, now), meets({ ...form, state: 'open' }, before, now)]).toEqual([true, true, false])
  })
})

describe('a clause of a contract', () => {
  const signed = clause({ acceptance: 'By a test', hasPenalty: true, accepted: { on: '2026-12-01', proof: 'Record 12', byName: null } })
  const before = demand({ clause: signed, revision: 3 })
  const form = { title: '', state: 'open' as const, kind: 'must' as const, reason: '', answer: '', ownerUserId: '', dueOn: '', ...clauseFormOf(signed) }
  test('what it says is sent when it changed, and an empty field takes it away', () => {
    expect(answerBody(before, form)).toBeNull()
    expect(answerBody(before, { ...form, deliverable: ' ', acceptance: 'By use ', penalty: '' })).toEqual({ revision: 3, deliverable: null, acceptance: 'By use', hasPenalty: null })
    expect(answerBody(before, { ...form, penalty: 'no', proof: 'Record 13' })).toEqual({ revision: 3, hasPenalty: false, accepted: { on: '2026-12-01', proof: 'Record 13' } })
    expect(answerBody(before, { ...form, acceptedOn: '', proof: '' })).toEqual({ revision: 3, accepted: null })
    for (const body of [answerBody(before, { ...form, deliverable: '' }), answerBody(before, { ...form, proof: 'x' })]) expect(UpdateDemandBody.safeParse(body).success).toBe(true)
  })
  test('what the person did not touch follows a newer clause', () => {
    const now = { ...before, clause: clause({ deliverable: 'Theirs' }), revision: 4 }
    expect(followed({ ...form, acceptance: 'Mine' }, before, now)).toEqual({ ...form, ...clauseFormOf(now.clause), acceptance: 'Mine' })
  })
  test('an acceptance has a day and a proof, or neither; long words are said while they are typed', () => {
    const empty = clauseFormOf(null)
    expect(firstFault(empty)).toBeNull()
    expect([firstFault({ ...empty, acceptedOn: '2026-12-01' }), firstFault({ ...empty, proof: 'Mail' }), firstFault({ ...empty, acceptedOn: '2026-12-01', proof: ' ' })]).toEqual(['proof', 'acceptedOn', 'proof'])
    // not before the person wants to save
    expect(Object.values(clauseFaults({ ...empty, proof: 'Mail' }, false)).filter(Boolean)).toEqual([])
    expect(firstFault({ ...empty, deliverable: 'x'.repeat(DEMAND_LIMITS.deliverableChars + 1), proof: 'Mail' })).toBe('deliverable')
    expect(clauseFaults({ ...empty, deliverable: '🏛'.repeat(DEMAND_LIMITS.deliverableChars) }, true).deliverable).toBeNull()
    for (const f of [clauseFaults({ ...empty, acceptance: 'x'.repeat(DEMAND_LIMITS.acceptanceChars + 1) }, false).acceptance!, clauseFaults({ ...empty, proof: 'x' }, true).acceptedOn!, clauseFaults({ ...empty, acceptedOn: '2026-12-01' }, true).proof!]) expect(en(f.key, { max: f.max })).not.toBe(f.key)
  })
  test('is overdue after its day, until the work is done', () => {
    const due = (delivery: (typeof CLAUSE_DELIVERIES)[number]) => isOverdue(demand({ dueOn: '2026-12-22', clause: clause({ delivery }) }), '2026-12-23')
    expect(CLAUSE_DELIVERIES.map(due)).toEqual([true, true, false, false])
    expect([isOverdue(demand({ dueOn: '2026-12-23', clause: clause() }), '2026-12-23'), isOverdue(demand({ dueOn: null, clause: clause() }), '2026-12-23'), isOverdue(demand({ dueOn: '2026-12-22' }), '2026-12-23')]).toEqual([false, false, false])
    expect(todayOf(Date.parse('2026-12-23T23:59:59Z'))).toBe('2026-12-23')
  })
  test('one that asks for nothing more than its words says nothing more in the list', () => {
    const says = (over: Parameters<typeof clause>[0]) => saysMore(demand({ clause: clause({ deliverable: null, ...over }) }))
    expect([says({}), says({ hasPenalty: false }), says({ hasPenalty: true }), says({ deliverable: 'x' }), says({ delivery: 'in_work' }), saysMore(demand())]).toEqual([false, false, true, true, true, false])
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

  test('the demands that only need a reason stay ticked, the others do not', () => {
    expect(withoutReason([{ demandId: id(1), why: 'stale' }, { demandId: id(2), why: 'needs_reason' }, { demandId: id(3), why: 'not_listed' }, { demandId: id(4), why: 'needs_reason' }])).toEqual([id(2), id(4)])
  })
})

test('a list to choose from says "nothing found" only when nothing was found', () => {
  // "contract" found one file, and that one is chosen
  expect([whyEmpty('contract', 1), whyEmpty('', 2), whyEmpty('contract', 0), whyEmpty(' ', 0)]).toEqual(['taken', 'taken', 'nothing', 'none'])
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
