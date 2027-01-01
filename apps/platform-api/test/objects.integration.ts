/**
 * Stored objects against PostgreSQL (PLT-17 M2), through the app's routes with the in-memory store and its signed URLs
 * (the development route): an upload from createUpload to `ready`, rejections (checksum, longer body, other type),
 * expiry of signed URLs on a fake clock, `complete` twice and at once, a verify run stopped part-way, the read rules
 * and other organisations (404), validation, 409 and 429, the quota with ten uploads racing for the last bytes,
 * the usage route, exports and personal exports. The same flow against the local S3-compatible server is in
 * test/object-storage.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createJobQueue } from '@nexgile/db'
import { DownloadLink, ObjectCompleted, ObjectSummary, StorageUsage } from '@nexgile/platform-client'
import { DEMO_TEXT, runStorage } from '../scripts/storage.ts'
import { TEST_MASTER_KEY } from '../src/config.ts'
import { ApiError } from '../src/http/errors.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { OBJECT_CLASSES, type ObjectClass, type ObjectClassRegistry, type ObjectClassSpec } from '../src/modules/storage/classes.ts'
import { registerStorageJobs } from '../src/modules/storage/jobs.ts'
import { ObjectStoreUnavailableError, type ObjectStore } from '../src/modules/storage/object-store.ts'
import { createObjectsService, DELETE_JOB, PENDING_LIFETIME_MS, VERIFY_JOB, type ObjectsService } from '../src/modules/storage/objects-service.ts'
import { addMember, createOrg, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

const MiB = 1024 * 1024
const text = (s: string) => new TextEncoder().encode(s)
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const KEY = /^orgs\/[0-9a-f-]{36}\/[a-z_]+\/[0-9a-f-]{36}$/

let w: OrgsWorld
let ctx: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'objects')
})
afterAll(async () => {
  await w?.close()
})

const A = () => ctx.orgA.id
const B = () => ctx.orgB.id

interface Uploaded {
  id: string
  key: string
  fileName: string
  url: string
  headers: Record<string, string>
  expiresAt: string
}

async function createUpload(
  who: Person,
  orgId: string,
  o: { body?: Uint8Array; declared?: Uint8Array; fileName?: string; class?: string; contentType?: string; sizeBytes?: number; service?: ObjectsService } = {},
): Promise<Uploaded> {
  const declared = o.declared ?? o.body ?? text('hello')
  const svc = o.service ?? w.deps.objects
  const r = await w.t.db.withOrg(
    orgId,
    (tx) =>
      svc.createUpload(tx, {
        orgId,
        class: o.class ?? 'dev_demo',
        fileName: o.fileName ?? 'hello.txt',
        contentType: o.contentType ?? 'text/plain',
        sizeBytes: o.sizeBytes ?? declared.length,
        sha256: sha(declared),
        createdBy: who.userId,
      }),
    { userId: who.userId },
  )
  return { id: r.object.id, key: r.object.key, fileName: r.object.fileName, url: r.upload.url, headers: r.upload.headers, expiresAt: r.upload.expiresAt }
}

/** The browser's PUT to the signed URL (the development route of the app). */
const put = (u: Uploaded, body: Uint8Array, headers: Record<string, string> = {}, app: WorldApp = w) => app.fetch(u.url, { method: 'PUT', headers: { ...u.headers, ...headers }, body })

