/**
 * Seed `object-storage-buckets` (OPS-01 step 8): PLT-17's two buckets on the stack's
 * S3-compatible server (service `s3`), with the settings of PLT-17 step 10 that a local server
 * can hold:
 * - `OBJECT_STORAGE_BUCKET` (`nexgile-dev-objects`) with versioning on, and
 *   `OBJECT_STORAGE_EXPORTS_BUCKET` (`nexgile-dev-exports`) without;
 * - public access blocked on both (an anonymous request gets 403; the seed checks it);
 * - CORS: `PUT` on `objects`, `PUT` and `GET` on `exports`, from `PLATFORM_PUBLIC_URL`'s origin
 *   only (http://localhost:5180), with the one header a browser sends for a signed upload
 *   (`content-type`; the browser sets `Content-Length` itself);
 * - lifecycle: abort incomplete multipart uploads after 1 day (both), expire `exports` after
 *   8 days, expire non-current versions in `objects` after 35 days. A rule the local server
 *   refuses is printed as a warning naming it, and the seed still succeeds; PLT-17's
 *   `storage.ts check` reports the same rule as a warning in development.
 * Running it again changes nothing: a bucket that exists is kept with its objects.
 */
import {
  CreateBucketCommand,
  GetBucketCorsCommand,
  GetBucketVersioningCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  PutBucketVersioningCommand,
  PutPublicAccessBlockCommand,
  S3Client,
  type CORSRule,
  type LifecycleRule,
} from '@aws-sdk/client-s3'
import type { DevSeed, SeedContext } from './index.ts'

export interface BucketPlan {
  name: string
  versioned: boolean
  cors: CORSRule[]
  lifecycle: LifecycleRule[]
}

/** The stack's `OBJECT_STORAGE_*` values, with the defaults of infra/.env.example. */
export function objectStorageSettings(env: Record<string, string | undefined>) {
  return {
    endpoint: env.OBJECT_STORAGE_ENDPOINT || `http://127.0.0.1:${env.NEXGILE_DEV_S3_PORT || '9500'}`,
    region: env.OBJECT_STORAGE_REGION || 'us-east-1',
    forcePathStyle: (env.OBJECT_STORAGE_FORCE_PATH_STYLE ?? 'true') !== 'false',
    accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID || 'nexgile',
    secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY || 'nexgile-dev-s3',
    objectsBucket: env.OBJECT_STORAGE_BUCKET || 'nexgile-dev-objects',
    exportsBucket: env.OBJECT_STORAGE_EXPORTS_BUCKET || 'nexgile-dev-exports',
  }
}

/**
 * A client with the stack's values. Checksums only where S3 requires them, as PLT-17's
 * `presignPut` does, so no empty-body checksum ends up in a signed URL.
 */
export function objectStorageClient(env: Record<string, string | undefined>): S3Client {
  const s = objectStorageSettings(env)
  return new S3Client({
    endpoint: s.endpoint,
    region: s.region,
    forcePathStyle: s.forcePathStyle,
    credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 2,
  })
}

/** The origin browsers upload from: PLATFORM_PUBLIC_URL's (the web app). */
export function webOrigin(env: Record<string, string | undefined>): string {
  const url = env.PLATFORM_PUBLIC_URL || `http://localhost:${env.NEXGILE_DEV_WEB_PORT || '5180'}`
  return new URL(url).origin
}

const everything = { Prefix: '' }

