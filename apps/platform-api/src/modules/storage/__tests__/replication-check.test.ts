/**
 * OPS-06 step 5: `storage.ts check --replication` reads the `objects` bucket's copy in the backup region back
 * (replication-check.ts) with stand-in S3 clients: each command's answer by bucket and name, or an error to throw.
 */
import { describe, expect, test } from 'bun:test'
import type { S3Client } from '@aws-sdk/client-s3'
import { formatCheckLine, type CheckLine } from '../bucket-check.ts'
import { checkReplication, destinationBucket } from '../replication-check.ts'

type Answers = Record<string, Record<string, unknown> | string>

const client = (answers: Answers, sent: string[] = []) =>
  ({
    async send(command: { constructor: { name: string }; input: { Bucket: string } }) {
      const name = command.constructor.name.replace(/Command$/, '')
      sent.push(`${command.input.Bucket}:${name}`)
      const a = answers[`${command.input.Bucket}:${name}`]
      if (typeof a === 'string') throw Object.assign(new Error(a), { name: a })
      return a ?? {}
    },
  }) as unknown as S3Client

const rule = (over: Record<string, unknown> = {}) => ({
  ID: 'objects-to-backup-region',
  Status: 'Enabled',
  Filter: {},
  DeleteMarkerReplication: { Status: 'Enabled' },
  Destination: { Bucket: 'arn:aws:s3:::nexgile-staging-objects-replica' },
  ...over,
})

const good: Answers = {
  'nexgile-staging-objects:GetBucketReplication': { ReplicationConfiguration: { Role: 'arn:aws:iam::111111111111:role/r', Rules: [rule()] } },
  'nexgile-staging-objects-replica:GetBucketVersioning': { Status: 'Enabled' },
  'nexgile-staging-objects-replica:GetBucketLifecycleConfiguration': {
    Rules: [
      { ID: 'abort-incomplete-uploads', Status: 'Enabled', AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } },
      { ID: 'expire-old-versions', Status: 'Enabled', NoncurrentVersionExpiration: { NoncurrentDays: 35 } },
    ],
  },
}

async function run(answers: Answers, env: 'production' | 'staging' | 'development' = 'staging', replicaBucket: string | null = 'nexgile-staging-objects-replica') {
  const sourceSent: string[] = []
  const replicaSent: string[] = []
  const lines = await checkReplication({
    client: client(answers, sourceSent),
    replicaClient: replicaBucket ? client(answers, replicaSent) : null,
    bucket: 'nexgile-staging-objects',
    replicaBucket,
    env,
  })
  return { lines, text: lines.map(formatCheckLine), sourceSent, replicaSent }
}

const errors = (lines: CheckLine[]) => lines.filter((l) => l.level === 'error').map(formatCheckLine)

