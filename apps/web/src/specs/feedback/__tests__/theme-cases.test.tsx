/**
 * SCP-8's business case in the web app, with the real English strings: the form's rules (numbers, units, the longest
 * texts, an emoji as one character), the words of a number's source, the choices of a decision, the Compare page's
 * address and which cases it shows, the drafted answer after a no, a refused call's sentence and field, and what the
 * theme's page, the themes' list, the Compare page and an agent's proposal show (markup escaped, a Viewer without
 * buttons, nothing at all for a project without cases).
 */
import { describe, expect, test } from 'bun:test'
import { EMPTY_THEME_CASE, isValueMeasurable, THEME_CASE_LIMITS, type ThemeCaseDecision, type ThemeCaseDetail, type ThemeCaseSummary, type ThemeDetail } from '@nexgile/platform-client'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { matchSpecsRoute } from '../../paths'
import {
  basisWords,
  caseProblem,
  choicesOf,
  comparedCases,
  compareFiltersOfSearch,
  draftLines,
  draftOf,
  fieldsOf,
  laterRange,
  NO_COMPARE_FILTERS,
  noAnswerDraft,
  searchOfCompare,
  sourcePath,
  unitsDiffer,
  type CaseDraft,
} from '../case-model'
import { CompareCasesView } from '../CompareCasesPage'
import { draftCaseShown } from '../draft-case'
import { ThemeCaseSection } from '../theme-case'
import { themesInBar, ThemesView } from '../ThemesPage'
import { NO_ANSWER, NO_LOOK, NOT_LIVE, ORG, PROJECT, refused, scripted, T0, theme, uuid } from './fixtures'

const SCRIPT = '<script>alert(1)</script>'
const noop = () => {}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

function decision(n: number, o: Partial<ThemeCaseDecision> = {}): ThemeCaseDecision {
  return { id: uuid('dec0', n), decision: 'yes', laterOn: null, reason: `Reason ${n}`, decidedBy: uuid('0e00', 1), decidedByName: 'Ana', decidedAt: T0, ...o }
}

function businessCase(o: Partial<ThemeCaseDetail> = {}): ThemeCaseDetail {
  const c = { ...EMPTY_THEME_CASE, state: 'working' as const, laterOn: null, decision: null, decisions: [], resultDue: false, result: null, updatedAt: T0, ...o }
  return { ...c, valueMeasurable: isValueMeasurable(c), ...o } as ThemeCaseDetail
}

const detail = (o: Partial<ThemeDetail> = {}): ThemeDetail => ({ ...theme(1), brief: null, links: [], case: null, casesOn: true, look: NO_LOOK, live: NOT_LIVE, next: NO_ANSWER, ...o })
const section = (o: Partial<ThemeDetail> = {}, canTriage = true) =>
  render(<ThemeCaseSection client={scripted({}).client} orgId={ORG} projectId={PROJECT} orgSlug="acme" projectKey="NEX" theme={detail(o)} canTriage={canTriage} onCase={noop} onReload={noop} onCreateSpec={noop} />)