const complete = (who: Person | null, orgId: string, id: string, app: WorldApp = w) => app.call(who, 'POST', `/api/v1/orgs/${orgId}/objects/${id}/complete`)
const getObject = (who: Person | null, orgId: string, id: string, app: WorldApp = w) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/objects/${id}`)
const link = (who: Person | null, orgId: string, id: string, app: WorldApp = w) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/objects/${id}/download-url`)
const myLink = (who: Person | null, id: string, app: WorldApp = w) => app.call(who, 'GET', `/api/v1/me/objects/${id}/download-url`)
const usage = (who: Person | null, orgId: string, app: WorldApp = w) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/storage/usage`)

async function row(id: string): Promise<Record<string, unknown> | undefined> {
  const rows = await w.t.admin`select state, reject_reason, org_id, class, key, file_name, size_bytes::text as size_bytes, version_id, etag, ready_at, expires_at from objects where id = ${id}`
  return rows[0] as Record<string, unknown> | undefined
}

/** A ready dev_demo object of `who` in `orgId`. */
async function readyObject(who: Person, orgId: string, body = text('hello')): Promise<Uploaded> {
  const u = await createUpload(who, orgId, { body })
  expect((await put(u, body)).status).toBe(200)
  expect((await complete(who, orgId, u.id)).status).toBe(200)
  expect(await w.deps.objects.verify(orgId, u.id)).toEqual({ state: 'ready' })
  return u
}

function apiErrorOf(err: unknown): ApiError {
  expect(err).toBeInstanceOf(ApiError)
  return err as ApiError
}

const BUCKET_NAMES = () => [w.config.storage.buckets.objects, w.config.storage.buckets.exports]
function noBucketNames(...answers: Answer[]) {
  for (const a of answers) for (const name of BUCKET_NAMES()) expect(a.text).not.toContain(name)
}

describe('an upload from createUpload to ready', () => {
  test('the declared bytes become ready; the link downloads them as an attachment named after the cleaned file name', async () => {
    const owner = ctx.members.A.owner
    const body = text('hello objects')
    const started = Date.now()
    const u = await createUpload(owner, A(), { body, fileName: `../../orgs/${B()}/x` })
    expect(u.key).toMatch(KEY)
    expect(u.key.startsWith(`orgs/${A()}/dev_demo/`)).toBe(true)
    expect(u.fileName).toBe('x')
    expect(u.headers).toEqual({ 'Content-Type': 'text/plain' })
    expect(new URL(u.url).origin).toBe(new URL(w.config.publicUrl).origin)
    expect(Date.parse(u.expiresAt) - w.clock.now).toBeGreaterThan(14 * 60_000)
    expect((await row(u.id))?.state).toBe('pending')

    expect((await put(u, body)).status).toBe(200)
    const done = await complete(owner, A(), u.id)
    expect(done.status).toBe(200)
    expect(ObjectCompleted.parse(done.body)).toEqual({ object: { id: u.id, state: 'verifying' } })
    expect(await w.deps.objects.verify(A(), u.id)).toEqual({ state: 'ready' })
    expect(Date.now() - started).toBeLessThan(10_000)

    const got = await getObject(owner, A(), u.id)
    expect(got.status).toBe(200)
    expect(ObjectSummary.parse(got.body)).toMatchObject({ id: u.id, class: 'dev_demo', fileName: 'x', contentType: 'text/plain', sizeBytes: body.length, state: 'ready' })
    const l = await link(owner, A(), u.id)
    expect(l.status).toBe(200)
    const signed = DownloadLink.parse(l.body)
    expect(Date.parse(signed.expiresAt) - w.clock.now).toBe(300_000)
    const res = await w.fetch(signed.url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="x"; filename*=UTF-8''x`)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(body)
    noBucketNames(done, got, l)
    const audit = await w.t.admin`select action, details from audit_events where target_id = ${u.id} order by occurred_at, id`
    expect(audit.map((r: Record<string, unknown>) => r.action)).toEqual(['object.uploaded'])
    expect(audit[0]!.details).toEqual({ class: 'dev_demo', size_bytes: body.length })
  })

  test('the same length with other bytes is rejected (checksum_mismatch) and the stored object is gone', async () => {
    const owner = ctx.members.A.owner
    const u = await createUpload(owner, A(), { declared: text('hello') })
    expect((await put(u, text('jello'))).status).toBe(200)
    expect((await complete(owner, A(), u.id)).status).toBe(200)
    expect(await w.deps.objects.verify(A(), u.id)).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })
    expect(await row(u.id)).toMatchObject({ state: 'rejected', reject_reason: 'checksum_mismatch' })
    expect(await w.deps.objectStore.head('objects', u.key)).toBeNull()
    const audit = await w.t.admin`select action, details, actor_type, actor_id from audit_events where target_id = ${u.id}`
    expect(audit).toEqual([{ action: 'object.rejected', details: { class: 'dev_demo', reason: 'checksum_mismatch' }, actor_type: 'system', actor_id: VERIFY_JOB }])
    // A link of a rejected object is 409; a second verify run changes nothing.
    expect((await link(owner, A(), u.id)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'object_not_ready' } })
    expect(await w.deps.objects.verify(A(), u.id)).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })
  })

  test('a longer body or another type is refused by the storage service (both are signed); complete then rejects it as missing', async () => {
    const owner = ctx.members.A.owner
    const u = await createUpload(owner, A(), { body: text('hello') })
    expect((await put(u, text('hello!'))).status).toBe(403)
    expect((await put(u, text('hell'))).status).toBe(403)
    expect((await put(u, text('hello'), { 'Content-Type': 'text/html' })).status).toBe(403)
    expect((await complete(owner, A(), u.id)).status).toBe(200)
    expect(await w.deps.objects.verify(A(), u.id)).toEqual({ state: 'rejected', reason: 'missing' })
  })

  test('a signed PUT used again after ready changes nothing that is served (downloads are pinned to the checked version)', async () => {
    const owner = ctx.members.A.owner
    const u = await readyObject(owner, A(), text('first'))
    // Same length and type, so the signature still matches: the store keeps it as a new version.
    expect((await put(u, text('evil!'))).status).toBe(200)
    const signed = DownloadLink.parse((await link(owner, A(), u.id)).body)
    expect(await (await w.fetch(signed.url)).text()).toBe('first')
    expect(await new Response(await w.deps.objects.read(A(), u.id)).text()).toBe('first')
  })

  test('in a bucket without versions, what a signed PUT replaced after the check is neither read nor offered', async () => {
    const owner = ctx.members.A.owner
    const u = await readyObject(owner, A(), text('first'))
    await w.t.admin`update objects set version_id = null where id = ${u.id}`
    expect(await new Response(await w.deps.objects.read(A(), u.id)).text()).toBe('first')
    expect((await put(u, text('other'))).status).toBe(200)
    const err = apiErrorOf(await w.deps.objects.read(A(), u.id).catch((e: unknown) => e))
    expect([err.code, err.details]).toEqual(['conflict', { reason: 'object_changed' }])
    expect((await link(owner, A(), u.id)).body.error.details).toEqual({ reason: 'object_changed' })
  })

  test('the signed PUT is refused after 15 minutes and the link after 5 minutes (fake clock)', async () => {
    const owner = ctx.members.A.owner
    const late = await createUpload(owner, A())
    w.clock.now += 15 * 60_000 + 1000
    expect((await put(late, text('hello'))).status).toBe(403)

    const u = await readyObject(owner, A())
    const signed = DownloadLink.parse((await link(owner, A(), u.id)).body)
    w.clock.now += 4 * 60_000
    expect((await w.fetch(signed.url)).status).toBe(200)
    w.clock.now += 60_000 + 1000
    expect((await w.fetch(signed.url)).status).toBe(403)
  })
})

