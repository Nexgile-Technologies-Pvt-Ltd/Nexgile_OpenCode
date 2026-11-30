/**
 * Object storage against the local stack's S3-compatible server (PLT-17, OPS-01's SeaweedFS on :9500): the store
 * contract for the `s3` driver, in two buckets this file creates and removes (a versioned `objects` and a plain
 * `exports`). It reads the `OBJECT_STORAGE_*` values from the environment (`set -a; . infra/.env.local; set +a`) and
 * skips with a printed reason when they are missing or the server does not answer.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectVersionsCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import { ObjectStoreUnavailableError } from '../src/modules/storage/object-store.ts'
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
})
