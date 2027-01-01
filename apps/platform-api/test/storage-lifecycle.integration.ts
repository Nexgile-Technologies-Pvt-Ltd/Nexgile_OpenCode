/**
 * The lifecycle of stored objects against PostgreSQL (PLT-17 M3), with in-memory stores and a fake clock:
 * storage.sweep (pending uploads after an hour, exports after their expiry, a verification that never finished,
 * rows left `deleting` by a crash, a store or replica that refuses), storage.usage (drift corrected, gauges, sinks),
 * the deletion hooks of OPS-07 (an organisation with versions here and in the replica, run twice; 2,500 objects on the
 * fs driver stopped after the first batch and run again; a workspace; a person) and a scanner on storage.verify.
 * The same against the local S3-compatible server is in test/object-storage.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJobQueue } from '@nexgile/db'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { OBJECT_CLASSES, type ObjectClass, type ObjectClassRegistry, type ObjectClassSpec } from '../src/modules/storage/classes.ts'
import { createDeletionHooks } from '../src/modules/storage/deletion.ts'
import { orgPrefix } from '../src/modules/storage/keys.ts'
import { registerStorageJobs } from '../src/modules/storage/jobs.ts'
import { recountUsage, registerStorageUsageSink, sweepStorage, SWEEP_JOB, USAGE_JOB, type StorageUsageReport } from '../src/modules/storage/lifecycle.ts'
import { createFsStore, createMemoryStore } from '../src/modules/storage/local-stores.ts'
import { createStorageMetrics } from '../src/modules/storage/metrics.ts'
import { ObjectStoreUnavailableError, type ObjectStore } from '../src/modules/storage/object-store.ts'
import { createObjectsService, type ObjectScanner, type ObjectsService } from '../src/modules/storage/objects-service.ts'
import { answeredOrWaiting } from './helpers/at-once.ts'
import { createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

const MiB = 1024 * 1024
const HOUR = 3_600_000
const DAY = 24 * HOUR
const text = (s: string) => new TextEncoder().encode(s)
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

const counted: ObjectClassSpec = { ...OBJECT_CLASSES.dev_demo, maxBytes: 4 * MiB, countsTowardQuota: true, developmentOnly: false }
const CLASSES: ObjectClassRegistry = { ...OBJECT_CLASSES, test_counted: counted }

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

interface Setup {
  owner: Person
  org: OrgRef
  store: ObjectStore
  replica: ObjectStore
  svc: ObjectsService
  log: ReturnType<typeof createCapturingLogger>
  lifecycle: Parameters<typeof sweepStorage>[0]
}

let n = 0
async function setup(o: { store?: ObjectStore; replica?: ObjectStore; scanner?: ObjectScanner } = {}): Promise<Setup> {
  const owner = await w.signIn(uniqueEmail('life-owner'))
  const org = await createOrg(w, owner, 'Lifecycle', `life-${++n}-${Date.now().toString(36)}`)
  const store = o.store ?? createMemoryStore({ baseUrl: 'http://localhost:8080', now: () => w.clock.now })
  const replica = o.replica ?? createMemoryStore({ baseUrl: 'http://localhost:8080' })
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const svc = createObjectsService({ db: w.t.db, store, env: 'test', queue: createJobQueue(w.t.db), classes: CLASSES, auditSink: w.deps.auditSink, now: () => w.clock.now, ...(o.scanner ? { scanner: o.scanner } : {}) })
  return { owner, org, store, replica, svc, log, lifecycle: { db: w.t.db, store, replica, classes: CLASSES, auditSink: w.deps.auditSink, log: log.logger } }
}

/** An upload of `who` in `orgId`, PUT through the store's own signed-URL handler (as a browser does). */
async function upload(s: Setup, o: { class?: string; body?: Uint8Array; complete?: boolean; verify?: boolean } = {}) {
  const body = o.body ?? text('hello')
  const r = await w.t.db.withOrg(s.org.id, (tx) =>
    s.svc.createUpload(tx, { orgId: s.org.id, class: o.class ?? 'test_counted', fileName: 'f.txt', contentType: 'text/plain', sizeBytes: body.length, sha256: sha(body), createdBy: s.owner.userId }),
  )
  const handle = (s.store as unknown as { handleSigned(r: Request): Promise<Response> }).handleSigned.bind(s.store)
  expect((await handle(new Request(r.upload.url, { method: 'PUT', headers: r.upload.headers, body }))).status).toBe(200)
  if (o.complete !== false) await w.t.db.withOrg(s.org.id, (tx) => s.svc.complete(tx, r.object.id, s.owner.userId))
  if (o.verify) expect(await s.svc.verify(s.org.id, r.object.id)).toEqual({ state: 'ready' })
  return r.object
}

