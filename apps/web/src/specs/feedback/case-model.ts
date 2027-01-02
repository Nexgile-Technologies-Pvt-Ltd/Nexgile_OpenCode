/**
 * The business case of a theme on its page and on the Compare page (SCP-8), with no React, so the tests read it directly:
 *
 * - the words of a state, a decision, a field and of where a number comes from;
 * - the case's form: what its fields hold while a person types, the first thing wrong with it, and the fields to send;
 * - the sentence of a refused call (`caseProblem`), with the field it belongs under;
 * - the Compare page's address (`?themes=3,7&sort=cost`) and which cases it shows;
 * - the draft of an answer to the people who asked for a theme the team said no to.
 */
import {
  EMPTY_THEME_CASE,
  FEEDBACK_KEY_PATTERN,
  THEME_CASE_LIMITS,
  THEME_CASE_SORTS,
  THEME_KEY_PATTERN,
  type ThemeCase,
  type ThemeCaseBasis,
  type ThemeCaseCostSize,
  type ThemeCaseDecisionKind,
  type ThemeCaseDetail,
  type ThemeCaseDraft,
  type ThemeCaseFields,
  type ThemeCaseOpenState,
  type ThemeCaseOutcome,
  type ThemeCaseResultKind,
  type ThemeCaseSort,
  type ThemeCaseState,
  type ThemeCaseSummary,
  type ThemeCaseTextField,
} from '@nexgile/platform-client'
import { amountText, readAmount, readWhole, twoWays } from '../typed-numbers'
import { formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { codeOf } from '../../shell/errors'
import { feedbackItemPath, themePath } from '../paths'
import { limitWords } from '../refusal-words'
import { detailsOf, feedbackProblem, refusedPath, type FeedbackProblem } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

export const CASE_STATE_KEYS: Readonly<Record<ThemeCaseState, string>> = {
  idea: 'specs.cases.state.idea',
  working: 'specs.cases.state.working',
  to_decide: 'specs.cases.state.toDecide',
  yes: 'specs.cases.state.yes',
  no: 'specs.cases.state.no',
  later: 'specs.cases.state.later',
}

/** A line of the history: who decided what, and when. */
export const DECISION_KEYS: Readonly<Record<ThemeCaseDecisionKind, string>> = {
  yes: 'specs.cases.history.yes',
  no: 'specs.cases.history.no',
  later: 'specs.cases.history.later',
  reopened: 'specs.cases.history.reopened',
  returned: 'specs.cases.history.returned',
}

export const RESULT_KEYS: Readonly<Record<ThemeCaseResultKind, string>> = {
  yes: 'specs.cases.result.yes',
  partly: 'specs.cases.result.partly',
  no: 'specs.cases.result.no',
}

export const SIZE_KEYS: Readonly<Record<ThemeCaseCostSize, string>> = { S: 'specs.cases.size.S', M: 'specs.cases.size.M', L: 'specs.cases.size.L' }

export const CASE_SORT_KEYS: Readonly<Record<ThemeCaseSort, string>> = { value: 'specs.cases.sort.value', cost: 'specs.cases.sort.cost', number: 'specs.cases.sort.number' }

export type CaseField = ThemeCaseTextField | 'people' | 'valueAmount' | 'cost'

export const CASE_FIELD_KEYS: Readonly<Record<CaseField, string>> = {
  problem: 'specs.cases.field.problem',
  audience: 'specs.cases.field.audience',
  people: 'specs.cases.field.people',
  value: 'specs.cases.field.value',
  valueAmount: 'specs.cases.field.valueAmount',
  measure: 'specs.cases.field.measure',
  cost: 'specs.cases.field.cost',
  risks: 'specs.cases.field.risks',
  doNothing: 'specs.cases.field.doNothing',
}

/** What a field's text is about, under its label in the form. */
export const CASE_HINT_KEYS: Readonly<Record<ThemeCaseTextField, string>> = {
  problem: 'specs.cases.hint.problem',
  audience: 'specs.cases.hint.audience',
  value: 'specs.cases.hint.value',
  measure: 'specs.cases.hint.measure',
  risks: 'specs.cases.hint.risks',
  doNothing: 'specs.cases.hint.doNothing',
}

/** What a person may decide; `reopened` takes a decision back. */
export type DecisionChoice = ThemeCaseOutcome | 'reopened'

export const CHOICE_KEYS: Readonly<Record<DecisionChoice, string>> = {
  yes: 'specs.cases.decideForm.yes',
  no: 'specs.cases.decideForm.no',
  later: 'specs.cases.decideForm.later',
  reopened: 'specs.cases.decideForm.reopened',
}

/** The choices for a case: the outcome it has is no new decision, but a "later" may get another date. */
export function choicesOf(c: Pick<ThemeCase, 'state' | 'decision'>): DecisionChoice[] {
  if (!c.decision) return ['yes', 'no', 'later']
  return (['reopened', 'yes', 'no', 'later'] as const).filter((x) => x === 'later' || x !== c.state)
}

/** The order a case is read in, on the theme's page and as the rows of the Compare page. */
export const CASE_FIELD_ORDER: readonly CaseField[] = ['problem', 'audience', 'people', 'value', 'valueAmount', 'measure', 'cost', 'risks', 'doNothing']

// ── numbers ────────────────────────────────────────────────────────────────

export interface CaseNumber {
  amount: number
  unit?: string
  basis: ThemeCaseBasis
  from: string | null
}

/** "1,200" or "40.5 hours a month". */
export const amountWords = (n: Pick<CaseNumber, 'amount' | 'unit'>): string => (n.unit ? `${formatNumber(n.amount)} ${n.unit}` : formatNumber(n.amount))

/** "Guess", "Given by FB-12" or "Given". */
export function basisWords(n: Pick<CaseNumber, 'basis' | 'from'>, t: T): string {
  if (n.basis === 'guess') return t('specs.cases.basis.guess')
  return n.from ? t('specs.cases.basis.givenBy', { from: n.from }) : t('specs.cases.basis.given')
}

/** The page of the item or theme a number is given by, when that is what `from` names. */
export function sourcePath(orgSlug: string, projectKey: string, from: string | null): string | null {
  if (from && FEEDBACK_KEY_PATTERN.test(from)) return feedbackItemPath(orgSlug, projectKey, from)
  if (from && THEME_KEY_PATTERN.test(from)) return themePath(orgSlug, projectKey, from)
  return null
}

/** What an agent's draft puts into the case, as lines of its proposal's card. */
export function draftLines(draft: ThemeCaseDraft, t: T): Array<{ field: CaseField; label: string; text: string }> {
  const number = (n: CaseNumber) => `${amountWords(n)} (${basisWords(n, t)})`
  return CASE_FIELD_ORDER.flatMap((field) => {
    const v = draft[field]
    if (v === undefined) return []
    const text = typeof v === 'string' ? v : 'size' in v ? t(SIZE_KEYS[v.size]) : number(v as CaseNumber)
    return [{ field, label: t(CASE_FIELD_KEYS[field]), text }]
  })
}

// ── the form ───────────────────────────────────────────────────────────────

export interface NumberDraft {
  amount: string
  unit: string
  basis: ThemeCaseBasis
  from: string
}

export type CostKind = '' | ThemeCaseCostSize | 'amount'

export interface CaseDraft extends Record<ThemeCaseTextField, string> {
  state: ThemeCaseOpenState
  people: NumberDraft
  valueAmount: NumberDraft
  costKind: CostKind
  cost: NumberDraft
}

/** A number nobody has marked yet is a guess: the careful one of the two. */
const EMPTY_NUMBER: NumberDraft = { amount: '', unit: '', basis: 'guess', from: '' }
const numberDraft = (n: CaseNumber | null): NumberDraft => (n ? { amount: amountText(n.amount), unit: n.unit ?? '', basis: n.basis, from: n.from ?? '' } : { ...EMPTY_NUMBER })

/** The form of a case (null: a theme without one). */
export function draftOf(c: ThemeCase | null): CaseDraft {
  const f: ThemeCaseFields = c ?? EMPTY_THEME_CASE
  const open = c && (c.state === 'idea' || c.state === 'working' || c.state === 'to_decide') ? c.state : null
  return {
    state: open ?? (c ? 'to_decide' : 'idea'),
    problem: f.problem ?? '',
    audience: f.audience ?? '',
    value: f.value ?? '',
    measure: f.measure ?? '',
    risks: f.risks ?? '',
    doNothing: f.doNothing ?? '',
    people: numberDraft(f.people),
    valueAmount: numberDraft(f.valueAmount),
    costKind: f.cost ? ('size' in f.cost ? f.cost.size : 'amount') : '',
    cost: numberDraft(f.cost && 'amount' in f.cost ? f.cost : null),
  }
}

export interface CaseProblem extends Omit<FeedbackProblem, 'field'> {
  /** The field of the case, the decision or the answer the sentence belongs under. */
  field?: CaseField | 'reason' | 'laterOn' | 'decision' | 'note'
  /** 409: the case as it is now (null: it is gone), so the person can choose. */
  current?: ThemeCaseDetail | null
}

const TEXT_MAX: Readonly<Record<ThemeCaseTextField, number>> = {
  problem: THEME_CASE_LIMITS.textChars,
  audience: THEME_CASE_LIMITS.shortTextChars,
  value: THEME_CASE_LIMITS.textChars,
  measure: THEME_CASE_LIMITS.shortTextChars,
  risks: THEME_CASE_LIMITS.textChars,
  doNothing: THEME_CASE_LIMITS.textChars,
}
export const textMax = (field: ThemeCaseTextField): number => TEXT_MAX[field]
/** Characters as the server counts them: an emoji is one. */
export const charsOf = (text: string): number => [...text].length

function numberOf(field: 'people' | 'valueAmount' | 'cost', d: NumberDraft): { value: CaseNumber | null } | { problem: CaseProblem } {
  const unit = d.unit.trim()
  // a unit, a source or a mark without its number says nothing yet
  if (d.amount.trim() === '') return unit ? { problem: { key: 'specs.cases.errors.numberMissing', field } } : { value: null }
  const whole = field === 'people'
  const two = twoWays(d.amount, { isWhole: whole })
  if (two) return { problem: { ...two, field } }
  const amount = (whole ? readWhole : readAmount)(d.amount)
  if (amount === null || amount < 0 || (!whole && amount !== Math.round(amount * 100) / 100)) return { problem: { key: whole ? 'specs.cases.errors.wholeNumber' : 'specs.cases.errors.number', field } }
  if (amount > THEME_CASE_LIMITS.amount) return { problem: { key: 'specs.cases.errors.numberTooBig', values: { max: formatNumber(THEME_CASE_LIMITS.amount) }, field } }
  if (!whole && !unit) return { problem: { key: 'specs.cases.errors.unitMissing', field } }
  const from = d.from.trim()
  return { value: { amount, ...(whole ? {} : { unit }), basis: d.basis, from: d.basis === 'given' && from ? from : null } }
}

/** The fields to send, or the first thing wrong with the form. */
export function fieldsOf(d: CaseDraft): { fields: ThemeCaseFields } | { problem: CaseProblem } {
  const texts: Partial<Record<ThemeCaseTextField, string | null>> = {}
  const numbers: { people?: CaseNumber | null; valueAmount?: CaseNumber | null; cost?: CaseNumber | { size: ThemeCaseCostSize } | null } = {}
  for (const field of CASE_FIELD_ORDER) {
    if (field === 'people' || field === 'valueAmount' || field === 'cost') {
      if (field === 'cost' && d.costKind !== 'amount') {
        numbers.cost = d.costKind ? { size: d.costKind } : null
        continue
      }
      const found = numberOf(field, d[field])
      if ('problem' in found) return found
      if (field === 'cost' && found.value === null) return { problem: { key: 'specs.cases.errors.numberMissing', field } }
      numbers[field] = found.value
      continue
    }
    const text = d[field].trim()
    if (charsOf(text) > TEXT_MAX[field]) return { problem: { key: 'specs.feedback.errors.maxChars', values: { max: formatNumber(TEXT_MAX[field]) }, field } }
    texts[field] = text || null
  }
  return { fields: { ...texts, ...numbers } as ThemeCaseFields }
}

// ── a refused call ─────────────────────────────────────────────────────────

const PROBLEM_FIELDS: ReadonlyArray<NonNullable<CaseProblem['field']>> = [...CASE_FIELD_ORDER, 'reason', 'laterOn', 'decision', 'note']

export function caseProblem(error: unknown): CaseProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.cases.errors.conflict', conflict: true, current: (detailsOf(error)?.current as ThemeCaseDetail | null | undefined) ?? null }
  if (code === 'case_decided') return { key: 'specs.cases.errors.decided', conflict: true }
  if (code === 'case_reason_same') return { key: 'specs.cases.errors.reasonSame', field: 'reason' }
  if (code === 'case_not_shipped') return { key: 'specs.cases.errors.notShipped' }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.cases.errors.tooManyDecisions', values: { max: THEME_CASE_LIMITS.decisions - 1 } }
  if (code === 'validation_failed') {
    const name = refusedPath(error)?.replace(/^body\./, '').split('.')[0] as NonNullable<CaseProblem['field']> | undefined
    const field = name && PROBLEM_FIELDS.includes(name) ? name : undefined
    return { key: field === 'laterOn' ? 'specs.cases.errors.laterOn' : 'specs.cases.errors.invalid', ...(field ? { field } : {}) }
  }
  const { field: _field, ...rest } = feedbackProblem(error)
  return rest
}

