/**
 * Object storage operations without a database (PLT-17 M3): deleting a key here and in the replica, the helpers of
 * storage.sweep, the instrumented store (metrics and a failure log line with no URL or credential), and the bucket
 * settings check against a stand-in S3 client. The sweep, usage and deletion hooks over PostgreSQL (fake clock) are in
 * test/storage-lifecycle.integration.ts; against the local S3-compatible server in test/object-storage.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { S3Client } from '@aws-sdk/client-s3'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { checkBuckets, formatCheckLine, type CheckLine } from '../bucket-check.ts'
import { deleteEverywhere, mapLimit, uuidArray, VERIFY_TIMEOUT_MS } from '../lifecycle.ts'
import { createMemoryStore } from '../local-stores.ts'
import { createStorageMetrics, instrumentStore } from '../metrics.ts'
import { ObjectStoreUnavailableError, type ObjectStore } from '../object-store.ts'

const key = () => `orgs/${crypto.randomUUID()}/dev_demo/${crypto.randomUUID()}`
const text = (s: string) => new TextEncoder().encode(s)

describe('deleting a key everywhere', () => {
  test('every version here and, for the objects bucket, in the replica; exports have no replica', async () => {
    const store = createMemoryStore({ baseUrl: 'http://localhost:8080' })
    const replica = createMemoryStore({ baseUrl: 'http://localhost:8080' })
    const k = key()
    for (const s of [store, replica]) {
      await s.put('objects', k, text('v1'), { contentType: 'text/plain' })
      await s.put('objects', k, text('v2'), { contentType: 'text/plain' })
    }
    expect(await deleteEverywhere({ store, replica }, 'objects', k)).toEqual({ versions: 2, replicaVersions: 2 })
    expect(await store.head('objects', k)).toBeNull()
    expect(await replica.head('objects', k)).toBeNull()
    // Again: nothing left, nothing to do.
    expect(await deleteEverywhere({ store, replica }, 'objects', k)).toEqual({ versions: 0, replicaVersions: 0 })
    const e = key()
    await store.put('exports', e, text('x'), { contentType: 'text/plain' })
    expect(await deleteEverywhere({ store, replica }, 'exports', e)).toEqual({ versions: 1, replicaVersions: 0 })
  })

  test('a replica that refuses fails the delete (the caller retries), after the primary is gone', async () => {
    const store = createMemoryStore({ baseUrl: 'http://localhost:8080' })
    const replica: ObjectStore = { ...createMemoryStore({ baseUrl: 'http://localhost:8080' }), deleteObject: async () => Promise.reject(new ObjectStoreUnavailableError('delete', 'objects', 'AccessDenied')) }
    const k = key()
    await store.put('objects', k, text('v1'), { contentType: 'text/plain' })
    await expect(deleteEverywhere({ store, replica }, 'objects', k)).rejects.toThrow('AccessDenied')
    expect(await store.head('objects', k)).toBeNull()
  })
})

describe('sweep helpers', () => {
  test('mapLimit keeps the order and never runs more than the limit at once', async () => {
    let running = 0
    let most = 0
    const out = await mapLimit([5, 1, 4, 2, 3, 0, 6], 3, async (n) => {
      running++
      most = Math.max(most, running)
      await Bun.sleep(n)
      running--
      return n * 10
    })
    expect(out).toEqual([50, 10, 40, 20, 30, 0, 60])
    expect(most).toBe(3)
    expect(await mapLimit([], 4, async () => 1)).toEqual([])
  })

  test('uuidArray: a Postgres array literal of ids, and nothing else', () => {
    const a = crypto.randomUUID()
    const b = crypto.randomUUID()
    expect(uuidArray([a, b])).toBe(`{${a},${b}}`)
    expect(uuidArray([])).toBe('{}')
    for (const bad of ["x'; drop table objects; --", `${a},${b}`, '{}']) expect(() => uuidArray([bad])).toThrow('not an id')
  })

  test('a verification is closed after 2 hours', () => {
    expect(VERIFY_TIMEOUT_MS).toBe(7_200_000)
  })
})

describe('the instrumented store', () => {
  test('times every call; a failure is counted and logged with the operation, the bucket name and the code only', async () => {
    const registry = new MetricsRegistry()
    const metrics = createStorageMetrics(registry)
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const memory = createMemoryStore({ baseUrl: 'http://localhost:8080' })
    const secretish = 'X-Amz-Signature=abcdef0123456789' // gitleaks:allow: a test value, not a secret (OPS-05)
    const failing: ObjectStore = { ...memory, head: async () => Promise.reject(new ObjectStoreUnavailableError('head', 'objects', `NoSuchBucket https://s3.example.com/b?${secretish}`)) }
    const store = instrumentStore(failing, { metrics, log: log.logger, bucketNames: { objects: 'acme-objects', exports: 'acme-exports' } })
    const k = key()
    await store.put('objects', k, text('hello'), { contentType: 'text/plain' })
    await store.presignGet('objects', k, { expiresInSeconds: 60, downloadName: 'a.txt', contentType: 'text/plain' })
    await expect(store.head('objects', k)).rejects.toBeInstanceOf(ObjectStoreUnavailableError)
    // A programming error (a bad key) is not a storage failure.
    await expect(store.get('objects', '../x')).rejects.toBeInstanceOf(TypeError)
    expect(metrics.errors.get({ op: 'head' })).toBe(1)
    expect(metrics.errors.get({ op: 'get' })).toBe(0)
    const text_ = registry.render()
    expect(text_).toContain('storage_operation_seconds_count{op="put"} 1')
    expect(text_).toContain('storage_operation_seconds_count{op="presign_get"} 1')
    const failed = log.entries().filter((e) => e.event === 'storage_operation_failed')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatchObject({ op: 'head', bucket: 'acme-objects', level: 'warn' })
    expect(String(failed[0]!.code)).not.toContain('?')
    expect(log.lines.join('\n')).not.toContain('abcdef0123456789')
    // The development store's own signed-URL handler stays reachable through the wrapper (the dev route needs it).
    expect(typeof (store as { handleSigned?: unknown }).handleSigned).toBe('function')
  })
})

describe('the bucket settings check', () => {
  /** A stand-in S3 client: each command's answer by its name, or an error name to throw. */
  const client = (answers: Record<string, Record<string, unknown> | string>) =>
    ({
      async send(command: { constructor: { name: string }; input: { Bucket: string } }) {
        const name = command.constructor.name.replace(/Command$/, '')
        const a = answers[`${command.input.Bucket}:${name}`] ?? answers[name]
        if (typeof a === 'string') throw Object.assign(new Error(a), { name: a })
        return a ?? {}
      },
    }) as unknown as S3Client
  const good = {
    HeadBucket: {},
    'o:GetBucketVersioning': { Status: 'Enabled' },
    'e:GetBucketVersioning': {},
    GetPublicAccessBlock: { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } },
    GetBucketEncryption: { ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'aws:kms' } }] } },
    'o:GetBucketLifecycleConfiguration': { Rules: [{ Status: 'Enabled', AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }, { Status: 'Enabled', NoncurrentVersionExpiration: { NoncurrentDays: 35 } }] },
    'e:GetBucketLifecycleConfiguration': { Rules: [{ Status: 'Enabled', AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }, { Status: 'Enabled', Expiration: { Days: 8 } }] },
    'o:GetBucketCors': { CORSRules: [{ AllowedMethods: ['PUT'], AllowedOrigins: ['https://app.example.com'], AllowedHeaders: ['content-type'] }] },
    'e:GetBucketCors': { CORSRules: [{ AllowedMethods: ['PUT', 'GET'], AllowedOrigins: ['https://app.example.com'], AllowedHeaders: ['content-type'] }] },
  }
  const anonymous403 = (async () => new Response('denied', { status: 403 })) as unknown as typeof fetch
  const run = (answers: Record<string, Record<string, unknown> | string>, env: 'development' | 'production' = 'production', f = anonymous403) =>
    checkBuckets({ client: client(answers), buckets: { objects: 'o', exports: 'e' }, endpoint: 'https://s3.example.com', publicOrigin: 'https://app.example.com', env, fetch: f })
  const levels = (lines: CheckLine[]) => Object.fromEntries(lines.map((l) => [`${l.bucket} ${l.setting}`, l.level]))

  test('a correctly set pair of buckets: every setting ok', async () => {
    const lines = await run(good)
    expect(lines).toHaveLength(14)
    expect(lines.filter((l) => l.level !== 'ok').map(formatCheckLine)).toEqual([])
    expect(formatCheckLine(lines[1]!)).toBe('ok o versioning: Enabled')
  })

  test('each wrong setting is an error that names its bucket and setting', async () => {
    const lines = await run({
      ...good,
      'o:GetBucketVersioning': { Status: 'Suspended' },
      'e:GetBucketVersioning': { Status: 'Enabled' },
      GetPublicAccessBlock: { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: false, BlockPublicPolicy: true, RestrictPublicBuckets: true } },
      'o:GetBucketLifecycleConfiguration': 'NoSuchLifecycleConfiguration',
      'e:GetBucketCors': { CORSRules: [{ AllowedMethods: ['PUT', 'GET', 'DELETE'], AllowedOrigins: ['https://app.example.com', 'https://evil.example.com'], AllowedHeaders: ['content-type'] }] },
    }, 'production', (async () => new Response('open', { status: 200 })) as unknown as typeof fetch)
    expect(lines.filter((l) => l.level === 'error').map(formatCheckLine)).toEqual([
      'error o versioning: must be Enabled (is Suspended)',
      'error o public_access_block: must be on: IgnorePublicAcls',
      'error o anonymous_access: anonymous requests got 200 and 200, expected 403',
      'error o lifecycle: no lifecycle rules (NoSuchLifecycleConfiguration)',
      'error e versioning: must be off for short-lived objects (is Enabled)',
      'error e public_access_block: must be on: IgnorePublicAcls',
      'error e anonymous_access: anonymous requests got 200 and 200, expected 403',
      'error e cors: DELETE must not be allowed from browsers; other origins are allowed (https://app.example.com, https://evil.example.com)',
    ])
  })

  test('in development a missing encryption key and lifecycle rule are warnings; a missing bucket is an error everywhere', async () => {
    const answers = { ...good, GetBucketEncryption: 'ServerSideEncryptionConfigurationNotFoundError', 'e:GetBucketLifecycleConfiguration': { Rules: [] } }
    expect(levels(await run(answers, 'development'))).toMatchObject({ 'o encryption': 'warning', 'e encryption': 'warning', 'e lifecycle': 'warning' })
    expect(levels(await run(answers, 'production'))).toMatchObject({ 'o encryption': 'error', 'e encryption': 'error', 'e lifecycle': 'error' })
    const missing = await run({ ...good, 'e:HeadBucket': 'NotFound' }, 'development')
    expect(missing.filter((l) => l.bucket === 'e').map(formatCheckLine)).toEqual(['error e exists: the exports bucket does not answer (NotFound)'])
  })
})
