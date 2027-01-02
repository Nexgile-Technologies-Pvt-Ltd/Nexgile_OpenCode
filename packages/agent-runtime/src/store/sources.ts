/**
 * What the entries of the business map rest on, as it was seen (ONT-7): when each source was looked at, what an entry needs of it, and the
 * entries whose source has changed. `src/watch` has the rules; here are only the queries.
 */
import type { Json } from '../contracts/json.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import { saveableJson } from './saveable.ts'

export type SourceKind = 'database' | 'service' | 'document'
/** `dates`: the last day of the entry is over. */
export type FindingKind = SourceKind | 'dates'
export interface SourceName {
  kind: SourceKind
  /** The name of the connection or of the document. */
  source: string
}
export interface EntryName {
  package: string
  /** `action/<id>`. */
  entry: string
}

// ---------------------------------------------------------------------------------------------------------------------
// The looks

export interface SourceLookRow extends SourceName {
  startedAt: Date
  nextAt: Date
  unseenSince: Date
  failures: number
  why: string | null
  /** Nobody has said where to look: that is no failure. */
  isNotSetUp: boolean
  messageId: string | null
}

/** Takes the look at a source for this program: it is due, or it is for other entries than the last one. False: neither, or another program has it. */
export async function claimSourceLook(tx: AreaTx, look: SourceName & { entries: string; at: Date; leaseUntil: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into source_looks (area_id, kind, source, entries, started_at, next_at, unseen_since)
    values (${tx.area}, ${look.kind}, ${look.source}, ${look.entries}, ${look.at}, ${look.leaseUntil}, ${look.at})
    on conflict (area_id, kind, source) do update set entries = excluded.entries, started_at = excluded.started_at, next_at = excluded.next_at
      where source_looks.next_at <= excluded.started_at or source_looks.entries <> excluded.entries
    returning source`
  return rows.length > 0
}

/**
 * The end of a look. With `why` it saw nothing. `unclear` names the entries of which it could tell nothing; `isUnclearNew` says that the look
 * before did not name the same ones.
 */
export async function endSourceLook(tx: AreaTx, { kind, source }: SourceName, end: { at: Date; nextAt: Date; why?: string; isNotSetUp?: boolean; unclear?: string | null }): Promise<SourceLookRow & { isUnclearNew: boolean }> {
  const [why, unclear] = [end.why ?? null, end.unclear ?? null]
  const isOk = why === null
  const [row] = await sqlOf(tx)<SourceLookRow & { isUnclearNew: boolean }>`
    with old as (select unclear from source_looks where area_id = ${tx.area} and kind = ${kind} and source = ${source} for update)
    update source_looks s set next_at = ${end.nextAt}, why = ${why}, not_set_up = ${end.isNotSetUp === true}, failures = case when ${isOk} then 0 else failures + 1 end, unclear = case when ${isOk} then ${unclear} else s.unclear end,
      unseen_since = case when ${isOk} then ${end.at}::timestamptz else unseen_since end, message_id = case when ${isOk} then null else message_id end
    from old where s.area_id = ${tx.area} and s.kind = ${kind} and s.source = ${source}
    returning s.kind, s.source, s.started_at as "startedAt", s.next_at as "nextAt", s.unseen_since as "unseenSince", s.failures, s.why, s.not_set_up as "isNotSetUp", s.message_id as "messageId", ${unclear}::text is not null and ${unclear}::text is distinct from old.unclear as "isUnclearNew"`
  return row!
}

/** The next look comes at `at`. */
export async function hurrySourceLook(tx: AreaTx, { kind, source }: SourceName, at: Date): Promise<void> {
  await sqlOf(tx)`update source_looks set next_at = ${at} where area_id = ${tx.area} and kind = ${kind} and source = ${source}`
}

export async function setLookMessage(tx: AreaTx, { kind, source }: SourceName, messageId: string): Promise<void> {
  await sqlOf(tx)`update source_looks set message_id = ${messageId} where area_id = ${tx.area} and kind = ${kind} and source = ${source}`
}

export async function listSourceLooks(tx: AreaTx, filter: { messageId?: string } = {}): Promise<SourceLookRow[]> {
  return all(
    await sqlOf(tx)<SourceLookRow>`
      select kind, source, started_at as "startedAt", next_at as "nextAt", unseen_since as "unseenSince", failures, why, not_set_up as "isNotSetUp", message_id as "messageId" from source_looks
      where area_id = ${tx.area} and (${filter.messageId ?? null}::text is null or message_id = ${filter.messageId ?? null}) order by kind, source`,
  )
}

/** A source that nothing rests on any more. */
export async function deleteSourceLook(tx: AreaTx, { kind, source }: SourceName): Promise<void> {
  await sqlOf(tx)`delete from source_looks where area_id = ${tx.area} and kind = ${kind} and source = ${source}`
}

// ---------------------------------------------------------------------------------------------------------------------
// What entries need of a source

export interface EntryFactsRow extends EntryName {
  digest: string
  facts: Json
  accepted: string[]
}

const names = (entries: readonly EntryName[]): string => JSON.stringify(entries.map(({ package: name, entry }) => ({ package: name, entry })))

export async function listEntryFacts(tx: AreaTx, { kind, source }: SourceName, entries: readonly EntryName[]): Promise<EntryFactsRow[]> {
  if (entries.length === 0) return []
  const rows = await sqlOf(tx)<EntryName & { digest: string; facts: string; accepted: string }>`
    select f.package, f.entry, f.digest, f.facts::text as facts, f.accepted::text as accepted
    from jsonb_to_recordset(${names(entries)}::text::jsonb) as w (package text, entry text)
    join entry_facts f on f.area_id = ${tx.area} and f.package = w.package and f.entry = w.entry and f.kind = ${kind} and f.source = ${source}`
  return rows.map(({ facts, accepted, ...row }) => ({ ...row, facts: JSON.parse(facts) as Json, accepted: JSON.parse(accepted) as string[] }))
}

/** Keeps what entries need of a source, in the place of what was kept before. */
export async function putEntryFacts(tx: AreaTx, { kind, source }: SourceName, rows: readonly EntryFactsRow[], at: Date): Promise<void> {
  if (rows.length === 0) return
  await sqlOf(tx)`
    insert into entry_facts (area_id, package, entry, kind, source, digest, facts, accepted, taken_at)
    select ${tx.area}, r.package, r.entry, ${kind}, ${source}, r.digest, r.facts, r.accepted, ${at}
    from jsonb_to_recordset(${saveableJson(rows)}::text::jsonb) as r (package text, entry text, digest text, facts jsonb, accepted jsonb)
    on conflict (area_id, package, entry, kind, source) do update set digest = excluded.digest, facts = excluded.facts, accepted = excluded.accepted, taken_at = excluded.taken_at`
}

// ---------------------------------------------------------------------------------------------------------------------
// The entries whose source has changed

export type FindingState = 'waiting' | 'asked' | 'stopped'
export interface EntryUsers {
  workflows: { id: string; title: string }[]
  agents: { id: string; title: string }[]
}

export interface FindingRow extends EntryName {
  kind: FindingKind
  /** Empty for `dates`. */
  source: string
  digest: string
  title: string
  owner: string
  state: FindingState
  seen: string
  changes: { effect: 'broken' | 'maybe'; code: string; place: string; text: string }[]
  usedBy: EntryUsers
  foundAt: Date
  until: Date | null
  toldAt: Date | null
}

export interface FindingFilter {
  only?: readonly EntryName[]
  kind?: FindingKind
  source?: string
  messageId?: string
  states?: readonly FindingState[]
  notTold?: boolean
  /** What waits for these owners comes first. */
  ownersFirst?: readonly string[]
  limit?: number
}

export interface Told { owner: string; messageId: string | null }

type RawFinding = Omit<FindingRow, 'changes' | 'usedBy'> & { changes: string; usedBy: string }

/** The newest first; those of the same moment by their package and their name. */
export async function listFindings(tx: AreaTx, filter: FindingFilter = {}): Promise<FindingRow[]> {
  const sql = sqlOf(tx)
  const only = filter.only ? names(filter.only) : null
  const states = filter.states ? JSON.stringify(filter.states) : null
  const first = JSON.stringify(filter.ownersFirst ?? [])
  const rows = await sql<RawFinding>`
    select package, entry, kind, source, digest, title, owner, state, seen, changes::text as changes, used_by::text as "usedBy", found_at as "foundAt", until, told_at as "toldAt"
    from entry_findings
    where area_id = ${tx.area} and (${filter.kind ?? null}::text is null or kind = ${filter.kind ?? null}) and (${filter.source ?? null}::text is null or source = ${filter.source ?? null})
      and (${filter.messageId ?? null}::text is null or message_id = ${filter.messageId ?? null})
      and (${states}::text is null or state = any(array(select jsonb_array_elements_text(${states ?? '[]'}::text::jsonb))))
      and (not ${filter.notTold ?? false} or told_at is null)
      and (${only}::text is null or (package, entry) in (select w.package, w.entry from jsonb_to_recordset(${only ?? '[]'}::text::jsonb) as w (package text, entry text)))
    order by owner <> all(array(select jsonb_array_elements_text(${first}::text::jsonb))), found_at desc, package, entry, kind, source limit ${filter.limit ?? null}`
  return rows.map(({ changes, usedBy, ...row }) => ({ ...row, changes: JSON.parse(changes) as FindingRow['changes'], usedBy: JSON.parse(usedBy) as EntryUsers }))
}

/** What the last look at the source of one finding saw. */
export async function getEvidence(tx: AreaTx, { package: name, entry, kind, source }: Pick<FindingRow, 'package' | 'entry' | 'kind' | 'source'>): Promise<Json> {
  const row = one(await sqlOf(tx)<{ evidence: string | null }>`select evidence::text as evidence from entry_findings where area_id = ${tx.area} and package = ${name} and entry = ${entry} and kind = ${kind} and source = ${source}`)
  return row?.evidence ? (JSON.parse(row.evidence) as Json) : null
}

/** Writes a finding in the place of the one before. `isNews`: its owner has not heard of it as it is now. */
export async function putFinding(tx: AreaTx, { isNews, evidence, ...row }: Omit<FindingRow, 'toldAt'> & { evidence: Json; isNews: boolean }): Promise<void> {
  await sqlOf(tx)`
    insert into entry_findings (area_id, package, entry, kind, source, digest, title, owner, state, seen, changes, evidence, used_by, found_at, until)
    values (${tx.area}, ${row.package}, ${row.entry}, ${row.kind}, ${row.source}, ${row.digest}, ${row.title}, ${row.owner}, ${row.state}, ${row.seen}, ${saveableJson(row.changes)}::text::jsonb,
      ${evidence === null ? null : saveableJson(evidence)}::text::jsonb, ${JSON.stringify(row.usedBy)}::text::jsonb, ${row.foundAt}, ${row.until})
    on conflict (area_id, package, entry, kind, source) do update set digest = excluded.digest, title = excluded.title, owner = excluded.owner, state = excluded.state, seen = excluded.seen, changes = excluded.changes,
      evidence = excluded.evidence, used_by = excluded.used_by, found_at = excluded.found_at, until = excluded.until,
      told_at = case when ${isNews} then null else entry_findings.told_at end, message_id = case when ${isNews} then null else entry_findings.message_id end`
}

/** The time in which the owner could say something is over. */
export async function stopFinding(tx: AreaTx, { package: name, entry, kind, source }: Pick<FindingRow, 'package' | 'entry' | 'kind' | 'source'>): Promise<void> {
  await sqlOf(tx)`update entry_findings set state = 'stopped', told_at = null, message_id = null where area_id = ${tx.area} and package = ${name} and entry = ${entry} and kind = ${kind} and source = ${source}`
}

export async function deleteFinding(tx: AreaTx, { package: name, entry, kind, source }: Pick<FindingRow, 'package' | 'entry' | 'kind' | 'source'>): Promise<boolean> {
  return (await sqlOf(tx)`delete from entry_findings where area_id = ${tx.area} and package = ${name} and entry = ${entry} and kind = ${kind} and source = ${source} returning entry`).length > 0
}

/** What the owners have been told and what still waits for them, by the email that said it. Without one there was nobody to tell. */
export async function listFindingsTold(tx: AreaTx): Promise<Told[]> {
  return all(await sqlOf(tx)<Told>`
    select distinct owner, message_id as "messageId" from entry_findings where area_id = ${tx.area} and state in ('asked', 'stopped') and told_at is not null order by owner, "messageId"`)
}

/** Nobody has heard of what these emails said. */
export async function untellFindings(tx: AreaTx, told: readonly Told[]): Promise<void> {
  if (told.length === 0) return
  await sqlOf(tx)`
    update entry_findings f set told_at = null, message_id = null
    from jsonb_to_recordset(${saveableJson(told)}::text::jsonb) as w (owner text, "messageId" text)
    where f.area_id = ${tx.area} and f.told_at is not null and f.owner = w.owner and f.message_id is not distinct from w."messageId"`
}

/** What the operators read of the business map and what is over: entries that are in use again, sources that answer again or that no entry rests on any more, owners who are here. */
export async function endMapTroubles(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`
    delete from troubles t where t.area_id = ${tx.area} and case t.code
      when 'map.stopped' then not exists (select 1 from entry_findings f where f.area_id = t.area_id and f.state = 'stopped' and f.kind = t.about ->> 'kind' and f.source = coalesce(t.about ->> 'source', f.source))
      when 'map.no_look' then not exists (select 1 from source_looks l where l.area_id = t.area_id and l.message_id is not null and l.kind = t.about ->> 'kind' and l.source = t.about ->> 'source')
      when 'map.unclear' then not exists (select 1 from source_looks l where l.area_id = t.area_id and l.unclear is not null and l.kind = t.about ->> 'kind' and l.source = t.about ->> 'source')
      when 'map.nobody' then not exists (select 1 from entry_findings f where f.area_id = t.area_id and f.state in ('asked', 'stopped') and f.told_at is not null and f.message_id is null and f.owner = t.about ->> 'owner')
        and not exists (select 1 from answers_not_right n where n.area_id = t.area_id and n.seen_at is null and n.owner = t.about ->> 'owner' group by n.package, n.entry having max(n.message_id) is null)
      else false end`
}

/** The email with this id says these findings. Null: nobody could be told. */
export async function tellFindings(tx: AreaTx, findings: ReadonlyArray<Pick<FindingRow, 'package' | 'entry' | 'kind' | 'source'>>, messageId: string | null, at: Date): Promise<void> {
  if (findings.length === 0) return
  const which = JSON.stringify(findings.map(({ package: name, entry, kind, source }) => ({ package: name, entry, kind, source })))
  await sqlOf(tx)`
    update entry_findings f set told_at = ${at}, message_id = ${messageId}
    from jsonb_to_recordset(${which}::text::jsonb) as w (package text, entry text, kind text, source text)
    where f.area_id = ${tx.area} and f.package = w.package and f.entry = w.entry and f.kind = w.kind and f.source = w.source`
}
