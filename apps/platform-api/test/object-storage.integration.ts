/**
 * Object storage against the local stack's S3-compatible server (PLT-17, OPS-01's SeaweedFS on :9500): the store
 * contract for the `s3` driver, in two buckets this file creates and removes (a versioned `objects` and a plain
 * `exports`), and (M2) the upload flow with a real signed PUT, verification, pinned downloads, edited and expired
 * links, and a server that stops, with the objects table in a fresh database (TEST_DATABASE_URL). It reads the `OBJECT_STORAGE_*` values from the environment (`set -a; . infra/.env.local; set +a`) and
 * skips with a printed reason when they are missing or the server does not answer.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command, ListObjectVersionsCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import { createJobQueue } from '@nexgile/db'
import { DEMO_TEXT, runStorage } from '../scripts/storage.ts'
import { TEST_MASTER_KEY } from '../src/config.ts'
import { ObjectStoreUnavailableError } from '../src/modules/storage/object-store.ts'
import { createObjectsService, type ObjectsService } from '../src/modules/storage/objects-service.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'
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
      objects = createObjectsService({ db: t.db, store: s3(), env: 'test', queue: createJobQueue(t.db) })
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
})
