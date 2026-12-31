/**
 * Object storage against the local stack's S3-compatible server (PLT-17, OPS-01's SeaweedFS on :9500): the store
 * contract for the `s3` driver, in two buckets this file creates and removes (a versioned `objects` and a plain
 * `exports`), (M2) the upload flow with a real signed PUT, verification, pinned downloads, edited and expired links,
 * and a server that stops, with the objects table in a fresh database (TEST_DATABASE_URL), and (M3) deletion with
 * versions here and in a replica bucket, `storage.ts check` on correct and broken settings, the sweep, and the logs. It reads the `OBJECT_STORAGE_*` values from the environment (`set -a; . infra/.env.local; set +a`) and
 * skips with a printed reason when they are missing or the server does not answer.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteBucketLifecycleCommand,
  DeleteObjectsCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  PutBucketCorsCommand,
  PutBucketEncryptionCommand,
  PutBucketLifecycleConfigurationCommand,
  PutBucketVersioningCommand,
  PutPublicAccessBlockCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { createJobQueue } from '@nexgile/db'
import { OBJECT_PART_BYTES } from '@nexgile/platform-client'
import { DEMO_TEXT, runStorage } from '../scripts/storage.ts'
import { TEST_MASTER_KEY } from '../src/config.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { OBJECT_CLASSES } from '../src/modules/storage/classes.ts'
import { createDeletionHooks } from '../src/modules/storage/deletion.ts'
import { orgPrefix } from '../src/modules/storage/keys.ts'
import { sweepStorage } from '../src/modules/storage/lifecycle.ts'
import { createStorageMetrics, instrumentStore } from '../src/modules/storage/metrics.ts'
import { ObjectStoreUnavailableError } from '../src/modules/storage/object-store.ts'
import { createObjectsService, type ObjectsService } from '../src/modules/storage/objects-service.ts'
import { platformTestDb, spawnOnDb, type PlatformTestDb } from './helpers/platform-db.ts'
import { createS3Store } from '../src/modules/storage/s3-store.ts'
import { baseEnv, spawnPlatform } from './helpers/process.ts'
import { storeContract } from '../src/modules/storage/store-contract.ts'

const env = process.env
const endpoint = env.OBJECT_STORAGE_ENDPOINT ?? ''
const accessKeyId = env.OBJECT_STORAGE_ACCESS_KEY_ID ?? ''
const secretAccessKey = env.OBJECT_STORAGE_SECRET_ACCESS_KEY ?? ''

async function reachable(): Promise<string | null> {
  if (!endpoint || !accessKeyId || !secretAccessKey) return 'OBJECT_STORAGE_ENDPOINT and the access keys are not set (run `set -a; . infra/.env.local; set +a` with `bun run cloud:dev` up)'
  try {
    const res = await fetch(new URL('/healthz', endpoint), { signal: AbortSignal.timeout(2000) })
    await res.arrayBuffer()
    return null
  } catch {
    return `the S3-compatible server at ${new URL(endpoint).host} does not answer (start it with \`bun run cloud:dev\`)`
  }
}

const skipReason = await reachable()
if (skipReason) console.log(`[object-storage] skipped: ${skipReason}`)

const run = Date.now().toString(36)
const CLASSES = { ...OBJECT_CLASSES, large_demo: { ...OBJECT_CLASSES.dev_demo, maxBytes: 64 * 1024 * 1024, contentTypes: ['video/mp4'] } }
const buckets = { objects: `nexgile-test-objects-${run}`, exports: `nexgile-test-exports-${run}` } as const
const admin = new S3Client({ endpoint, region: env.OBJECT_STORAGE_REGION ?? 'us-east-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })

describe.skipIf(skipReason !== null)('object storage (s3 driver, local S3-compatible server)', () => {
  beforeAll(async () => {
    await admin.send(new CreateBucketCommand({ Bucket: buckets.objects }))
    await admin.send(new PutBucketVersioningCommand({ Bucket: buckets.objects, VersioningConfiguration: { Status: 'Enabled' } }))
    await admin.send(new CreateBucketCommand({ Bucket: buckets.exports }))
  })
  afterAll(async () => {
    // Empty each scratch bucket (every version and delete marker), then remove it.
    for (const bucket of Object.values(buckets)) {
      for (;;) {
        const page = await admin.send(new ListObjectVersionsCommand({ Bucket: bucket, MaxKeys: 1000 })).catch(() => null)
        const all = [...(page?.Versions ?? []), ...(page?.DeleteMarkers ?? [])].map((v) => ({ Key: v.Key as string, VersionId: v.VersionId as string }))
        if (all.length === 0) break
        await admin.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: all, Quiet: true } }))
      }
      await admin.send(new DeleteBucketCommand({ Bucket: bucket })).catch(() => undefined)
    }
  })

  storeContract('s3 @ local S3-compatible server', () => ({
    store: createS3Store({
      endpoint,
      publicEndpoint: env.OBJECT_STORAGE_PUBLIC_ENDPOINT ?? endpoint,
      region: env.OBJECT_STORAGE_REGION ?? 'us-east-1',
      buckets,
      accessKeyId,
      secretAccessKey,
      forcePathStyle: true,
    }),
    versioned: true,
  }))

  const s3 = () =>
    createS3Store({ endpoint, publicEndpoint: env.OBJECT_STORAGE_PUBLIC_ENDPOINT ?? endpoint, region: env.OBJECT_STORAGE_REGION ?? 'us-east-1', buckets, accessKeyId, secretAccessKey, forcePathStyle: true })

  test('deletePrefix pages through more than one listing: 1,200 keys (two with a second version) all go, and nothing else', async () => {
    const store = s3()
    const prefix = `orgs/${crypto.randomUUID()}/`
    const keys = Array.from({ length: 1200 }, () => `${prefix}bulk/${crypto.randomUUID()}`)
    for (let i = 0; i < keys.length; i += 50) {
      await Promise.all(keys.slice(i, i + 50).map((k) => store.put('objects', k, new TextEncoder().encode(k), { contentType: 'text/plain' })))
    }
    await store.put('objects', keys[0]!, new TextEncoder().encode('v2'), { contentType: 'text/plain' })
    await store.put('objects', keys[1]!, new TextEncoder().encode('v2'), { contentType: 'text/plain' })
    const keep = `orgs/${crypto.randomUUID()}/bulk/${crypto.randomUUID()}`
    await store.put('objects', keep, new TextEncoder().encode('keep'), { contentType: 'text/plain' })
    const r = await store.deletePrefix('objects', prefix)
    expect(r).toEqual({ deletedObjects: 1200, deletedVersions: 1202 })
    expect(await store.list('objects', prefix)).toEqual([])
    expect(await store.head('objects', keep)).not.toBeNull()
    await store.deleteObject('objects', keep)
  }, 120_000)

  test('check: an existing bucket is fine (its marker key may be missing); a missing bucket and a server that does not answer name the bucket', async () => {
    expect(await s3().check('objects')).toEqual({ ok: true })
    expect(await s3().check('exports')).toEqual({ ok: true })
    const missing = createS3Store({ endpoint, publicEndpoint: null, region: 'us-east-1', buckets: { objects: `nexgile-missing-${run}`, exports: buckets.exports }, accessKeyId, secretAccessKey, forcePathStyle: true })
    expect(await missing.check('objects')).toEqual({ ok: false, problem: `the objects bucket "nexgile-missing-${run}" does not exist` })
    const wrongKey = createS3Store({ endpoint, publicEndpoint: null, region: 'us-east-1', buckets, accessKeyId, secretAccessKey: 'not-the-key', forcePathStyle: true })
    const refused = await wrongKey.check('objects')
    expect(refused.ok).toBe(false)
    expect(JSON.stringify(refused)).toContain(buckets.objects)
    const dead = createS3Store({ endpoint: 'http://127.0.0.1:9', publicEndpoint: null, region: 'us-east-1', buckets, accessKeyId, secretAccessKey, forcePathStyle: true, callTimeoutMs: 1500 })
    expect((await dead.check('exports')).ok).toBe(false)
  })

  test('a process with the s3 driver starts against these buckets, and /readyz reports object_storage ok', async () => {
    const p = spawnPlatform(['bun', 'test/fixtures/platform-process.ts'], {
      env: baseEnv({
        OBJECT_STORAGE_DRIVER: 's3',
        OBJECT_STORAGE_ENDPOINT: endpoint,
        OBJECT_STORAGE_BUCKET: buckets.objects,
        OBJECT_STORAGE_EXPORTS_BUCKET: buckets.exports,
        OBJECT_STORAGE_ACCESS_KEY_ID: accessKeyId,
        OBJECT_STORAGE_SECRET_ACCESS_KEY: secretAccessKey,
      }),
    })
    try {
      const { publicPort } = await p.waitForListening(30_000)
      const ready = (await (await fetch(`http://127.0.0.1:${publicPort}/readyz`)).json()) as { checks: Record<string, string> }
      expect(ready.checks.object_storage).toBe('ok')
      expect(p.lines.join('\n')).not.toContain(secretAccessKey)
    } finally {
      p.kill('SIGKILL')
      await p.exited
    }
  }, 60_000)

  test('a store whose server does not answer fails with ObjectStoreUnavailableError within its time limit, naming no credential', async () => {
    const dead = createS3Store({ endpoint: 'http://127.0.0.1:9', publicEndpoint: null, region: 'us-east-1', buckets, accessKeyId, secretAccessKey, forcePathStyle: true, callTimeoutMs: 1500 })
    const started = Date.now()
    const err = await dead.head('objects', `orgs/${crypto.randomUUID()}/x/${crypto.randomUUID()}`).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(String((err as Error).message)).not.toContain(secretAccessKey)
    expect(String((err as Error).message)).not.toContain(accessKeyId)
    // Signing needs no server: a signed URL is made while the server is down.
    const signed = await dead.presignPut('objects', `orgs/${crypto.randomUUID()}/x/${crypto.randomUUID()}`, { expiresInSeconds: 60, contentType: 'text/plain', sizeBytes: 1 })
    expect(new URL(signed.url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host')
  })

  test('WEB-14: 150 ranged reads of 5 MiB in a row (the content route\'s reads) all come whole and right, each within 10 s; through the SDK an answer stopped coming after some 30 to 60', async () => {
    const store = s3()
    const MiB = 1024 * 1024
    const key = `orgs/${crypto.randomUUID()}/workspace_upload/${crypto.randomUUID()}`
    const body = new Uint8Array(randomBytes(20 * MiB))
    await store.put('objects', key, body, { contentType: 'application/octet-stream' })
    try {
      for (let i = 0; i < 150; i++) {
        const offset = (i % 4) * 5 * MiB
        const read = (async () => new Uint8Array(await new Response(await store.get('objects', key, { range: { offset, length: 5 * MiB } })).arrayBuffer()))()
        const got = await Promise.race([read, Bun.sleep(10_000).then(() => null)])
        expect(got === null ? `read ${i} did not finish in 10 s` : got.byteLength).toBe(5 * MiB)
        expect(Buffer.from(got!).equals(body.subarray(offset, offset + 5 * MiB))).toBe(true)
      }
    } finally {
      await store.deleteObject('objects', key)
    }
  }, 180_000)

  test('WEB-14: a whole read is made of ranges (1 MiB here): it comes back whole, a given version too, and an object written again during the read ends it with `changed`', async () => {
    const MiB = 1024 * 1024
    const store = createS3Store({ endpoint, publicEndpoint: null, region: env.OBJECT_STORAGE_REGION ?? 'us-east-1', buckets, accessKeyId, secretAccessKey, forcePathStyle: true, getRangeBytes: MiB })
    const key = `orgs/${crypto.randomUUID()}/workspace_upload/${crypto.randomUUID()}`
    const first = new Uint8Array(randomBytes(5 * MiB + 12_345))
    const put = await store.put('objects', key, first, { contentType: 'application/octet-stream' })
    try {
      const whole = new Uint8Array(await new Response(await store.get('objects', key)).arrayBuffer())
      expect(createHash('sha256').update(whole).digest('hex')).toBe(put.sha256)
      const reader = (await store.get('objects', key))!.getReader()
      await reader.read()
      const second = new Uint8Array(randomBytes(5 * MiB + 12_345))
      await store.put('objects', key, second, { contentType: 'application/octet-stream' })
      const err = await (async () => {
        for (;;) if ((await reader.read()).done) return null
      })().catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
      expect((err as ObjectStoreUnavailableError).reason).toBe('changed')
      // The first version, asked for by id, still reads whole after the new one.
      const pinned = new Uint8Array(await new Response(await store.get('objects', key, { versionId: put.versionId! })).arrayBuffer())
      expect(Buffer.from(pinned).equals(first)).toBe(true)
      const latest = new Uint8Array(await new Response(await store.get('objects', key)).arrayBuffer())
      expect(Buffer.from(latest).equals(second)).toBe(true)
    } finally {
      await store.deleteObject('objects', key)
    }
  }, 60_000)
  // PLT-17 M2: the upload flow against the real server, with the objects table in a fresh database.
  describe('objects (createUpload, PUT, complete, storage.verify, download) on the s3 driver', () => {
    let t: PlatformTestDb
    let objects: ObjectsService
    const ids = { org: Bun.randomUUIDv7(), user: Bun.randomUUIDv7() }
    const publicEndpoint = env.OBJECT_STORAGE_PUBLIC_ENDPOINT ?? endpoint
    const text = (s: string) => new TextEncoder().encode(s)
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

    beforeAll(async () => {
      t = await platformTestDb()
      await t.admin`insert into users (id, primary_email) values (${ids.user}, ${`s3-owner-${run}@acme.test`})`
      await t.admin`insert into organizations (id, slug, name) values (${ids.org}, ${`s3-${run}`}, 'S3 objects')`
      await t.admin`insert into memberships (org_id, user_id, role) values (${ids.org}, ${ids.user}, 'owner')`
      objects = createObjectsService({ db: t.db, store: s3(), env: 'test', queue: createJobQueue(t.db), classes: CLASSES })
    })
    afterAll(async () => {
      await t?.drop()
    })

    const createUpload = (declared: Uint8Array, o: { fileName?: string; service?: ObjectsService } = {}) =>
      t.db.withOrg(ids.org, (tx) =>
        (o.service ?? objects).createUpload(tx, { orgId: ids.org, class: 'dev_demo', fileName: o.fileName ?? 'hello.txt', contentType: 'text/plain', sizeBytes: declared.length, sha256: sha(declared), createdBy: ids.user }),
      )
    const complete = (id: string) => t.db.withOrg(ids.org, (tx) => objects.complete(tx, id, ids.user))
    const state = async (id: string) => (await t.admin`select state, reject_reason, version_id from objects where id = ${id}`)[0] as Record<string, unknown>
    /** The browser's PUT, as `curl -X PUT -H 'Content-Type: …' --data-binary …` sends it. */
    const putTo = (url: string, body: Uint8Array, contentType = 'text/plain') => fetch(url, { method: 'PUT', headers: { 'Content-Type': contentType }, body })
    const versionsOf = async (key: string) => {
      const page = await admin.send(new ListObjectVersionsCommand({ Bucket: buckets.objects, Prefix: key }))
      return [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].filter((v) => v.Key === key).length
    }

    test('a signed PUT on the public endpoint; the declared bytes are ready within 10 s and download as an attachment', async () => {
      const body = text('hello from the s3 driver')
      const { object, upload } = await createUpload(body, { fileName: `../../orgs/${Bun.randomUUIDv7()}/x` })
      const url = new URL(upload.url)
      expect(url.host).toBe(new URL(publicEndpoint).host)
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host')
      expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
      expect(object.key).toBe(`orgs/${ids.org}/dev_demo/${object.id}`)
      const started = Date.now()
      expect((await putTo(upload.url, body)).status).toBe(200)
      expect(await complete(object.id)).toEqual({ id: object.id, state: 'verifying' })
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'ready' })
      expect(Date.now() - started).toBeLessThan(10_000)
      expect((await state(object.id)).version_id).toBeTruthy()
      const link = await objects.downloadUrl(ids.org, object.id)
      expect(new URL(link.url).searchParams.get('X-Amz-Expires')).toBe('300')
      const res = await fetch(link.url)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-disposition')).toBe(`attachment; filename="x"; filename*=UTF-8''x`)
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(body)
    }, 30_000)

    test('EAS-4: a large file in parts that another process goes on with is ready, one version of it; one given up leaves no parts in the bucket', async () => {
      const file = new Uint8Array(randomBytes(OBJECT_PART_BYTES + 54_321))
      const begin = () => t.db.withOrg(ids.org, (tx) => objects.createUpload(tx, { orgId: ids.org, class: 'large_demo', fileName: 'film.mp4', contentType: 'video/mp4', sizeBytes: file.length, sha256: sha(file), createdBy: ids.user }))
      const send = (id: string, part: number, by = objects) => {
        const bytes = file.slice((part - 1) * OBJECT_PART_BYTES, part * OBJECT_PART_BYTES)
        return by.putPart(ids.org, id, ids.user, { part, sha256: sha(bytes), declaredLength: String(bytes.length), body: new Response(bytes).body })
      }
      const here = async (id: string) => (await t.db.withOrg(ids.org, (tx) => objects.partsOf(tx, id, ids.user))).here
      const open = async (key: string) => ((await admin.send(new ListMultipartUploadsCommand({ Bucket: buckets.objects }))).Uploads ?? []).filter((u) => u.Key === key).length
      const { object } = await begin()
      await send(object.id, 2)
      expect(await here(object.id)).toEqual([2])
      expect(await open(object.key)).toBe(1)
      await expect(complete(object.id)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'parts_missing', parts: 2 } })
      await send(object.id, 1, createObjectsService({ db: t.db, store: s3(), env: 'test', queue: createJobQueue(t.db), classes: CLASSES }))
      expect(await complete(object.id)).toEqual({ id: object.id, state: 'verifying' })
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'ready' })
      expect([await versionsOf(object.key), await open(object.key)]).toEqual([1, 0])
      expect(sha(new Uint8Array(await (await fetch((await objects.downloadUrl(ids.org, object.id)).url)).arrayBuffer()))).toBe(sha(file))

      const { object: left } = await begin()
      await send(left.id, 1)
      await t.db.withOrg(ids.org, (tx) => objects.delete(tx, ids.org, left.id))
      await objects.purge(ids.org, left.id)
      expect([await versionsOf(left.key), await open(left.key)]).toEqual([0, 0])
    }, 60_000)

    test('other bytes of the same length are rejected (checksum_mismatch) and no version is left', async () => {
      const { object, upload } = await createUpload(text('hello'))
      expect((await putTo(upload.url, text('jello'))).status).toBe(200)
      await complete(object.id)
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })
      expect(await versionsOf(object.key)).toBe(0)
    })

    test('more bytes than declared, or another Content-Type, is refused by the server (403); complete then rejects it as missing', async () => {
      const { object, upload } = await createUpload(text('hello'))
      expect((await putTo(upload.url, text('hello!'))).status).toBe(403)
      expect((await putTo(upload.url, text('hello'), 'text/html')).status).toBe(403)
      await complete(object.id)
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'rejected', reason: 'missing' })
      expect(await state(object.id)).toMatchObject({ state: 'rejected', reject_reason: 'missing' })
    })

    test('a signed PUT used again after ready changes nothing that is served (the link is pinned to the checked version)', async () => {
      const { object, upload } = await createUpload(text('first'))
      expect((await putTo(upload.url, text('first'))).status).toBe(200)
      await complete(object.id)
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'ready' })
      expect((await putTo(upload.url, text('evil!'))).status).toBe(200)
      expect(await versionsOf(object.key)).toBe(2)
      expect(await (await fetch((await objects.downloadUrl(ids.org, object.id)).url)).text()).toBe('first')
      expect(await new Response(await objects.read(ids.org, object.id)).text()).toBe('first')
    })

    test('a link changed in any way is refused: another key, a longer expiry, inline, another type, a flipped signature', async () => {
      const { object, upload } = await createUpload(text('mine'))
      expect((await putTo(upload.url, text('mine'))).status).toBe(200)
      await complete(object.id)
      await objects.verify(ids.org, object.id)
      const good = new URL((await objects.downloadUrl(ids.org, object.id)).url)
      expect((await fetch(good)).status).toBe(200)
      const edits: Array<(u: URL) => void> = [
        (u) => void (u.pathname = u.pathname.replace(ids.org, Bun.randomUUIDv7())),
        (u) => u.searchParams.set('X-Amz-Expires', '86400'),
        (u) => u.searchParams.set('response-content-disposition', 'inline'),
        (u) => u.searchParams.set('response-content-type', 'text/html'),
        (u) => u.searchParams.append('response-content-type', 'text/html'),
        (u) => {
          const s = u.searchParams.get('X-Amz-Signature') as string
          u.searchParams.set('X-Amz-Signature', `${s.slice(0, -1)}${s.endsWith('0') ? '1' : '0'}`)
        },
      ]
      for (const edit of edits) {
        const u = new URL(good)
        edit(u)
        expect((await fetch(u)).status).toBe(403)
      }
    })

    test('real expiry: a link of 2 seconds and a signed PUT of 2 seconds are refused after it', async () => {
      const { object, upload } = await createUpload(text('soon gone'))
      expect((await putTo(upload.url, text('soon gone'))).status).toBe(200)
      await complete(object.id)
      await objects.verify(ids.org, object.id)
      const short = await objects.downloadUrl(ids.org, object.id, { expiresInSeconds: 2 })
      const shortPut = await s3().presignPut('objects', `orgs/${ids.org}/dev_demo/${Bun.randomUUIDv7()}`, { expiresInSeconds: 2, contentType: 'text/plain', sizeBytes: 1 })
      expect((await fetch(short.url)).status).toBe(200)
      await Bun.sleep(3000)
      expect((await fetch(short.url)).status).toBe(403)
      expect((await putTo(shortPut.url, text('x'))).status).toBe(403)
    }, 20_000)

    test('the server stopped: signing still works, verify fails and the object stays verifying; back up, it becomes ready', async () => {
      const deadStore = createS3Store({ endpoint: 'http://127.0.0.1:9', publicEndpoint, region: 'us-east-1', buckets, accessKeyId, secretAccessKey, forcePathStyle: true, callTimeoutMs: 1500 })
      const dead = createObjectsService({ db: t.db, store: deadStore, env: 'test', queue: createJobQueue(t.db) })
      // A consumer route that creates an upload still answers: signing is local.
      const signedWhileDown = await createUpload(text('x'), { service: dead })
      expect(new URL(signedWhileDown.upload.url).host).toBe(new URL(publicEndpoint).host)

      const { object, upload } = await createUpload(text('survives'))
      expect((await putTo(upload.url, text('survives'))).status).toBe(200)
      await complete(object.id)
      await expect(dead.verify(ids.org, object.id)).rejects.toBeInstanceOf(ObjectStoreUnavailableError)
      expect((await state(object.id)).state).toBe('verifying')
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'ready' })
    }, 30_000)

    test('storage.ts demo on the s3 driver: ready, its key, one listed object, and a link that downloads demo.txt as an attachment', async () => {
      const out: string[] = []
      const err: string[] = []
      const code = await runStorage(
        ['demo', '--org', ids.org],
        {
          NEXGILE_ENV: 'development',
          DATABASE_URL: t.url,
          PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
          OBJECT_STORAGE_DRIVER: 's3',
          OBJECT_STORAGE_ENDPOINT: endpoint,
          OBJECT_STORAGE_PUBLIC_ENDPOINT: publicEndpoint,
          OBJECT_STORAGE_REGION: env.OBJECT_STORAGE_REGION ?? 'us-east-1',
          OBJECT_STORAGE_BUCKET: buckets.objects,
          OBJECT_STORAGE_EXPORTS_BUCKET: buckets.exports,
          OBJECT_STORAGE_ACCESS_KEY_ID: accessKeyId,
          OBJECT_STORAGE_SECRET_ACCESS_KEY: secretAccessKey,
        },
        { out: (l) => out.push(l), err: (l) => err.push(l) },
      )
      expect([code, err]).toEqual([0, []])
      const id = /^object ([0-9a-f-]{36}) ready$/.exec(out[0] ?? '')?.[1] as string
      expect(out.slice(1, 3)).toEqual([`key orgs/${ids.org}/dev_demo/${id}`, expect.stringMatching(new RegExp(`^listed \\d+ objects? under orgs/${ids.org}/dev_demo/$`))])
      const url = (out[3] ?? '').replace(/^download /, '')
      expect(new URL(url).host).toBe(new URL(publicEndpoint).host)
      expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('300')
      const res = await fetch(url)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-disposition')).toBe(`attachment; filename="demo.txt"; filename*=UTF-8''demo.txt`)
      expect(await res.text()).toBe(DEMO_TEXT)
      expect(out.join('\n')).not.toContain(secretAccessKey)
    }, 30_000)

    test('every key in the objects bucket matches orgs/<uuid>/<class>/<uuid>', async () => {
      const keys: string[] = []
      let token: string | undefined
      do {
        const page = await admin.send(new ListObjectsV2Command({ Bucket: buckets.objects, ContinuationToken: token }))
        keys.push(...(page.Contents ?? []).map((c) => c.Key as string))
        token = page.NextContinuationToken
      } while (token)
      expect(keys.length).toBeGreaterThan(0)
      for (const k of keys) expect(k).toMatch(/^orgs\/[0-9a-f-]{36}\/[a-z_]+\/[0-9a-f-]{36}$/)
    })
  })
  // PLT-17 M3: deletion with versions here and in a replica bucket, the bucket settings check, the sweep, and the logs.
  describe('lifecycle and operations on the s3 driver', () => {
    let t: PlatformTestDb
    const replicaBucket = `nexgile-test-replica-${run}`
    const ids = { org: Bun.randomUUIDv7(), user: Bun.randomUUIDv7() }
    const publicEndpoint = env.OBJECT_STORAGE_PUBLIC_ENDPOINT ?? endpoint
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const metrics = createStorageMetrics(new MetricsRegistry())
    const text = (s: string) => new TextEncoder().encode(s)
    const store = () => instrumentStore(s3(), { metrics, log: log.logger, bucketNames: buckets })
    const replica = (secret = secretAccessKey) =>
      instrumentStore(
        createS3Store({ endpoint, publicEndpoint: null, region: env.OBJECT_STORAGE_REGION ?? 'us-east-1', buckets: { objects: replicaBucket, exports: replicaBucket }, accessKeyId, secretAccessKey: secret, forcePathStyle: true, callTimeoutMs: 5000 }),
        { metrics, log: log.logger },
      )
    const versionsUnder = async (bucket: string, prefix: string) => {
      const page = await admin.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: prefix }))
      return (page.Versions?.length ?? 0) + (page.DeleteMarkers?.length ?? 0)
    }

    beforeAll(async () => {
      t = await platformTestDb()
      await t.admin`insert into users (id, primary_email) values (${ids.user}, ${`s3-life-${run}@acme.test`})`
      await t.admin`insert into organizations (id, slug, name) values (${ids.org}, ${`s3-life-${run}`}, 'S3 lifecycle')`
      await t.admin`insert into memberships (org_id, user_id, role) values (${ids.org}, ${ids.user}, 'owner')`
      await admin.send(new CreateBucketCommand({ Bucket: replicaBucket }))
      await admin.send(new PutBucketVersioningCommand({ Bucket: replicaBucket, VersioningConfiguration: { Status: 'Enabled' } }))
    })
    afterAll(async () => {
      for (;;) {
        const page = await admin.send(new ListObjectVersionsCommand({ Bucket: replicaBucket, MaxKeys: 1000 })).catch(() => null)
        const all = [...(page?.Versions ?? []), ...(page?.DeleteMarkers ?? [])].map((v) => ({ Key: v.Key as string, VersionId: v.VersionId as string }))
        if (all.length === 0) break
        await admin.send(new DeleteObjectsCommand({ Bucket: replicaBucket, Delete: { Objects: all, Quiet: true } }))
      }
      await admin.send(new DeleteBucketCommand({ Bucket: replicaBucket })).catch(() => undefined)
      await t?.drop()
    })

    /** `count` ready objects of the organisation with two versions each, here and in the replica. */
    async function readyObjects(count: number): Promise<string[]> {
      const keys: string[] = []
      for (let i = 0; i < count; i++) {
        const id = Bun.randomUUIDv7()
        const key = `orgs/${ids.org}/dev_demo/${id}`
        await t.admin`insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state, created_by, ready_at)
          values (${id}, ${ids.org}, 'dev_demo', 'objects', ${key}, 'x.txt', 'text/plain', 2, 'ready', ${ids.user}, now())`
        for (const s of [store(), replica()]) for (const v of ['v1', 'v2']) await s.put('objects', key, text(v), { contentType: 'text/plain' })
        keys.push(key)
      }
      return keys
    }

    test('deleteForOrg: 3 objects with 2 versions each here and in the replica leave no version and no row; a second run deletes nothing', async () => {
      await readyObjects(3)
      const prefix = orgPrefix(ids.org)
      expect(await versionsUnder(buckets.objects, prefix)).toBe(6)
      expect(await versionsUnder(replicaBucket, prefix)).toBe(6)
      const hooks = createDeletionHooks({ db: t.db, store: store(), replica: replica(), classes: OBJECT_CLASSES, log: log.logger })
      expect(await hooks.deleteForOrg(ids.org)).toEqual({ objects: 3, versions: 6, replicaVersions: 6, rows: 3 })
      expect(await versionsUnder(buckets.objects, prefix)).toBe(0)
      expect(await versionsUnder(replicaBucket, prefix)).toBe(0)
      expect((await t.admin`select count(*)::int as n from objects where org_id = ${ids.org}`)[0]!.n).toBe(0)
      expect(await hooks.deleteForOrg(ids.org)).toEqual({ objects: 0, versions: 0, replicaVersions: 0, rows: 0 })
    }, 60_000)

    test('a replica that refuses the delete (wrong key) fails the step and keeps the rows; with the right key the retry finishes', async () => {
      await readyObjects(1)
      const refusing = createDeletionHooks({ db: t.db, store: store(), replica: replica('not-the-secret-key-of-this-server'), classes: OBJECT_CLASSES, log: log.logger })
      await expect(refusing.deleteForOrg(ids.org)).rejects.toBeInstanceOf(ObjectStoreUnavailableError)
      expect((await t.admin`select count(*)::int as n from objects where org_id = ${ids.org}`)[0]!.n).toBe(1)
      expect(await versionsUnder(replicaBucket, orgPrefix(ids.org))).toBe(2)
      const ok = createDeletionHooks({ db: t.db, store: store(), replica: replica(), classes: OBJECT_CLASSES, log: log.logger })
      expect(await ok.deleteForOrg(ids.org)).toEqual({ objects: 0, versions: 0, replicaVersions: 2, rows: 1 })
      expect(await versionsUnder(replicaBucket, orgPrefix(ids.org))).toBe(0)
    }, 60_000)

    test('deleteForOrg over 1,200 objects (more than one 1,000-key page) leaves none', async () => {
      const prefix = orgPrefix(ids.org)
      const s = store()
      const keys = Array.from({ length: 1200 }, () => `${prefix}bulk/${crypto.randomUUID()}`)
      for (let i = 0; i < keys.length; i += 50) await Promise.all(keys.slice(i, i + 50).map((k) => s.put('objects', k, text('x'), { contentType: 'text/plain' })))
      const hooks = createDeletionHooks({ db: t.db, store: s, replica: null, classes: OBJECT_CLASSES, log: log.logger })
      expect(await hooks.deleteForOrg(ids.org)).toMatchObject({ objects: 1200, versions: 1200 })
      expect(await versionsUnder(buckets.objects, prefix)).toBe(0)
    }, 180_000)

    test('storage.sweep on the s3 driver: an expired object loses every version here and in the replica', async () => {
      const [key] = await readyObjects(1)
      await t.admin`update objects set expires_at = now() - interval '1 minute' where org_id = ${ids.org}`
      const r = await sweepStorage({ db: t.db, store: store(), replica: replica(), classes: OBJECT_CLASSES, log: log.logger }, { now: new Date() })
      expect(r).toMatchObject({ expired: 1, deleted: 1, versionsDeleted: 2, replicaVersionsDeleted: 2, failed: 0 })
      expect(await versionsUnder(buckets.objects, key!)).toBe(0)
      expect(await versionsUnder(replicaBucket, key!)).toBe(0)
    }, 60_000)

    describe('scripts/storage.ts check', () => {
      const origin = 'http://localhost:5180'
      const checkEnv = {
        NEXGILE_ENV: 'test',
        DATABASE_URL: 'postgres://nexgile_app:unused@127.0.0.1:1/nexgile',
        PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
        PLATFORM_PUBLIC_URL: origin,
        OBJECT_STORAGE_DRIVER: 's3',
        OBJECT_STORAGE_ENDPOINT: endpoint,
        OBJECT_STORAGE_PUBLIC_ENDPOINT: publicEndpoint,
        OBJECT_STORAGE_REGION: env.OBJECT_STORAGE_REGION ?? 'us-east-1',
        OBJECT_STORAGE_BUCKET: buckets.objects,
        OBJECT_STORAGE_EXPORTS_BUCKET: buckets.exports,
        OBJECT_STORAGE_ACCESS_KEY_ID: accessKeyId,
        OBJECT_STORAGE_SECRET_ACCESS_KEY: secretAccessKey,
      }
      const check = async () => {
        const out: string[] = []
        const err: string[] = []
        const code = await runStorage(['check'], checkEnv, { out: (l) => out.push(l), err: (l) => err.push(l) })
        return { code, out, err: err.join('\n') }
      }
      const abort = { ID: 'abort-incomplete-multipart-uploads', Status: 'Enabled' as const, Filter: { Prefix: '' }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }
      const objectsLifecycle = { Rules: [abort, { ID: 'expire-noncurrent-versions', Status: 'Enabled' as const, Filter: { Prefix: '' }, NoncurrentVersionExpiration: { NoncurrentDays: 35 } }] }
      const block = { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true }

      beforeAll(async () => {
        for (const bucket of [buckets.objects, buckets.exports]) {
          await admin.send(new PutPublicAccessBlockCommand({ Bucket: bucket, PublicAccessBlockConfiguration: block }))
          await admin.send(new PutBucketEncryptionCommand({ Bucket: bucket, ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] } }))
        }
        await admin.send(new PutBucketLifecycleConfigurationCommand({ Bucket: buckets.objects, LifecycleConfiguration: objectsLifecycle }))
        await admin.send(
          new PutBucketLifecycleConfigurationCommand({
            Bucket: buckets.exports,
            LifecycleConfiguration: { Rules: [abort, { ID: 'expire-exports', Status: 'Enabled', Filter: { Prefix: '' }, Expiration: { Days: 8 } }] },
          }),
        )
        await admin.send(new PutBucketCorsCommand({ Bucket: buckets.objects, CORSConfiguration: { CORSRules: [{ AllowedMethods: ['PUT'], AllowedOrigins: [origin], AllowedHeaders: ['content-type'], ExposeHeaders: ['ETag'] }] } }))
        await admin.send(new PutBucketCorsCommand({ Bucket: buckets.exports, CORSConfiguration: { CORSRules: [{ AllowedMethods: ['PUT', 'GET'], AllowedOrigins: [origin], AllowedHeaders: ['content-type'] }] } }))
      })

      test('passes on correctly set buckets (every line ok), with NEXGILE_ENV=test where nothing is only a warning', async () => {
        const r = await check()
        expect(r.out.filter((l) => !l.startsWith('ok '))).toEqual([])
        expect(r.out).toHaveLength(14)
        expect(r.code).toBe(0)
        expect([...r.out, r.err].join('\n')).not.toContain(secretAccessKey)
      })

      test('fails naming the setting: versioning off on objects, the lifecycle rule missing, public access allowed', async () => {
        await admin.send(new PutBucketVersioningCommand({ Bucket: buckets.objects, VersioningConfiguration: { Status: 'Suspended' } }))
        try {
          const r = await check()
          expect(r.code).toBe(1)
          expect(r.out.filter((l) => l.startsWith('error '))).toEqual([`error ${buckets.objects} versioning: must be Enabled (is Suspended)`])
        } finally {
          await admin.send(new PutBucketVersioningCommand({ Bucket: buckets.objects, VersioningConfiguration: { Status: 'Enabled' } }))
        }
        await admin.send(new DeleteBucketLifecycleCommand({ Bucket: buckets.objects }))
        try {
          const r = await check()
          expect(r.code).toBe(1)
          expect(r.out.filter((l) => l.startsWith('error ')).map((l) => l.split(':')[0])).toEqual([`error ${buckets.objects} lifecycle`])
        } finally {
          await admin.send(new PutBucketLifecycleConfigurationCommand({ Bucket: buckets.objects, LifecycleConfiguration: objectsLifecycle }))
        }
        await admin.send(new PutPublicAccessBlockCommand({ Bucket: buckets.exports, PublicAccessBlockConfiguration: { ...block, BlockPublicPolicy: false, RestrictPublicBuckets: false } }))
        try {
          const r = await check()
          expect(r.code).toBe(1)
          expect(r.out.filter((l) => l.startsWith('error '))).toEqual([`error ${buckets.exports} public_access_block: must be on: BlockPublicPolicy, RestrictPublicBuckets`])
        } finally {
          await admin.send(new PutPublicAccessBlockCommand({ Bucket: buckets.exports, PublicAccessBlockConfiguration: block }))
        }
        expect((await check()).code).toBe(0)
      }, 60_000)
    })

    test('no log line of these tests carries a signature other than [REDACTED], a credential or a signed URL', async () => {
      // Signed URLs were made and used above; failures were logged (the refusing replica).
      expect(log.entries().some((e) => e.event === 'storage_operation_failed')).toBe(true)
      const lines = log.lines.join('\n')
      expect(lines).not.toMatch(/X-Amz-Signature=(?!\[REDACTED\])/)
      expect(lines).not.toContain('X-Amz-Credential')
      expect(lines).not.toContain(secretAccessKey)
      expect(lines).not.toContain('not-the-secret-key-of-this-server')
    })
  })
})

