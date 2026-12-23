/**
 * What the tests of the sync (SRC-5) share: two organisations with a project, a connected source as a row, and the queue's
 * jobs run one by one with the document system of memory-connector.ts. The names are live bindings: `openSyncWorld` sets
 * them in a file's `beforeAll`.
 */
import { expect } from 'bun:test'
import type { Db } from '@nexgile/db'
import type { KnowledgeReadersRule } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { ConnectorRegistry } from '../connectors/connector.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { SYNC_COPY_JOB, SYNC_INGEST_JOB, SYNC_LIST_JOB } from '../queue.ts'
import type { SourceFilters } from '../sync-rules.ts'
import { createSyncHandlers, startSync, type StartOptions, type StepOutcome, type SyncDeps, type SyncOptions } from '../sync.ts'
import { MemoryConnector, type Original } from './memory-connector.ts'

export let w: OrgsWorld
export let A = ''
export let B = ''
export let project = ''
export const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
export const log = createCapturingLogger()
let n = 0

/** Opens the world: two organisations, a private project of the first with its people, and no sources. */
export async function openSyncWorld(slug: string): Promise<void> {
  w = await orgsWorld()
  const c: TwoOrgContext = await twoOrgs(w, slug)
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const a = await createProject(tx, sctx, owner, { name: 'Sync', key: 'SYN', description: 'SRC-5', visibility: 'private' })
      await putMember(tx, sctx, owner, a.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, a.id, P.viewer.userId, 'viewer')
      return a.id
    },
    { userId: P.owner.userId },
  )
}

/** Before each test: no sources, and no files whose names a new one could meet. */
export async function clearSources(): Promise<void> {
  await w.t.admin`update knowledge_files set status = 'deleted', name = 'deleted:' || id, folder_id = null where org_id in (${A}, ${B}) and status <> 'deleted'`
  await w.t.admin`delete from knowledge_sources where org_id in (${A}, ${B})`
  await w.t.admin`delete from published_pages where org_id in (${A}, ${B})`
}

export const now = () => new Date(w.clock.now)

/** A connected source as SRC-2 and SRC-3 will make one: a row whose kind is a connector's. SRC-6: everyone of its place reads it, unless a test says otherwise. */
export async function connected(opts: { readersRule?: KnowledgeReadersRule; orgId?: string; projectId?: string | null; kind?: string; name?: string; topFolder?: string; filters?: SourceFilters; settings?: object; connectionId?: string } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const orgId = opts.orgId ?? A
  await w.t.admin`
    insert into knowledge_sources (id, org_id, project_id, kind, name, top_folder, filters, settings, connection_id, readers_rule)
    values (${id}, ${orgId}, ${opts.projectId === undefined && orgId === A ? project : (opts.projectId ?? null)}, ${opts.kind ?? 'memory'}, ${opts.name ?? `Library ${++n}`},
      ${opts.topFolder ?? null}, ${opts.filters ?? null}::jsonb, ${opts.settings ?? null}::jsonb, ${opts.connectionId ?? null}, ${opts.readersRule ?? 'everyone'})`
  return id
}

