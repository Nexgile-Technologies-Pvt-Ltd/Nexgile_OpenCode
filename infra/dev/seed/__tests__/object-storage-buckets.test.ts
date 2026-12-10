/**
 * OPS-01 step 8: the `object-storage-buckets` seed. The bucket plan (PLT-17 step 10), and the
 * seed's handling of what a server accepts, against a recording stand-in for the S3 client (the
 * real S3-compatible server is covered by stack.integration.test.ts): a lifecycle rule the server
 * refuses is a warning naming it, a refused versioning or CORS call fails the seed, a missing
 * PutPublicAccessBlock is replaced by the anonymous-request check, and an anonymous request that
 * is not refused fails the seed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import type { S3Client } from '@aws-sdk/client-s3'
import { applyBucketPlan, bucketPlan, bucketsPresent, objectStorageBuckets, objectStorageSettings, webOrigin } from '../object-storage-buckets.ts'

const STACK_ENV = {
  OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9500',
  OBJECT_STORAGE_REGION: 'us-east-1',
  OBJECT_STORAGE_BUCKET: 'nexgile-dev-objects',
  OBJECT_STORAGE_EXPORTS_BUCKET: 'nexgile-dev-exports',
  OBJECT_STORAGE_FORCE_PATH_STYLE: 'true',
  PLATFORM_PUBLIC_URL: 'http://localhost:5180',
}

describe('bucket plan', () => {
  it('holds PLT-17 step 10\'s settings for both buckets', () => {
    const [objects, exportsBucket] = bucketPlan(STACK_ENV)
    expect(objects!.name).toBe('nexgile-dev-objects')
    expect(objects!.versioned).toBe(true)
    expect(objects!.cors).toEqual([{ ID: 'web-upload', AllowedOrigins: ['http://localhost:5180'], AllowedMethods: ['PUT'], AllowedHeaders: ['content-type'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 3000 }])
    expect(objects!.lifecycle.map(r => [r.ID, r.AbortIncompleteMultipartUpload?.DaysAfterInitiation ?? r.NoncurrentVersionExpiration?.NoncurrentDays ?? r.Expiration?.Days])).toEqual([
      ['abort-incomplete-multipart-uploads', 1],
      ['expire-noncurrent-versions', 35],
    ])
    expect(exportsBucket!.name).toBe('nexgile-dev-exports')
    expect(exportsBucket!.versioned).toBe(false)
    expect(exportsBucket!.cors[0]!.AllowedMethods).toEqual(['PUT', 'GET'])
    expect(exportsBucket!.cors[0]!.AllowedOrigins).toEqual(['http://localhost:5180'])
    expect(exportsBucket!.lifecycle.map(r => [r.ID, r.AbortIncompleteMultipartUpload?.DaysAfterInitiation ?? r.Expiration?.Days])).toEqual([
      ['abort-incomplete-multipart-uploads', 1],
      ['expire-exports', 8],
    ])
    for (const rule of [...objects!.lifecycle, ...exportsBucket!.lifecycle]) expect(rule.Status).toBe('Enabled')
  })

  it('takes the names, the endpoint and the web origin from the stack\'s values', () => {
    const plan = bucketPlan({ ...STACK_ENV, OBJECT_STORAGE_BUCKET: 'a-objects', OBJECT_STORAGE_EXPORTS_BUCKET: 'a-exports', PLATFORM_PUBLIC_URL: 'http://localhost:6180/some/path' })
    expect(plan.map(b => b.name)).toEqual(['a-objects', 'a-exports'])
    expect(plan[0]!.cors[0]!.AllowedOrigins).toEqual(['http://localhost:6180'])
    expect(webOrigin({})).toBe('http://localhost:5180')
    expect(webOrigin({ NEXGILE_DEV_WEB_PORT: '5280' })).toBe('http://localhost:5280')
    expect(objectStorageSettings({})).toEqual({
      endpoint: 'http://127.0.0.1:9500', region: 'us-east-1', forcePathStyle: true, accessKeyId: 'nexgile', secretAccessKey: 'nexgile-dev-s3',
      objectsBucket: 'nexgile-dev-objects', exportsBucket: 'nexgile-dev-exports',
    })
    expect(objectStorageSettings({ OBJECT_STORAGE_FORCE_PATH_STYLE: 'false' }).forcePathStyle).toBe(false)
  })
})

// ─── against a recording stand-in for the client ────────────────────────────

let anonymousStatus = 403
let anonymous: ReturnType<typeof Bun.serve>
beforeAll(() => {
  anonymous = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('<Error><Code>AccessDenied</Code></Error>', { status: anonymousStatus }) })
})
afterAll(() => { anonymous.stop(true) })
const endpoint = () => `http://127.0.0.1:${anonymous.port}`

interface Behaviour {
  existing?: string[]
  refuse?: (name: string, input: Record<string, unknown>) => boolean
  versioningAfter?: string
}

function standIn(b: Behaviour = {}) {
  const calls: Array<{ name: string; input: Record<string, unknown> }> = []
  const buckets = new Set(b.existing ?? [])
  const versioning = new Map<string, string>()
  const cors = new Map<string, unknown[]>()
  const client = {
    async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
      const name = command.constructor.name.replace(/Command$/, '')
      const input = command.input
      calls.push({ name, input })
      const bucket = String(input.Bucket)
      if (b.refuse?.(name, input)) throw Object.assign(new Error(`${name} is not implemented`), { name: 'NotImplemented', $metadata: { httpStatusCode: 501 } })
      switch (name) {
        case 'HeadBucket':
          if (!buckets.has(bucket)) throw Object.assign(new Error('not found'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } })
          return {}
        case 'CreateBucket': buckets.add(bucket); return {}
        case 'PutBucketVersioning': versioning.set(bucket, String((input.VersioningConfiguration as { Status: string }).Status)); return {}
        case 'GetBucketVersioning': return { Status: b.versioningAfter ?? versioning.get(bucket) }
        case 'PutBucketCors': cors.set(bucket, (input.CORSConfiguration as { CORSRules: unknown[] }).CORSRules); return {}
        case 'GetBucketCors': return { CORSRules: cors.get(bucket) ?? [] }
        default: return {}
      }
    },
  }
  return { client: client as unknown as S3Client, calls, buckets }
}

const lifecycleIds = (input: Record<string, unknown>) => ((input.LifecycleConfiguration as { Rules: Array<{ ID: string }> }).Rules).map(r => r.ID)

describe('applying the plan', () => {
  it('creates both buckets, turns versioning on for objects only, and sets CORS and every lifecycle rule', async () => {
    const { client, calls, buckets } = standIn()
    const lines: string[] = []
    const result = await applyBucketPlan(client, bucketPlan(STACK_ENV), l => lines.push(l), endpoint())
    expect(result).toEqual({ created: ['nexgile-dev-objects', 'nexgile-dev-exports'], warnings: [] })
    expect([...buckets]).toEqual(['nexgile-dev-objects', 'nexgile-dev-exports'])
    expect(calls.filter(c => c.name === 'PutBucketVersioning').map(c => c.input.Bucket)).toEqual(['nexgile-dev-objects'])
    expect(calls.filter(c => c.name === 'PutBucketLifecycleConfiguration').map(c => [c.input.Bucket, lifecycleIds(c.input)])).toEqual([
      ['nexgile-dev-objects', ['abort-incomplete-multipart-uploads', 'expire-noncurrent-versions']],
      ['nexgile-dev-exports', ['abort-incomplete-multipart-uploads', 'expire-exports']],
    ])
    expect(lines).toContain('nexgile-dev-objects: created, versioning Enabled, CORS PUT from http://localhost:5180, anonymous requests get 403')
    expect(lines).toContain('nexgile-dev-exports: created, versioning off, CORS PUT+GET from http://localhost:5180, anonymous requests get 403')
  })

  it('bucketsPresent: true with both buckets, false when one was removed, and throws when the server does not answer', async () => {
    expect(await bucketsPresent(standIn({ existing: ['nexgile-dev-objects', 'nexgile-dev-exports'] }).client, bucketPlan(STACK_ENV))).toBe(true)
    expect(await bucketsPresent(standIn({ existing: ['nexgile-dev-objects'] }).client, bucketPlan(STACK_ENV))).toBe(false)
    expect(await bucketsPresent(standIn().client, bucketPlan(STACK_ENV))).toBe(false)
    const down = standIn({ refuse: name => name === 'HeadBucket' }).client
    await expect(bucketsPresent(down, bucketPlan(STACK_ENV))).rejects.toThrow('HeadBucket is not implemented')
  })

  it('the seed has a present check, so a removed s3 volume seeds the buckets again before platform-api starts', () => {
    expect(typeof objectStorageBuckets.present).toBe('function')
    expect(objectStorageBuckets.phase).toBe('backing')
  })

  it('keeps buckets that exist (running it again changes nothing)', async () => {
    const { client, calls } = standIn({ existing: ['nexgile-dev-objects', 'nexgile-dev-exports'] })
    const result = await applyBucketPlan(client, bucketPlan(STACK_ENV), () => {}, endpoint())
    expect(result.created).toEqual([])
    expect(calls.some(c => c.name === 'CreateBucket')).toBe(false)
  })

  it('prints a warning naming each lifecycle rule the server refuses, and keeps the ones it takes', async () => {
    const { client, calls } = standIn({ refuse: (name, input) => name === 'PutBucketLifecycleConfiguration' && lifecycleIds(input).includes('expire-noncurrent-versions') })
    const lines: string[] = []
    const result = await applyBucketPlan(client, bucketPlan(STACK_ENV), l => lines.push(l), endpoint())
    expect(result.warnings).toEqual([
      'nexgile-dev-objects: the local server does not accept lifecycle rule expire-noncurrent-versions (expire non-current versions after 35 days); PLT-17\'s storage check reports it as a warning in development',
    ])
    expect(lines).toContain(`warning: ${result.warnings[0]}`)
    // All at once (refused), then one by one, then the accepted one again.
    expect(calls.filter(c => c.name === 'PutBucketLifecycleConfiguration' && c.input.Bucket === 'nexgile-dev-objects').map(c => lifecycleIds(c.input))).toEqual([
      ['abort-incomplete-multipart-uploads', 'expire-noncurrent-versions'],
      ['abort-incomplete-multipart-uploads'],
      ['expire-noncurrent-versions'],
      ['abort-incomplete-multipart-uploads'],
    ])
  })

  it('uses the anonymous check when the server has no PutPublicAccessBlock', async () => {
    const { client } = standIn({ refuse: name => name === 'PutPublicAccessBlock' })
    const lines: string[] = []
    const result = await applyBucketPlan(client, bucketPlan(STACK_ENV), l => lines.push(l), endpoint())
    expect(result.warnings).toEqual([])
    expect(lines.some(l => l.startsWith('nexgile-dev-objects: the server has no PutPublicAccessBlock'))).toBe(true)
  })

  it('fails when an anonymous request is not refused', async () => {
    anonymousStatus = 200
    try {
      const { client } = standIn()
      await expect(applyBucketPlan(client, bucketPlan(STACK_ENV), () => {}, endpoint())).rejects.toThrow('an anonymous request on nexgile-dev-objects got HTTP 200, expected 403: public access is not blocked')
    } finally {
      anonymousStatus = 403
    }
  })

  it('fails when versioning does not turn on, or CORS is refused', async () => {
    await expect(applyBucketPlan(standIn({ versioningAfter: 'Suspended' }).client, bucketPlan(STACK_ENV), () => {}, endpoint())).rejects.toThrow('versioning on nexgile-dev-objects is Suspended after PutBucketVersioning')
    await expect(applyBucketPlan(standIn({ refuse: name => name === 'PutBucketCors' }).client, bucketPlan(STACK_ENV), () => {}, endpoint())).rejects.toThrow('PutBucketCors is not implemented')
  })

  it('fails naming the endpoint when the server does not answer', async () => {
    const { client } = standIn({ refuse: name => name === 'HeadBucket' })
    await expect(applyBucketPlan(client, bucketPlan(STACK_ENV), () => {}, 'http://127.0.0.1:9500')).rejects.toThrow('cannot reach bucket nexgile-dev-objects on http://127.0.0.1:9500: NotImplemented (HTTP 501): HeadBucket is not implemented')
  })
})
