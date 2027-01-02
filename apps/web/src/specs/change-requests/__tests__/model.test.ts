/**
 * SCP-3's form and words without a browser: what the address of a new request asks for, the places and suggestions it
 * takes, the numbers people write, what is sent, what follows another person's change, and the sentence of each refusal.
 */
import { describe, expect, test } from 'bun:test'
import { CHANGE_REQUEST_LIMITS as L, CreateChangeRequestBody, PlatformApiError, UpdateChangeRequestBody, type PlatformErrorCode } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { matchSpecsRoute, newChangePath } from '../../paths'
import { asksForRequest } from '../WriteRequestLink'
import { suggestionErrorKey } from '../../suggestions/errors'
import {
  aboutOf, anchorName, changedValues, changeProblem, sendProblem, costWords, countOf, documentTitle, EMPTY_FORM, faultsOf, fieldOfNeed, firstOf, followed, formOf, needsChangeRequest, numberOf, shownState, requestFiltersOf, requestFiltersSearch, valuesOf, withPlace,
  withSuggestions, type FormPlace, type RequestForm,
} from '../model'
import { CHECKOUT, FULL, id, request, sent } from './fixtures'

const refused = (code: PlatformErrorCode, status: number, details?: Record<string, unknown>) => new PlatformApiError({ code, status, requestId: 'r', message: 'no', ...(details ? { details } : {}) } as never)
const form = (over: Partial<RequestForm>): RequestForm => ({ ...EMPTY_FORM, title: 'Pay later', ...over })
const place = (over: Partial<FormPlace> = {}): FormPlace => ({ documentId: id(300), anchor: '1', change: 'changed', words: null, text: 'Pay by card', ...over })

describe('the address of a new request', () => {
  const at = (path: string) => aboutOf(path.slice(path.indexOf('?')))
  test('names a phase, suggestions or a document, and is read back', () => {
    expect(at(newChangePath('acme', 'NEX', { specId: id(1), phase: 'design' }))).toEqual({ spec: { id: id(1), phase: 'design' }, suggestionIds: [], documentId: null })
    expect(at(newChangePath('acme', 'NEX', { suggestionIds: [id(2), id(3)] }))).toEqual({ spec: null, suggestionIds: [id(2), id(3)], documentId: null })
    expect(at(newChangePath('acme', 'NEX', { documentId: id(4) }))).toEqual({ spec: null, suggestionIds: [], documentId: id(4) })
    expect(newChangePath('acme', 'NEX')).toBe('/o/acme/specs/NEX/changes/new')
  })
  test('anything else in it is left out', () => {
    expect(aboutOf(`?spec=${id(1)}&phase=nothing`).spec).toBeNull()
    expect(aboutOf('?spec=../x&phase=design').spec).toBeNull()
    expect(aboutOf(`?suggestion=x&suggestion=${id(2)}&suggestion=${id(2)}&document=y`)).toEqual({ spec: null, suggestionIds: [id(2)], documentId: null })
    expect(aboutOf('')).toEqual({ spec: null, suggestionIds: [], documentId: null })
  })
  test('the pages of requests are routes; a number that is none is not', () => {
    expect(matchSpecsRoute('NEX/changes')).toEqual({ page: 'changes', key: 'NEX' } as never)
    expect(matchSpecsRoute('NEX/changes/new')).toEqual({ page: 'change', key: 'NEX', number: null } as never)
    expect(matchSpecsRoute('NEX/changes/CR-12')).toEqual({ page: 'change', key: 'NEX', number: 12 } as never)
    for (const wrong of ['CR-0', 'CR-1x', 'CR-12/x', 'cr-12 ']) expect([wrong, matchSpecsRoute(`NEX/changes/${wrong}`).page]).toEqual([wrong, 'notFound'])
  })
})