/** The connection of a source, with a made-up credential that nothing opens. */
export async function connection(config: object = { tenant: 'fabrikam.example.test' }, orgId = A): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted) values (${id}, ${orgId}, 'memory', ${`Connection ${++n}`}, ${config}::jsonb, ''::bytea)`
  return id
}

export const depsWith = (connectors: MemoryConnector[], over: Partial<SyncDeps> = {}): SyncDeps => {
  const registry = new ConnectorRegistry()
  for (const m of connectors) registry.register(m)
  return { connectors: registry, objects: w.deps.objects, keys: w.deps.keys, config: { ...DEFAULT_KNOWLEDGE_CONFIG }, enabled: () => true, audit: w.deps.auditSink, ...over }
}

export type Job = { id: string; org_id: string; kind: string; payload: { runId: string; step: number }; run_at: Date; attempts: number }

/** The oldest queued step of the source's run, or null. A step that stopped just after its commit is queued once more beside the next one. */
export async function nextJob(sourceId: string): Promise<Job | null> {
  const rows = (await w.t.admin`
    select j.id, j.org_id, j.kind, j.payload, j.run_at, j.attempts from jobs j join knowledge_sync_runs r on r.id = (j.payload->>'runId')::uuid
    where j.kind in (${SYNC_LIST_JOB}, ${SYNC_COPY_JOB}) and j.status = 'queued' and r.source_id = ${sourceId} order by j.created_at`) as Job[]
  expect(rows.length).toBeLessThanOrEqual(2)
  return rows[0] ?? null
}

export interface RunOptions {
  deps: SyncDeps
  options?: SyncOptions
  db?: Db
  signal?: AbortSignal
  attempt?: number
  maxAttempts?: number
}

/** Runs one job as PLT-02's worker does: `done` when the handler returns, one more attempt when it throws. */
export async function runJob(job: Job, o: RunOptions): Promise<StepOutcome | Error> {
  const handlers = createSyncHandlers(o.deps, o.options)
  const attempt = o.attempt ?? job.attempts + 1
  const ctx = { orgId: job.org_id, db: o.db ?? w.t.db, log: log.logger, signal: o.signal ?? new AbortController().signal, now, jobId: job.id, attempt, maxAttempts: o.maxAttempts ?? 8 }
  try {
    const out = await (job.kind === SYNC_LIST_JOB ? handlers.list : handlers.copy)(job.payload, ctx)
    await w.t.admin`update jobs set status = 'done', attempts = ${attempt} where id = ${job.id}`
    return out
  } catch (err) {
    await w.t.admin`update jobs set attempts = ${attempt} where id = ${job.id}`
    return err as Error
  }
}

/** Runs the source's jobs until its run ended; the outcomes in order. */
export async function drain(sourceId: string, o: RunOptions, max = 200): Promise<Array<StepOutcome | Error>> {
  const out: Array<StepOutcome | Error> = []
  for (let i = 0; i < max; i++) {
    const job = await nextJob(sourceId)
    if (!job) return out
    if (job.run_at.getTime() > w.clock.now) w.clock.now = job.run_at.getTime()
    out.push(await runJob(job, o))
  }
  throw new Error('the run did not end')
}

export const start = (sourceId: string, opts: Pick<StartOptions, 'full' | 'count'> = {}, orgId = A) => w.t.db.withOrg(orgId, (tx) => startSync(tx, sourceId, { now: now(), ...opts }))

/** Starts a run and runs it to its end. */
export async function sync(sourceId: string, o: RunOptions, opts: Pick<StartOptions, 'full' | 'count'> = {}, orgId = A) {
  expect(await start(sourceId, opts, orgId)).not.toBeNull()
  const outcomes = await drain(sourceId, o)
  return { outcomes, run: await lastRun(sourceId) }
}

export async function lastRun(sourceId: string) {
  const [r] = (await w.t.admin`
    select kind, state, error_code, listed, added, changed, updated, unchanged, withdrawn, left_out, failed, bytes::int as bytes, page_marker is null as ended from knowledge_sync_runs
    where source_id = ${sourceId} order by started_at desc, id desc limit 1`) as Array<Record<string, unknown>>
  return r!
}

export interface FileRow {
  id: string
  external_id: string
  name: string
  status: string
  version: number
  versions: number
  source_state: string
  source_url: string | null
  source_version: string | null
  folder: string | null
  created_by: string | null
}

export const files = async (sourceId: string) =>
  (await w.t.admin`
    select f.id, f.external_id, f.name, f.status, f.current_version as version, f.source_state, f.source_url, f.created_by, v.source_version,
      (select count(*)::int from knowledge_versions x where x.file_id = f.id) as versions,
      (select d.name from knowledge_folders d where d.id = f.folder_id) as folder
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version
    where f.source_id = ${sourceId} and f.status <> 'deleted' order by f.external_id`) as FileRow[]

export const items = async (sourceId: string) => (await w.t.admin`select external_id, state, error_code, attempts, again from knowledge_sync_items where source_id = ${sourceId} order by external_id`) as Array<{ external_id: string; state: string; error_code: string | null; attempts: number; again: boolean }>

/** The conversions wait in the queue in these tests: this makes room for more, as if they had run. */
export const converted = (sourceId: string) => w.t.admin`update knowledge_files set status = 'ready' where source_id = ${sourceId} and status = 'processing'`

export const conversions = async (sourceId: string) =>
  Number(((await w.t.admin`select count(*)::int as n from jobs j join knowledge_files f on f.id = (j.payload->>'fileId')::uuid where j.kind = ${SYNC_INGEST_JOB} and f.source_id = ${sourceId}`) as Array<{ n: number }>)[0]!.n)

export const originals = (count: number, over: (i: number) => Partial<Original> = () => ({})): Original[] =>
  Array.from({ length: count }, (_, i) => ({ id: `doc-${String(i).padStart(4, '0')}`, name: `Chapter ${i}.md`, text: `# Chapter ${i}\n\nWhat chapter ${i} says.`, ...over(i) }))

/** What a run may write anywhere but in its own rows, as one value. */
export const everything = async (sourceId: string) =>
  JSON.stringify(
    await w.t.admin`
      select (select md5(coalesce(string_agg(f::text, ',' order by f.id), '')) from knowledge_files f where source_id = ${sourceId}) as files,
        (select count(*)::int from knowledge_versions v join knowledge_files f on f.id = v.file_id where f.source_id = ${sourceId}) as versions,
        (select count(*)::int from objects where org_id = ${A}) as objects, (select count(*)::int from audit_events where org_id = ${A}) as audit,
        (select count(*)::int from spec_activity where org_id = ${A}) as activity`,
  )

/** Copying never waits for conversions. */
export const MANY = { convertingMax: 10_000 } satisfies SyncOptions

/** A database and a store whose work stops for good at the `at`th transaction, before it or just after it committed. */
export function stopsAt(at: number, when: 'before' | 'after') {
  let count = 0
  let dead = false
  const step = async <T>(work: () => Promise<T>): Promise<T> => {
    if (dead) throw new Error('this worker is gone')
    const mine = ++count
    if (mine === at && when === 'before') {
      dead = true
      throw new Error('this worker stopped')
    }
    const out = await work()
    if (mine === at) {
      dead = true
      throw new Error('this worker stopped')
    }
    if (dead) throw new Error('this worker is gone')
    return out
  }
  const db = new Proxy(w.t.db, {
    get(target, key, self) {
      if (key === 'withOrg') return (...args: Parameters<Db['withOrg']>) => step(() => target.withOrg(...args))
      return Reflect.get(target, key, self)
    },
  }) as Db
  const objects: SyncDeps['objects'] = {
    beginServerUpload: (i) => w.deps.objects.beginServerUpload(i),
    putServerPart: (...a) => w.deps.objects.putServerPart(...a),
    abortServerUpload: (r) => w.deps.objects.abortServerUpload(r),
    finishServerUpload: (...a) => step(() => w.deps.objects.finishServerUpload(...a)),
  }
  return { db, objects, stopped: () => dead }
}
