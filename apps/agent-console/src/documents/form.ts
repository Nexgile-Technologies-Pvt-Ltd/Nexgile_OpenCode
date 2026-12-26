/** What the owner of a document writes about it, and what the Runtime gets of it. Pure. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type ApprovedDocument = Answer<'pages.list'>['pages'][number]
export type ReadDocument = Answer<'pages.read'>

/** One line of "holds only for": a field of the input, and its values with commas between them. */
export interface CaseLine {
  field: string
  values: string
}

export interface Written {
  owner: string
  from: string
  until: string
  cases: CaseLine[]
  note: string
}

export type Missing = 'from' | 'until' | 'order' | 'over' | 'field' | 'values' | 'twice'
export const MISSING: Record<Missing, TextKey> = {
  from: 'documents.missing.from',
  until: 'documents.missing.until',
  order: 'documents.missing.order',
  over: 'documents.missing.over',
  field: 'documents.missing.field',
  values: 'documents.missing.values',
  twice: 'documents.missing.twice',
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** `2027-12-25` for `2026-12-25`, and the last day of February for a day that the next year does not have. */
export function yearAfter(day: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(year + 1, month, 0)).getUTCDate()
  return `${String(year + 1).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(date, last)).padStart(2, '0')}`
}

/** What stands in the form at first: what was approved before, as long as its last day is not near. */
export function firstWritten(today: string, owners: readonly string[], before: ApprovedDocument | undefined): Written {
  const isOwn = before !== undefined && owners.includes(before.owner)
  return {
    owner: isOwn ? before.owner : (owners[0] ?? ''),
    from: isOwn && before.from > today ? before.from : today,
    until: isOwn && before.until > today && before.state !== 'ends' ? before.until : yearAfter(today),
    cases: isOwn ? Object.entries(before.holdsFor).map(([field, values]) => ({ field, values: values.join(', ') })) : [],
    note: isOwn ? (before.note ?? '') : '',
  }
}

const valuesOf = (text: string): string[] => [...new Set(text.split(',').map((one) => one.trim()).filter((one) => one !== ''))]

/** Lines in which nothing is written are none. */
export function approvalOf({ owner, from, until, cases, note }: Written, today: string): { missing: Missing } | { owner: string; from: string; until: string; holdsFor: Record<string, string[]>; note: string | null } {
  if (!DAY.test(from)) return { missing: 'from' }
  if (!DAY.test(until)) return { missing: 'until' }
  if (until < from) return { missing: 'order' }
  if (until < today) return { missing: 'over' }
  const lines = cases.filter(({ field, values }) => field.trim() !== '' || values.trim() !== '').map(({ field, values }) => ({ field: field.trim(), values: valuesOf(values) }))
  if (lines.some(({ field }) => !FIELD_NAME.test(field))) return { missing: 'field' }
  if (lines.some(({ values }) => values.length === 0)) return { missing: 'values' }
  if (new Set(lines.map(({ field }) => field)).size < lines.length) return { missing: 'twice' }
  return { owner, from, until, holdsFor: Object.fromEntries(lines.map(({ field, values }) => [field, values])), note: note.trim() || null }
}

/** `country: DE, AT; goods: bulky` */
export const casesIn = (holdsFor: Record<string, string[]>): string => Object.entries(holdsFor).map(([field, values]) => `${field}: ${values.join(', ')}`).join('; ')

/** Why the Runtime said no, in words of this page. Null: the usual words for the code are enough. */
const REFUSED: Record<string, TextKey> = {
  no_connection: 'documents.refused.noConnection',
  stopped: 'documents.refused.stopped',
  needs_access: 'documents.refused.needsAccess',
  no_answer: 'documents.refused.noAnswer',
  not_there: 'documents.refused.notThere',
  not_usable: 'documents.refused.notUsable',
  changed: 'documents.refused.changed',
  not_owner: 'documents.refused.notOwner',
  of_others: 'documents.refused.ofOthers',
}
export const refusalOf = (reason: string | null): TextKey | null => (reason !== null && Object.hasOwn(REFUSED, reason) ? REFUSED[reason]! : null)

/** What needs its owner: a page with a new version, and one whose last day is near or over. */
export const needsOwner = ({ state, mayApprove }: Pick<ApprovedDocument, 'state' | 'mayApprove'>): boolean => mayApprove && (state === 'newer' || state === 'ends' || state === 'over')
