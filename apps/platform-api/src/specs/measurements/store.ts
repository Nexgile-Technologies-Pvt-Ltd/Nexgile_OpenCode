/**
 * IMP-8: the rows of what was measured (`measurement_imports`, `measurement_series`) and of the targets that rest on it
 * (`requirement_source_measurements`), migration `measurements`.
 *
 * - **The newest of a name** is the one whose last day is the latest, then the one that was imported last: a file about last
 *   year that somebody brings later does not become today's.
 * - A target keeps a copy of what it was set with (`seen`), so an import can be deleted without it. `markTargets` holds every
 *   target of the names that changed against the newest values, after an import and after one is deleted.
 * - Whoever writes here holds the project's lock first (`lockMeasurements`): a target that is set beside an import is held
 *   against it.
 */
import type { OrgTx } from '@nexgile/db'
import { MEASUREMENT_LIMITS as LIMITS, type MeasuredPlace, type RequirementSourceMeasurement } from '@nexgile/platform-client'
import { limitOfTarget } from '@nexgile/spec-model/measured-targets'
import { changeBetween, isBeyond, needsALook, type MeasuredSeries, type MeasuredShare } from '@nexgile/spec-model/measurements'
import { uuidArray } from '../work-items/rules.ts'

const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`

/** The target of a source: the measurement it was set with, and where its limit is. */
export interface MeasuredLimit {
  seen: MeasuredSeries
  limit: number
  share: MeasuredShare | null
}

export const lockMeasurements = (tx: OrgTx, projectId: string) => tx.named('specs.measurements.lock')`select pg_advisory_xact_lock(hashtextextended(${`measurements:${tx.orgId}:${projectId}`}, 0))`

export interface ImportRow {
  id: string
  importedAt: Date
  by: string | null
  rows: number
  names: number
  from: string
  to: string
  sources: string[]
}

export async function findImport(tx: OrgTx, projectId: string, digest: string): Promise<string | null> {
  const [row] = await tx.named('specs.measurements.find')<{ id: string }>`select id from measurement_imports where org_id = ${tx.orgId} and project_id = ${projectId} and digest = ${digest}`
  return row?.id ?? null
}

export async function countImports(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('specs.measurements.count')<{ n: number }>`select count(*)::int as n from measurement_imports where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.n
}

export async function readImports(tx: OrgTx, projectId: string, limit: number): Promise<ImportRow[]> {
  return tx.named('specs.measurements.imports')<ImportRow>`
    select i.id, i.imported_at as "importedAt", i.imported_by as by, i.row_count as rows, i.first_day::text as "from", i.last_day::text as "to",
      (select count(*)::int from measurement_series s where s.org_id = i.org_id and s.import_id = i.id) as names,
      array(select distinct x from measurement_series s, jsonb_array_elements_text(s.summary->'sources') x where s.org_id = i.org_id and s.import_id = i.id order by x limit 20) as sources
    from measurement_imports i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} order by i.imported_at desc, i.id desc limit ${limit}`
}

