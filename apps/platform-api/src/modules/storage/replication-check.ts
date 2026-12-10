/**
 * OPS-06 step 5: the `objects` bucket's copy in the backup region, read back by `scripts/storage.ts check
 * --replication` with the service's own credentials (docs/cloud/backups.md, "Object storage"). On S3 (AWS, D2) it reads:
 *
 * - `replication` (on `objects`): an enabled rule for the whole bucket copies every new version, delete markers too, to
 *   OBJECT_STORAGE_REPLICA_BUCKET (infra/tofu/modules/object-storage/aws, `objects-to-backup-region`);
 * - `versioning` (on the replica): Enabled, so a replicated overwrite keeps the version before it;
 * - `lifecycle` (on the replica): non-current versions expire after 35 days at most, as in `objects`, so a deleted
 *   file leaves the replica within OPS-07's deletion date.
 *
 * Without OBJECT_STORAGE_REPLICA_BUCKET there is nothing to compare with: an error in staging and production (PLT-17's
 * deletion hooks would not reach the copy), a warning in development, whose local server has no replication API.
 * The local server's missing replication rule is a warning for the same reason. The check reads settings only.
 */
import {
  GetBucketLifecycleConfigurationCommand,
  GetBucketReplicationCommand,
  GetBucketVersioningCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import type { NexgileEnv } from '../../config.ts'
import type { CheckLevel, CheckLine } from './bucket-check.ts'

export interface ReplicationCheckOptions {
  /** The client of the `objects` bucket (its region and endpoint). */
  client: S3Client
  /** The client of the replica (its own region and endpoint); null when no replica is configured. */
  replicaClient: S3Client | null
  /** The `objects` bucket's name. */
  bucket: string
  /** OBJECT_STORAGE_REPLICA_BUCKET, or null when unset. */
  replicaBucket: string | null
  env: NexgileEnv
}

/** Days a non-current version may stay in the replica: `objects`' own 35 (OPS-06 step 5). */
export const REPLICA_NONCURRENT_DAYS = 35

const codeOf = (err: unknown) => {
  const e = err as { name?: string; Code?: string }
  return (e?.name ?? e?.Code ?? 'error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60)
}

/** The bucket a replication destination names: `arn:aws:s3:::<name>`, or a bare name (S3-compatible servers). */
export function destinationBucket(arnOrName: string | undefined): string | null {
  if (!arnOrName) return null
  const m = /^arn:aws[a-z-]*:s3:::([^/]+)$/.exec(arnOrName)
  return m ? m[1]! : arnOrName.includes(':') ? null : arnOrName
}

interface Rule {
  ID?: string
  Status?: string
  Prefix?: string
  Filter?: { Prefix?: string; Tag?: unknown; And?: unknown; ObjectSizeGreaterThan?: unknown; ObjectSizeLessThan?: unknown }
  DeleteMarkerReplication?: { Status?: string }
  Destination?: { Bucket?: string }
}

/** Why a rule does not copy every object (a prefix, a tag or a size filter), or null when it copies them all. */
function narrowed(rule: Rule): string | null {
  const f = rule.Filter
  if (rule.Prefix) return `only keys under "${rule.Prefix}"`
  if (!f) return null
  if (f.Prefix) return `only keys under "${f.Prefix}"`
  if (f.Tag || f.And) return 'only tagged objects'
  if (f.ObjectSizeGreaterThan !== undefined || f.ObjectSizeLessThan !== undefined) return 'only objects of some sizes'
  return null
}

export async function checkReplication(opts: ReplicationCheckOptions): Promise<CheckLine[]> {
  const lines: CheckLine[] = []
  const lenient = opts.env === 'development'
  const devSoft: CheckLevel = lenient ? 'warning' : 'error'
  const add = (bucket: string, setting: CheckLine['setting'], level: CheckLevel, detail: string) => lines.push({ level, bucket, setting, detail })

  if (!opts.replicaBucket || !opts.replicaClient) {
    add(opts.bucket, 'replication', devSoft, 'OBJECT_STORAGE_REPLICA_BUCKET is not set: there is no copy in the backup region to compare with, and deletions are not repeated there')
    return lines
  }
  const replica = opts.replicaBucket

  try {
    const config = (await opts.client.send(new GetBucketReplicationCommand({ Bucket: opts.bucket }))).ReplicationConfiguration
    const rules = (config?.Rules ?? []) as Rule[]
    const toReplica = rules.filter((r) => destinationBucket(r.Destination?.Bucket) === replica)
    const enabled = toReplica.filter((r) => r.Status === 'Enabled')
    if (enabled.length === 0) {
      const others = [...new Set(rules.map((r) => destinationBucket(r.Destination?.Bucket) ?? '?'))]
      add(
        opts.bucket,
        'replication',
        'error',
        toReplica.length > 0
          ? `the rule to ${replica} is ${toReplica[0]!.Status ?? 'off'}; it must be Enabled`
          : `no rule copies to ${replica}${others.length ? ` (rules copy to ${others.join(', ')})` : ''}`,
      )
    } else {
      const whole = enabled.find((r) => narrowed(r) === null)
      if (!whole) add(opts.bucket, 'replication', 'error', `the rule to ${replica} copies ${narrowed(enabled[0]!)}; it must copy the whole bucket`)
      else if (whole.DeleteMarkerReplication?.Status !== 'Enabled') add(opts.bucket, 'replication', 'error', `the rule to ${replica} must replicate delete markers too`)
      else add(opts.bucket, 'replication', 'ok', `every new version and delete marker is copied to ${replica} (rule ${whole.ID ?? 'unnamed'})`)
    }
  } catch (err) {
    add(opts.bucket, 'replication', devSoft, `no replication rule (${codeOf(err)})`)
  }

  try {
    const v = await opts.replicaClient.send(new GetBucketVersioningCommand({ Bucket: replica }))
    const on = v.Status === 'Enabled'
    add(replica, 'versioning', on ? 'ok' : 'error', on ? 'Enabled' : `must be Enabled (is ${v.Status ?? 'off'})`)
  } catch (err) {
    add(replica, 'versioning', 'error', `the replica cannot be read (${codeOf(err)})`)
  }

  try {
    const rules = (await opts.replicaClient.send(new GetBucketLifecycleConfigurationCommand({ Bucket: replica }))).Rules ?? []
    const days = rules.filter((r) => r.Status === 'Enabled').map((r) => r.NoncurrentVersionExpiration?.NoncurrentDays ?? Infinity)
    const shortest = Math.min(Infinity, ...days)
    add(
      replica,
      'lifecycle',
      shortest <= REPLICA_NONCURRENT_DAYS ? 'ok' : devSoft,
      shortest <= REPLICA_NONCURRENT_DAYS ? `non-current versions expire after ${shortest} days` : `missing: expire non-current versions after ${REPLICA_NONCURRENT_DAYS} days`,
    )
  } catch (err) {
    add(replica, 'lifecycle', devSoft, `no lifecycle rules (${codeOf(err)})`)
  }
  return lines
}