describe('the places of a request', () => {
  test('the same place twice is one; something new may be named twice', () => {
    expect(withPlace([place()], place({ change: 'removed' }))).toEqual([place()])
    const added = place({ anchor: null, change: 'added', words: 'Pay later' })
    expect(withPlace([added], added)).toHaveLength(2)
  })
  test('a requirement takes the place of its document as a whole, unless the person wrote about the document', () => {
    const whole = place({ anchor: null, text: null })
    expect(withPlace([whole], place())).toEqual([place()])
    const about = { ...whole, words: 'All of it' }
    expect(withPlace([about], place())).toEqual([about, place()])
    expect(withPlace([place({ documentId: id(9), anchor: null })], place())).toHaveLength(2)
  })
  test('no more than a request can have', () => {
    const many = Array.from({ length: L.places }, (_, n) => place({ anchor: String(n + 1) }))
    expect(withPlace(many, place({ anchor: 'x' }))).toHaveLength(L.places)
    const s = (n: number) => ({ id: id(n), documentId: id(300), before: '', after: 'x' })
    expect(withSuggestions([s(1)], [s(1), s(2)]).map((x) => x.id)).toEqual([id(1), id(2)])
    expect(withSuggestions([], Array.from({ length: L.suggestions + 5 }, (_, n) => s(n + 1)))).toHaveLength(L.suggestions)
  })
})

const TODAY = '2026-12-25'

describe('what a person writes', () => {
  test('numbers with a point or a comma, to two decimals', () => {
    expect(['4', '4.5', '4,25', ' 12 ', '0'].map(numberOf)).toEqual([4, 4.5, 4.25, 12, 0])
    expect(['', 'four', '-1', '1.234', '1e3', '1 000', '٤', '.5'].map(numberOf)).toEqual([null, null, null, null, null, null, null, null])
  })
  test('what is wrong, by field, in the order of the form', () => {
    expect(faultsOf(form({}), TODAY)).toEqual({})
    expect(faultsOf(form({ title: '  ' }), TODAY).title?.key).toBe('specs.changes.form.titleMissing')
    expect(faultsOf(form({ title: 'x'.repeat(L.titleChars + 1) }), TODAY).title).toEqual({ key: 'specs.changes.form.tooLong', values: { max: L.titleChars } })
    // counted as people count: one emoji is one character
    expect(faultsOf(form({ title: '🚀'.repeat(L.titleChars) }), TODAY)).toEqual({})
    expect(Object.keys(faultsOf(form({ effortDays: 'two', cost: '5', currency: 'EURO', date: 'new' }), TODAY))).toEqual(['effortDays', 'currency', 'date'])
    expect(faultsOf(form({ effortDays: String(L.effortDaysMax + 1) }), TODAY).effortDays).toBeDefined()
    expect(faultsOf(form({ places: [place({ anchor: null, change: 'added', words: ' ' })] }), TODAY).places?.key).toBe('specs.changes.places.wordsMissing')
    expect(faultsOf(form({ date: 'new', newDate: '2026-12-24' }), TODAY).date?.key).toBe('specs.changes.form.datePast')
    expect(faultsOf(form({ date: 'new', newDate: TODAY }), TODAY)).toEqual({})
    expect(faultsOf(form({ date: 'stays', newDate: '2020-01-01' }), TODAY)).toEqual({})
    expect(firstOf(['date', 'effortDays', 'places'])).toBe('places')
    expect([firstOf([]), fieldOfNeed('effort'), fieldOfNeed('why')]).toEqual([null, 'effortDays', 'why'])
  })
  test('is sent as the API takes it, and nothing that is empty', () => {
    const empty = valuesOf(form({}))
    expect(CreateChangeRequestBody.parse(empty)).toMatchObject({ title: 'Pay later', askedBy: null, why: null, effortDays: null, cost: null, newDate: null, dateStays: false, places: [], suggestionIds: [], releaseId: null })
    const full = valuesOf(form({ title: ' Pay later ', askedBy: 'Sales', effortDays: '4,5', cost: '3000', currency: 'eur', date: 'new', newDate: '2027-03-01', places: [place({ words: ' after 14 days ' })], suggestions: [{ id: id(2), documentId: id(300), before: '', after: 'x' }] }))
    expect(CreateChangeRequestBody.parse(full)).toMatchObject({ title: 'Pay later', effortDays: 4.5, cost: { amount: 3000, currency: 'EUR' }, newDate: '2027-03-01', dateStays: false, places: [{ documentId: id(300), anchor: '1', change: 'changed', words: 'after 14 days' }], suggestionIds: [id(2)] })
    // the date that was written stays in the form and is not sent once the date stays
    expect(valuesOf(form({ date: 'stays', newDate: '2027-03-01' }))).toMatchObject({ newDate: null, dateStays: true })
  })
})