describe('complete', () => {
  test('twice in a row and twice at once: one storage.verify job, the same state in every answer', async () => {
    const owner = ctx.members.A.owner
    const u = await createUpload(owner, A())
    expect((await put(u, text('hello'))).status).toBe(200)
    const [one, two] = await Promise.all([complete(owner, A(), u.id), complete(owner, A(), u.id)])
    const again = await complete(owner, A(), u.id)
    for (const r of [one, two, again]) expect([r.status, r.body.object?.state]).toEqual([200, 'verifying'])
    const jobs = await w.t.admin`select count(*)::int as n from jobs where kind = ${VERIFY_JOB} and payload->>'object_id' = ${u.id}`
    expect(jobs[0]!.n).toBe(1)
    await w.deps.objects.verify(A(), u.id)
    expect((await complete(owner, A(), u.id)).body.object.state).toBe('ready')
  })

  test('only the person who started the upload: another member of A and every member of B get 404', async () => {
    const u = await createUpload(ctx.members.A.editor, A())
    for (const who of [ctx.members.A.owner, ctx.members.A.admin, ctx.members.A.viewer, ctx.members.B.owner]) {
      expect((await complete(who, A(), u.id)).status).toBe(404)
      expect((await complete(who, B(), u.id)).status).toBe(404)
    }
    expect((await row(u.id))?.state).toBe('pending')
  })

  test('a verify run stopped after head runs again: ready once, onReady once', async () => {
    let onReady = 0
    let failGet = true
    const store: ObjectStore = {
      ...w.deps.objectStore,
      async get(bucket, key, opts) {
        if (failGet) {
          failGet = false
          throw new Error('the worker stopped here')
        }
        return w.deps.objectStore.get(bucket, key, opts)
      },
    }
    const counting: ObjectClassSpec = { ...OBJECT_CLASSES.dev_demo, onReady: async () => void onReady++ }
    const svc = createObjectsService({ db: w.t.db, auditSink: w.deps.auditSink, store, env: 'test', queue: createJobQueue(w.t.db), classes: { ...OBJECT_CLASSES, test_on_ready: counting } })
    const owner = ctx.members.A.owner
    const u = await createUpload(owner, A(), { class: 'test_on_ready', service: svc })
    expect((await put(u, text('hello'))).status).toBe(200)
    await w.t.db.withOrg(A(), (tx) => svc.complete(tx, u.id, owner.userId))
    // Through the job kind, as the worker runs it: the first attempt throws (the job is retried with backoff).
    const registry = new JobRegistry()
    registerStorageJobs(registry, svc)
    const job = registry.get(VERIFY_JOB)!
    const jobCtx = { orgId: A(), log: w.deps.logger, kind: VERIFY_JOB } as unknown as JobContext
    await expect(job.handler({ object_id: u.id }, jobCtx)).rejects.toThrow('the worker stopped here')
    expect((await row(u.id))?.state).toBe('verifying')
    await job.handler({ object_id: u.id }, jobCtx)
    await job.handler({ object_id: u.id }, jobCtx)
    expect((await row(u.id))?.state).toBe('ready')
    expect(onReady).toBe(1)
  })
})

