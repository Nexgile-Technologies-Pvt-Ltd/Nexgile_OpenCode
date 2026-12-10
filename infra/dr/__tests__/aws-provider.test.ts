/**
 * `AwsDrProvider` (OPS-06 step 8) on fake RDS and S3 clients: what it asks AWS for, what it refuses, and that it cleans
 * up after a failure. No AWS account.
 */
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { DrError, RESTORED_MARK } from '../provider.ts'
import { AwsDrProvider, DR_RESTORE_TAG, DRILL_TAG, type AwsApi, type AwsProviderOptions } from '../providers/aws.ts'
import { main as restoreDb } from '../restore-db.ts'

type Call = { name: string; input: any }
type Handler = (input: any, calls: Call[]) => any

function fakeApi(handlers: Record<string, Handler>, calls: Call[]): AwsApi {
  return {
    async send(c) {
      calls.push({ name: c.constructor.name, input: c.input })
      const h = handlers[c.constructor.name]
      if (!h) throw new Error(`unexpected ${c.constructor.name}`)
      return h(c.input, calls)
    },
  }
}

const notFound = () => Object.assign(new Error('DBInstance not found'), { name: 'DBInstanceNotFoundFault' })

const SOURCE = {
  DBInstanceIdentifier: 'nexgile-staging',
  DBInstanceClass: 'db.t4g.large',
  DBInstanceStatus: 'available',
  DBSubnetGroup: { DBSubnetGroupName: 'nexgile-staging' },
  VpcSecurityGroups: [{ VpcSecurityGroupId: 'sg-0db' }],
  DBParameterGroups: [{ DBParameterGroupName: 'nexgile-staging-16' }],
  LatestRestorableTime: '2026-12-10T12:00:00Z',
  Endpoint: { Address: 'nexgile-staging.abc.us-east-2.rds.amazonaws.com', Port: 5432 },
}

function rdsWithRestore(opts: { targetExists?: boolean; becomes?: string[] } = {}) {
  const states = [...(opts.becomes ?? ['creating', 'available'])]
  let restored = false
  const handlers: Record<string, Handler> = {
    DescribeDBInstancesCommand: (input) => {
      if (input.DBInstanceIdentifier === 'nexgile-staging') return { DBInstances: [SOURCE] }
      if (opts.targetExists) return { DBInstances: [{ DBInstanceIdentifier: input.DBInstanceIdentifier, DBInstanceStatus: 'available', TagList: [] }] }
      if (!restored) throw notFound()
      const status = states.length > 1 ? states.shift()! : states[0]!
      return { DBInstances: [{ DBInstanceIdentifier: input.DBInstanceIdentifier, DBInstanceStatus: status, Endpoint: status === 'available' ? { Address: `${input.DBInstanceIdentifier}.abc.us-east-2.rds.amazonaws.com`, Port: 5432 } : undefined }] }
    },
    DescribeDBInstanceAutomatedBackupsCommand: () => ({ DBInstanceAutomatedBackups: [{ RestoreWindow: { EarliestTime: '2026-11-26T12:00:00Z', LatestTime: '2026-12-10T12:00:00Z' } }] }),
    RestoreDBInstanceToPointInTimeCommand: () => {
      restored = true
      return {}
    },
    DeleteDBInstanceCommand: () => ({}),
  }
  return handlers
}

function provider(over: Partial<AwsProviderOptions> & { rds?: Record<string, Handler>; s3?: Record<string, Handler>; backupS3?: Record<string, Handler> }, calls: Call[]) {
  return new AwsDrProvider({
    env: 'staging',
    region: 'us-east-2',
    backupRegion: 'us-west-2',
    clients: { rds: fakeApi(over.rds ?? {}, calls), s3: fakeApi(over.s3 ?? {}, calls), backupS3: fakeApi(over.backupS3 ?? {}, calls) },
    now: () => new Date('2026-12-10T12:05:00Z'),
    sleep: async () => {},
    ...over,
  })
}