export function bucketPlan(env: Record<string, string | undefined>): BucketPlan[] {
  const s = objectStorageSettings(env)
  const origin = webOrigin(env)
  const abortUploads: LifecycleRule = { ID: 'abort-incomplete-multipart-uploads', Status: 'Enabled', Filter: everything, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }
  return [
    {
      name: s.objectsBucket,
      versioned: true,
      cors: [{ ID: 'web-upload', AllowedOrigins: [origin], AllowedMethods: ['PUT'], AllowedHeaders: ['content-type'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 3000 }],
      lifecycle: [abortUploads, { ID: 'expire-noncurrent-versions', Status: 'Enabled', Filter: everything, NoncurrentVersionExpiration: { NoncurrentDays: 35 } }],
    },
    {
      name: s.exportsBucket,
      versioned: false,
      cors: [{ ID: 'web-upload-and-preview', AllowedOrigins: [origin], AllowedMethods: ['PUT', 'GET'], AllowedHeaders: ['content-type'], ExposeHeaders: ['ETag', 'Content-Length', 'Content-Type', 'Content-Disposition'], MaxAgeSeconds: 3000 }],
      lifecycle: [abortUploads, { ID: 'expire-exports', Status: 'Enabled', Filter: everything, Expiration: { Days: 8 } }],
    },
  ]
}

const errorText = (error: unknown) => {
  const e = error as { name?: string; Code?: string; message?: string; $metadata?: { httpStatusCode?: number } }
  const status = e?.$metadata?.httpStatusCode
  return `${e?.Code ?? e?.name ?? 'Error'}${status ? ` (HTTP ${status})` : ''}: ${e?.message ?? String(error)}`
}

const isMissingBucket = (error: unknown) => {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NotFound' || e?.name === 'NoSuchBucket' || e?.$metadata?.httpStatusCode === 404
}

/** Whether every bucket of the plan exists; throws when the server does not answer (the seed then runs and says why). */
export async function bucketsPresent(client: S3Client, plan: BucketPlan[]): Promise<boolean> {
  for (const bucket of plan) {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket.name }))
    } catch (error) {
      if (isMissingBucket(error)) return false
      throw error
    }
  }
  return true
}

export interface ApplyResult {
  created: string[]
  warnings: string[]
}

/** Creates the buckets that do not exist and sets every setting of the plan; warnings name what the server refused. */
export async function applyBucketPlan(client: S3Client, plan: BucketPlan[], log: (msg: string) => void, endpoint: string): Promise<ApplyResult> {
  const result: ApplyResult = { created: [], warnings: [] }
  const warn = (msg: string) => { result.warnings.push(msg); log(`warning: ${msg}`) }
  for (const bucket of plan) {
    const Bucket = bucket.name
    let exists = true
    try {
      await client.send(new HeadBucketCommand({ Bucket }))
    } catch (error) {
      if (!isMissingBucket(error)) throw new Error(`cannot reach bucket ${Bucket} on ${endpoint}: ${errorText(error)}`)
      exists = false
    }
    if (!exists) {
      try {
        await client.send(new CreateBucketCommand({ Bucket }))
      } catch (error) {
        const name = (error as { name?: string }).name
        if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw new Error(`CreateBucket ${Bucket} failed: ${errorText(error)}`)
      }
      result.created.push(Bucket)
    }

    // Versioning: required by PLT-17 (OPS-06 restores from versions), so a refusal fails the seed.
    if (bucket.versioned) {
      await client.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }))
    }
    const versioning = await client.send(new GetBucketVersioningCommand({ Bucket }))
    if (bucket.versioned && versioning.Status !== 'Enabled') throw new Error(`versioning on ${Bucket} is ${versioning.Status ?? 'off'} after PutBucketVersioning`)
    if (!bucket.versioned && versioning.Status === 'Enabled') warn(`${Bucket} has versioning on, PLT-17 expects it off (delete the bucket with cloud:reset to start again)`)

    // Public access: the server's own block when it has one; the anonymous check below either way.
    try {
      await client.send(new PutPublicAccessBlockCommand({ Bucket, PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } }))
    } catch (error) {
      log(`${Bucket}: the server has no PutPublicAccessBlock (${errorText(error)}); checking that anonymous requests are refused instead`)
    }
    const anonymous = await fetch(`${endpoint.replace(/\/$/, '')}/${encodeURIComponent(Bucket)}?list-type=2`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
    if (!anonymous) throw new Error(`cannot reach ${endpoint} for the anonymous check`)
    if (anonymous.status !== 403) throw new Error(`an anonymous request on ${Bucket} got HTTP ${anonymous.status}, expected 403: public access is not blocked`)

    // CORS: needed by browser uploads and WEB-14's previews, so a refusal fails the seed.
    await client.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: bucket.cors } }))
    const cors = await client.send(new GetBucketCorsCommand({ Bucket }))
    const methods = new Set((cors.CORSRules ?? []).flatMap(r => r.AllowedMethods ?? []))
    for (const m of bucket.cors.flatMap(r => r.AllowedMethods ?? [])) {
      if (!methods.has(m)) throw new Error(`CORS on ${Bucket} lacks ${m} after PutBucketCors`)
    }

    // Lifecycle: all rules at once; when refused, find out rule by rule which ones the server takes.
    const accepted = await putLifecycle(client, Bucket, bucket.lifecycle)
    if (accepted === null) {
      const taken: LifecycleRule[] = []
      for (const rule of bucket.lifecycle) {
        const alone = await putLifecycle(client, Bucket, [rule])
        if (alone === null) warn(`${Bucket}: the local server does not accept lifecycle rule ${rule.ID} (${describeRule(rule)}); PLT-17's storage check reports it as a warning in development`)
        else taken.push(rule)
      }
      if (taken.length > 0 && taken.length < bucket.lifecycle.length && (await putLifecycle(client, Bucket, taken)) === null) {
        warn(`${Bucket}: the local server takes lifecycle rules ${taken.map(r => r.ID).join(', ')} one at a time but not together; only the last one is set`)
      }
    }
    log(`${Bucket}: ${exists ? 'kept' : 'created'}, versioning ${versioning.Status ?? 'off'}, CORS ${[...methods].join('+')} from ${bucket.cors[0]?.AllowedOrigins?.join(', ')}, anonymous requests get 403`)
  }
  return result
}