describe('reading', () => {
  test('the class’s read rule: another member of A gets 404 on the object and its link; B’s members too', async () => {
    const u = await readyObject(ctx.members.A.editor, A())
    for (const who of [ctx.members.A.owner, ctx.members.A.viewer, ctx.members.B.owner, ctx.members.B.admin]) {
      expect((await getObject(who, A(), u.id)).status).toBe(404)
      expect((await link(who, A(), u.id)).status).toBe(404)
      // B's organisation with A's object id: nothing either.
      if (who === ctx.members.B.owner) {
        expect((await getObject(who, B(), u.id)).status).toBe(404)
        expect((await link(who, B(), u.id)).status).toBe(404)
      }
    }
    expect((await getObject(ctx.members.A.editor, A(), u.id)).status).toBe(200)
  })

  test('a pending object: 409 object_not_ready for its creator (after the read rule), 404 for anyone else', async () => {
    const u = await createUpload(ctx.members.A.owner, A())
    const mine = await link(ctx.members.A.owner, A(), u.id)
    expect([mine.status, mine.body.error.code, mine.body.error.details]).toEqual([409, 'conflict', { reason: 'object_not_ready' }])
    expect((await link(ctx.members.A.admin, A(), u.id)).status).toBe(404)
  })

  test('the 61st download-url call of one person in a minute answers 429', async () => {
    const app = w.app({ deps: { rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }) } })
    const u = await readyObject(ctx.members.A.admin, A())
    for (let i = 0; i < 60; i++) expect((await link(ctx.members.A.admin, A(), u.id, app)).status).toBe(200)
    const refused = await link(ctx.members.A.admin, A(), u.id, app)
    expect([refused.status, refused.body.error.code]).toEqual([429, 'rate_limited'])
  })

  test('signed out, every object route answers 401', async () => {
    const id = Bun.randomUUIDv7()
    for (const r of [await complete(null, A(), id), await getObject(null, A(), id), await link(null, A(), id), await myLink(null, id), await usage(null, A())]) {
      expect(r.status).toBe(401)
    }
  })
})