// PLT-17: what an outage of the local server does. It stops and restarts the stack's container, so it runs only when
// asked (NEXGILE_DEV_STACK_TESTS=1), on its own (`bun run test:platform object-storage` with nothing else running).
const outage = skipReason === null && env.NEXGILE_DEV_STACK_TESTS === '1'
describe.skipIf(!outage)('an outage of the local S3-compatible server (NEXGILE_DEV_STACK_TESTS=1)', () => {
  const container = env.NEXGILE_DEV_S3_CONTAINER ?? 'nexgile-dev-s3-1'
  const docker = async (...args: string[]) => {
    const p = Bun.spawn(['docker', ...args], { stdout: 'pipe', stderr: 'pipe' })
    if ((await p.exited) !== 0) throw new Error(`docker ${args[0]} failed: ${await new Response(p.stderr).text()}`)
  }
  const healthy = async () => {
    for (let i = 0; i < 60; i++) {
      if (await fetch(new URL('/healthz', endpoint), { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)) return
      await Bun.sleep(1000)
    }
    throw new Error('the S3-compatible server did not come back')
  }
  const outageBuckets = { objects: `nexgile-test-outage-objects-${run}`, exports: `nexgile-test-outage-exports-${run}` }

  test('/readyz 503 within three checks, complete leaves verifying and its job retries, signing still works; started again, the object becomes ready', async () => {
    await admin.send(new CreateBucketCommand({ Bucket: outageBuckets.objects }))
    await admin.send(new PutBucketVersioningCommand({ Bucket: outageBuckets.objects, VersioningConfiguration: { Status: 'Enabled' } }))
    await admin.send(new CreateBucketCommand({ Bucket: outageBuckets.exports }))
    const t = await platformTestDb()
    const ids = { org: Bun.randomUUIDv7(), user: Bun.randomUUIDv7() }
    await t.admin`insert into users (id, primary_email) values (${ids.user}, ${`outage-${run}@acme.test`})`
    await t.admin`insert into organizations (id, slug, name) values (${ids.org}, ${`outage-${run}`}, 'Outage')`
    const storageEnv = {
      OBJECT_STORAGE_DRIVER: 's3',
      OBJECT_STORAGE_ENDPOINT: endpoint,
      OBJECT_STORAGE_PUBLIC_ENDPOINT: env.OBJECT_STORAGE_PUBLIC_ENDPOINT ?? endpoint,
      OBJECT_STORAGE_BUCKET: outageBuckets.objects,
      OBJECT_STORAGE_EXPORTS_BUCKET: outageBuckets.exports,
      OBJECT_STORAGE_ACCESS_KEY_ID: accessKeyId,
      OBJECT_STORAGE_SECRET_ACCESS_KEY: secretAccessKey,
    }
    const p = spawnOnDb(t.url, { PLATFORM_ROLE: 'api,worker', PLATFORM_JOBS_POLL_MS: '200', ...storageEnv })
    const store = createS3Store({ endpoint, publicEndpoint: storageEnv.OBJECT_STORAGE_PUBLIC_ENDPOINT, region: 'us-east-1', buckets: outageBuckets, accessKeyId, secretAccessKey, forcePathStyle: true, callTimeoutMs: 3000 })
    const objects = createObjectsService({ db: t.db, store, env: 'test', queue: createJobQueue(t.db) })
    let stopped = false
    try {
      const { publicPort } = await p.waitForListening(30_000)
      const readyz = async () => (await fetch(`http://127.0.0.1:${publicPort}/readyz`)).status
      expect(await readyz()).toBe(200)
      const body = new TextEncoder().encode('outlives the outage')
      const created = await t.db.withOrg(ids.org, (tx) =>
        objects.createUpload(tx, { orgId: ids.org, class: 'dev_demo', fileName: 'o.txt', contentType: 'text/plain', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), createdBy: ids.user }),
      )
      expect((await fetch(created.upload.url, { method: 'PUT', headers: created.upload.headers, body })).status).toBe(200)

      await docker('stop', container)
      stopped = true
      const down = Date.now()
      let notReady = -1
      for (let i = 0; i < 30 && notReady < 0; i++) {
        if ((await readyz()) === 503) notReady = Date.now() - down
        else await Bun.sleep(200)
      }
      console.log(`[object-storage] /readyz 503 after ${notReady} ms`)
      expect(notReady).toBeGreaterThanOrEqual(0)
      expect(notReady).toBeLessThan(3 * 2000 + 1000)
      // Signing is local: a consumer's createUpload still answers.
      const signed = await t.db.withOrg(ids.org, (tx) =>
        objects.createUpload(tx, { orgId: ids.org, class: 'dev_demo', fileName: 'later.txt', contentType: 'text/plain', sizeBytes: 1, sha256: '0'.repeat(64), createdBy: ids.user }),
      )
      expect(signed.upload.url).toContain('X-Amz-Signature=')
      // complete: verifying, and the worker's storage.verify fails and is retried.
      await t.db.withOrg(ids.org, (tx) => objects.complete(tx, created.object.id, ids.user))
      let job: Record<string, unknown> | undefined
      for (let i = 0; i < 100; i++) {
        job = (await t.admin`select status, attempts, last_error from jobs where kind = 'storage.verify' and payload->>'object_id' = ${created.object.id}`)[0] as Record<string, unknown>
        if (job && Number(job.attempts) >= 1 && job.status === 'failed') break
        await Bun.sleep(200)
      }
      expect(job).toMatchObject({ status: 'failed', attempts: 1 })
      expect(String(job?.last_error)).not.toContain('X-Amz')
      expect(String(job?.last_error)).not.toContain(secretAccessKey)
      expect((await t.admin`select state from objects where id = ${created.object.id}`)[0]!.state).toBe('verifying')

      await docker('start', container)
      stopped = false
      await healthy()
      // The retry comes after PLT-02's backoff (20 s after the first failure); no manual step.
      let state = 'verifying'
      for (let i = 0; i < 90 && state !== 'ready'; i++) {
        await Bun.sleep(1000)
        state = (await t.admin`select state from objects where id = ${created.object.id}`)[0]!.state as string
      }
      expect(state).toBe('ready')
      expect(await readyz()).toBe(200)
      expect(p.lines.join('\n')).not.toContain(secretAccessKey)
    } finally {
      if (stopped) await docker('start', container).catch(() => undefined)
      await healthy().catch(() => undefined)
      p.kill('SIGKILL')
      await p.exited
      await t.drop()
      for (const bucket of Object.values(outageBuckets)) {
        for (;;) {
          const page = await admin.send(new ListObjectVersionsCommand({ Bucket: bucket, MaxKeys: 1000 })).catch(() => null)
          const all = [...(page?.Versions ?? []), ...(page?.DeleteMarkers ?? [])].map((v) => ({ Key: v.Key as string, VersionId: v.VersionId as string }))
          if (all.length === 0) break
          await admin.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: all, Quiet: true } }))
        }
        await admin.send(new DeleteBucketCommand({ Bucket: bucket })).catch(() => undefined)
      }
    }
  }, 240_000)
})