export async function insertImport(tx: OrgTx, projectId: string, input: { digest: string; rows: number; from: string; to: string; series: readonly MeasuredSeries[]; by: string; at: Date }): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.measurements.insert')`
    insert into measurement_imports (id, org_id, project_id, digest, row_count, first_day, last_day, imported_by, imported_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${input.digest}, ${input.rows}, ${input.from}::date, ${input.to}::date, ${input.by}, ${input.at})`
  const series = input.series.map((summary, place) => ({ id: Bun.randomUUIDv7(), place, name_key: summary.key, last_day: summary.to, summary }))
  await tx.named('specs.measurements.insert_series')`
    insert into measurement_series (id, org_id, project_id, import_id, place, name_key, summary, last_day, imported_at)
    select r.id, ${tx.orgId}, ${projectId}, ${id}, r.place, r.name_key, r.summary, r.last_day, ${input.at}
    from jsonb_to_recordset((${{ series }}::jsonb) -> 'series') as r (id uuid, place integer, name_key text, summary jsonb, last_day date)`
  return id
}

/** Deletes an import with what its names came to; the names, or null when the project has no such import. */
export async function deleteImport(tx: OrgTx, projectId: string, importId: string): Promise<string[] | null> {
  const names = await tx.named('specs.measurements.names')<{ key: string }>`select name_key as key from measurement_series where org_id = ${tx.orgId} and project_id = ${projectId} and import_id = ${importId}`
  const gone = await tx.named('specs.measurements.delete')<{ id: string }>`delete from measurement_imports where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${importId} returning id`
  return gone.length > 0 ? names.map((n) => n.key) : null
}

export interface NewestRow {
  importId: string
  importedAt: Date
  series: MeasuredSeries
  /** The one before it of the same name. */
  before: MeasuredSeries | null
}

/** The newest of each name, of these names or of all, the newest import first. */
export async function readNewest(tx: OrgTx, projectId: string, input: { keys?: readonly string[]; limit: number }): Promise<{ list: NewestRow[]; total: number }> {
  const rows = await tx.named('specs.measurements.newest')<NewestRow & { total: number }>`
    with ranked as (
      select s.import_id, s.imported_at, s.place, s.summary, lead(s.summary) over w as before, row_number() over w as n
      from measurement_series s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and (${!input.keys} or s.name_key = any(${textArray(input.keys ?? [])}::text[]))
      window w as (partition by s.name_key order by s.last_day desc, s.imported_at desc, s.id desc)
    )
    select import_id as "importId", imported_at as "importedAt", summary as series, before, (count(*) over ())::int as total from ranked where n = 1
    order by imported_at desc, import_id desc, place limit ${input.limit}`
  return { list: rows.map(({ total: _, ...r }) => r), total: rows[0]?.total ?? 0 }
}

// ── the sources of targets ──────────────────────────────────────────────────

/** What the row of a new source of the kind `measurement` stores beside its place. The project's lock is taken here. */
export async function insertSourceMeasurement(tx: OrgTx, sourceId: string, projectId: string, { seen, limit, share }: MeasuredLimit, now: Date): Promise<void> {
  await lockMeasurements(tx, projectId)
  await tx.named('specs.measurements.source_new')`
    insert into requirement_source_measurements (source_id, org_id, project_id, name_key, seen, limit_value, share)
    values (${sourceId}, ${tx.orgId}, ${projectId}, ${seen.key}, ${seen as unknown as Record<string, unknown>}::jsonb, ${limit}, ${share})`
  await markTargets(tx, projectId, [seen.key], now)
}

/** These sources count again after a while in which an import may have passed them by: the targets of their names are held against the newest values. */
export async function followTargetsAgain(tx: OrgTx, projectId: string, sourceIds: readonly string[], now: Date): Promise<void> {
  const names = await tx.named('specs.measurements.targets_again')<{ key: string }>`
    select distinct name_key as key from requirement_source_measurements where org_id = ${tx.orgId} and source_id = any(${uuidArray(sourceIds)}::uuid[])`
  if (names.length === 0) return
  await lockMeasurements(tx, projectId)
  await markTargets(tx, projectId, names.map((n) => n.key), now)
}

interface TargetRow extends MeasuredLimit {
  id: string
  key: string
  /** The words of its criterion, which follow the document. */
  text: string
  state: 'same' | 'changed'
  now: MeasuredSeries | null
}

/**
 * The limit of a target as its criterion says it now: whoever changes the sentence changes the target. One that is written in
 * words of its own does not say it to a program: it keeps the limit it was set with, and `reworded` says so.
 */
function limitNow({ text, seen, limit, share }: Pick<TargetRow, 'text' | 'seen' | 'limit' | 'share'>): Omit<MeasuredLimit, 'seen'> & { reworded?: true } {
  return limitOfTarget(text, seen) ?? { limit, share, reworded: true }
}

/**
 * Holds the targets of these names against the newest values: one that got worse, or is beyond its limit, needs a look; one
 * for which that is over (its import was deleted, a newer one is fine) does not any more. Answers how many need one that did
 * not before, or for other values.
 */
export async function markTargets(tx: OrgTx, projectId: string, keys: readonly string[], now: Date): Promise<number> {
  if (keys.length === 0) return 0
  const targets = await tx.named('specs.measurements.targets')<TargetRow>`
    select s.source_id as id, s.name_key as key, r.anchor_text as text, s.seen, s.limit_value as "limit", s.share, s.state, s.now_seen as now
    from requirement_source_measurements s join requirement_sources r on r.id = s.source_id and r.org_id = s.org_id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.name_key = any(${textArray(keys)}::text[]) and r.removed_at is null order by s.source_id for update of s`
  if (targets.length === 0) return 0
  const { list } = await readNewest(tx, projectId, { keys: [...new Set(targets.map((t) => t.key))], limit: LIMITS.names })
  const newest = new Map(list.map((n) => [n.series.key, n.series]))
  let marked = 0
  for (const t of targets) {
    const latest = newest.get(t.key)
    const { limit, share } = limitNow(t)
    // values from before those that the target was set with say nothing about it
    const found = latest && latest.to >= t.seen.to && needsALook(t.seen, latest, limit, share) ? latest : null
    if (!found) {
      if (t.state !== 'same') await tx.named('specs.measurements.unmark')`update requirement_source_measurements set state = 'same', now_seen = null, changed_at = null, told_at = null where org_id = ${tx.orgId} and source_id = ${t.id}`
      continue
    }
    if (t.now && Bun.deepEquals(t.now, found)) continue
    marked++
    await tx.named('specs.measurements.mark')`
      update requirement_source_measurements set state = 'changed', now_seen = ${found as unknown as Record<string, unknown>}::jsonb, changed_at = ${now}, told_at = null where org_id = ${tx.orgId} and source_id = ${t.id}`
  }
  return marked
}

/**
 * The measurements of these sources. With `shown` false (the kill switch, or a past version) no change is said. `isPast`: of a
 * version whose words may be others than those of now, so the limit is the one the target was set with.
 */
export async function measurementsOf(tx: OrgTx, sourceIds: readonly string[], shown: boolean, isPast = false): Promise<Map<string, RequirementSourceMeasurement>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.named('specs.measurements.of_sources')<TargetRow & { changedAt: Date | null }>`
    select s.source_id as id, r.anchor_text as text, s.seen, s.limit_value as "limit", s.share, s.state, s.now_seen as now, s.changed_at as "changedAt"
    from requirement_source_measurements s join requirement_sources r on r.id = s.source_id and r.org_id = s.org_id
    where s.org_id = ${tx.orgId} and s.source_id = any(${uuidArray([...sourceIds])}::uuid[])`
  return new Map(
    rows.map((r) => {
      const now = shown && r.state === 'changed' ? r.now : null
      const at = isPast ? { limit: r.limit, share: r.share } : limitNow(r)
      return [
        r.id,
        {
          seen: r.seen,
          ...at,
          state: now ? 'changed' : 'same',
          now,
          change: now && changeBetween(r.seen, now),
          beyond: now !== null && isBeyond(now, at.limit, at.share),
          changedAt: now ? r.changedAt!.toISOString() : null,
        },
      ]
    }),
  )
}

/** The lock of what was measured for a source, before the source itself, as whoever brings new values has it. Whether the source rests on any. */
export async function lockMeasurementsOf(tx: OrgTx, sourceId: string): Promise<boolean> {
  const [of] = await tx.named('specs.measurements.source')<{ projectId: string }>`select project_id as "projectId" from requirement_source_measurements where org_id = ${tx.orgId} and source_id = ${sourceId}`
  if (of) await lockMeasurements(tx, of.projectId)
  return of !== undefined
}

/**
 * "Still right": what was measured since takes the place of what the target was set with; its limit stays. `again`: it changed
 * since the person looked; `as_it_was`: there is nothing to say, or somebody said it already.
 */
export async function takeMeasurementOfNow(tx: OrgTx, sourceId: string, changedAt: Date): Promise<'taken' | 'again' | 'as_it_was'> {
  if (!(await lockMeasurementsOf(tx, sourceId))) return 'as_it_was'
  const [row] = await tx.named('specs.measurements.confirm')<{ state: 'same' | 'changed'; changedAt: Date | null }>`
    select state, changed_at as "changedAt" from requirement_source_measurements where org_id = ${tx.orgId} and source_id = ${sourceId} for update`
  if (!row || row.state === 'same') return 'as_it_was'
  if (row.changedAt!.getTime() !== changedAt.getTime()) return 'again'
  await tx.named('specs.measurements.settle')`
    update requirement_source_measurements set seen = now_seen, state = 'same', now_seen = null, changed_at = null, told_at = null where org_id = ${tx.orgId} and source_id = ${sourceId}`
  return 'taken'
}

/**
 * The criteria of one document that rest on these names, with their words: of each name the newest that counts, and those
 * that wait with a suggestion (`isProposed`).
 */
export async function targetsInDocument(tx: OrgTx, documentId: string, keys: readonly string[]): Promise<Array<{ key: string; anchor: string; text: string; isProposed: boolean }>> {
  if (keys.length === 0) return []
  return tx.named('specs.measurements.in_document')`
    select distinct on (s.name_key, r.activated_at is null) s.name_key as key, r.anchor, r.anchor_text as text, r.activated_at is null as "isProposed"
    from requirement_sources r join requirement_source_measurements s on s.source_id = r.id and s.org_id = r.org_id
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and s.name_key = any(${textArray(keys)}::text[]) and r.removed_at is null and r.anchor_gone_at is null
    order by s.name_key, r.activated_at is null, r.created_at desc, r.id desc`
}

/** The places of requirements that rest on these names, of live documents, by name. */
export async function placesOf(tx: OrgTx, projectId: string, newest: readonly MeasuredSeries[]): Promise<Map<string, MeasuredPlace[]>> {
  if (newest.length === 0) return new Map()
  const byKey = new Map(newest.map((s) => [s.key, s]))
  const rows = await tx.named('specs.measurements.places')<Omit<MeasuredPlace, 'beyond' | 'changed' | 'share'> & Pick<TargetRow, 'key' | 'text' | 'seen' | 'share' | 'state'>>`
    select s.name_key as key, r.document_id as "documentId", p.slug as "specSlug", p.title as "specTitle", r.anchor, r.activated_at is null as proposed, r.anchor_text as text, s.seen, s.limit_value as "limit", s.share, s.state
    from requirement_source_measurements s join requirement_sources r on r.id = s.source_id and r.org_id = s.org_id
      join spec_documents d on d.id = r.document_id and d.org_id = r.org_id left join specs p on p.id = d.spec_id and p.org_id = d.org_id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.name_key = any(${textArray([...byKey.keys()])}::text[])
      and r.removed_at is null and r.anchor_gone_at is null and d.deleted_at is null and (d.spec_id is null or p.deleted_at is null)
    order by s.name_key, r.created_at, r.id`
  const out = new Map<string, MeasuredPlace[]>()
  for (const { key, state, text, seen, ...r } of rows) {
    const list = out.get(key) ?? []
    const now = limitNow({ ...r, text, seen })
    if (list.length < LIMITS.places) list.push({ ...r, ...now, changed: state === 'changed', beyond: isBeyond(byKey.get(key)!, now.limit, now.share) })
    out.set(key, list)
  }
  return out
}