describe('createUpload refusals', () => {
  const refusal = async (o: Parameters<typeof createUpload>[2] & { fileNameLength?: number; sha?: string }) => {
    try {
      await w.t.db.withOrg(A(), (tx) =>
        w.deps.objects.createUpload(tx, {
          orgId: A(),
          class: o.class ?? 'dev_demo',
          fileName: o.fileNameLength ? 'a'.repeat(o.fileNameLength) : (o.fileName ?? 'a.txt'),
          contentType: o.contentType ?? 'text/plain',
          sizeBytes: o.sizeBytes ?? 5,
          sha256: o.sha ?? sha(text('hello')),
          createdBy: ctx.members.A.owner.userId,
        }),
      )
    } catch (err) {
      return apiErrorOf(err)
    }
    throw new Error('createUpload was not refused')
  }

  test('400 for a 256-character name, size 0 and a hash that is not 64 hex characters', async () => {
    const long = await refusal({ fileNameLength: 256 })
    expect([long.status, long.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(long.details)).toContain('body.fileName')
    expect((await refusal({ sizeBytes: 0 })).details).toEqual([expect.objectContaining({ path: 'body.sizeBytes' })])
    for (const bad of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64)]) expect((await refusal({ sha: bad })).code).toBe('validation_failed')
    // 255 characters is fine.
    await w.t.db.withOrg(A(), (tx) =>
      w.deps.objects.createUpload(tx, { orgId: A(), class: 'dev_demo', fileName: 'a'.repeat(255), contentType: 'text/plain', sizeBytes: 5, sha256: sha(text('hello')), createdBy: ctx.members.A.owner.userId }),
    )
  })

  test('413 above the class’s size, 415 for another type (or one with parameters); nothing is stored', async () => {
    const before = (await w.t.admin`select count(*)::int as n from objects where org_id = ${A()}`)[0]!.n
    const big = await refusal({ sizeBytes: MiB + 1 })
    expect([big.status, big.code, big.details]).toEqual([413, 'payload_too_large', { maxBytes: MiB }])
    for (const contentType of ['text/html', 'text/plain; charset=utf-8', 'nonsense']) {
      const r = await refusal({ contentType })
      expect([r.status, r.code, r.details]).toEqual([415, 'unsupported_media_type', { accepted: ['text/plain'] }])
    }
    expect((await w.t.admin`select count(*)::int as n from objects where org_id = ${A()}`)[0]!.n).toBe(before)
  })

  test('a class the server uploads cannot be signed for a browser', async () => {
    await expect(w.t.db.withOrg(A(), (tx) => w.deps.objects.createUpload(tx, { orgId: A(), class: 'export', fileName: 'x.zip', contentType: 'application/zip', sizeBytes: 5, sha256: sha(text('hello')), createdBy: ctx.members.A.owner.userId }))).rejects.toThrow('uploaded by the server')
  })
})

