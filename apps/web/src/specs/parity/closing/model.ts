/**
 * RPL-9: what the page for closing an old system works out for itself (docs/specs/close-old-system.md): where a point and a
 * later date stand, what a form sends, and the sentences for what the API refuses. No React.
 */
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_LIMITS,
  CLOSING_KINDS,
  CLOSING_LIMITS,
  closingDetailsOf,
  needsSecondPerson,
  NO_CLOSING_DETAILS,
  type AddClosingPointBody,
  type ClosingDate,
  type ClosingDateKind,
  type ClosingDetails,
  type ClosingKind,
  type ClosingPoint,
  type ClosingRefusal,
  type ClosingRole,
  type UpdateClosingPointBody,
} from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { codeOf, detailsOf, reasonOf } from '../../../shell/errors'
import { isPickTooLarge, pickedType } from '../../editor/attachments/picked'
import { specsProblem } from '../../specs-errors'
import type { ParityProblem } from '../model'
import { compareNames } from '../../by-name'

export const KIND_KEYS = {
  data_keep: 'specs.closing.kind.dataKeep',
  data_delete: 'specs.closing.kind.dataDelete',
  account: 'specs.closing.kind.account',
  job: 'specs.closing.kind.job',
  interface: 'specs.closing.kind.interface',
  certificate: 'specs.closing.kind.certificate',
  licence: 'specs.closing.kind.licence',
  monitoring: 'specs.closing.kind.monitoring',
  document: 'specs.closing.kind.document',
  test_system: 'specs.closing.kind.testSystem',
  other: 'specs.closing.kind.other',
} as const satisfies Record<ClosingKind, string>
export const DETAIL_KEYS = {
  keepYears: 'specs.closing.detail.keepYears',
  why: 'specs.closing.detail.why',
  where: 'specs.closing.detail.where',
  readers: 'specs.closing.detail.readers',
  otherSide: 'specs.closing.detail.otherSide',
} as const satisfies Record<keyof ClosingDetails, string>
export const DATE_KIND_KEYS = { read_sample: 'specs.closing.date.readSample', delete: 'specs.closing.date.delete', other: 'specs.closing.date.other' } as const satisfies Record<ClosingDateKind, string>
export const ROLE_KEYS = { owner: 'specs.closing.role.owner', admin: 'specs.closing.role.admin', editor: 'specs.closing.role.editor' } as const satisfies Record<ClosingRole, string>

/** Where a point stands: nothing yet, a file that is missing, somebody else has to look, done. */
export type PointState = 'open' | 'file' | 'second' | 'done'
export const POINT_STATE_KEYS = { open: 'specs.closing.state.open', file: 'specs.closing.state.file', second: 'specs.closing.state.second', done: 'specs.closing.state.done' } as const satisfies Record<PointState, string>
export function stateOf(p: Pick<ClosingPoint, 'done' | 'proof'>): PointState {
  if (p.done) return 'done'
  if (!p.proof) return 'open'
  return p.proof.kind === 'file' && !p.proof.file ? 'file' : 'second'
}

/** The points by their kind, in the order of the usual list; within a kind as they came. */
export const byKind = (points: readonly ClosingPoint[]): ReadonlyArray<readonly [ClosingKind, readonly ClosingPoint[]]> =>
  CLOSING_KINDS.map((kind) => [kind, points.filter((p) => p.kind === kind)] as const).filter(([, list]) => list.length > 0)

export type DateState = 'due' | 'second' | 'later' | 'done'
export const DATE_STATE_KEYS = { due: 'specs.closing.date.due', second: 'specs.closing.state.second', later: 'specs.closing.date.later', done: 'specs.closing.state.done' } as const satisfies Record<DateState, string>
export const dateStateOf = (d: Pick<ClosingDate, 'due' | 'doneOn' | 'waitsForSecond'>): DateState => (d.waitsForSecond ? 'second' : d.doneOn ? 'done' : d.due ? 'due' : 'later')
/** What has to be done first: what is due, then what waits for a second person, what comes later, and what is done. */
const ORDER: readonly DateState[] = ['due', 'second', 'later', 'done']
export const inOrder = (dates: readonly ClosingDate[]): readonly ClosingDate[] =>
  [...dates].sort((a, b) => ORDER.indexOf(dateStateOf(a)) - ORDER.indexOf(dateStateOf(b)) || a.dueOn.localeCompare(b.dueOn) || compareNames(a.name, b.name))

