/**
 * TRC-4: from which and until which day the passage holds that a requirement quotes, and the question that its end asks.
 *
 * - The days are the file's (knowledge/validity/store.ts), unless a person said other ones of this passage alone
 *   (`requirement_sources.valid_*`).
 * - People are asked twice: from 30 days before the last day (`ending`), and from the day after it (`ended`). Nothing is
 *   stored to ask: the days say it. What is stored is the answer (`valid_seen_*`: of which end, and before or after it), so
 *   "still right" said before the end does not answer for the day after it, and another end is a new question.
 * - A file that another one counts instead of is not asked about, as for withdrawn files (rows.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_VALIDITY_WARN_DAYS, type KnowledgeHolds, type KnowledgeValidityBody, type SourceValidity, type SourceValidityStep } from '@nexgile/platform-client'
import { replacesIt } from '../../knowledge/files.ts'
import { findDaysOfPassage } from '../../knowledge/validity/find.ts'
import { holdsSql, stepSql } from '../../knowledge/validity/store.ts'
import { validityShown } from './switch.ts'

const UUIDS = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The days that count for the source `r` of the file `f`. */
const firstDay = (tx: OrgTx) => tx.fragment`(case when r.valid_set_at is not null then r.valid_from else f.valid_from end)`
export const lastDay = (tx: OrgTx) => tx.fragment`(case when r.valid_set_at is not null then r.valid_to else f.valid_to end)`
/** The question of today: `ending`, `ended`, or null. */
export const stepOf = (tx: OrgTx) => stepSql(tx, lastDay(tx))

/** People are asked whether what the source `r` says of the file `f` still holds, although its last day is near, or over. */
export const asksOfValidity = (tx: OrgTx) => tx.fragment`(${validityShown(tx.orgId)} and ${stepOf(tx)} is not null
  and (r.valid_seen_to is distinct from ${lastDay(tx)} or r.valid_seen_step is distinct from 'ended' and ${stepOf(tx)} = 'ended')
  and not exists (select 1 from knowledge_files w where ${replacesIt(tx)}))`

/** Since when it is asked: the day its question began, at 00:00 UTC, which is what says that it is the same question. */
export const asksSince = (tx: OrgTx) => tx.fragment`(((case when ${stepOf(tx)} = 'ended' then ${lastDay(tx)} + 1 else ${lastDay(tx)} - ${KNOWLEDGE_VALIDITY_WARN_DAYS}::int end)::timestamp) at time zone 'UTC')`

/** Of these sources, those whose passage holds from or until a day, or whose words name one: also in a file the reader may not open, for which `hiddenValidity` leaves the days out. */
export async function validityOfSources(tx: OrgTx, sources: ReadonlyArray<{ id: string; quote: string | null }>): Promise<Map<string, SourceValidity>> {
  const out = new Map<string, SourceValidity>()
  if (sources.length === 0 || !validityShown(tx.orgId)) return out
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.source_changes.validity')<{ id: string; own: boolean; from: string | null; to: string | null; holds: KnowledgeHolds; step: SourceValidityStep | null; since: Date | null; asks: boolean }>`
    select r.id, r.valid_set_at is not null as own, ${firstDay(tx)}::text as "from", ${lastDay(tx)}::text as "to", ${holdsSql(tx, firstDay(tx), lastDay(tx))} as holds,
      ${stepOf(tx)} as step, ${asksSince(tx)} as since, ${asksOfValidity(tx)} as asks
    from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id
    where r.org_id = ${tx.orgId} and r.id = any(${UUIDS(sources.map((s) => s.id))}::uuid[]) and r.kind = 'knowledge'`)
  const quotes = new Map(sources.map((s) => [s.id, s.quote]))
  for (const { id, own, from, to, holds, step, since, asks } of rows) {
    const named = own ? null : findDaysOfPassage(quotes.get(id) ?? '')
    const found = named && (named.from !== from || named.to !== to) ? named : null
    if (!own && from === null && to === null && !found) continue
    out.set(id, { from, to, holds, own, asks: asks && step && since ? { step, since: since.toISOString() } : null, found })
  }
  return out
}

/** What is said to somebody who may not open the file: that the place is asked about, and since when. */
export const hiddenValidity = (validity: SourceValidity | undefined): SourceValidity | undefined => (validity?.asks ? { from: null, to: null, holds: 'now', own: false, asks: validity.asks, found: null } : undefined)

const lockBoth = async (tx: OrgTx, sourceId: string) => {
  await tx.named('specs.source_changes.lock_files')`select 1 from knowledge_files where org_id = ${tx.orgId} and id = (select file_id from requirement_sources where org_id = ${tx.orgId} and id = ${sourceId}) for no key update`
  await tx.named('specs.source_changes.lock_source')`select 1 from requirement_sources where org_id = ${tx.orgId} and id = ${sourceId} for no key update`
}

/** The question about the end that is open now is answered: with whatever else the person looked at in the same entry. Whether one was. */
export async function answerValidity(tx: OrgTx, sourceId: string): Promise<boolean> {
  if (!validityShown(tx.orgId)) return false
  const rows = await tx.named('specs.source_changes.validity_seen')`
    update requirement_sources r set valid_seen_to = ${lastDay(tx)}, valid_seen_step = ${stepOf(tx)}
    from knowledge_files f where f.id = r.file_id and f.org_id = r.org_id and r.org_id = ${tx.orgId} and r.id = ${sourceId} and ${asksOfValidity(tx)} returning 1`
  return rows.length > 0
}

/** "Still right" of a source whose last day is near, or over. `again`: another day counts since the person looked, or the end came meanwhile. */
export async function holdsOn(tx: OrgTx, sourceId: string, since: Date): Promise<'taken' | 'again' | 'as_it_was'> {
  if (!validityShown(tx.orgId)) return 'as_it_was'
  await lockBoth(tx, sourceId)
  const [now] = await tx.named('specs.source_changes.validity_now')<{ since: Date | null; open: boolean }>`
    select ${asksSince(tx)} as since, ${asksOfValidity(tx)} as open from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id where r.org_id = ${tx.orgId} and r.id = ${sourceId}`
  if (!now?.open || !now.since) return 'as_it_was'
  return now.since.getTime() === since.getTime() ? 'taken' : 'again'
}

/** A person says the passage's own days, or with null that its file's count. Whether anything changed. */
export async function setSourceValidity(tx: OrgTx, userId: string, sourceId: string, { validity }: KnowledgeValidityBody, at: Date): Promise<boolean> {
  const rows = validity
    ? await tx.named('specs.source_changes.validity_set')`
        update requirement_sources set valid_from = ${validity.from}::date, valid_to = ${validity.to}::date, valid_set_at = ${at}, valid_set_by = ${userId}
        where org_id = ${tx.orgId} and id = ${sourceId} and (valid_set_at is null or valid_from is distinct from ${validity.from}::date or valid_to is distinct from ${validity.to}::date) returning 1`
    : await tx.named('specs.source_changes.validity_take_back')`
        update requirement_sources set valid_from = null, valid_to = null, valid_set_at = null, valid_set_by = null where org_id = ${tx.orgId} and id = ${sourceId} and valid_set_at is not null returning 1`
  return rows.length > 0
}
