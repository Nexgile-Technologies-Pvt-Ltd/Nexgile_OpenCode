/**
 * Retention of document versions (SPC-06 step 5): `specs.versions.prune`, hourly on the worker role.
 *
 * - Every version is kept for SPECS_VERSIONS_KEEP_ALL_DAYS (30).
 * - After that, of the unnamed `auto` versions of a document the last one of each hour (UTC) is kept until
 *   SPECS_VERSIONS_KEEP_HOURLY_DAYS (90), then the last one of each day. The day the 90-day line falls in keeps one for
 *   its part before the line, apart from the hour after it, even when the line falls in the day's first hour.
 * - Never pruned: a version with a name, a version of kind `named`, `approval`, `import`, `export` or `restore`, a
 *   version a `restore` version copied (`restored_from_version_id`), and the newest version of a document. SPC-07's
 *   approvals point to `approval` versions, so those are kept too.
 * - Never pruned either: a version a frozen release holds (SCP-4, `spec_release_documents`), whatever its kind, and a
 *   `baseline` version, which a freeze wrote. A held `auto` version is left out of the hours and days as if it was not
 *   there: it does not count as the last one of its hour, so the history keeps what it would keep without the release.
 *   Deleting the release makes both ordinary history again.
 * - Past SPECS_MAX_VERSIONS_PER_DOCUMENT (5000) the oldest prunable versions of the document go first, whatever their
 *   age (counted after the rules above).
 * - The CRDT `state` of unnamed `auto` versions older than 30 days is dropped (restore works from the Markdown), a
 *   held one's too: a release reads the Markdown.
 *
 * It crosses organisations, so it runs as the system task `retention.sweep` (SYSTEM_DB_USES.md): each batch of at most
 * 1,000 versions is selected and deleted by one statement in its own transaction, which checks again that the row is
 * still an unnamed `auto` version. The rules select the same rows whatever was deleted before, so a run stopped
 * halfway and run again deletes exactly what one whole run would. Each run writes one `specs.versions.pruned` audit
 * row and log line per organisation it changed, with counts and bytes (never text).
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { SpecsVersionsConfig } from '../../config.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Counter } from '../../observability/metrics.ts'

export const VERSIONS_PRUNE_JOB = 'specs.versions.prune'
export const VERSIONS_PRUNE_EVERY_SECONDS = 3600
export const VERSIONS_PRUNE_BATCH = 1000
const DAY_MS = 86_400_000

export const DEFAULT_VERSION_RETENTION: SpecsVersionsConfig = { keepAllDays: 30, keepHourlyDays: 90, maxPerDocument: 5000 }

export interface OrgPruned {
  deleted: number
  /** Markdown and CRDT bytes of the deleted versions. */
  bytesFreed: number
  statesDropped: number
}

export interface PruneResult {
  deleted: number
  statesDropped: number
  orgs: Map<string, OrgPruned>
}

export interface PruneOptions {
  config?: SpecsVersionsConfig
  batch?: number
  /** Called after each batch of deletions with its size (tests stop a run here). */
  afterBatch?: (deleted: number) => void | Promise<void>
}