// ── Compare ────────────────────────────────────────────────────────────────

export interface CompareFilters {
  /** The numbers of the chosen themes; null: nobody chose yet, so the page picks the first ones. */
  themes: readonly number[] | null
  sort: ThemeCaseSort
}

export const NO_COMPARE_FILTERS: CompareFilters = { themes: null, sort: 'value' }

/** Cases the page starts with when nobody chose. */
export const COMPARE_FIRST = 3

/** The Compare page's address (`?themes=3,7&sort=cost`); what it does not know is left out. */
export function compareFiltersOfSearch(search: string): CompareFilters {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const raw = params.get('themes')
  const sort = params.get('sort')
  const numbers = raw === null ? null : [...new Set(raw.split(',').filter((n) => /^[1-9]\d{0,8}$/.test(n)).map(Number))].slice(0, THEME_CASE_LIMITS.compare)
  return { themes: numbers, sort: (THEME_CASE_SORTS as readonly string[]).includes(sort ?? '') ? (sort as ThemeCaseSort) : 'value' }
}

export function searchOfCompare(filters: CompareFilters): string {
  const parts: string[] = []
  if (filters.themes) parts.push(`themes=${filters.themes.join(',')}`)
  if (filters.sort !== 'value') parts.push(`sort=${filters.sort}`)
  return parts.length > 0 ? `?${parts.join('&')}` : ''
}