describe('the form', () => {
  const draft = (o: Partial<CaseDraft> = {}): CaseDraft => ({ ...draftOf(null), ...o })
  const problemOf = (o: Partial<CaseDraft>) => {
    const found = fieldsOf(draft(o))
    return 'problem' in found ? [found.problem.key.replace('specs.cases.errors.', ''), found.problem.field] : null
  }

  test('an empty form is an empty case; a case goes into the form and comes back the same', () => {
    expect(fieldsOf(draft())).toEqual({ fields: EMPTY_THEME_CASE })
    const c = businessCase({ problem: 'Slow 🛒\n\nVery', people: { amount: 40, basis: 'given', from: 'FB-1' }, valueAmount: { amount: 1.5, unit: 'hours', basis: 'guess', from: null }, cost: { amount: 12, unit: 'days', basis: 'given', from: null }, state: 'to_decide' })
    expect(draftOf(c)).toMatchObject({ state: 'to_decide', costKind: 'amount', people: { amount: '40', basis: 'given', from: 'FB-1' } })
    expect(fieldsOf(draftOf(c))).toEqual({ fields: { ...EMPTY_THEME_CASE, problem: c.problem, people: c.people, valueAmount: c.valueAmount, cost: c.cost } })
    expect(fieldsOf(draftOf(businessCase({ cost: { size: 'L' } })))).toMatchObject({ fields: { cost: { size: 'L' } } })
    // a number nobody marked is a guess, and a guess names nobody
    expect(draft().people.basis).toBe('guess')
    expect(fieldsOf(draft({ people: { amount: '3', unit: '', basis: 'guess', from: 'FB-1' } }))).toMatchObject({ fields: { people: { amount: 3, basis: 'guess', from: null } } })
  })

  test('what is wrong with a number, and the longest text (an emoji is one character)', () => {
    const n = (amount: string, unit = 'hours') => ({ amount, unit, basis: 'guess' as const, from: '' })
    expect(problemOf({ people: n('1.5', '') })).toEqual(['wholeNumber', 'people'])
    expect(problemOf({ people: n('-1', '') })).toEqual(['wholeNumber', 'people'])
    expect(problemOf({ valueAmount: n('1.2345') })).toEqual(['number', 'valueAmount'])
    // #2524: a comma is as good as a point, what can be two numbers is asked about, and what cannot be read is not the same as nothing
    expect(problemOf({ valueAmount: n('1.234') })).toEqual(['common.number.twoWays', 'valueAmount'])
    expect(fieldsOf(draft({ valueAmount: n('2,5'), people: n('1 500', '') }))).toMatchObject({ fields: { valueAmount: { amount: 2.5 }, people: { amount: 1500 } } })
    expect(problemOf({ people: n('1.500', '') })).toEqual(['common.number.twoWaysWhole', 'people'])
    expect(problemOf({ valueAmount: n('1e', '') })).toEqual(['number', 'valueAmount'])
    expect(problemOf({ people: n('1,5', '') })).toEqual(['wholeNumber', 'people'])
    expect(problemOf({ valueAmount: n('1e5') })).toEqual(['number', 'valueAmount'])
    expect(problemOf({ valueAmount: n('1', ' ') })).toEqual(['unitMissing', 'valueAmount'])
    expect(problemOf({ valueAmount: n('', 'hours') })).toEqual(['numberMissing', 'valueAmount'])
    expect(problemOf({ costKind: 'amount' })).toEqual(['numberMissing', 'cost'])
    expect(problemOf({ valueAmount: n(String(THEME_CASE_LIMITS.amount + 1)) })).toEqual(['numberTooBig', 'valueAmount'])
    expect(problemOf({ valueAmount: n('0'), people: n('0', '') })).toBeNull()
    expect(problemOf({ problem: '🛒'.repeat(THEME_CASE_LIMITS.textChars) })).toBeNull()
    expect(problemOf({ problem: '🛒'.repeat(THEME_CASE_LIMITS.textChars + 1) })).toEqual(['specs.feedback.errors.maxChars', 'problem'])
    // the cost's own number counts only while the cost is a number
    expect(problemOf({ costKind: 'M', cost: n('x') })).toBeNull()
  })

  test("a number's source: an item or a theme is a link, anything else its words", () => {
    expect(basisWords({ basis: 'guess', from: null }, t)).toBe('A guess')
    expect(basisWords({ basis: 'given', from: null }, t)).toBe('Given')
    expect(basisWords({ basis: 'given', from: 'FB-12' }, t)).toBe('Given by FB-12')
    expect(sourcePath('acme', 'NEX', 'FB-12')).toBe('/o/acme/specs/NEX/feedback/FB-12')
    expect(sourcePath('acme', 'NEX', 'THM-3')).toBe('/o/acme/specs/NEX/feedback/themes/THM-3')
    for (const from of [null, 'The yearly report', 'javascript:alert(1)', 'FB-0']) expect(sourcePath('acme', 'NEX', from)).toBeNull()
  })
})