const rowOf = async (id: string) => (await w.t.admin`select state, reject_reason, verifying_since from objects where id = ${id}`)[0] as Record<string, unknown> | undefined
const usageOf = async (orgId: string) => Number((await w.t.admin`select bytes from storage_usage where org_id = ${orgId}`)[0]?.bytes ?? 0)
const at = (ms: number) => new Date(w.clock.now + ms)

describe('storage.sweep', () => {
  test('a pending upload never completed is gone an hour later, from the table and the store; its bytes are freed', async () => {
    const s = await setup()
    const o = await upload(s, { complete: false })
    expect(await usageOf(s.org.id)).toBe(5)
    expect((await sweepStorage(s.lifecycle, { now: at(HOUR - 1000) })).deleted).toBe(0)
    expect((await rowOf(o.id))?.state).toBe('pending')
    const r = await sweepStorage(s.lifecycle, { now: at(HOUR + 1000) })
    expect(r).toMatchObject({ expired: 1, deleted: 1, versionsDeleted: 1, failed: 0 })
    expect(await rowOf(o.id)).toBeUndefined()
    expect(await s.store.head('objects', o.key)).toBeNull()
    expect(await usageOf(s.org.id)).toBe(0)
  })

  test('an export is gone after its expiry (7 days), not before', async () => {
    const s = await setup()
    const e = await s.svc.putFromServer({ orgId: s.org.id, class: 'export', fileName: 'x.zip', contentType: 'application/zip', body: text('PK zip'), createdBy: s.owner.userId })
    expect((await sweepStorage(s.lifecycle, { now: at(7 * DAY - 60_000) })).expired).toBe(0)
    expect(await s.store.head('exports', e.key)).not.toBeNull()
    expect(await sweepStorage(s.lifecycle, { now: at(7 * DAY + 60_000) })).toMatchObject({ expired: 1, deleted: 1, replicaVersionsDeleted: 0 })
    expect(await rowOf(e.id)).toBeUndefined()
    expect(await s.store.head('exports', e.key)).toBeNull()
  })

  test('a verification still open after 2 hours is rejected with verify_timeout, its bytes freed and the object deleted', async () => {
    const s = await setup()
    const o = await upload(s)
    expect((await rowOf(o.id))?.verifying_since).toBeInstanceOf(Date)
    expect(await usageOf(s.org.id)).toBe(5)
    expect((await sweepStorage(s.lifecycle, { now: at(2 * HOUR - 60_000) })).verifyTimedOut).toBe(0)
    const r = await sweepStorage(s.lifecycle, { now: at(2 * HOUR + 60_000) })
    expect(r).toMatchObject({ verifyTimedOut: 1, deleted: 1 })
    expect(await usageOf(s.org.id)).toBe(0)
    expect(await rowOf(o.id)).toBeUndefined()
    expect(await s.store.head('objects', o.key)).toBeNull()
    const audit = await w.t.admin`select details, actor_id from audit_events where target_id = ${o.id} and action = 'object.rejected'`
    expect(audit).toEqual([{ details: { class: 'test_counted', reason: 'verify_timeout' }, actor_id: SWEEP_JOB }])
  })

  test('whoever deletes what an upload belongs to, at the moment when the upload is given up, goes first (#2487)', async () => {
    const owned = 71_062_487
    // what belongs to it is noted once the object is held, as by the files of feedback and of test data
    const onRejected: ObjectClassSpec['onRejected'] = async (tx) => void (await tx.sql`select pg_advisory_xact_lock(${owned})`)
    for (const isComplete of [false, true]) {
      const s = await setup()
      const o = await upload(s, { complete: isComplete })
      const lifecycle = { ...s.lifecycle, classes: { ...CLASSES, test_counted: { ...counted, onRejected } } }
      let swept: ReturnType<typeof sweepStorage>
      await w.t.admin.begin(async (tx) => {
        await tx`set local lock_timeout = '900ms'`
        await tx`select pg_advisory_xact_lock(${owned})`
        swept = sweepStorage(lifecycle, { now: at(2 * HOUR + 60_000) })
        expect(await answeredOrWaiting(w, swept)).toBe('waiting')
        await tx`select 1 from objects where id = ${o.id} for update`
      })
      expect(await swept!).toMatchObject(isComplete ? { verifyTimedOut: 1, deleted: 1 } : { expired: 1, deleted: 1 })
      expect(await rowOf(o.id)).toBeUndefined()
    }
  })

  test('a row left deleting by a crash is finished; the replica loses its copy too; ready objects without expiry stay', async () => {
    const s = await setup()
    const keep = await upload(s, { verify: true })
    const gone = await upload(s, { verify: true })
    await s.replica.put('objects', gone.key, text('hello'), { contentType: 'text/plain' })
    // A crash after the row became deleting and before its object went.
    await w.t.admin`update objects set state = 'deleting' where id = ${gone.id}`
    const r = await sweepStorage(s.lifecycle, { now: at(0) })
    expect(r).toMatchObject({ deleted: 1, versionsDeleted: 1, replicaVersionsDeleted: 1, failed: 0 })
    expect(await rowOf(gone.id)).toBeUndefined()
    expect(await s.replica.head('objects', gone.key)).toBeNull()
    expect((await rowOf(keep.id))?.state).toBe('ready')
  })

  test('a store or a replica that refuses leaves the row for the next run, which finishes it', async () => {
    let refuse = true
    const memory = createMemoryStore({ baseUrl: 'http://localhost:8080', now: () => w.clock.now })
    const replica: ObjectStore = {
      ...createMemoryStore({ baseUrl: 'http://localhost:8080' }),
      deleteKeys: async () => (refuse ? Promise.reject(new ObjectStoreUnavailableError('delete', 'objects', 'AccessDenied')) : { deletedVersions: 0 }),
    }
    const s = await setup({ store: memory, replica })
    const o = await upload(s, { verify: true })
    await w.t.admin`update objects set state = 'deleting' where id = ${o.id}`
    expect(await sweepStorage(s.lifecycle, { now: at(0) })).toMatchObject({ deleted: 0, failed: 1 })
    expect((await rowOf(o.id))?.state).toBe('deleting')
    refuse = false
    expect(await sweepStorage(s.lifecycle, { now: at(0) })).toMatchObject({ deleted: 1, failed: 0 })
    expect(await rowOf(o.id)).toBeUndefined()
  })

  test('runs as the hourly storage.sweep job and logs one storage_sweep line with its counts', async () => {
    const s = await setup()
    await upload(s, { complete: false })
    const registry = new JobRegistry()
    registerStorageJobs(registry, s.svc, { store: s.store, replica: s.replica, classes: CLASSES })
    const sweep = registry.get(SWEEP_JOB)!
    expect(sweep.schedule).toEqual({ everySeconds: 3600 })
    expect(registry.get(USAGE_JOB)!.schedule).toEqual({ everySeconds: 86_400 })
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    await sweep.handler({}, { db: w.t.db, log: log.logger, now: () => at(HOUR + 1000), orgId: null, kind: SWEEP_JOB } as unknown as JobContext)
    const line = log.entries().find((e) => e.event === 'storage_sweep')
    expect(line).toMatchObject({ level: 'info' })
    expect(Number(line?.expired)).toBeGreaterThanOrEqual(1)
  })
})

