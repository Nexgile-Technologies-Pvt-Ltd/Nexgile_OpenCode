/**
 * TRC-4: from which and until which day a knowledge file holds, in the database (migration 0267).
 *
 * - What a person said (by-hand.ts) counts before what the source says, and a new version of the file changes neither.
 *   `valid_from` and `valid_to` are what follows from the two; each change writes them. What the text itself names (read.ts)
 *   is only shown.
 * - A day is a calendar day in the organisation's time zone, and both days belong to the period. `todaySql` is the one place
 *   that says which day it is.
 * - The passage a requirement quotes can have days of its own (specs/source-changes/validity.ts). They count instead of its
 *   file's.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_VALIDITY_WARN_DAYS, type KnowledgeFileValidity, type KnowledgeHolds, type KnowledgeValidityMark } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import type { SourceDays } from './source-days.ts'
import { validityNow, validityOn } from './switch.ts'

type Fragment = ReturnType<OrgTx['fragment']>

/** Today in the organisation: a day in its time zone, or in UTC while nobody chose one (`setTimeZone` refuses one that PostgreSQL does not know). */
export const todaySql = (tx: OrgTx, at = validityNow()): Fragment => tx.fragment`
  ((${at}::timestamptz at time zone coalesce((select o.settings->>'timeZone' from organizations o where o.id = ${tx.orgId}), 'UTC'))::date)`

/** Whether what holds from `from` until `to` holds today. */
export const holdsSql = (tx: OrgTx, from: Fragment, to: Fragment): Fragment => tx.fragment`
  (case when ${to} < ${todaySql(tx)} then 'ended' when ${from} > ${todaySql(tx)} then 'not_yet' else 'now' end)`

/** Which question the end `to` asks today; null: none (yet). */
export const stepSql = (tx: OrgTx, to: Fragment): Fragment => tx.fragment`
  (case when ${to} < ${todaySql(tx)} then 'ended' when ${to} - ${KNOWLEDGE_VALIDITY_WARN_DAYS}::int <= ${todaySql(tx)} then 'ending' end)`

export interface Today {
  day: string
  /** The organisation's time zone, or UTC. */
  timeZone: string
}

export async function todayOf(tx: OrgTx, at = validityNow()): Promise<Today> {
  const [row] = await tx.named('knowledge.validity.today')<Today>`
    select ${todaySql(tx, at)}::text as day, coalesce((select o.settings->>'timeZone' from organizations o where o.id = ${tx.orgId}), 'UTC') as "timeZone"`
  return row!
}

// ---- how it is shown ----

export interface ValidityRow {
  validFrom: string | null
  validTo: string | null
  validHolds: KnowledgeHolds
  validSetAt: Date | null
  validSetByName: string | null
  validFoundFrom: string | null
  validFoundTo: string | null
  validFoundWords: string | null
  validAnswered: boolean
  /** The kill switch, as the row was read. */
  validityOn: boolean
}

/** The columns of a file `f` that `validityJson` shows. */
export const VALIDITY_COLUMNS = (tx: OrgTx): Fragment => tx.fragment`
  f.valid_from::text as "validFrom", f.valid_to::text as "validTo", ${holdsSql(tx, tx.fragment`f.valid_from`, tx.fragment`f.valid_to`)} as "validHolds", f.valid_set_at as "validSetAt",
  (select u.display_name from users u where u.id = f.valid_set_by) as "validSetByName", f.valid_found_from::text as "validFoundFrom", f.valid_found_to::text as "validFoundTo",
  f.valid_found_words as "validFoundWords", f.valid_answered as "validAnswered", ${validityOn(tx.orgId)}::boolean as "validityOn"`

/** Undefined for a file of which nothing is known. */
export function validityJson(r: ValidityRow): KnowledgeFileValidity | undefined {
  if (!r.validityOn) return undefined
  const dated = r.validFrom !== null || r.validTo !== null
  const by = r.validSetAt !== null ? ('person' as const) : dated ? ('source' as const) : null
  const isNew = r.validFoundWords !== null && !r.validAnswered && by !== 'source' && (r.validFoundFrom !== r.validFrom || r.validFoundTo !== r.validTo)
  const found = isNew ? { from: r.validFoundFrom, to: r.validFoundTo, words: r.validFoundWords! } : null
  if (!by && !found) return undefined
  return {
    from: r.validFrom,
    to: r.validTo,
    holds: r.validHolds,
    by,
    personName: by === 'person' ? (r.validSetByName?.slice(0, 200) ?? null) : null,
    at: by === 'person' ? r.validSetAt!.toISOString() : null,
    found,
  }
}

/** Of these files, those that hold from or until a day. */
export async function validityMarksOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, KnowledgeValidityMark>> {
  if (fileIds.length === 0 || !validityOn(tx.orgId)) return new Map()
  const rows = await tx.named('knowledge.validity.marks')<{ id: string } & KnowledgeValidityMark>`
    select f.id, f.valid_from::text as "from", f.valid_to::text as "to", ${holdsSql(tx, tx.fragment`f.valid_from`, tx.fragment`f.valid_to`)} as holds from knowledge_files f
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[]) and (f.valid_from is not null or f.valid_to is not null)`
  return new Map(rows.map(({ id, from, to, holds }) => [id, { from, to, holds }]))
}

// ---- what a source says ----

/** The days the source has for the file's original now; undefined: it does not say, and what it said stays.  Whether what counts changed. */
export async function storeSourceDays(tx: OrgTx, fileId: string, days: SourceDays | undefined): Promise<boolean> {
  if (days === undefined) return false
  const { from, to } = days
  const [row] = await tx.named('knowledge.validity.source_days')<{ changed: boolean }>`
    with before as (select id, valid_from, valid_to from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} for no key update)
    update knowledge_files f set valid_source_from = ${from}::date, valid_source_to = ${to}::date,
      valid_from = case when f.valid_set_at is null then ${from}::date else f.valid_from end, valid_to = case when f.valid_set_at is null then ${to}::date else f.valid_to end
    from before b where f.id = b.id and f.org_id = ${tx.orgId} and (f.valid_source_from is distinct from ${from}::date or f.valid_source_to is distinct from ${to}::date)
    returning (f.valid_from is distinct from b.valid_from or f.valid_to is distinct from b.valid_to) as changed`
  return row?.changed === true
}