describe('deciding', () => {
  test('an open case is decided; a decided one is opened again or decided another way, and a later may get another date', () => {
    expect(choicesOf(businessCase({ state: 'to_decide' }))).toEqual(['yes', 'no', 'later'])
    expect(choicesOf(businessCase({ state: 'yes', decision: decision(1) }))).toEqual(['reopened', 'no', 'later'])
    expect(choicesOf(businessCase({ state: 'later', decision: decision(1, { decision: 'later' }) }))).toEqual(['reopened', 'yes', 'no', 'later'])
    // UTC days: from tomorrow on, five years at most
    expect(laterRange(Date.parse('2026-12-31T23:59:59Z'))).toEqual({ min: '2027-01-01', max: '2032-01-04' })
  })

  test("a refused call has its sentence and field; someone else's change brings the case as it is", () => {
    const of = (code: string, status: number, details?: unknown) => {
      try {
        refused(code, status, details)()
      } catch (error) {
        return caseProblem(error)
      }
    }
    const current = businessCase({ problem: 'Theirs' })
    expect(of('version_conflict', 409, { current })).toEqual({ key: 'specs.cases.errors.conflict', conflict: true, current })
    expect(of('case_decided', 409)).toMatchObject({ key: 'specs.cases.errors.decided', conflict: true })
    expect(of('case_reason_same', 422)).toEqual({ key: 'specs.cases.errors.reasonSame', field: 'reason' })
    expect(of('validation_failed', 400, [{ path: 'body.laterOn', message: 'x' }])).toEqual({ key: 'specs.cases.errors.laterOn', field: 'laterOn' })
    expect(of('validation_failed', 400, [{ path: 'body.people.amount', message: 'x' }])).toEqual({ key: 'specs.cases.errors.invalid', field: 'people' })
    expect(of('feature_disabled', 403)).toEqual({ key: 'specs.feedback.errors.disabled' })
    expect(of('limit_reached', 422)?.values).toEqual({ max: 199 })
  })

  test('the drafted answer after a no names the theme and the reason; it is only a text', () => {
    const text = noAnswerDraft({ title: 'Dark mode' }, businessCase({ state: 'no', decision: decision(1, { decision: 'no', reason: 'Too few people ask for it.' }) }), t)
    expect(text).toContain('“Dark mode”')
    expect(text).toContain('The reason: Too few people ask for it.')
  })
})

describe("the section of the theme's page", () => {
  test('without a case: one empty section with its button; a Viewer reads that there is none; switched off: nothing', () => {
    const html = section()
    expect(html).toContain('data-theme-case="none"')
    expect(textOf(html)).toContain('No business case yet.')
    expect(html).toContain('data-case-start')
    expect(html).not.toContain('data-case-compare')
    const viewer = section({}, false)
    expect(textOf(viewer)).toContain('No business case yet.')
    expect(viewer).not.toContain('<button')
    expect(section({ casesOn: false })).toBe('')
  })

  test('a case with its numbers marked, "Value not measurable yet", and escaped texts', () => {
    const html = section({ case: businessCase({ problem: SCRIPT, people: { amount: 1200, basis: 'given', from: 'FB-12' }, value: 'Less waiting', cost: { amount: 12.5, unit: SCRIPT, basis: 'guess', from: null } }) })
    expect(html).not.toContain('<script>')
    const text = textOf(html)
    for (const words of ['Being worked out', '1,200', 'Given by FB-12', 'Value not measurable yet', '12.5', 'A guess', 'Not written yet']) expect(text).toContain(words)
    expect(html).toContain('href="/o/acme/specs/NEX/feedback/FB-12"')
    expect(html).toContain('data-case-edit')
    expect(html).toContain('data-case-remove')
    const measured = section({ case: businessCase({ valueAmount: { amount: 3, unit: 'hours', basis: 'guess', from: null }, measure: 'A stopwatch' }) })
    expect(measured).not.toContain('data-case-unmeasurable')
    // an amount nobody can measure shows, with the words
    const amountOnly = section({ case: businessCase({ valueAmount: { amount: 3, unit: 'hours', basis: 'guess', from: null } }) })
    expect(textOf(amountOnly)).toContain('3 hours')
    expect(amountOnly).toContain('data-case-unmeasurable')
  })

  test('decided: the person, the reason and every earlier decision; a yes offers Create spec, a no an answer, a later its date; nothing to edit', () => {
    const history = [decision(2), decision(1, { decision: 'reopened', decidedByName: null })]
    const yes = section({ case: businessCase({ state: 'yes', decision: history[0]!, decisions: history }) })
    for (const words of ['Ana said yes', 'Reason 2', '2 decisions', 'opened it again', 'Reason 1']) expect(textOf(yes)).toContain(words)
    expect(yes).toContain('data-case-create-spec')
    for (const gone of ['data-case-edit', 'data-case-remove', 'data-case-answer', 'data-case-draft', 'data-case-result']) expect(yes).not.toContain(gone)
    const no = section({ case: businessCase({ state: 'no', decision: decision(1, { decision: 'no' }), decisions: [decision(1, { decision: 'no' })] }) })
    expect(no).toContain('data-case-answer')
    expect(no).not.toContain('data-case-create-spec')
    const later = decision(1, { decision: 'later', laterOn: '2027-01-01' })
    expect(textOf(section({ case: businessCase({ state: 'later', laterOn: '2027-01-01', decision: later, decisions: [later] }) }))).toContain('Later: Jan 1, 2027')
    // a Viewer, and everybody while the switch is off, reads the same without a button
    for (const html of [section({ case: businessCase({ state: 'yes', decision: history[0]!, decisions: history }) }, false), section({ casesOn: false, case: businessCase({ state: 'yes', decision: history[0]!, decisions: history }) })]) {
      expect(textOf(html)).toContain('Ana said yes')
      expect(html).not.toContain('<button')
    }
  })

  test('after the release: the question while nobody answered, then the answer', () => {
    const yes = { state: 'yes' as const, decision: decision(1), decisions: [decision(1)] }
    const due = section({ case: businessCase({ ...yes, resultDue: true }) })
    expect(textOf(due)).toContain('Nobody has said yet')
    expect(due).toContain('data-case-result-open')
    const said = section({ case: businessCase({ ...yes, result: { result: 'partly', note: SCRIPT, by: null, byName: null, at: T0 } }) }, false)
    expect(textOf(said)).toContain('Did the promised value come true? Partly (Deleted user')
    expect(said).not.toContain('<script>')
    expect(said).not.toContain('<button')
  })

  test('Draft with the agent needs its four switches', () => {
    expect(draftCaseShown(ORG, () => true)).toBe(true)
    for (const off of ['specs.agent_chat', 'specs.agent_writes', 'specs.feedback_agent', 'specs.theme_cases']) expect(draftCaseShown(ORG, (_o, key) => key !== off)).toBe(false)
  })
})