describe('AwsDrProvider.restoreDatabaseToTime', () => {
  it("restores the environment's instance into nexgile-<env>-<target>, private, in the source's network, tagged", async () => {
    const calls: Call[] = []
    const p = provider({ rds: rdsWithRestore() }, calls)
    const r = await p.restoreDatabaseToTime('staging', new Date('2026-12-10T11:50:00Z'), 'drill_20261210t1150')
    expect(r.endpoint).toBe('postgres://nexgile-staging-drill-20261210t1150.abc.us-east-2.rds.amazonaws.com:5432/nexgile')
    expect(r.backupsReachedAt?.toISOString()).toBe('2026-12-10T12:00:00.000Z')
    const restore = calls.find((c) => c.name === 'RestoreDBInstanceToPointInTimeCommand')!.input
    expect(restore).toMatchObject({
      SourceDBInstanceIdentifier: 'nexgile-staging',
      TargetDBInstanceIdentifier: 'nexgile-staging-drill-20261210t1150',
      DBInstanceClass: 'db.t4g.large',
      DBSubnetGroupName: 'nexgile-staging',
      VpcSecurityGroupIds: ['sg-0db'],
      DBParameterGroupName: 'nexgile-staging-16',
      MultiAZ: false,
      PubliclyAccessible: false,
      DeletionProtection: false,
    })
    expect(restore.RestoreTime.toISOString()).toBe('2026-12-10T11:50:00.000Z')
    expect(restore.Tags).toContainEqual({ Key: DR_RESTORE_TAG, Value: 'drill_20261210t1150' })
    expect(restore.Tags).toContainEqual({ Key: DRILL_TAG, Value: 'true' })
  })

  it('tags an incident restore without nexgile:drill, so the clean-up never deletes it', async () => {
    const calls: Call[] = []
    await provider({ rds: rdsWithRestore() }, calls).restoreDatabaseToTime('staging', new Date('2026-12-10T11:50:00Z'), 'incident_42')
    const tags = calls.find((c) => c.name === 'RestoreDBInstanceToPointInTimeCommand')!.input.Tags
    expect(tags.some((t: any) => t.Key === DRILL_TAG)).toBe(false)
  })

  it('refuses a target that exists, and changes nothing (exit 1)', async () => {
    const calls: Call[] = []
    const p = provider({ rds: rdsWithRestore({ targetExists: true }) }, calls)
    const lines: string[] = []
    const code = await restoreDb(['--env', 'staging', '--to', '2026-12-10T11:50:00Z', '--target', 'drill'], { provider: () => p as never, print: (l) => lines.push(l), now: () => 0 })
    expect(code).toBe(1)
    expect(lines.join('\n')).toContain('nexgile-staging-drill already exists')
    expect(calls.some((c) => c.name === 'RestoreDBInstanceToPointInTimeCommand' || c.name === 'DeleteDBInstanceCommand')).toBe(false)
  })

  it('refuses a time outside the restore window', async () => {
    const p = provider({ rds: rdsWithRestore() }, [])
    await expect(p.restoreDatabaseToTime('staging', new Date('2026-12-10T12:30:00Z'), 'drill')).rejects.toThrow('after the latest restorable time')
    await expect(p.restoreDatabaseToTime('staging', new Date('2026-11-01T00:00:00Z'), 'drill')).rejects.toThrow('before the earliest restorable time')
  })

  it('deletes the instance it made when the restore fails', async () => {
    const calls: Call[] = []
    const p = provider({ rds: rdsWithRestore({ becomes: ['creating', 'incompatible-restore'] }) }, calls)
    await expect(p.restoreDatabaseToTime('staging', new Date('2026-12-10T11:50:00Z'), 'drill')).rejects.toThrow('incompatible-restore; it is deleted')
    expect(calls.find((c) => c.name === 'DeleteDBInstanceCommand')!.input).toEqual({ DBInstanceIdentifier: 'nexgile-staging-drill', SkipFinalSnapshot: true, DeleteAutomatedBackups: true })
  })

  it('deletes the instance it made when it is not available in time', async () => {
    const calls: Call[] = []
    let t = Date.parse('2026-12-10T12:05:00Z')
    const p = provider({ rds: rdsWithRestore({ becomes: ['creating'] }), now: () => new Date((t += 60_000)), restoreTimeoutMs: 5 * 60_000 }, calls)
    await expect(p.restoreDatabaseToTime('staging', new Date('2026-12-10T11:50:00Z'), 'drill')).rejects.toThrow('was not available after 5 minutes')
    expect(calls.some((c) => c.name === 'DeleteDBInstanceCommand')).toBe(true)
  })

  it('refuses another environment and a name RDS would refuse', async () => {
    const p = provider({ rds: rdsWithRestore() }, [])
    await expect(p.restoreDatabaseToTime('production', new Date('2026-12-10T11:50:00Z'), 'drill')).rejects.toThrow('restores staging, not production')
    expect(() => p.instanceIdFor('drill__x')).toThrow('RDS refuses')
    expect(() => p.instanceIdFor('nexgile')).toThrow(DrError)
  })
})

