/**
 * What the pages of change requests work out (SCP-3, docs/specs/change-requests.md), without React: the words for states
 * and changes, the form with what it still needs and the body it sends, what an address asks a new request to be about,
 * and the sentences of refusals.
 */
import {
  CHANGE_REQUEST_LIMITS,
  CHANGE_REQUEST_NEEDS,
  CHANGE_REQUEST_STATES,
  SPEC_PHASES,
  type ChangeCost,
  type ChangeEffect,
  type ChangeKind,
  type ChangePlace,
  type ChangeRequest,
  type ChangeRequestList,
  type ChangeRequestNeed,
  type ChangeRequestOutcome,
  type ChangeRequestState,
  type ChangeRequestSummary,
  type CreateChangeRequestBody,
  type OpenPointDocument,
  type SpecPhase,
  type UpdateChangeRequestBody,
} from '@nexgile/platform-client'
import { kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { currencyDigits, formatMoney, typedNumber } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, invalidFields, reasonOf } from '../../shell/errors'
import { nameInWhole } from '../by-name'
import { DOCUMENT_KIND_KEYS } from '../items/context-model'
import { documentFileName, type DocumentName } from '../phase'
import { placeName } from '../sources/model'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

type Translate = (key: string, values?: Record<string, unknown>) => string
const L = CHANGE_REQUEST_LIMITS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const characters = (text: string) => Array.from(text).length

// ---- words ----

/** What a badge says: a decided request shows its decision. */
export type ShownState = Exclude<ChangeRequestState, 'decided'> | ChangeRequestOutcome
export const shownState = (r: Pick<ChangeRequestSummary, 'state' | 'decision'>): ShownState => (r.state === 'decided' ? r.decision! : r.state)

export const STATE_KEYS: Readonly<Record<ShownState, string>> = {
  draft: 'specs.changes.state.draft',
  in_review: 'specs.changes.state.in_review',
  accepted: 'specs.changes.state.accepted',
  refused: 'specs.changes.state.refused',
  postponed: 'specs.changes.state.postponed',
  done: 'specs.changes.state.done',
}

export const CHANGE_KEYS: Readonly<Record<ChangeKind, string>> = {
  changed: 'specs.changes.change.changed',
  added: 'specs.changes.change.added',
  removed: 'specs.changes.change.removed',
}

export const BASELINE_KEYS = {
  same: 'specs.changes.effect.sameSince',
  changed: 'specs.changes.effect.changedSince',
  absent: 'specs.changes.effect.absent',
} as const

export const NEED_KEYS: Readonly<Record<ChangeRequestNeed, string>> = {
  askedBy: 'specs.changes.form.askedBy',
  why: 'specs.changes.form.why',
  what: 'specs.changes.form.what',
  places: 'specs.changes.form.places',
  effort: 'specs.changes.form.effort',
  date: 'specs.changes.form.date',
}

export const DECISION_KEYS: Readonly<Record<ChangeRequestOutcome, { choose: string; note: string; line: string; yours: string }>> = {
  accepted: { choose: 'specs.changes.decide.accept', note: 'specs.changes.decide.acceptNote', line: 'specs.changes.verdict.accepted', yours: 'specs.changes.verdict.yours.accepted' },
  refused: { choose: 'specs.changes.decide.refuse', note: 'specs.changes.decide.refuseNote', line: 'specs.changes.verdict.refused', yours: 'specs.changes.verdict.yours.refused' },
  postponed: { choose: 'specs.changes.decide.postpone', note: 'specs.changes.decide.postponeNote', line: 'specs.changes.verdict.postponed', yours: 'specs.changes.verdict.yours.postponed' },
}

/** "Checkout: Requirements", "Refunds" (a feature document), "Checkout: payments.yaml" (an API contract). */
export function documentTitle(d: Pick<OpenPointDocument, 'kind' | 'title' | 'specTitle' | 'name'>, t: Translate): string {
  if (d.specTitle === null) return d.title
  const kind = DOCUMENT_KIND_KEYS[d.kind as keyof typeof DOCUMENT_KIND_KEYS]
  return nameInWhole(d.specTitle, d.kind === 'contract' ? (d.name ?? d.title) : kind ? t(kind) : d.kind)
}

/** "criterion 1.2", "REQ-CHK-003", "Refunds": a place of a document without its words. */
export function anchorName(anchor: string, title: string | null, t: Translate): string {
  const { id, nth } = writtenAnchorId(anchor)
  const kind = kindOfAnchorId(anchor)
  return placeName({ id: anchor, kind, text: kind === 'heading' ? (title ?? id.slice(1)) : '', ...(nth > 1 ? { repeated: true } : {}) }, t)
}