describe('Compare', () => {
  const summary = (n: number, o: Partial<ThemeCaseDetail> = {}, status = 'open'): ThemeCaseSummary => {
    const { decisions: _decisions, ...c } = businessCase(o)
    return { theme: { id: theme(n).id, key: `THM-${n}`, number: n, title: `Theme ${n}`, status, itemCount: n }, case: c }
  }

  test('the address: the choice and the order come back the same; junk, repeats and more than six are left out', () => {
    expect(compareFiltersOfSearch('')).toEqual(NO_COMPARE_FILTERS)
    expect(searchOfCompare(NO_COMPARE_FILTERS)).toBe('')
    const filters = { themes: [7, 3], sort: 'cost' } as const
    expect(searchOfCompare(filters)).toBe('?themes=7,3&sort=cost')
    expect(compareFiltersOfSearch(searchOfCompare(filters))).toEqual(filters)
    expect(compareFiltersOfSearch('?themes=1,x,1,0,-2,9999999999,2&sort=best')).toEqual({ themes: [1, 2], sort: 'value' })
    expect(compareFiltersOfSearch('?themes=1,2,3,4,5,6,7').themes).toEqual([1, 2, 3, 4, 5, 6])
    // nothing chosen is a choice too
    expect(compareFiltersOfSearch(searchOfCompare({ themes: [], sort: 'value' })).themes).toEqual([])
    expect(matchSpecsRoute('NEX/feedback/themes/compare')).toEqual({ page: 'compareCases', key: 'NEX' })
  })

  test('at first the first three that wait for a decision, else the first three; then the chosen ones in the order of the list', () => {
    const items = [summary(5), summary(1, { state: 'to_decide' }), summary(2, { state: 'to_decide' }, 'archived'), summary(3), summary(4)]
    const keys = (list: ThemeCaseSummary[]) => list.map((i) => i.theme.number)
    expect(keys(comparedCases(items, NO_COMPARE_FILTERS))).toEqual([1])
    expect(keys(comparedCases(items.filter((i) => i.case.state !== 'to_decide'), NO_COMPARE_FILTERS))).toEqual([5, 3, 4])
    expect(keys(comparedCases(items, { themes: [4, 2, 5, 99], sort: 'value' }))).toEqual([5, 2, 4])
    expect(comparedCases(items, { themes: [], sort: 'value' })).toEqual([])
  })

  test('amounts of several units say that they are not compared', () => {
    const hours = summary(1, { valueAmount: { amount: 1, unit: 'hours', basis: 'guess', from: null }, cost: { size: 'S' } })
    const Hours = summary(2, { valueAmount: { amount: 2, unit: 'Hours ', basis: 'guess', from: null }, cost: { size: 'L' } })
    const euro = summary(3, { valueAmount: { amount: 3, unit: 'EUR', basis: 'guess', from: null }, cost: { amount: 3, unit: 'days', basis: 'guess', from: null } })
    expect(unitsDiffer([hours, Hours], 'value')).toBe(false)
    expect(unitsDiffer([hours, euro], 'value')).toBe(true)
    expect(unitsDiffer([hours, Hours], 'cost')).toBe(false)
    expect(unitsDiffer([hours, euro], 'cost')).toBe(true)
    expect(unitsDiffer([hours, euro], 'number')).toBe(false)
  })

  test('the page: a column for each chosen case with a link to it, no choice beyond six, and words for a project without cases', () => {
    const view = (cases: ThemeCaseSummary[] | null, filters = NO_COMPARE_FILTERS) => render(<CompareCasesView orgSlug="acme" projectKey="NEX" cases={cases} filters={filters} problem={null} onFilters={noop} onRetry={noop} />)
    const items = [1, 2, 3, 4, 5, 6, 7].map((n) => summary(n, { problem: n === 1 ? SCRIPT : null, ...(n === 2 ? { state: 'no' as const, decision: decision(1, { decision: 'no' as const, reason: 'Too dear' }) } : {}) }))
    const html = view(items, { themes: [1, 2, 3, 4, 5, 6], sort: 'value' })
    expect(html).not.toContain('<script>')
    expect(html.match(/data-compare-column=/g)).toHaveLength(6)
    expect(html).toContain('href="/o/acme/specs/NEX/feedback/themes/THM-1#case"')
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-compare-choice="THM-7"/)
    expect(textOf(html)).toContain('Too dear')
    expect(textOf(html)).toContain('6 feedback items')
    expect(textOf(view(items, { themes: [], sort: 'value' }))).toContain('Tick a case above')
    expect(textOf(view([]))).toContain('No theme has a business case yet.')
    expect(view(null)).toContain('data-compare-cases')
  })

  test("the themes' list: a badge and the link only where a theme has a case", () => {
    const list = (states: Array<'yes' | null>) => render(<ThemesView orgSlug="acme" projectKey="NEX" themes={states.map((caseState, i) => theme(i + 1, { caseState }))} status={null} problem={null} onStatus={noop} onRetry={noop} />)
    expect(list([null, null])).not.toContain('data-case-state')
    const some = list([null, 'yes'])
    expect(some.match(/data-case-state="yes"/g)).toHaveLength(1)
    const compare = (states: Array<'yes' | null>) => themesInBar(i18n.t, { mayTriage: false, themes: states.map((caseState, i) => theme(i + 1, { caseState })), comparePath: '/o/acme/specs/NEX/feedback/themes/compare', onNew: noop }).entries!.filter(Boolean)
    expect(compare([null, null])).toEqual([])
    expect(compare([null, 'yes'])).toMatchObject([{ label: en('specs.cases.compareLink'), href: '/o/acme/specs/NEX/feedback/themes/compare' }])
  })
})

test("an agent's draft: its fields in the case's order, every number with its mark", () => {
  expect(draftLines({ cost: { size: 'M' }, problem: 'Slow', people: { amount: 40, basis: 'given', from: 'FB-1' }, valueAmount: { amount: 3, unit: 'hours', basis: 'guess', from: null } }, t)).toEqual([
    { field: 'problem', label: 'Problem', text: 'Slow' },
    { field: 'people', label: 'How many people', text: '40 (Given by FB-1)' },
    { field: 'valueAmount', label: 'Value in numbers', text: '3 hours (A guess)' },
    { field: 'cost', label: 'Rough cost', text: 'Medium (M)' },
  ])
})