describe('AwsDrProvider.dropRestored', () => {
  it('deletes only an instance restore-db.ts made', async () => {
    const calls: Call[] = []
    const tagged = provider({ rds: { DescribeDBInstancesCommand: () => ({ DBInstances: [{ DBInstanceStatus: 'available', TagList: [{ Key: DR_RESTORE_TAG, Value: 'drill' }] }] }), DeleteDBInstanceCommand: () => ({}) } }, calls)
    expect(await tagged.dropRestored('drill')).toBe('dropped')
    expect(calls.at(-1)).toEqual({ name: 'DeleteDBInstanceCommand', input: { DBInstanceIdentifier: 'nexgile-staging-drill', SkipFinalSnapshot: true, DeleteAutomatedBackups: true } })

    const other = provider({ rds: { DescribeDBInstancesCommand: () => ({ DBInstances: [{ DBInstanceStatus: 'available', TagList: [] }] }) } }, [])
    await expect(other.dropRestored('drill')).rejects.toThrow('was not made by restore-db.ts')

    const none = provider({ rds: { DescribeDBInstancesCommand: () => { throw notFound() } } }, [])
    expect(await none.dropRestored('drill')).toBe('absent')
  })
})

describe('AwsDrProvider.restoreDatabaseFromDump', () => {
  const dump = Buffer.concat([Buffer.from('PGDMP'), Buffer.alloc(64, 1)])
  const sha = createHash('sha256').update(dump).digest('hex')
  const KEY = 'dumps/2026/12/10/nexgile-20261210T020000Z.dump'

  function backupS3(meta: Record<string, string> = { sha256: sha }, body = dump) {
    return {
      ListObjectsV2Command: () => ({ Contents: [{ Key: 'dumps/2026/12/09/nexgile-20261209T020000Z.dump' }, { Key: KEY }, { Key: 'dumps/notes.txt' }], IsTruncated: false }),
      GetObjectCommand: () => ({ Body: Readable.from([body]), Metadata: meta }),
    }
  }

  it('downloads the newest dump, checks its SHA-256, and restores it into a new marked database', async () => {
    const queries: string[] = []
    const ran: string[][] = []
    const workDir = mkdtempSync(join(tmpdir(), 'aws-dr-'))
    const p = provider({
      backupS3: backupS3(),
      restoreServerUrl: 'postgres://admin:s3cret@scratch.example:5432/postgres',
      query: async (_url, text) => (queries.push(text), []),
      run: async (cmd) => {
        ran.push(cmd)
        expect(readFileSync(cmd.at(-1)!).subarray(0, 5).toString()).toBe('PGDMP')
        return { code: 0, stderr: '' }
      },
      workDir,
    }, [])
    const r = await p.restoreDatabaseFromDump('staging', 'latest', 'drill')
    expect(r.endpoint).toBe('postgres://admin:s3cret@scratch.example:5432/drill')
    expect(queries).toEqual([`select 1 from pg_database where datname = 'drill'`, 'create database "drill"', `comment on database "drill" is '${RESTORED_MARK} from ${KEY}'`])
    expect(ran[0]!.slice(0, 4)).toEqual(['pg_restore', '--no-owner', '--no-privileges', '--exit-on-error'])
  })

  it('refuses a dump whose SHA-256 differs, or that carries none, and leaves nothing behind', async () => {
    for (const meta of [{ sha256: '0'.repeat(64) }, {}] as Array<Record<string, string>>) {
      const queries: string[] = []
      const p = provider({ backupS3: backupS3(meta), restoreServerUrl: 'postgres://a:b@h/postgres', query: async (_u, t) => (queries.push(t), []), run: async () => ({ code: 0, stderr: '' }) }, [])
      await expect(p.restoreDatabaseFromDump('staging', KEY, 'drill')).rejects.toThrow(meta.sha256 ? 'differs from the one stored' : 'carries no sha256')
      expect(queries.some((q) => q.startsWith('create database'))).toBe(false)
    }
  })

  it('drops the database it made when pg_restore fails, and prints no password', async () => {
    const queries: string[] = []
    const p = provider({
      backupS3: backupS3(),
      restoreServerUrl: 'postgres://admin:s3cret@scratch.example:5432/postgres',
      query: async (_u, t) => (queries.push(t), []),
      run: async () => ({ code: 1, stderr: 'pg_restore: error: connection to postgres://admin:s3cret@scratch.example failed' }),
    }, [])
    const err = await p.restoreDatabaseFromDump('staging', KEY, 'drill').catch((e: Error) => e)
    expect(err).toBeInstanceOf(DrError)
    expect((err as Error).message).not.toContain('s3cret')
    expect(queries.at(-1)).toBe('drop database if exists "drill" with (force)')
  })

  it('refuses an existing target, a key that is not a dump, and no server', async () => {
    const exists = provider({ backupS3: backupS3(), restoreServerUrl: 'postgres://a:b@h/postgres', query: async () => [{ '?column?': 1 }] }, [])
    await expect(exists.restoreDatabaseFromDump('staging', KEY, 'drill')).rejects.toThrow('already exists')
    const p = provider({ backupS3: backupS3(), restoreServerUrl: 'postgres://a:b@h/postgres', query: async () => [] }, [])
    await expect(p.restoreDatabaseFromDump('staging', '../../etc/passwd', 'drill')).rejects.toThrow('is not a dump key')
    await expect(provider({}, []).restoreDatabaseFromDump('staging', KEY, 'drill')).rejects.toThrow('DR_RESTORE_SERVER_URL')
  })
})