describe('storage.usage', () => {
  test('recounts every organisation: a drifted counter is corrected and logged; gauges and sinks get the figures', async () => {
    const s = await setup()
    await upload(s, { verify: true, body: text('ready bytes') })
    await upload(s, { complete: false, body: text('pending') })
    await upload(s, { class: 'dev_demo', verify: true, body: text('demo, not counted') })
    await w.t.admin`update storage_usage set bytes = 999999 where org_id = ${s.org.id}`
    const reports: StorageUsageReport[] = []
    const unregister = registerStorageUsageSink('test', async (r) => void reports.push(r))
    const registry = new MetricsRegistry()
    const metrics = createStorageMetrics(registry)
    try {
      const r = await recountUsage({ ...s.lifecycle, metrics })
      expect(r.drifted).toBeGreaterThanOrEqual(1)
    } finally {
      unregister()
    }
    expect(await usageOf(s.org.id)).toBe(18)
    const drift = s.log.entries().find((e) => e.event === 'storage_usage_drift' && e.org_id === s.org.id)
    expect(drift).toMatchObject({ level: 'warn', stored_bytes: 999999, recomputed_bytes: 18 })
    const mine = reports.find((x) => x.orgId === s.org.id)
    expect(mine).toEqual({
      orgId: s.org.id,
      bytes: 18,
      byClass: [
        { class: 'dev_demo', bytes: 17, objects: 1 },
        { class: 'test_counted', bytes: 18, objects: 2 },
      ],
    })
    expect(metrics.objects.get({ class: 'test_counted', state: 'pending' })).toBeGreaterThanOrEqual(1)
    expect(metrics.bytes.get({ class: 'dev_demo' })).toBeGreaterThanOrEqual(17)
    // A second run finds nothing to correct for this organisation.
    await recountUsage(s.lifecycle)
    expect(s.log.entries().filter((e) => e.event === 'storage_usage_drift' && e.org_id === s.org.id)).toHaveLength(1)
  })
})

