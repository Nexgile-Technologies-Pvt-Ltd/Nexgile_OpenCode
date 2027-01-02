/** What is kept of the fields that several systems have (ONE-5, #2445; the migration 0825_company_map_field_counts.sql says what the columns mean): numbers and names of the map, and no value. */
import type { Looked } from '@nexgile/data-across/differ'
import type { OrgTx, Tx } from '@nexgile/db'
import { textArray } from '../../modules/directory/store.ts'
import type { WhyNoLook } from './look.ts'

export interface FieldNumbers extends Omit<Looked, 'list'> {
  /** Of the systems, the key and the tables that were counted (`shapeOf`). */
  shape: string
  /** So many records of the leading system were looked at, because there are more than one look may read. Null: all of them. */
  part: number | null
}
/** `runtime`: only a Runtime reaches one of the systems. */
export type WhyNoFields = WhyNoLook | 'runtime'
export interface FieldCount {
  /** Null: nobody has counted yet. */
  numbers: FieldNumbers | null
  countedAt: Date | null
  why: WhyNoFields | null
  /** So often in a row there was no number. */
  tries: number
  nextAt: Date | null
  /** Since when a person waits for new numbers. */
  askedAt: Date | null
}

/** By the ids of the things. */
export async function fieldCounts(tx: OrgTx, ids: readonly string[]): Promise<Map<string, FieldCount>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('company_map.field_counts')<FieldCount & { id: string }>`
    select entry_id as id, fields as numbers, fields_at as "countedAt", fields_why as why, fields_tries as tries, fields_next_at as "nextAt", fields_asked_at as "askedAt" from company_map_key_counts
    where org_id = ${tx.orgId} and kind = 'thing' and entry_id = any(${textArray(ids)})`
  return new Map(rows.map(({ id, ...row }) => [id, row]))
}
/** A person wants new numbers now. False: nobody counts this thing, or somebody waits already. */
export async function askFields(tx: OrgTx, id: string, at: Date): Promise<boolean> {
  const rows = await tx.named('company_map.ask_fields')`
    update company_map_key_counts set fields_asked_at = ${at}, fields_next_at = ${at}, fields_tries = 0 where org_id = ${tx.orgId} and kind = 'thing' and entry_id = ${id} and fields_asked_at is null returning 1`
  return rows.length > 0
}
/**
 * These things are about other tables than those that were counted, because one of their objects says something else now: they are counted at once, and not in their night. The thing itself has the
 * same text as before, so nothing else notices it (../watch/store.ts, `wantCounts`).
 */
export async function wantFields(tx: OrgTx, shapes: ReadonlyMap<string, string>, at: Date): Promise<number> {
  if (shapes.size === 0) return 0
  const now = JSON.stringify([...shapes].map(([id, shape]) => ({ id, shape })))
  const rows = await tx.named('company_map.want_fields')`
    update company_map_key_counts c set fields_next_at = ${at}, fields_tries = 0 from jsonb_to_recordset(${now}::text::jsonb) as r(id text, shape text)
    where c.org_id = ${tx.orgId} and c.kind = 'thing' and c.entry_id = r.id and c.fields_next_at > ${at} and c.fields ->> 'shape' <> r.shape returning 1`
  return rows.length
}
/** One program at a time has the order. It is due again after `until`, should that program be stopped. */
export async function takeFields(tx: OrgTx, id: string, at: Date, until: Date): Promise<boolean> {
  const rows = await tx.named('company_map.take_fields')`
    update company_map_key_counts set fields_next_at = ${until} where org_id = ${tx.orgId} and kind = 'thing' and entry_id = ${id} and fields_next_at <= ${at} returning 1`
  return rows.length > 0
}
/**
 * What came out, or why nothing did: then the numbers of before stay. Whoever asked for new numbers after `askedAt` still waits for theirs, and a thing whose text changed meanwhile is still due.
 * False: nobody counts this thing any more.
 */
export async function keepFields(tx: OrgTx, id: string, { numbers, countedAt, why, tries, nextAt, askedAt }: FieldCount & { askedAt: Date }, at: Date): Promise<boolean> {
  const rows = await tx.named('company_map.keep_fields')`
    update company_map_key_counts set fields = ${numbers === null ? null : JSON.stringify(numbers)}::text::json, fields_at = ${countedAt}, fields_why = ${why}, fields_tries = ${tries},
      fields_next_at = case when fields_next_at <= ${at} then fields_next_at else ${nextAt} end, fields_asked_at = case when fields_asked_at > ${askedAt} then fields_asked_at end
    where org_id = ${tx.orgId} and kind = 'thing' and entry_id = ${id} returning 1`
  return rows.length > 0
}
/** Things of which somebody has to look whether their fields are to be counted. */
export async function fieldsDue(tx: Tx, orgIds: readonly string[], { at, most }: { at: Date; most: number }): Promise<Array<{ orgId: string; id: string }>> {
  return (await tx.named('company_map.fields_due')<{ orgId: string; id: string }>`
    select org_id as "orgId", entry_id as id from company_map_key_counts where fields_next_at <= ${at} and org_id = any(${textArray(orgIds)}::uuid[]) order by fields_asked_at nulls last, fields_next_at, org_id, entry_id limit ${most}`).map((row) => ({ ...row }))
}