describe('AwsDrProvider.restoreObjectVersion', () => {
  it("copies the version over the current object in the environment's objects bucket", async () => {
    const calls: Call[] = []
    const p = provider({ s3: { GetBucketVersioningCommand: () => ({ Status: 'Enabled' }), HeadObjectCommand: () => ({}), CopyObjectCommand: () => ({}) } }, calls)
    await p.restoreObjectVersion('objects', 'orgs/o/knowledge_file/a b', 'v1+x')
    expect(calls.at(-1)).toEqual({ name: 'CopyObjectCommand', input: { Bucket: 'nexgile-staging-objects', Key: 'orgs/o/knowledge_file/a b', CopySource: 'nexgile-staging-objects/orgs/o/knowledge_file/a%20b?versionId=v1%2Bx' } })
  })

  it('refuses a bucket without versions and a version that is not there', async () => {
    await expect(provider({ s3: { GetBucketVersioningCommand: () => ({ Status: 'Suspended' }) } }, []).restoreObjectVersion('objects', 'k', 'v')).rejects.toThrow('keeps no versions')
    const gone = provider({ s3: { GetBucketVersioningCommand: () => ({ Status: 'Enabled' }), HeadObjectCommand: () => { throw Object.assign(new Error('x'), { name: 'NotFound' }) } } }, [])
    await expect(gone.restoreObjectVersion('objects', 'k', 'v')).rejects.toThrow('has no version v of k')
  })
})