describe('a stored request in the form', () => {
  test('reads back as it is, with the words of its places', () => {
    const r = sent({ state: 'draft' })
    expect(changedValues(formOf(r), formOf(r))).toBeNull()
    expect(formOf(r, FULL).places[0]!.text).toBe('Pay by card')
    expect(formOf(r)).toMatchObject({ effortDays: '4.5', cost: '3000', currency: 'EUR', date: 'new', newDate: '2027-03-01' })
    expect(formOf(request({ dateStays: true })).date).toBe('stays')
    expect(formOf(request()).date).toBe('')
  })
  test('only what changed is sent; the date goes as a pair', () => {
    const before = formOf(sent({ state: 'draft' }))
    expect(changedValues(before, { ...before, title: 'Pay later ' })).toBeNull()
    expect(changedValues(before, { ...before, title: 'Pay much later' })).toEqual({ title: 'Pay much later' })
    const stays = changedValues(before, { ...before, date: 'stays' })!
    expect(stays).toEqual({ newDate: null, dateStays: true })
    expect(UpdateChangeRequestBody.safeParse({ ...stays, version: 2 }).success).toBe(true)
    expect(changedValues(before, { ...before, cost: '' })).toEqual({ cost: null })
  })
  test("another person's change shows, and what this person wrote stays", () => {
    const before = formOf(sent({ state: 'draft' }))
    const now = formOf(sent({ state: 'draft', title: 'Pay in 30 days', askedBy: 'Finance' }))
    expect(followed({ ...before, title: 'Mine' }, before, now)).toMatchObject({ title: 'Mine', askedBy: 'Finance' })
  })
})

describe('words', () => {
  test('a decided request shows its decision; one that is done shows that', () => {
    expect([shownState({ state: 'draft', decision: null }), shownState({ state: 'decided', decision: 'refused' }), shownState({ state: 'done', decision: 'accepted' })]).toEqual(['draft', 'refused', 'done'])
  })
  test('documents and places by name', () => {
    expect(documentTitle(CHECKOUT, en)).toBe('Checkout: Requirements')
    expect(documentTitle({ kind: 'contract', title: 'Payments', name: 'payments.yaml', specTitle: 'Checkout' }, en)).toBe('Checkout: payments.yaml')
    expect(documentTitle({ kind: 'feature', title: 'Refunds', name: null, specTitle: null }, en)).toBe('Refunds')
    expect(anchorName('REQ-CHK-003', null, en)).toContain('REQ-CHK-003')
    expect(anchorName('#refunds', 'Refunds', en)).toContain('Refunds')
  })
  test('a cost as its currency writes it, with no decimals where it has none', () => {
    expect(costWords({ amount: 3000.5, currency: 'EUR' }, 'en')).toBe('€3,000.50')
    expect(costWords({ amount: 3000, currency: 'JPY' }, 'en')).toBe('¥3,000')
  })
  test('the filter in the address', () => {
    expect([requestFiltersOf('?state=in_review'), requestFiltersOf('?state=x'), requestFiltersOf('')].map((f) => f.state)).toEqual(['in_review', 'all', 'all'])
    expect([requestFiltersSearch({ state: 'done', q: '' }), requestFiltersSearch({ state: 'all', q: '' })]).toEqual(['?state=done', ''])
    for (const filters of [{ state: 'all', q: 'late "refunds" & 50 %' }, { state: 'decided', q: 'CR-12' }] as const) expect(requestFiltersOf(requestFiltersSearch(filters))).toEqual(filters)
    expect([requestFiltersOf('?q=%20%20').q, requestFiltersOf(`?q=${'x'.repeat(500)}`).q.length]).toEqual(['', 200])
    expect([countOf({ draft: 1, in_review: 2, decided: 3, done: 4 }, 'all'), countOf({ draft: 1, in_review: 2, decided: 3, done: 4 }, 'decided')]).toEqual([10, 3])
  })
})

