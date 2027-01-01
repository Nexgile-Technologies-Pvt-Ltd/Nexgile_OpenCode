/**
 * Which system should lead for a field that several of them have (ONE-5, #2445; docs/agents/who-counts.md). A program proposes it with its reason, out of numbers alone, and a person decides.
 *
 * Three things speak for a system, in this order: it has a value where the others have none, its records were changed last where the values differ, and it is where the thing is entered. What
 * speaks for another system is said too, so that nobody takes the proposal for more than it is. Pure: no value of a row comes in here.
 */
import type { ColumnDescription } from '../from-sql/index.ts'
import { fieldOf } from './words.ts'

/** Of a field in one system. */
export interface PartNumbers {
  /** Records that this system and another one have. */
  there: number
  /** Those of them with a value here. */
  filled: number
  /** Of the records whose values differ: this one was changed last. */
  newest: number
}
export interface FieldNumbers {
  /** Records of which several systems have a value, and those whose values differ. */
  compared: number
  differ: number
  parts: Readonly<Record<string, PartNumbers>>
}
/** `fuller`: the share of its records that have a value, and the best share of another system. `newer`: in so many of the records that differ, of which a time is known, it was changed last. */
export type FieldLeadReason =
  | { why: 'fuller'; share: number; other: number }
  | { why: 'newer'; times: number; of: number }
  | { why: 'entered' }
export interface LeadProposal {
  part: string
  reason: FieldLeadReason
  /** What speaks for another system. */
  but: { part: string; reason: FieldLeadReason } | null
}

/** A system is fuller only when that many of its records more have a value, and not because of two or three. */
const FULLER_BY = 0.05
const FEWEST = 5
/** With so much more, an older value is better than none. */
const MUCH_FULLER_BY = 0.25
/** Of the records that differ, so many at least were changed there last, and of so many of them a time is known. */
const NEWER_IN = 0.6
const KNOWN_OF = 0.2

/** `leading`: the part that leads the thing, where it is entered. `parts`: those that have the field. Null: fewer than two have it. */
export function proposeLeading({ parts, leading }: { parts: readonly string[]; leading: string }, numbers: FieldNumbers | null): LeadProposal | null {
  if (parts.length < 2) return null
  const entered = { part: parts.includes(leading) ? leading : parts[0]!, reason: { why: 'entered' } as const }
  const [fuller, newer] = [numbers && fullest(parts, numbers), numbers && newest(parts, numbers)]
  if (!fuller && !newer) return { ...entered, but: null }
  if (!fuller || !newer) return { ...(fuller ?? newer)!, but: null }
  if (fuller.part === newer.part) return { ...fuller, but: null }
  const isMuch = fuller.reason.share - fuller.reason.other >= MUCH_FULLER_BY
  return isMuch ? { ...fuller, but: newer } : { ...newer, but: fuller }
}

function fullest(parts: readonly string[], { parts: of }: FieldNumbers): { part: string; reason: Extract<FieldLeadReason, { why: 'fuller' }> } | null {
  const shares = parts.flatMap((part) => { const own = of[part]; return own && own.there > 0 ? [{ part, share: own.filled / own.there, empty: own.there - own.filled }] : [] }).toSorted((a, b) => b.share - a.share)
  const [best, second] = shares
  if (!best || !second || best.share - second.share < FULLER_BY || second.empty - best.empty < FEWEST) return null
  return { part: best.part, reason: { why: 'fuller', share: rounded(best.share), other: rounded(second.share) } }
}
function newest(parts: readonly string[], { differ, parts: of }: FieldNumbers): { part: string; reason: Extract<FieldLeadReason, { why: 'newer' }> } | null {
  const all = parts.map((part) => ({ part, times: of[part]?.newest ?? 0 })).toSorted((a, b) => b.times - a.times)
  const known = all.reduce((sum, { times }) => sum + times, 0)
  const [best] = all
  if (known < FEWEST || known < differ * KNOWN_OF || best!.times < known * NEWER_IN) return null
  return { part: best!.part, reason: { why: 'newer', times: best!.times, of: known } }
}
const rounded = (share: number): number => Math.round(share * 10_000) / 10_000

/** The column that says when a row was changed last. Null: none has such a name and holds a time. */
export function lastChangeIn<C extends Pick<ColumnDescription, 'name' | 'kind'>>(columns: readonly C[]): C | null {
  const all = columns.filter(({ name, kind }) => (kind === 'moment' || kind === 'date') && fieldOf(name) === 'changed')
  // of a time and a day, the time says more
  return all.find(({ kind }) => kind === 'moment') ?? all[0] ?? null
}