describe('AwsDrProvider.listBackups and restoreVolume', () => {
  it('lists the PITR window, the snapshots, the copies and the dumps, newest first', async () => {
    const p = new AwsDrProvider({
      env: 'staging',
      region: 'us-east-2',
      backupRegion: 'us-west-2',
      clients: {
        rds: fakeApi({ ...rdsWithRestore(), DescribeDBSnapshotsCommand: () => ({ DBSnapshots: [{ DBSnapshotIdentifier: 'awsbackup:job-1', SnapshotCreateTime: '2026-12-10T03:10:00Z' }] }) }, []),
        backupRds: fakeApi({ DescribeDBInstanceAutomatedBackupsCommand: () => ({ DBInstanceAutomatedBackups: [{ DBInstanceAutomatedBackupsArn: 'arn:aws:rds:us-west-2:1:auto-backup:ab-1', RestoreWindow: { LatestTime: '2026-12-10T11:55:00Z' } }] }) }, []),
        s3: fakeApi({}, []),
        backupS3: fakeApi({ ListObjectsV2Command: () => ({ Contents: [{ Key: 'dumps/2026/12/10/nexgile-20261210T020000Z.dump', LastModified: '2026-12-10T02:09:00Z' }], IsTruncated: false }) }, []),
      },
    })
    const list = await p.listBackups('staging')
    expect(list.map((b) => [b.kind, b.region])).toEqual([['pitr', 'us-east-2'], ['pitr', 'us-west-2'], ['snapshot', 'us-east-2'], ['dump', 'us-west-2']])
  })

  it('leaves the dumps out for someone who may not read the backup account', async () => {
    const p = provider({ rds: { ...rdsWithRestore(), DescribeDBSnapshotsCommand: () => ({ DBSnapshots: [] }) }, backupS3: { ListObjectsV2Command: () => { throw Object.assign(new Error('denied'), { name: 'AccessDenied' }) } } }, [])
    expect((await p.listBackups('staging')).map((b) => b.kind)).toEqual(['pitr'])
  })

  it("restores a volume through OPS-11's snapshots when given them, and says why not otherwise", async () => {
    const restored: unknown[] = []
    const snap = { id: 'nexgile-snap-1', volumeRef: 'nexgile-ws-w', takenAt: '2026-12-10T00:00:00Z', region: 'us-east-2', reason: 'stop' }
    const p = provider({ volumes: { listSnapshots: async () => [snap], restoreVolume: async (s, t) => (restored.push([s.id, t.workspaceId]), { volumeRef: 'x' }) } }, [])
    expect(await p.restoreVolume('latest', 'w')).toBe('nexgile-snap-1')
    expect(await p.restoreVolume('nexgile-snap-1', 'w')).toBe('nexgile-snap-1')
    expect(restored).toEqual([['nexgile-snap-1', 'w'], ['nexgile-snap-1', 'w']])
    await expect(p.restoreVolume('nexgile-snap-2', 'w')).rejects.toThrow('no snapshot nexgile-snap-2 of nexgile-ws-w')
    await expect(provider({ volumes: { listSnapshots: async () => [], restoreVolume: async () => ({ volumeRef: 'x' }) } }, []).restoreVolume('latest', 'w')).rejects.toThrow('no snapshot of nexgile-ws-w to restore')
    await expect(provider({}, []).restoreVolume('latest', 'w')).rejects.toThrow('OPS-11 M2')
  })
})