/** The cases side by side: the chosen ones in the list's order, or its first ones that wait for a decision (else any). */
export function comparedCases(items: readonly ThemeCaseSummary[], filters: CompareFilters): ThemeCaseSummary[] {
  if (filters.themes) return items.filter((i) => filters.themes!.includes(i.theme.number))
  const waiting = items.filter((i) => i.case.state === 'to_decide' && i.theme.status !== 'archived')
  return (waiting.length > 0 ? waiting : items.filter((i) => i.theme.status !== 'archived')).slice(0, COMPARE_FIRST)
}

/** Whether the shown cases have amounts of several units, which cannot be put in one order. */
export function unitsDiffer(items: readonly ThemeCaseSummary[], sort: ThemeCaseSort): boolean {
  if (sort === 'number') return false
  const units = new Set(items.flatMap((i) => (sort === 'value' ? (i.case.valueAmount ? [i.case.valueAmount.unit] : []) : i.case.cost ? ['size' in i.case.cost ? '' : i.case.cost.unit] : [])).map((u) => u.trim().toLowerCase()))
  return units.size > 1
}

// ── after a no ─────────────────────────────────────────────────────────────

/** An answer to the people who asked, for a person to change and send themselves: the app never sends it. */
export function noAnswerDraft(theme: { title: string }, c: Pick<ThemeCase, 'decision'>, t: T): string {
  return t('specs.cases.answer.draft', { title: theme.title, reason: c.decision?.reason ?? '' })
}

/** The first and last day a "later" may name, as a date field takes them (UTC days, as the server counts). */
export function laterRange(now: number = serverNow()): { min: string; max: string } {
  const day = (days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10)
  return { min: day(1), max: day(THEME_CASE_LIMITS.laterDays) }
}