/** The day a person has, as the API takes it. */
export const dayOf = (at: Date): string => [at.getFullYear(), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')].join('-')

// ---- the form of a point ----

export interface PointForm {
  kind: ClosingKind
  name: string
  note: string
  unknown: string
  keepYears: string
  why: string
  where: string
  readers: string
  otherSide: string
  ownerId: string
}
export type PointField = keyof PointForm
export const pointForm = (p?: ClosingPoint): PointForm => ({
  kind: p?.kind ?? 'data_keep',
  name: p?.name ?? '',
  note: p?.note ?? '',
  unknown: p?.unknown ?? '',
  keepYears: p?.details.keepYears == null ? '' : String(p.details.keepYears),
  why: p?.details.why ?? '',
  where: p?.details.where ?? '',
  readers: p?.details.readers ?? '',
  otherSide: p?.details.otherSide ?? '',
  ownerId: p?.owner?.userId ?? '',
})

export const MAX_CHARS = { name: CLOSING_LIMITS.nameChars, note: CLOSING_LIMITS.noteChars, unknown: CLOSING_LIMITS.unknownChars, why: CLOSING_LIMITS.detailChars, where: CLOSING_LIMITS.detailChars, readers: CLOSING_LIMITS.detailChars, otherSide: CLOSING_LIMITS.detailChars } as const
export type Fault = { key: string; max?: number }
const wholeYears = (typed: string, max: number): number | null => (/^\d{1,3}$/.test(typed.trim()) && Number(typed) >= 1 && Number(typed) <= max ? Number(typed) : null)

/** The first thing each field has wrong. */
export function pointFaults(form: PointForm): Partial<Record<PointField, Fault>> {
  const out: Partial<Record<PointField, Fault>> = {}
  if (form.name.trim() === '') out.name = { key: 'specs.closing.point.nameMissing' }
  const shown = closingDetailsOf(form.kind)
  for (const [field, max] of Object.entries(MAX_CHARS) as Array<[keyof typeof MAX_CHARS, number]>) {
    if (field in NO_CLOSING_DETAILS && !shown.includes(field as keyof ClosingDetails)) continue
    if (form[field].trim().length > max) out[field] = { key: 'specs.closing.tooLong', max }
  }
  if (shown.includes('keepYears') && form.keepYears.trim() !== '' && wholeYears(form.keepYears, CLOSING_LIMITS.keepYears) === null) out.keepYears = { key: 'specs.closing.point.yearsWrong', max: CLOSING_LIMITS.keepYears }
  return out
}

const orNull = (typed: string) => typed.trim() || null
/** What the form says, as the API takes it: the details its kind has. */
export function pointBody(form: PointForm): AddClosingPointBody {
  const all: ClosingDetails = { keepYears: wholeYears(form.keepYears, CLOSING_LIMITS.keepYears), why: orNull(form.why), where: orNull(form.where), readers: orNull(form.readers), otherSide: orNull(form.otherSide) }
  return {
    kind: form.kind,
    name: form.name.trim(),
    note: orNull(form.note),
    unknown: orNull(form.unknown),
    details: Object.fromEntries(closingDetailsOf(form.kind).map((key) => [key, all[key]])),
    ownerId: form.ownerId || null,
  }
}
/** Only what this person changed since the form was opened, so that what somebody else changed meanwhile stays; null: nothing. */
export function pointChange(opened: ClosingPoint, form: PointForm, version: number): UpdateClosingPointBody | null {
  const [was, now] = [pointBody(pointForm(opened)), pointBody(form)]
  const { details: detailsWas, ...before } = was
  const { details: detailsNow, ...after } = now
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(after)) if (value !== before[key as keyof typeof before]) body[key] = value
  const details = Object.fromEntries(Object.entries(detailsNow ?? {}).filter(([key, value]) => value !== (detailsWas as Record<string, unknown> | undefined)?.[key]))
  if (Object.keys(details).length > 0) body.details = details
  return Object.keys(body).length > 0 ? ({ version, ...body } as UpdateClosingPointBody) : null
}

/**
 * Why a file cannot be the proof, as far as its name and size say, so that one that would be refused does not take the
 * place of the proof that is there. What its bytes say is checked after the upload.
 */
export function fileFault(file: Pick<File, 'name' | 'type' | 'size'> | null): string | null {
  if (!file) return 'specs.closing.proof.fileMissing'
  if (isPickTooLarge(file, ATTACHMENT_LIMITS.maxBytes)) return 'specs.editor.attachments.tooLarge'
  const type = pickedType(file)
  if (!(ATTACHMENT_CONTENT_TYPES as readonly string[]).includes(type)) return 'specs.editor.attachments.typeNotAllowed'
  return file.size === 0 ? 'specs.editor.attachments.empty' : null
}

/** Whether this person can be the second one: somebody else gave the proof. */
export const mayConfirm = (p: Pick<ClosingPoint, 'kind' | 'done' | 'proof'>, me: string): boolean => needsSecondPerson(p.kind) && stateOf(p) === 'second' && p.proof?.by.userId !== me
export const mayConfirmDate = (d: Pick<ClosingDate, 'waitsForSecond' | 'checks'>, me: string): boolean => d.waitsForSecond && d.checks[0]?.by.userId !== me

// ---- what goes wrong ----

const REASONS: Record<ClosingRefusal, { key: string; stale?: boolean }> = {
  closing_closed: { key: 'specs.closing.errors.closed', stale: true },
  closing_not_closed: { key: 'specs.closing.errors.notClosed', stale: true },
  closing_open_points: { key: 'specs.closing.errors.openPoints', stale: true },
  closing_same_person: { key: 'specs.closing.errors.samePerson' },
  closing_no_proof: { key: 'specs.closing.errors.noProof', stale: true },
  closing_no_file: { key: 'specs.closing.errors.noFile', stale: true },
  closing_date_done: { key: 'specs.closing.errors.dateDone', stale: true },
  closing_proposal_gone: { key: 'specs.closing.errors.proposalGone', stale: true },
}
const maxOf = (said: unknown, usual: number): string => formatNumber(typeof said === 'number' ? said : usual)
export function closingProblem(error: unknown): ParityProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason as ClosingRefusal]
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.closing.errors.changed', stale: true }
  if (code === 'feature_disabled') return { key: 'specs.closing.off', stale: true }
  if (code === 'limit_reached') {
    const { limit, max } = detailsOf(error)
    return limit === 'closing_dates' ? { key: 'specs.closing.errors.tooManyDates', values: { max: maxOf(max, CLOSING_LIMITS.dates) } } : { key: 'specs.closing.errors.tooManyPoints', values: { max: maxOf(max, CLOSING_LIMITS.points) } }
  }
  return specsProblem(error)
}
