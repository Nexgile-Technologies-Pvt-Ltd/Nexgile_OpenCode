/**
 * Seed `release-site` (DSK-04): the stand-in for code.nexgile.com on the stack's S3-compatible server (service `s3`).
 * The real host (an S3 bucket behind CloudFront in AWS, docs/release.md "Publishing to code.nexgile.com") waits on
 * the owner (#580, section A). Until it exists, `publish.ts` publishes a release here with
 * `NEXGILE_RELEASES_S3_ENDPOINT`, and an installed app updates from here with `NEXGILE_SITE_URL`
 * (docs/release.md "Rehearsing a release on the local stack").
 *
 * - The bucket `NEXGILE_DEV_RELEASES_BUCKET` (`nexgile-dev-releases`), without versioning.
 * - Anyone may read its objects, as CloudFront serves the real site. infra/dev/s3/s3.json gives the identity
 *   `anonymous` one action, `Read:nexgile-dev-releases`, so the stack's other buckets stay closed.
 * - Without the stack's key no one may list it or write to it. The real bucket is private behind Origin Access
 *   Control, and only the publish job writes to it.
 *
 * The seed checks all three with requests that carry no key, and fails when one is answered otherwise.
 * Running it again changes nothing: a bucket that exists is kept with what was published to it.
 */
import { CreateBucketCommand, DeleteObjectCommand, HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3'
import type { DevSeed, SeedContext } from './types.ts'
import { objectStorageClient, objectStorageSettings } from './object-storage-buckets.ts'

/** The bucket s3.json lets anyone read; another name needs the same line there. */
export const DEFAULT_RELEASES_BUCKET = 'nexgile-dev-releases'

export interface ReleaseSiteSettings {
  /** The S3 endpoint publish.ts uploads to (NEXGILE_RELEASES_S3_ENDPOINT) */
  endpoint: string
  bucket: string
  /** The site an app updates from (NEXGILE_SITE_URL): the bucket, path-style */
  siteUrl: string
}

export function releaseSiteSettings(env: Record<string, string | undefined>): ReleaseSiteSettings {
  const endpoint = objectStorageSettings(env).endpoint.replace(/\/+$/, '')
  const bucket = env.NEXGILE_DEV_RELEASES_BUCKET?.trim() || DEFAULT_RELEASES_BUCKET
  return { endpoint, bucket, siteUrl: `${endpoint}/${encodeURIComponent(bucket)}` }
}

const isMissingBucket = (error: unknown) => {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NotFound' || e?.name === 'NoSuchBucket' || e?.$metadata?.httpStatusCode === 404
}

const errorText = (error: unknown) => {
  const e = error as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } }
  const status = e?.$metadata?.httpStatusCode
  return `${e?.name ?? 'Error'}${status ? ` (HTTP ${status})` : ''}: ${e?.message ?? String(error)}`
}

/** A key no release uses, for the anonymous checks. */
export const CHECK_KEY = 'releases/.release-site-check'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/**
 * Creates the bucket when it is missing, then checks what a request without a key may do: read an object (a missing
 * one answers 404, not 403), but not list the bucket or write to it (403). Returns whether the bucket was created.
 */
export async function applyReleaseSite(client: S3Client, settings: ReleaseSiteSettings, log: (msg: string) => void, fetchImpl: Fetch = fetch): Promise<{ created: boolean }> {
  const Bucket = settings.bucket
  let created = false
  try {
    await client.send(new HeadBucketCommand({ Bucket }))
  } catch (error) {
    if (!isMissingBucket(error)) throw new Error(`cannot reach bucket ${Bucket} on ${settings.endpoint}: ${errorText(error)}`)
    try {
      await client.send(new CreateBucketCommand({ Bucket }))
    } catch (createError) {
      const name = (createError as { name?: string }).name
      if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw new Error(`CreateBucket ${Bucket} failed: ${errorText(createError)}`)
    }
    created = true
  }

  const ask = async (what: string, url: string, init?: RequestInit) => {
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(10_000) }).catch(() => null)
    if (!response) throw new Error(`cannot reach ${settings.endpoint} to check ${what}`)
    return response.status
  }
  const read = await ask('anonymous reads', `${settings.siteUrl}/${CHECK_KEY}`)
  if (read === 403) {
    throw new Error(`a request without a key may not read ${Bucket} (HTTP 403): infra/dev/s3/s3.json must give the identity "anonymous" the action "Read:${Bucket}" (restart the s3 service after changing it)`)
  }
  if (read !== 404) throw new Error(`reading a missing file of ${Bucket} without a key got HTTP ${read}, expected 404`)
  const list = await ask('anonymous listing', `${settings.siteUrl}?list-type=2`)
  if (list !== 403) throw new Error(`listing ${Bucket} without a key got HTTP ${list}, expected 403: only reads of its files are public`)
  const write = await ask('anonymous writes', `${settings.siteUrl}/${CHECK_KEY}`, { method: 'PUT', body: 'not allowed' })
  if (write !== 403) {
    await client.send(new DeleteObjectCommand({ Bucket, Key: CHECK_KEY })).catch(() => {})
    throw new Error(`writing to ${Bucket} without a key got HTTP ${write}, expected 403: only the stack's key may publish`)
  }
  log(`${Bucket}: ${created ? 'created' : 'kept'}, the stand-in for code.nexgile.com at ${settings.siteUrl}: anyone reads its files, listing and writing need the stack's key`)
  return { created }
}

export const releaseSite: DevSeed = {
  name: 'release-site',
  version: 1,
  // Only the s3 container is needed; nothing at startup reads it
  phase: 'backing',
  async ready(ctx) {
    if ((ctx.env.OBJECT_STORAGE_DRIVER ?? 's3') !== 's3') return { skip: `OBJECT_STORAGE_DRIVER is ${ctx.env.OBJECT_STORAGE_DRIVER}, not s3: the stack runs no S3 server` }
    return true
  },
  // The marker outlives the s3 volume: run again when the bucket is gone
  async present(ctx: SeedContext) {
    const client = objectStorageClient(ctx.env)
    try {
      await client.send(new HeadBucketCommand({ Bucket: releaseSiteSettings(ctx.env).bucket }))
      return true
    } catch (error) {
      if (isMissingBucket(error)) return false
      throw error
    } finally {
      client.destroy()
    }
  },
  async run(ctx: SeedContext) {
    const client = objectStorageClient(ctx.env)
    try {
      await applyReleaseSite(client, releaseSiteSettings(ctx.env), ctx.log)
    } finally {
      client.destroy()
    }
  },
}