describe('the deletion hooks of OPS-07', () => {
  test('deleteForOrg: 3 objects with 2 versions each, here and in the replica; no version and no row left; a second run deletes nothing', async () => {
    const s = await setup()
    const objects = [await upload(s, { verify: true }), await upload(s, { verify: true }), await upload(s, { verify: true })]
    for (const o of objects) {
      await s.store.put('objects', o.key, text('v2'), { contentType: 'text/plain' })
      for (const v of ['v1', 'v2']) await s.replica.put('objects', o.key, text(v), { contentType: 'text/plain' })
    }
    const hooks = createDeletionHooks({ db: w.t.db, store: s.store, replica: s.replica, classes: CLASSES, auditSink: w.deps.auditSink, log: s.log.logger })
    expect(await hooks.deleteForOrg(s.org.id)).toEqual({ objects: 3, versions: 6, replicaVersions: 6, rows: 3 })
    expect(await s.store.list('objects', orgPrefix(s.org.id))).toEqual([])
    expect(await s.replica.list('objects', orgPrefix(s.org.id))).toEqual([])
    expect((await w.t.admin`select count(*)::int as n from objects where org_id = ${s.org.id}`)[0]!.n).toBe(0)
    expect(await w.t.admin`select * from storage_usage where org_id = ${s.org.id}`).toHaveLength(0)
    expect(await hooks.deleteForOrg(s.org.id)).toEqual({ objects: 0, versions: 0, replicaVersions: 0, rows: 0 })
    const audit = await w.t.admin`select details from audit_events where org_id = ${s.org.id} and action = 'storage.org_purged' order by occurred_at, id`
    expect(audit.map((r: Record<string, unknown>) => r.details)).toEqual([
      { objects: 3, versions: 6, replica_versions: 6, rows: 3 },
      { objects: 0, versions: 0, replica_versions: 0, rows: 0 },
    ])
    expect(s.log.entries().filter((e) => e.event === 'storage_purge' && e.scope === 'org')).toHaveLength(2)
  })

  test('deleteForOrg with a replica that refuses throws (the step is retried, never done) and leaves the rows; the retry finishes', async () => {
    let refuse = true
    const replicaStore = createMemoryStore({ baseUrl: 'http://localhost:8080' })
    const replica: ObjectStore = { ...replicaStore, deletePrefix: (b, p) => (refuse ? Promise.reject(new ObjectStoreUnavailableError('delete_prefix', b, 'AccessDenied')) : replicaStore.deletePrefix(b, p)) }
    const s = await setup({ replica })
    const o = await upload(s, { verify: true })
    await replicaStore.put('objects', o.key, text('copy'), { contentType: 'text/plain' })
    const hooks = createDeletionHooks({ db: w.t.db, store: s.store, replica, classes: CLASSES })
    await expect(hooks.deleteForOrg(s.org.id)).rejects.toThrow('AccessDenied')
    expect((await w.t.admin`select count(*)::int as n from objects where org_id = ${s.org.id}`)[0]!.n).toBe(1)
    expect(await s.store.head('objects', o.key)).toBeNull()
    refuse = false
    expect(await hooks.deleteForOrg(s.org.id)).toEqual({ objects: 0, versions: 0, replicaVersions: 1, rows: 1 })
  })

  test('deleteForOrg with 2,500 objects on the fs driver, stopped after the first batch and run again: none left, the counts add up', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-fs-store-'))
    try {
      const fs = createFsStore(dir, { baseUrl: 'http://localhost:8080' })
      const s = await setup({ store: fs })
      const prefix = orgPrefix(s.org.id)
      const keys = Array.from({ length: 2500 }, () => `${prefix}bulk/${crypto.randomUUID()}`)
      for (let i = 0; i < keys.length; i += 100) await Promise.all(keys.slice(i, i + 100).map((k) => fs.put('objects', k, text('x'), { contentType: 'text/plain' })))
      // The first run stops after one batch of 1,000 keys (a crash), so the caller runs it again.
      let firstBatch = 0
      let stopped = false
      const stopping: ObjectStore = {
        ...fs,
        async deletePrefix(bucket, p) {
          if (bucket !== 'objects' || stopped) return fs.deletePrefix(bucket, p)
          stopped = true
          for (const k of await fs.list(bucket, p, { limit: 1000 })) firstBatch += (await fs.deleteObject(bucket, k)).deletedVersions > 0 ? 1 : 0
          throw new Error('the worker stopped after the first batch')
        },
      }
      const first = createDeletionHooks({ db: w.t.db, store: stopping, replica: null, classes: CLASSES })
      await expect(first.deleteForOrg(s.org.id)).rejects.toThrow('stopped after the first batch')
      expect(firstBatch).toBe(1000)
      const again = await first.deleteForOrg(s.org.id)
      expect(firstBatch + again.objects).toBe(2500)
      expect(await fs.list('objects', prefix)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 120_000)

  test('deleteForWorkspace: only that workspace’s objects, here and in the replica, with their bytes freed', async () => {
    const s = await setup()
    const ws = crypto.randomUUID()
    const inWs = await upload(s, { verify: true })
    const other = await upload(s, { verify: true })
    await w.t.admin`update objects set workspace_id = ${ws} where id = ${inWs.id}`
    await s.replica.put('objects', inWs.key, text('copy'), { contentType: 'text/plain' })
    const hooks = createDeletionHooks({ db: w.t.db, store: s.store, replica: s.replica, classes: CLASSES })
    expect(await usageOf(s.org.id)).toBe(10)
    expect(await hooks.deleteForWorkspace(s.org.id, ws)).toEqual({ objects: 1, versions: 1, replicaVersions: 1, rows: 1 })
    expect(await rowOf(inWs.id)).toBeUndefined()
    expect((await rowOf(other.id))?.state).toBe('ready')
    expect(await usageOf(s.org.id)).toBe(5)
    expect(await hooks.deleteForWorkspace(s.org.id, ws)).toEqual({ objects: 0, versions: 0, replicaVersions: 0, rows: 0 })
  })

  test('deleteForUser: the person’s exports in every organisation and their personal export; what they added to an organisation stays', async () => {
    const s = await setup()
    const s2org = await createOrg(w, s.owner, 'Second', `life-b-${++n}-${Date.now().toString(36)}`)
    const mine1 = await s.svc.putFromServer({ orgId: s.org.id, class: 'export', fileName: 'a.zip', contentType: 'application/zip', body: text('PK a'), createdBy: s.owner.userId })
    const mine2 = await s.svc.putFromServer({ orgId: s2org.id, class: 'export', fileName: 'b.zip', contentType: 'application/zip', body: text('PK b'), createdBy: s.owner.userId })
    const personal = await s.svc.putFromServer({ orgId: null, ownerUserId: s.owner.userId, class: 'personal_export' as ObjectClass, fileName: 'me.zip', contentType: 'application/zip', body: text('PK me'), createdBy: s.owner.userId })
    const added = await upload(s, { verify: true })
    const hooks = createDeletionHooks({ db: w.t.db, store: s.store, replica: s.replica, classes: CLASSES, log: s.log.logger })
    expect(await hooks.deleteForUser(s.owner.userId)).toEqual({ objects: 3, versions: 3, replicaVersions: 0, rows: 3 })
    for (const o of [mine1, mine2, personal]) {
      expect(await rowOf(o.id)).toBeUndefined()
      expect(await s.store.head(o.bucket, o.key)).toBeNull()
    }
    expect((await rowOf(added.id))?.state).toBe('ready')
    expect(await hooks.deleteForUser(s.owner.userId)).toEqual({ objects: 0, versions: 0, replicaVersions: 0, rows: 0 })
  })
})

describe('the scanner hook of storage.verify', () => {
  test('infected: rejected with infected and deleted; unknown: the attempt fails and runs again; clean: ready', async () => {
    let verdict: 'clean' | 'infected' | 'unknown' = 'infected'
    const seen: string[] = []
    const s = await setup({
      scanner: {
        async scan(object, body) {
          seen.push(`${object.id}:${await new Response(body).text()}`)
          return verdict
        },
      },
    })
    const bad = await upload(s)
    expect(await s.svc.verify(s.org.id, bad.id)).toEqual({ state: 'rejected', reason: 'infected' })
    expect(await s.store.head('objects', bad.key)).toBeNull()
    expect(seen).toEqual([`${bad.id}:hello`])
    verdict = 'unknown'
    const maybe = await upload(s)
    await expect(s.svc.verify(s.org.id, maybe.id)).rejects.toThrow('the scanner could not decide')
    expect((await rowOf(maybe.id))?.state).toBe('verifying')
    verdict = 'clean'
    expect(await s.svc.verify(s.org.id, maybe.id)).toEqual({ state: 'ready' })
  })
})