describe('the quota', () => {
  const counted: ObjectClassSpec = { ...OBJECT_CLASSES.dev_demo, maxBytes: 4 * MiB, countsTowardQuota: true, developmentOnly: false }
  const classes: ObjectClassRegistry = { ...OBJECT_CLASSES, test_counted: counted }

  test('ten 2 MiB uploads at once with a 10 MiB limit: five signed URLs and five 402 quota_exceeded; deleting one frees its bytes', async () => {
    const owner = await w.signIn(uniqueEmail('quota-owner'))
    const org = await createOrg(w, owner, 'Quota', `quota-${Date.now().toString(36)}`)
    const svc = createObjectsService({ db: w.t.db, auditSink: w.deps.auditSink, store: w.deps.objectStore, env: 'test', queue: createJobQueue(w.t.db), classes, defaultBytesMax: 10 * MiB })
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => createUpload(owner, org.id, { class: 'test_counted', declared: text('x'), sizeBytes: 2 * MiB, service: svc })))
    const ok = results.filter((r) => r.status === 'fulfilled') as Array<PromiseFulfilledResult<Uploaded>>
    const refused = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect([ok.length, refused.length]).toEqual([5, 5])
    for (const r of refused) {
      const e = apiErrorOf(r.reason)
      expect([e.status, e.code, e.details]).toEqual([402, 'quota_exceeded', { limitKey: 'storage.bytes.max', limit: 10 * MiB, used: 10 * MiB, resetsAt: null }])
    }
    const bytes = async () => Number((await w.t.admin`select bytes from storage_usage where org_id = ${org.id}`)[0]!.bytes)
    expect(await bytes()).toBe(10 * MiB)

    const gone = ok[0]!.value
    await w.t.db.withOrg(org.id, (tx) => svc.delete(tx, org.id, gone.id))
    expect(await bytes()).toBe(8 * MiB)
    expect((await row(gone.id))?.state).toBe('deleting')
    await createUpload(owner, org.id, { class: 'test_counted', declared: text('x'), sizeBytes: 2 * MiB, service: svc })
    expect(await bytes()).toBe(10 * MiB)
    // storage.delete removes the row (the object was never uploaded: deleting nothing is fine).
    expect(await svc.purge(org.id, gone.id)).toEqual({ deletedVersions: 0 })
    expect(await row(gone.id)).toBeUndefined()
    const jobs = await w.t.admin`select count(*)::int as n from jobs where kind = ${DELETE_JOB} and payload->>'object_id' = ${gone.id}`
    expect(jobs[0]!.n).toBe(1)
    const audit = await w.t.admin`select action from audit_events where target_id = ${gone.id}`
    expect(audit.map((r: Record<string, unknown>) => r.action)).toEqual(['object.deleted'])
  })

  test('a rejected upload frees its bytes; the usage route shows the counted bytes, the limit and every class', async () => {
    const owner = await w.signIn(uniqueEmail('usage-owner'))
    const org = await createOrg(w, owner, 'Usage', `usage-${Date.now().toString(36)}`)
    const svc = createObjectsService({ db: w.t.db, auditSink: w.deps.auditSink, store: w.deps.objectStore, env: 'test', queue: createJobQueue(w.t.db), classes, defaultBytesMax: 10 * MiB })
    const app = w.app({ deps: { objects: svc, objectStore: w.deps.objectStore } })
    const good = await createUpload(owner, org.id, { class: 'test_counted', body: text('counted'), service: svc })
    expect((await put(good, text('counted'), {}, app)).status).toBe(200)
    const bad = await createUpload(owner, org.id, { class: 'test_counted', declared: text('wrong'), service: svc })
    expect((await put(bad, text('WRONG'), {}, app)).status).toBe(200)
    await readyObject(owner, org.id, text('demo bytes'))
    for (const u of [good, bad]) await w.t.db.withOrg(org.id, (tx) => svc.complete(tx, u.id, owner.userId))
    expect(await svc.verify(org.id, good.id)).toEqual({ state: 'ready' })
    expect(await svc.verify(org.id, bad.id)).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })

    const res = await usage(owner, org.id, app)
    expect(res.status).toBe(200)
    expect(StorageUsage.parse(res.body)).toEqual({
      bytes: 7,
      limit: 10 * MiB,
      byClass: [
        { class: 'dev_demo', bytes: 10, objects: 1 },
        { class: 'test_counted', bytes: 7, objects: 1 },
      ],
      atSource: { files: 0, bytes: 0, textBytes: 0 },
    })
    noBucketNames(res)
    // Owners and admins only (usage.read); another organisation's members get 404.
    const editor = await w.signIn(uniqueEmail('usage-editor'))
    await addMember(w, org.id, editor, 'editor')
    expect((await usage(editor, org.id, app)).status).toBe(403)
    expect((await usage(ctx.members.B.owner, org.id, app)).status).toBe(404)
  })
})