/** The documents a request opens again of a spec: "Requirements, Design". */
export const phaseFiles = (phases: readonly SpecPhase[], documentName: DocumentName = documentFileName): string => phases.map(documentName).join(', ')

/** The amount as its currency writes it. */
export const costWords = (cost: ChangeCost, locale?: string): string => formatMoney(cost.amount * 10 ** currencyDigits(cost.currency), cost.currency, locale ? { locale } : {})

// ---- the list ----

export type StateFilter = ChangeRequestState | 'all'
export const STATE_FILTERS: readonly StateFilter[] = ['all', 'draft', 'in_review', 'decided', 'done']
export const FILTER_KEYS: Readonly<Record<StateFilter, string>> = {
  all: 'specs.changes.filter.all',
  draft: 'specs.changes.filter.drafts',
  in_review: 'specs.changes.state.in_review',
  decided: 'specs.changes.filter.decided',
  done: 'specs.changes.state.done',
}

/** What the list shows: the requests of a state, and of these the ones with the words that are looked for. */
export interface RequestFilters {
  state: StateFilter
  /** Words of what a request says, or its key; empty for all. */
  q: string
}
export function requestFiltersOf(search: string): RequestFilters {
  const p = new URLSearchParams(search)
  return { state: STATE_FILTERS.find((s) => s === p.get('state')) ?? 'all', q: (p.get('q') ?? '').trim().slice(0, CHANGE_REQUEST_LIMITS.queryChars) }
}
export function requestFiltersSearch({ state, q }: RequestFilters): string {
  const p = new URLSearchParams({ ...(state === 'all' ? {} : { state }), ...(q ? { q } : {}) }).toString()
  return p ? `?${p}` : ''
}
export const countOf = (counts: ChangeRequestList['counts'], state: StateFilter): number => (state === 'all' ? CHANGE_REQUEST_STATES.reduce((n, s) => n + counts[s], 0) : counts[state])

// ---- what a new request is about ----

export interface About {
  spec: { id: string; phase: SpecPhase } | null
  suggestionIds: string[]
  /** Every suggestion that waits in this document. */
  documentId: string | null
}

/** What the address of the form names (`paths.ts` `newChangePath`): a phase of a spec, or suggestions. */
export function aboutOf(search: string): About {
  const p = new URLSearchParams(search)
  const [spec, document, phase] = [p.get('spec'), p.get('document'), p.get('phase')]
  const known = SPEC_PHASES.find((x) => x === phase)
  return {
    spec: spec && UUID.test(spec) && known ? { id: spec, phase: known } : null,
    suggestionIds: [...new Set(p.getAll('suggestion').filter((id) => UUID.test(id)))].slice(0, L.suggestions),
    documentId: document && UUID.test(document) ? document : null,
  }
}

// ---- the form ----

/** A place in the form; `text`: its words where they are known. */
export type FormPlace = ChangePlace & { text: string | null }
export interface FormSuggestion {
  id: string
  documentId: string
  before: string
  after: string
}

export interface RequestForm {
  title: string
  askedBy: string
  why: string
  what: string
  places: FormPlace[]
  suggestions: FormSuggestion[]
  /** A frozen version's id; empty: the newest one when it is sent. */
  releaseId: string
  effortDays: string
  cost: string
  currency: string
  /** `''`: not said yet. */
  date: '' | 'stays' | 'new'
  newDate: string
  risk: string
}

export const EMPTY_FORM: RequestForm = { title: '', askedBy: '', why: '', what: '', places: [], suggestions: [], releaseId: '', effortDays: '', cost: '', currency: '', date: '', newDate: '', risk: '' }

/** The words of an anchored place, from the effect that was worked out for the request. */
function textIn(effect: ChangeEffect | null, documentId: string, anchor: string | null): string | null {
  if (anchor === null) return null
  const requirements = effect?.documents.find((d) => d.document.id === documentId)?.requirements ?? []
  return requirements.find((r) => r.anchor === anchor)?.title ?? requirements.flatMap((r) => r.criteria).find((c) => c.id === anchor)?.text ?? null
}

export function formOf(r: ChangeRequest, effect: ChangeEffect | null = null): RequestForm {
  return {
    title: r.title,
    askedBy: r.askedBy ?? '',
    why: r.why ?? '',
    what: r.what ?? '',
    places: r.places.map((p) => ({ ...p, text: textIn(effect, p.documentId, p.anchor) })),
    suggestions: r.suggestions.map(({ id, documentId, before, after }) => ({ id, documentId, before, after })),
    releaseId: r.release?.id ?? '',
    effortDays: r.effortDays === null ? '' : String(r.effortDays),
    cost: r.cost === null ? '' : String(r.cost.amount),
    currency: r.cost?.currency ?? '',
    date: r.dateStays ? 'stays' : r.newDate ? 'new' : '',
    newDate: r.newDate ?? '',
    risk: r.risk ?? '',
  }
}