describe('check --replication (OPS-06 step 5)', () => {
  test('the copy as OpenTofu makes it: three lines, all ok, each read with the right bucket\'s client', async () => {
    const r = await run(good)
    expect(r.text).toEqual([
      'ok nexgile-staging-objects replication: every new version and delete marker is copied to nexgile-staging-objects-replica (rule objects-to-backup-region)',
      'ok nexgile-staging-objects-replica versioning: Enabled',
      'ok nexgile-staging-objects-replica lifecycle: non-current versions expire after 35 days',
    ])
    expect(r.sourceSent).toEqual(['nexgile-staging-objects:GetBucketReplication'])
    expect(r.replicaSent).toEqual(['nexgile-staging-objects-replica:GetBucketVersioning', 'nexgile-staging-objects-replica:GetBucketLifecycleConfiguration'])
  })

  test('without OBJECT_STORAGE_REPLICA_BUCKET: an error in staging and production, a warning in development, and nothing is read', async () => {
    for (const env of ['staging', 'production'] as const) {
      const r = await run(good, env, null)
      expect(r.text).toEqual([
        'error nexgile-staging-objects replication: OBJECT_STORAGE_REPLICA_BUCKET is not set: there is no copy in the backup region to compare with, and deletions are not repeated there',
      ])
      expect(r.sourceSent).toEqual([])
    }
    expect((await run(good, 'development', null)).lines.map((l) => l.level)).toEqual(['warning'])
  })

  test('each wrong rule is an error that says what is wrong', async () => {
    const withRules = (rules: unknown[]) => ({ ...good, 'nexgile-staging-objects:GetBucketReplication': { ReplicationConfiguration: { Rules: rules } } })
    const cases: Array<[unknown[], string]> = [
      [[], 'error nexgile-staging-objects replication: no rule copies to nexgile-staging-objects-replica'],
      [[rule({ Destination: { Bucket: 'arn:aws:s3:::someone-elses-bucket' } })], 'error nexgile-staging-objects replication: no rule copies to nexgile-staging-objects-replica (rules copy to someone-elses-bucket)'],
      [[rule({ Status: 'Disabled' })], 'error nexgile-staging-objects replication: the rule to nexgile-staging-objects-replica is Disabled; it must be Enabled'],
      [[rule({ Filter: { Prefix: 'orgs/' } })], 'error nexgile-staging-objects replication: the rule to nexgile-staging-objects-replica copies only keys under "orgs/"; it must copy the whole bucket'],
      [[rule({ Filter: undefined, Prefix: 'tmp/' })], 'error nexgile-staging-objects replication: the rule to nexgile-staging-objects-replica copies only keys under "tmp/"; it must copy the whole bucket'],
      [[rule({ Filter: { Tag: { Key: 'k', Value: 'v' } } })], 'error nexgile-staging-objects replication: the rule to nexgile-staging-objects-replica copies only tagged objects; it must copy the whole bucket'],
      [[rule({ Filter: { ObjectSizeGreaterThan: 1024 } })], 'error nexgile-staging-objects replication: the rule to nexgile-staging-objects-replica copies only objects of some sizes; it must copy the whole bucket'],
      [[rule({ DeleteMarkerReplication: { Status: 'Disabled' } })], 'error nexgile-staging-objects replication: the rule to nexgile-staging-objects-replica must replicate delete markers too'],
    ]
    for (const [rules, line] of cases) expect(errors((await run(withRules(rules))).lines)).toEqual([line])
    // A narrowed rule next to one for the whole bucket is fine: every object is copied.
    expect(errors((await run(withRules([rule({ ID: 'part', Filter: { Prefix: 'orgs/' } }), rule()]))).lines)).toEqual([])
  })

  test('a replica that is not versioned or keeps old versions too long, or cannot be read, is an error', async () => {
    const r = await run({
      ...good,
      'nexgile-staging-objects-replica:GetBucketVersioning': { Status: 'Suspended' },
      'nexgile-staging-objects-replica:GetBucketLifecycleConfiguration': { Rules: [{ Status: 'Enabled', NoncurrentVersionExpiration: { NoncurrentDays: 90 } }, { Status: 'Disabled', NoncurrentVersionExpiration: { NoncurrentDays: 7 } }] },
    })
    expect(errors(r.lines)).toEqual([
      'error nexgile-staging-objects-replica versioning: must be Enabled (is Suspended)',
      'error nexgile-staging-objects-replica lifecycle: missing: expire non-current versions after 35 days',
    ])
    const denied = await run({ ...good, 'nexgile-staging-objects-replica:GetBucketVersioning': 'AccessDenied', 'nexgile-staging-objects-replica:GetBucketLifecycleConfiguration': 'NoSuchLifecycleConfiguration' })
    expect(errors(denied.lines)).toEqual([
      'error nexgile-staging-objects-replica versioning: the replica cannot be read (AccessDenied)',
      'error nexgile-staging-objects-replica lifecycle: no lifecycle rules (NoSuchLifecycleConfiguration)',
    ])
  })

  test('in development a server without replication or lifecycle rules gives warnings; a missing replica is still an error', async () => {
    const local = { ...good, 'nexgile-staging-objects:GetBucketReplication': 'NotImplemented', 'nexgile-staging-objects-replica:GetBucketLifecycleConfiguration': 'NotImplemented' }
    const dev = await run(local, 'development')
    expect(dev.lines.map((l) => `${l.level} ${l.bucket} ${l.setting}`)).toEqual([
      'warning nexgile-staging-objects replication',
      'ok nexgile-staging-objects-replica versioning',
      'warning nexgile-staging-objects-replica lifecycle',
    ])
    expect(errors((await run(local, 'production')).lines)).toEqual([
      'error nexgile-staging-objects replication: no replication rule (NotImplemented)',
      'error nexgile-staging-objects-replica lifecycle: no lifecycle rules (NotImplemented)',
    ])
    const gone = await run({ ...local, 'nexgile-staging-objects-replica:GetBucketVersioning': 'NoSuchBucket' }, 'development')
    expect(errors(gone.lines)).toEqual(['error nexgile-staging-objects-replica versioning: the replica cannot be read (NoSuchBucket)'])
  })

  test('destinationBucket reads an S3 ARN or a bare name, and nothing else', () => {
    expect(destinationBucket('arn:aws:s3:::nexgile-staging-objects-replica')).toBe('nexgile-staging-objects-replica')
    expect(destinationBucket('arn:aws-us-gov:s3:::b')).toBe('b')
    expect(destinationBucket('plain-bucket')).toBe('plain-bucket')
    expect(destinationBucket('arn:aws:s3:::b/prefix')).toBeNull()
    expect(destinationBucket('arn:aws:iam::1:role/x')).toBeNull()
    expect(destinationBucket(undefined)).toBeNull()
  })
})