function describeRule(rule: LifecycleRule): string {
  if (rule.AbortIncompleteMultipartUpload) return `abort incomplete multipart uploads after ${rule.AbortIncompleteMultipartUpload.DaysAfterInitiation} day(s)`
  if (rule.NoncurrentVersionExpiration) return `expire non-current versions after ${rule.NoncurrentVersionExpiration.NoncurrentDays} days`
  if (rule.Expiration) return `expire objects after ${rule.Expiration.Days} days`
  return 'unknown rule'
}

/** The rules, or null when the server refused them. */
async function putLifecycle(client: S3Client, Bucket: string, rules: LifecycleRule[]): Promise<LifecycleRule[] | null> {
  try {
    await client.send(new PutBucketLifecycleConfigurationCommand({ Bucket, LifecycleConfiguration: { Rules: rules } }))
    return rules
  } catch {
    return null
  }
}

export const objectStorageBuckets: DevSeed = {
  name: 'object-storage-buckets',
  version: 1,
  // platform-api checks the buckets at startup (PLT-17) and stops without them, so they are made
  // before the host services start; the seed needs only the s3 container.
  phase: 'backing',
  async ready(ctx) {
    if ((ctx.env.OBJECT_STORAGE_DRIVER ?? 's3') !== 's3') return { skip: `OBJECT_STORAGE_DRIVER is ${ctx.env.OBJECT_STORAGE_DRIVER}, not s3` }
    return true
  },
  // The marker outlives the s3 volume (`docker volume rm`, `docker volume prune`), and platform-api stops with
  // `object_storage_unusable` without the buckets: run again when one is missing. Running again changes nothing else.
  async present(ctx: SeedContext) {
    const client = objectStorageClient(ctx.env)
    try {
      return await bucketsPresent(client, bucketPlan(ctx.env))
    } finally {
      client.destroy()
    }
  },
  async run(ctx: SeedContext) {
    const settings = objectStorageSettings(ctx.env)
    const client = objectStorageClient(ctx.env)
    try {
      const result = await applyBucketPlan(client, bucketPlan(ctx.env), ctx.log, settings.endpoint)
      if (result.warnings.length) ctx.log(`${result.warnings.length} setting(s) the local server does not hold: see the warnings above`)
    } finally {
      client.destroy()
    }
  },
}