const samePlace = (a: Pick<ChangePlace, 'documentId' | 'anchor' | 'change'>, b: Pick<ChangePlace, 'documentId' | 'anchor' | 'change'>) => a.documentId === b.documentId && a.anchor === b.anchor && (a.change === 'added') === (b.change === 'added')

/**
 * The places with one more. The same place twice says nothing more. A requirement takes the place of its document as a
 * whole, which the form starts with when it is opened from a phase: everything of the spec would count as touched.
 */
export function withPlace(places: readonly FormPlace[], next: FormPlace): FormPlace[] {
  if (next.change !== 'added' && places.some((p) => samePlace(p, next))) return [...places]
  const rest = next.anchor === null ? places : places.filter((p) => !(p.documentId === next.documentId && p.anchor === null && p.change === 'changed' && p.words === null))
  return [...rest, next].slice(0, L.places)
}

export function withSuggestions(before: readonly FormSuggestion[], more: readonly FormSuggestion[]): FormSuggestion[] {
  return [...before, ...more.filter((s) => !before.some((b) => b.id === s.id))].slice(0, L.suggestions)
}

/** `4.5` or `4,5`; null for no number, or one with more than two decimals. */
export function numberOf(text: string): number | null {
  const plain = typedNumber(text).replace(',', '.')
  return /^\d{1,12}(\.\d{1,2})?$/.test(plain) ? Number(plain) : null
}

export type Field = 'title' | 'askedBy' | 'why' | 'what' | 'places' | 'effortDays' | 'cost' | 'currency' | 'date' | 'risk'
export type Faults = Partial<Record<Field, { key: string; values?: Record<string, number> }>>

const tooLong = (max: number) => ({ key: 'specs.changes.form.tooLong', values: { max } })
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** What the API would refuse, and a new date that is over. What is only missing before it is sent, the server says (`missing`). */
export function faultsOf(f: RequestForm, today: string): Faults {
  const out: Faults = {}
  if (f.title.trim() === '') out.title = { key: 'specs.changes.form.titleMissing' }
  else if (characters(f.title.trim()) > L.titleChars) out.title = tooLong(L.titleChars)
  if (characters(f.askedBy.trim()) > L.askedByChars) out.askedBy = tooLong(L.askedByChars)
  if (characters(f.why.trim()) > L.whyChars) out.why = tooLong(L.whyChars)
  if (characters(f.what.trim()) > L.whatChars) out.what = tooLong(L.whatChars)
  if (characters(f.risk.trim()) > L.riskChars) out.risk = tooLong(L.riskChars)
  if (f.places.some((p) => characters((p.words ?? '').trim()) > L.wordsChars)) out.places = tooLong(L.wordsChars)
  else if (f.places.some((p) => p.change === 'added' && !p.words?.trim())) out.places = { key: 'specs.changes.places.wordsMissing' }
  const effort = numberOf(f.effortDays)
  if (f.effortDays.trim() !== '' && (effort === null || effort > L.effortDaysMax)) out.effortDays = { key: 'specs.changes.form.numberWrong', values: { max: L.effortDaysMax } }
  const cost = numberOf(f.cost)
  if (f.cost.trim() !== '' && (cost === null || cost > L.costMax)) out.cost = { key: 'specs.changes.form.numberWrong', values: { max: L.costMax } }
  if (f.cost.trim() !== '' && !/^[A-Za-z]{3}$/.test(f.currency.trim())) out.currency = { key: 'specs.changes.form.currencyWrong' }
  if (f.date === 'new' && !DAY.test(f.newDate)) out.date = { key: 'specs.changes.form.dateMissing' }
  else if (f.date === 'new' && f.newDate < today) out.date = { key: 'specs.changes.form.datePast' }
  return out
}

const FIELD_ORDER: readonly Field[] = ['title', 'askedBy', 'why', 'places', 'what', 'effortDays', 'cost', 'currency', 'date', 'risk']
/** Where the person goes on: the first field that is wrong, or that is missing before the request is sent. */
export const firstOf = (fields: readonly Field[]): Field | null => FIELD_ORDER.find((f) => fields.includes(f)) ?? null
export const fieldOfNeed = (need: ChangeRequestNeed): Field => (need === 'effort' ? 'effortDays' : need)