describe('exports and personal exports', () => {
  const zip = text('PK\u0003\u0004 not really a zip')

  test('an export: only the person who requested it, a link of 24 hours, audited as object.download_url_issued', async () => {
    const owner = ctx.members.A.owner
    const o = await w.deps.objects.putFromServer({ orgId: A(), class: 'export', fileName: 'acme-export.zip', contentType: 'application/zip', body: zip, createdBy: owner.userId })
    expect(o).toMatchObject({ state: 'ready', bucket: 'exports', sizeBytes: zip.length, sha256: sha(zip) })
    expect(o.key).toMatch(KEY)
    expect(o.expiresAt!.getTime() - o.createdAt.getTime()).toBe(7 * 86_400_000)
    const l = await link(owner, A(), o.id)
    expect(l.status).toBe(200)
    expect(Date.parse(DownloadLink.parse(l.body).expiresAt) - w.clock.now).toBe(86_400_000)
    expect(new Uint8Array(await (await w.fetch(l.body.url)).arrayBuffer())).toEqual(zip)
    expect((await link(ctx.members.A.admin, A(), o.id)).status).toBe(404)
    const audit = await w.t.admin`select action, actor_id from audit_events where target_id = ${o.id} order by occurred_at, id`
    expect(audit.map((r: Record<string, unknown>) => r.action)).toEqual(['object.uploaded', 'object.download_url_issued'])
  })

  test('a personal export: only its owner gets a link; no organisation route shows it', async () => {
    const owner = ctx.members.A.owner
    const o = await w.deps.objects.putFromServer({ orgId: null, ownerUserId: owner.userId, class: 'personal_export', fileName: 'my-data.zip', contentType: 'application/zip', body: zip, createdBy: owner.userId })
    expect(o.key).toBe(`users/${owner.userId}/personal_export/${o.id}`)
    const mine = await myLink(owner, o.id)
    expect(mine.status).toBe(200)
    const res = await w.fetch(DownloadLink.parse(mine.body).url)
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="my-data.zip"; filename*=UTF-8''my-data.zip`)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(zip)
    for (const who of [ctx.members.A.admin, ctx.members.B.owner]) expect((await myLink(who, o.id)).status).toBe(404)
    expect((await getObject(owner, A(), o.id)).status).toBe(404)
    expect((await link(owner, A(), o.id)).status).toBe(404)
    // Not visible inside any organisation's scope, not even to its owner's own organisation.
    expect(await w.t.db.withOrg(A(), (tx) => w.deps.objects.find(tx, o.id), { userId: owner.userId })).toBeNull()
    const audit = await w.t.admin`select action, org_id from audit_events where target_id = ${o.id} order by occurred_at, id`
    expect(audit).toEqual([
      { action: 'object.uploaded', org_id: null },
      { action: 'object.download_url_issued', org_id: null },
    ])
  })

  test('the table refuses a personal export with an organisation, and another class without one', async () => {
    const owner = ctx.members.A.owner
    const insert = (orgId: string | null, cls: string, ownerUserId: string | null) => {
      const id = Bun.randomUUIDv7()
      const key = orgId ? `orgs/${orgId}/${cls}/${id}` : `users/${ownerUserId ?? Bun.randomUUIDv7()}/${cls}/${id}`
      return w.t.admin`
        insert into objects (id, org_id, owner_user_id, class, bucket, key, file_name, content_type, size_bytes, state)
        values (${id}, ${orgId}, ${ownerUserId}, ${cls}, 'exports', ${key}, 'x', 'application/zip', 1, 'ready')`
    }
    // Bun's query is a lazy thenable that expect().rejects never settles: run it with then().
    const refusal = (q: PromiseLike<unknown>) => q.then(() => 'inserted', (e: unknown) => String(e))
    expect(await refusal(insert(A(), 'personal_export', owner.userId))).toContain('objects_personal_export_has_no_org')
    expect(await refusal(insert(null, 'export', owner.userId))).toContain('objects_personal_export_has_no_org')
    expect(await refusal(insert(null, 'personal_export', null))).toContain('objects_personal_export_has_owner')
    expect(await refusal(insert(null, 'personal_export', owner.userId))).toBe('inserted')
  })

  test.each(['as it is', 'as its own failure, as the stores of the clouds do'])('putFromServer refuses a body above the class’s size and stores nothing: the store tells it %s', async (how) => {
    const tiny: ObjectClassSpec = { ...OBJECT_CLASSES.export, maxBytes: 4 }
    const { objectStore } = w.deps
    const store: ObjectStore = how === 'as it is' ? objectStore : { ...objectStore, put: (bucket, key, body, meta) => objectStore.put(bucket, key, body, meta).catch((err: Error) => Promise.reject(new ObjectStoreUnavailableError('put', bucket, err.name))) }
    const svc = createObjectsService({ db: w.t.db, auditSink: w.deps.auditSink, store, env: 'test', queue: createJobQueue(w.t.db), classes: { ...OBJECT_CLASSES, export: tiny } })
    const before = (await w.t.admin`select count(*)::int as n from objects where org_id = ${A()}`)[0]!.n
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(text('abc'))
        c.enqueue(text('def'))
        c.close()
      },
    })
    await expect(svc.putFromServer({ orgId: A(), class: 'export' as ObjectClass, fileName: 'x.zip', contentType: 'application/zip', body, createdBy: null })).rejects.toMatchObject({ code: 'payload_too_large', details: { maxBytes: 4 } })
    expect((await w.t.admin`select count(*)::int as n from objects where org_id = ${A()}`)[0]!.n).toBe(before)
  })
})

describe('scripts/storage.ts demo', () => {
  const demo = async (argv: string[]) => {
    const out: string[] = []
    const err: string[] = []
    const env = { NEXGILE_ENV: 'test', DATABASE_URL: w.t.url, PLATFORM_MASTER_KEY: TEST_MASTER_KEY, OBJECT_STORAGE_DRIVER: 'memory' }
    const code = await runStorage(argv, env, { out: (l) => out.push(l), err: (l) => err.push(l) })
    return { code, out, err: err.join('\n') }
  }

  test('uploads demo.txt as the organisation’s first owner (by slug), and as another member with --as', async () => {
    const r = await demo(['demo', '--org', ctx.orgA.slug])
    expect([r.code, r.err]).toEqual([0, ''])
    const [ready, key, listed, download] = r.out
    const id = /^object ([0-9a-f-]{36}) ready$/.exec(ready ?? '')?.[1] as string
    expect(id).toBeTruthy()
    expect(key).toBe(`key orgs/${A()}/dev_demo/${id}`)
    expect(listed).toBe(`listed 1 object under orgs/${A()}/dev_demo/`)
    expect(download).toMatch(/^download http:\/\/localhost:8080\/api\/v1\/dev\/objects\//)
    expect(await row(id)).toMatchObject({ state: 'ready', class: 'dev_demo', file_name: 'demo.txt', size_bytes: String(DEMO_TEXT.length) })
    const creator = (await w.t.admin`select created_by from objects where id = ${id}`)[0]!.created_by
    expect(creator).toBe(ctx.members.A.owner.userId)

    const asEditor = await demo(['demo', '--org', A(), '--as', ctx.members.A.editor.email])
    expect(asEditor.code).toBe(0)
    const editorId = /^object ([0-9a-f-]{36}) ready$/.exec(asEditor.out[0] ?? '')?.[1] as string
    expect((await w.t.admin`select created_by from objects where id = ${editorId}`)[0]!.created_by).toBe(ctx.members.A.editor.userId)
  })

  test('refuses an organisation that does not exist and a person who is not its member', async () => {
    expect(await demo(['demo', '--org', 'no-such-org'])).toMatchObject({ code: 1, err: 'storage.ts: no organisation "no-such-org"' })
    expect(await demo(['demo', '--org', ctx.orgA.slug, '--as', ctx.members.B.owner.email])).toMatchObject({ code: 1, err: `storage.ts: ${ctx.members.B.owner.email} is not a member of ${ctx.orgA.slug}` })
  })
})

describe('keys', () => {
  test('every key the suite wrote is under its organisation’s prefix (or its person’s, for personal exports)', async () => {
    const rows = await w.t.admin`select key, org_id, owner_user_id, class from objects`
    expect(rows.length).toBeGreaterThan(10)
    for (const r of rows) {
      if (r.class === 'personal_export') expect(r.key).toBe(`users/${r.owner_user_id}/personal_export/${(r.key as string).split('/').pop()}`)
      else {
        expect(r.key).toMatch(KEY)
        expect((r.key as string).startsWith(`orgs/${r.org_id}/${r.class}/`)).toBe(true)
      }
    }
  })

  test('a pending row expires an hour after it was created', async () => {
    const u = await createUpload(ctx.members.A.owner, A())
    const r = (await w.t.admin`select created_at, expires_at from objects where id = ${u.id}`)[0]!
    expect((r.expires_at as Date).getTime() - (r.created_at as Date).getTime()).toBe(PENDING_LIFETIME_MS)
  })
})

describe('logs', () => {
  test('no log line or audit row of this file carries a signed URL, a signature or a development token', async () => {
    const lines = w.logs().map((e) => JSON.stringify(e)).join('\n')
    expect(lines.length).toBeGreaterThan(0)
    expect(lines).not.toMatch(/X-Amz-Signature=(?!\[REDACTED\])/)
    expect(lines).not.toContain('/api/v1/dev/objects/ey')
    const audit = JSON.stringify(await w.t.admin`select details, target_id from audit_events where action like 'object.%'`)
    expect(audit).not.toContain('X-Amz')
    expect(audit).not.toContain('/api/v1/dev/objects/')
    expect(audit).not.toContain(w.config.storage.buckets.objects)
  })
})