describe('refusals', () => {
  const said = (error: unknown) => {
    const { key, values } = changeProblem(error)
    return en(key, values)
  }
  test('each has a sentence of its own, and the page reads what others changed', () => {
    expect(changeProblem(refused('version_conflict', 409))).toEqual({ key: 'specs.changes.errors.changed', stale: true })
    // RPL-9: the system was switched off a moment ago, so the page is read again and offers nothing
    expect(changeProblem(refused('forbidden', 403, { reason: 'project_read_only' }))).toMatchObject({ key: 'specs.refusals.projectReadOnly', stale: true })
    for (const reason of ['not_draft', 'not_sent', 'already_decided', 'not_accepted']) {
      const found = changeProblem(refused('conflict', 409, { reason }))
      expect([reason, found.stale, en(found.key).length > 10]).toEqual([reason, true, true])
    }
    expect(changeProblem(refused('change_request_incomplete', 422, { missing: ['why', 'effort', 'x'] })).missing).toEqual(['why', 'effort'])
    expect(said(refused('not_enough_approvers', 409, { required: 2 }))).toContain('2')
    expect(said(refused('not_enough_approvers', 409, { required: 1, step: 'Finance' }))).toContain('Finance')
    expect(said(refused('limit_reached', 409, { max: 5000 }))).toContain('5000')
    expect(said(refused('feature_disabled', 403))).toBe(en('specs.changes.errors.off'))
  })

  test('#1117: sending to a person from outside who sees none of its documents says where to write what changes', () => {
    const incomplete = (...missing: string[]) => changeProblem(refused('change_request_incomplete', 422, { missing }))
    expect(sendProblem(incomplete('what'), true)).toEqual({ key: 'specs.changes.errors.whatForOutside' })
    expect(sendProblem(incomplete('what'), false)?.key).toBe('specs.changes.errors.incomplete')
    expect(sendProblem(incomplete('what', 'why'), true)?.key).toBe('specs.changes.errors.incomplete')
    expect(sendProblem(null, true)).toBeNull()
  })
  test('a field the server refuses is named by what it is', () => {
    const invalid = (path: string) => changeProblem(refused('validation_failed', 400, [{ path, message: 'no' }] as never)).key
    expect(invalid('body.suggestionIds.0')).toBe('specs.changes.errors.suggestionsGone')
    expect(invalid('body.places.1.anchor')).toBe('specs.changes.errors.placeGone')
    expect(invalid('body.releaseId')).toBe('specs.changes.errors.releaseGone')
    expect(invalid('body.outsideUserId')).toBe('specs.changes.errors.outsideGone')
    expect(invalid('body.title')).toBe('specs.project.errors.invalidText')
  })
  test('a suggestion on a frozen version leads to the form of a request, and only that', () => {
    const key = suggestionErrorKey(refused('change_request_required', 409))
    expect(key).toBe('specs.changes.errors.suggestionRequired')
    expect([asksForRequest(key), asksForRequest(suggestionErrorKey(refused('document_locked', 409))), asksForRequest(null)]).toEqual([true, false, false])
    expect([needsChangeRequest(refused('change_request_required', 409)), needsChangeRequest(refused('conflict', 409))]).toEqual([true, false])
  })
})