/** The request's fields as the form has them, as the API takes them. For a form without faults. */
export function valuesOf(f: RequestForm) {
  const text = (s: string) => s.trim() || null
  return {
    title: f.title.trim(),
    askedBy: text(f.askedBy),
    why: text(f.why),
    what: text(f.what),
    places: f.places.map(({ documentId, anchor, change, words }) => ({ documentId, anchor, change, words: words?.trim() || null })),
    suggestionIds: f.suggestions.map((s) => s.id),
    releaseId: f.releaseId || null,
    effortDays: f.effortDays.trim() ? numberOf(f.effortDays) : null,
    cost: f.cost.trim() ? { amount: numberOf(f.cost)!, currency: f.currency.trim().toUpperCase() } : null,
    newDate: f.date === 'new' ? f.newDate : null,
    dateStays: f.date === 'stays',
    risk: text(f.risk),
  } satisfies CreateChangeRequestBody
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What the person changed since `before`; null when nothing. */
export function changedValues(before: RequestForm, now: RequestForm): Omit<UpdateChangeRequestBody, 'version'> | null {
  const [old, next] = [valuesOf(before), valuesOf(now)]
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => !equal(v, old[k as keyof typeof old])))
  // the two ways to say the date go together
  if ('newDate' in changed || 'dateStays' in changed) Object.assign(changed, { newDate: next.newDate, dateStays: next.dateStays })
  return Object.keys(changed).length > 0 ? changed : null
}

/** The form once somebody else stored another version: what the person did not touch follows it. */
export function followed(form: RequestForm, before: RequestForm, now: RequestForm): RequestForm {
  const out = { ...form }
  for (const key of Object.keys(form) as Array<keyof RequestForm>) if (equal(form[key], before[key])) Object.assign(out, { [key]: now[key] })
  return out
}

// ---- refusals ----

export interface ChangeProblem extends SpecsProblem {
  /** Somebody else changed, sent, took back or decided it: the page reads it again. */
  stale?: true
  /** What the request still needs. */
  missing?: ChangeRequestNeed[]
}

const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  not_draft: 'specs.changes.errors.notDraft',
  not_sent: 'specs.changes.errors.notSent',
  already_decided: 'specs.changes.errors.alreadyDecided',
  already_given: 'specs.changes.errors.alreadyGiven',
  not_accepted: 'specs.changes.errors.notAccepted',
}

/**
 * What the dialog for sending says: only its own check of the person from outside asks for words that the page did not miss
 * (`canReadTheChange`), since they see none of the suggestions.
 */
export const sendProblem = (problem: ChangeProblem | null, toOutside: boolean): SpecsProblem | null =>
  problem?.missing?.length === 1 && problem.missing[0] === 'what' && toOutside ? { key: 'specs.changes.errors.whatForOutside' } : problem

export function changeProblem(error: unknown): ChangeProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.changes.errors.changed', stale: true }
  // RPL-9: switched off since the page was read; read again, it offers nothing any more
  if (code === 'forbidden' && reasonOf(error) === 'project_read_only') return { ...specsProblem(error), stale: true }
  if (code === 'conflict') {
    const reason = reasonOf(error) ?? ''
    if (Object.hasOwn(CONFLICT_KEYS, reason)) return { key: CONFLICT_KEYS[reason]!, stale: true }
  }
  if (code === 'change_request_incomplete') {
    const missing = detailsOf(error).missing
    return { key: 'specs.changes.errors.incomplete', missing: CHANGE_REQUEST_NEEDS.filter((n) => Array.isArray(missing) && missing.includes(n)) }
  }
  if (code === 'not_enough_approvers') {
    const step = detailString(error, 'step')
    return { key: step ? 'specs.changes.errors.tooFewInStep' : 'specs.changes.errors.tooFew', values: { count: detailNumber(error, 'required') ?? 1, ...(step ? { step } : {}) } }
  }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.changes.errors.limit', values: { max: detailNumber(error, 'max') ?? L.perProject } }
  if (code === 'feature_disabled') return { key: 'specs.changes.errors.off' }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.some((f) => f.includes('suggestionIds'))) return { key: 'specs.changes.errors.suggestionsGone' }
    if (fields.some((f) => f.includes('places'))) return { key: 'specs.changes.errors.placeGone' }
    if (fields.some((f) => f.includes('releaseId'))) return { key: 'specs.changes.errors.releaseGone' }
    if (fields.some((f) => f.includes('outsideUserId'))) return { key: 'specs.changes.errors.outsideGone' }
    // never the words of a project's form ("the key is not valid")
    return specsProblem(error).key.startsWith('specs.project.errors.invalid') ? { key: 'specs.project.errors.invalidText' } : specsProblem(error)
  }
  return specsProblem(error)
}

/** A refused reopen: the sentence about the request it needs comes with the way to the form (`ReopenDialog`). */
export const needsChangeRequest = (error: unknown): boolean => codeOf(error) === 'change_request_required'
