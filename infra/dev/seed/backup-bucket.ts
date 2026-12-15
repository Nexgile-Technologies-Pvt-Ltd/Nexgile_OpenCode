/**
 * Seed `backup-bucket` (OPS-06, #496): the local stand-in for the backup account's bucket `nexgile-<env>-backups`
 * (docs/cloud/backups.md), on the stack's S3-compatible server (service `s3`).
 *
 * - The bucket `NEXGILE_DEV_BACKUP_BUCKET` (`nexgile-dev-backups`), made with Object Lock, so versioning is on and
 *   cannot be turned off; its default retention is compliance mode for 1 day (35 days in staging and production:
 *   locally a day keeps the disk from filling while still refusing every delete of a version for a day).
 * - Lifecycle: abort incomplete multipart uploads after 1 day (a warning when the server refuses it).
 * - An anonymous request gets 403.
 * - infra/dev/s3/s3.json gives the identity `backup-writer` (key `nexgile-backup`) one action,
 *   `Write:nexgile-dev-backups`: the stand-in for the write-only role of the production dump job. It may put
 *   objects, and may neither read nor list them.
 *
 * A bucket of that name without Object Lock (made by hand) fails the seed: Object Lock can only be turned on when a
 * bucket is made, so it has to be removed first (`bun run cloud:reset`, or delete it in the console on 9501).
 * Running it again changes nothing: a bucket that exists is kept with its dumps.
 */
import {
  CreateBucketCommand,
  GetBucketVersioningCommand,
  GetObjectLockConfigurationCommand,
  HeadBucketCommand,
  PutBucketLifecycleConfigurationCommand,
  PutObjectLockConfigurationCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import type { DevSeed, SeedContext } from './types.ts'
import { objectStorageClient, objectStorageSettings } from './object-storage-buckets.ts'

/** The bucket s3.json lets `backup-writer` write to; another name needs the same line there. */
export const DEFAULT_BACKUP_BUCKET = 'nexgile-dev-backups'
/** Locally; staging and production keep 35 days (envs/backup). */
export const LOCAL_RETENTION_DAYS = 1
/** The write-only identity of infra/dev/s3/s3.json (local values, not secrets). */
export const BACKUP_WRITER = { accessKeyId: 'nexgile-backup', secretAccessKey: 'nexgile-dev-backup-s3' } as const

export interface BackupBucketSettings {
  endpoint: string
  bucket: string
}

export function backupBucketSettings(env: Record<string, string | undefined>): BackupBucketSettings {
  return { endpoint: objectStorageSettings(env).endpoint.replace(/\/+$/, ''), bucket: env.NEXGILE_DEV_BACKUP_BUCKET?.trim() || DEFAULT_BACKUP_BUCKET }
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

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Makes the bucket when it is missing, then checks Object Lock, versioning and that anonymous requests get 403. */
export async function applyBackupBucket(client: S3Client, settings: BackupBucketSettings, log: (msg: string) => void, fetchImpl: Fetch = fetch): Promise<{ created: boolean; warnings: string[] }> {
  const Bucket = settings.bucket
  const warnings: string[] = []
  let created = false
  try {
    await client.send(new HeadBucketCommand({ Bucket }))
  } catch (error) {
    if (!isMissingBucket(error)) throw new Error(`cannot reach bucket ${Bucket} on ${settings.endpoint}: ${errorText(error)}`)
    try {
      await client.send(new CreateBucketCommand({ Bucket, ObjectLockEnabledForBucket: true }))
    } catch (createError) {
      const name = (createError as { name?: string }).name
      if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw new Error(`CreateBucket ${Bucket} failed: ${errorText(createError)}`)
    }
    created = true
  }

  let lock
  try {
    lock = await client.send(new GetObjectLockConfigurationCommand({ Bucket }))
  } catch (error) {
    throw new Error(`${Bucket} has no Object Lock (${errorText(error)}); it can only be turned on when the bucket is made: remove the bucket (bun run cloud:reset) and start the stack again`)
  }
  if (lock.ObjectLockConfiguration?.ObjectLockEnabled !== 'Enabled') throw new Error(`${Bucket} has no Object Lock; remove the bucket (bun run cloud:reset) and start the stack again`)
  const rule = lock.ObjectLockConfiguration.Rule?.DefaultRetention
  if (rule?.Mode !== 'COMPLIANCE' || rule.Days !== LOCAL_RETENTION_DAYS) {
    await client.send(new PutObjectLockConfigurationCommand({ Bucket, ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', Rule: { DefaultRetention: { Mode: 'COMPLIANCE', Days: LOCAL_RETENTION_DAYS } } } }))
    const again = await client.send(new GetObjectLockConfigurationCommand({ Bucket }))
    const r = again.ObjectLockConfiguration?.Rule?.DefaultRetention
    if (r?.Mode !== 'COMPLIANCE' || r.Days !== LOCAL_RETENTION_DAYS) throw new Error(`${Bucket}: the default retention is ${r?.Mode ?? 'none'} ${r?.Days ?? ''} after PutObjectLockConfiguration, expected COMPLIANCE ${LOCAL_RETENTION_DAYS} day`)
  }
  const versioning = await client.send(new GetBucketVersioningCommand({ Bucket }))
  if (versioning.Status !== 'Enabled') throw new Error(`${Bucket}: versioning is ${versioning.Status ?? 'off'} on a bucket with Object Lock`)

  try {
    await client.send(new PutBucketLifecycleConfigurationCommand({ Bucket, LifecycleConfiguration: { Rules: [{ ID: 'abort-incomplete-multipart-uploads', Status: 'Enabled', Filter: { Prefix: '' }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }] } }))
  } catch (error) {
    const msg = `${Bucket}: the local server does not accept the rule abort-incomplete-multipart-uploads (${errorText(error)})`
    warnings.push(msg)
    log(`warning: ${msg}`)
  }

  const anonymous = await fetchImpl(`${settings.endpoint}/${encodeURIComponent(Bucket)}?list-type=2`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (!anonymous) throw new Error(`cannot reach ${settings.endpoint} for the anonymous check`)
  if (anonymous.status !== 403) throw new Error(`an anonymous request on ${Bucket} got HTTP ${anonymous.status}, expected 403`)
  log(`${Bucket}: ${created ? 'created' : 'kept'}, Object Lock COMPLIANCE ${LOCAL_RETENTION_DAYS} day, versioning on, anonymous requests get 403; backup-writer (key ${BACKUP_WRITER.accessKeyId}) may only write`)
  return { created, warnings }
}

export const backupBucket: DevSeed = {
  name: 'backup-bucket',
  version: 1,
  // Only the s3 container; nothing at startup needs it, but it is bucket set-up like the other two.
  phase: 'backing',
  async ready(ctx) {
    if ((ctx.env.OBJECT_STORAGE_DRIVER ?? 's3') !== 's3') return { skip: `OBJECT_STORAGE_DRIVER is ${ctx.env.OBJECT_STORAGE_DRIVER}, not s3` }
    return true
  },
  async present(ctx: SeedContext) {
    const client = objectStorageClient(ctx.env)
    try {
      await client.send(new HeadBucketCommand({ Bucket: backupBucketSettings(ctx.env).bucket }))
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
      await applyBackupBucket(client, backupBucketSettings(ctx.env), ctx.log)
    } finally {
      client.destroy()
    }
  },
}