/** Deletes and trims what the rules select on `now`; see the file comment. */
export async function pruneVersions(db: Db, now: Date, options: PruneOptions = {}): Promise<PruneResult> {
  const cfg = options.config ?? DEFAULT_VERSION_RETENTION
  const keepAll = new Date(now.getTime() - cfg.keepAllDays * DAY_MS)
  const keepHourly = new Date(now.getTime() - Math.max(cfg.keepHourlyDays, cfg.keepAllDays) * DAY_MS)
  const batch = options.batch ?? VERSIONS_PRUNE_BATCH
  const out: PruneResult = { deleted: 0, statesDropped: 0, orgs: new Map() }
  const org = (id: string) => {
    let o = out.orgs.get(id)
    if (!o) out.orgs.set(id, (o = { deleted: 0, bytesFreed: 0, statesDropped: 0 }))
    return o
  }
  for (;;) {
    const rows = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.versions.prune.delete')<{ orgId: string; bytes: number }>`
        with cand as (
          select v.id, v.document_id, v.created_at, v.created_at < ${keepHourly} as daily,
                 case when v.created_at < ${keepHourly} then date_trunc('day', v.created_at, 'UTC') else date_trunc('hour', v.created_at, 'UTC') end as bucket
          from spec_document_versions v
          where v.kind = 'auto' and v.name is null and v.created_at < ${keepAll}
            and not exists (select 1 from spec_release_documents h where h.version_id = v.id)
        ),
        time_doomed as (
          select r.id, r.document_id, r.created_at from (
            select c.id, c.document_id, c.created_at, row_number() over (partition by c.document_id, c.daily, c.bucket order by c.created_at desc, c.id desc) as rn from cand c
          ) r
          where r.rn > 1 and not exists (select 1 from spec_document_versions x where x.restored_from_version_id = r.id)
        ),
        over_cap as (
          select document_id, count(*) - ${cfg.maxPerDocument} as excess from spec_document_versions group by document_id having count(*) > ${cfg.maxPerDocument}
        ),
        cap_doomed as (
          select k.id, k.created_at from (
            select v.id, v.created_at, row_number() over (partition by v.document_id order by v.created_at, v.id) as n,
                   o.excess - (select count(*) from time_doomed t where t.document_id = v.document_id) as excess
            from spec_document_versions v join over_cap o on o.document_id = v.document_id
            where v.kind = 'auto' and v.name is null
              and not exists (select 1 from time_doomed t where t.id = v.id)
              and not exists (select 1 from spec_document_versions x where x.restored_from_version_id = v.id)
              and not exists (select 1 from spec_release_documents h where h.version_id = v.id)
              and exists (select 1 from spec_document_versions n where n.document_id = v.document_id and (n.created_at, n.id) > (v.created_at, v.id))
          ) k
          where k.n <= k.excess
        ),
        doomed as (
          select id, created_at from time_doomed union all select id, created_at from cap_doomed
          order by created_at, id limit ${batch}
        )
        delete from spec_document_versions v using doomed
        where v.id = doomed.id and v.kind = 'auto' and v.name is null
          and not exists (select 1 from spec_release_documents h where h.version_id = v.id)
        returning v.org_id::text as "orgId", (octet_length(v.markdown) + coalesce(octet_length(v.state), 0))::int as bytes`,
      { name: 'specs.versions.prune.delete' },
    )
    for (const r of rows) {
      const o = org(r.orgId)
      o.deleted++
      o.bytesFreed += Number(r.bytes)
    }
    out.deleted += rows.length
    await options.afterBatch?.(rows.length)
    if (rows.length < batch) break
  }
  for (;;) {
    const rows = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.versions.prune.states')<{ orgId: string; bytes: number }>`
        with due as (
          select id from spec_document_versions where kind = 'auto' and name is null and state is not null and created_at < ${keepAll}
          order by created_at, id limit ${batch}
        ), old as (
          select v.id, octet_length(v.state) as bytes from spec_document_versions v join due on due.id = v.id
        )
        update spec_document_versions v set state = null from old
        where v.id = old.id and v.kind = 'auto' and v.name is null and v.state is not null
        returning v.org_id::text as "orgId", old.bytes::int as bytes`,
      { name: 'specs.versions.prune.states' },
    )
    for (const r of rows) {
      const o = org(r.orgId)
      o.statesDropped++
      o.bytesFreed += Number(r.bytes)
    }
    out.statesDropped += rows.length
    if (rows.length < batch) break
  }
  return out
}

/** What the rules read of a version (`prunableVersions`). */
export interface VersionFacts {
  id: string
  documentId: string
  kind: string
  named: boolean
  createdAt: Date
  restoredFromVersionId: string | null
  /** A frozen release holds it (SCP-4). */
  held?: boolean
}

const newerFirst = (a: VersionFacts, b: VersionFacts) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

/**
 * The rules of the file comment over versions in memory: the ids one whole run deletes. The reference of the SQL in
 * `pruneVersions`: the unit tests check its properties, the integration test that the database deletes exactly these.
 */
export function prunableVersions(versions: readonly VersionFacts[], now: Date, cfg: SpecsVersionsConfig = DEFAULT_VERSION_RETENTION): Set<string> {
  const keepAll = now.getTime() - cfg.keepAllDays * DAY_MS
  const keepHourly = now.getTime() - Math.max(cfg.keepHourlyDays, cfg.keepAllDays) * DAY_MS
  const copied = new Set(versions.map((v) => v.restoredFromVersionId).filter((id): id is string => id !== null))
  const byDocument = new Map<string, VersionFacts[]>()
  for (const v of versions) byDocument.set(v.documentId, [...(byDocument.get(v.documentId) ?? []), v])
  const out = new Set<string>()
  for (const all of byDocument.values()) {
    const unnamedAuto = (v: VersionFacts) => v.kind === 'auto' && !v.named
    const buckets = new Map<string, VersionFacts[]>()
    for (const v of all) {
      const t = v.createdAt.getTime()
      if (!unnamedAuto(v) || v.held || t >= keepAll) continue
      const key = t < keepHourly ? `d${Math.floor(t / DAY_MS)}` : `h${Math.floor(t / 3_600_000)}`
      buckets.set(key, [...(buckets.get(key) ?? []), v])
    }
    const doomed = new Set<string>()
    for (const bucket of buckets.values()) for (const v of [...bucket].sort(newerFirst).slice(1)) if (!copied.has(v.id)) doomed.add(v.id)
    const excess = all.length - cfg.maxPerDocument - doomed.size
    if (excess > 0) {
      const newest = [...all].sort(newerFirst)[0]
      const prunable = all.filter((v) => unnamedAuto(v) && !v.held && !doomed.has(v.id) && !copied.has(v.id) && v !== newest).sort((a, b) => -newerFirst(a, b))
      for (const v of prunable.slice(0, excess)) doomed.add(v.id)
    }
    for (const id of doomed) out.add(id)
  }
  return out
}

/** What the versions of these organisations hold now: count and bytes (Markdown and CRDT state), for the run's log lines. */
export async function versionStorage(db: Db, orgIds: readonly string[]): Promise<Map<string, { versions: number; bytes: number }>> {
  if (orgIds.length === 0) return new Map()
  const rows = await db.system(
    'retention.sweep',
    (tx) => tx.named('specs.versions.prune.storage')<{ orgId: string; versions: number; bytes: string }>`
      select org_id::text as "orgId", count(*)::int as versions, sum(octet_length(markdown) + coalesce(octet_length(state), 0))::text as bytes
      from spec_document_versions where org_id = any(${`{${orgIds.join(',')}}`}::uuid[]) group by org_id`,
    { name: 'specs.versions.prune.storage' },
  )
  return new Map(rows.map((r) => [r.orgId, { versions: r.versions, bytes: Number(r.bytes) }]))
}

export interface VersionJobDeps {
  config: SpecsVersionsConfig
  auditSink: AuditSink
  metrics?: { pruned: Pick<Counter, 'inc'> }
  /** `pruneVersions` (tests pass one that fails). */
  prune?: typeof pruneVersions
}

export function registerVersionJobs(registry: JobRegistry, deps: VersionJobDeps): void {
  if (registry.has(VERSIONS_PRUNE_JOB)) return
  registry.register(VERSIONS_PRUNE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: VERSIONS_PRUNE_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const out = await (deps.prune ?? pruneVersions)(ctx.db, ctx.now(), { config: deps.config })
      if (out.deleted > 0) deps.metrics?.pruned.inc(undefined, out.deleted)
      const storage = await versionStorage(ctx.db, [...out.orgs.keys()])
      for (const [orgId, o] of out.orgs) {
        const held = storage.get(orgId) ?? { versions: 0, bytes: 0 }
        await deps.auditSink.record({
          action: 'specs.versions.pruned',
          orgId,
          actor: { type: 'system', id: null },
          target: { type: 'organization', id: orgId },
          outcome: 'success',
          details: { deleted: o.deleted, states_dropped: o.statesDropped, bytes_freed: o.bytesFreed, versions: held.versions, version_bytes: held.bytes },
        })
        ctx.log.info('Document versions pruned', {
          event: 'specs.versions.pruned',
          org_id: orgId,
          deleted: o.deleted,
          states_dropped: o.statesDropped,
          bytes_freed: o.bytesFreed,
          versions: held.versions,
          version_bytes: held.bytes,
        })
      }
      ctx.log.info('Version retention done', { event: 'specs.versions.prune', deleted: out.deleted, states_dropped: out.statesDropped, orgs: out.orgs.size })
    },
  })
}
