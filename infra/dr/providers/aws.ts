/**
 * `DrProvider` for AWS, D2's provider for Nexgile's own staging and production (OPS-06 step 8; docs/cloud/backups.md).
 * The caller's own AWS credentials are used (an operator's IAM Identity Center session, or the drill task's role);
 * nothing here reads or prints a key.
 *
 * - `restoreDatabaseToTime`: RDS point-in-time recovery of the environment's instance (`nexgile-<env>`, OpenTofu's
 *   `postgres` module) into a new instance `nexgile-<env>-<target>`, in the source's subnet group, security groups,
 *   parameter group and class, never public, without a standby or deletion protection. It refuses a time outside the
 *   restore window and a target that exists (nothing is made). The new instance carries `nexgile:dr-restore` (and
 *   `nexgile:drill` for a drill target), and a restore that fails or times out deletes what it made.
 * - `restoreDatabaseFromDump`: a dump of the backup account's bucket (`latest` or its key) is downloaded, checked (the
 *   custom format's PGDMP magic and the SHA-256 the dump job stored with it), then `pg_restore`d into a new database on
 *   the PostgreSQL server of `restoreServerUrl` (`DR_RESTORE_SERVER_URL`: a scratch instance, such as one
 *   `restoreDatabaseToTime` made, or the DR account's), marked like a local restore.
 * - `restoreObjectVersion`: S3 `CopyObject` of the version over the current object, so the bucket keeps every version.
 * - `restoreVolume`: through OPS-11's `VolumeSnapshots` when one is given (`volumes`); the hosted binding waits on
 *   OPS-11 M2, so without one it refuses with that reason.
 * - `listBackups`: the PITR window and the copies in the backup region (RDS), the daily snapshots (AWS Backup and RDS)
 *   and the dumps (the backup bucket, with an operator's read).
 * - `dropRestored`: deletes an instance this provider made (its `nexgile:dr-restore` tag), without a final snapshot.
 *
 * Clients are injected (`AwsDrClients`): the tests pass fakes, `awsClients` builds the SDK's.
 */
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import * as rdsSdk from '@aws-sdk/client-rds'
import * as s3Sdk from '@aws-sdk/client-s3'
import { checkTargetName, DrError, RESTORED_MARK, safeUrl, scrubUrls, withDatabase, type BackupEntry, type DrProvider } from '../provider.ts'
import { isCustomDump, spawnRunner, type Runner } from './local.ts'

/** What the adapter sends: an SDK client's `send`. Commands are named by their class (`DescribeDBInstancesCommand`). */
export interface AwsApi {
  send(command: { input: unknown; constructor: { name: string } }): Promise<any>
}

export interface AwsDrClients {
  /** RDS in the environment's region. */
  rds: AwsApi
  /** S3 in the environment's region (the `objects` bucket). */
  s3: AwsApi
  /** S3 in the backup region (the backup account's dumps). */
  backupS3: AwsApi
  /** RDS in the backup region (the copies). */
  backupRds?: AwsApi
}

/** OPS-11's `VolumeSnapshots`, as much of it as a restore needs (apps/platform-api/src/modules/runners/volume-snapshots.ts). */
export interface VolumeRestorer {
  listSnapshots(volumeRef: string): Promise<Array<{ id: string; volumeRef: string; takenAt: string; region: string; reason: string }>>
  restoreVolume(snapshot: { id: string; volumeRef: string; takenAt: string; region: string; reason: string }, target: { workspaceId: string }): Promise<{ volumeRef: string }>
}

export interface AwsProviderOptions {
  env: 'staging' | 'production'
  clients: AwsDrClients
  region: string
  backupRegion: string
  /** The environment's instance: `nexgile-<env>` by default (OpenTofu's postgres module). */
  databaseId?: string
  /** Bucket names by the name a command uses (`objects`): `nexgile-<env>-<name>` by default. */
  buckets?: Record<string, string>
  /** The dumps' bucket in the backup account: `nexgile-<env>-backups` by default. */
  backupBucket?: string
  /** For `restoreDatabaseFromDump`: an admin URL of the server the dump is restored on. Never printed. */
  restoreServerUrl?: string
  volumes?: VolumeRestorer
  /** Where a dump is downloaded to (default the system's temporary folder). */
  workDir?: string
  run?: Runner
  /** A query on `restoreServerUrl` (default: Bun's SQL). Tests pass a fake. */
  query?: (url: string, text: string) => Promise<Array<Record<string, unknown>>>
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  /** How long an instance may take to become available (default 2 h, the RTO of a bad delete). */
  restoreTimeoutMs?: number
  pollMs?: number
  /** `pg_restore`'s path (default the one on PATH, as in the backup image). */
  pgRestore?: string
}

/** RDS's rule for an instance identifier: a letter, then letters, digits and single hyphens, at most 63, no trailing hyphen. */
const INSTANCE_ID = /^[a-z](?!.*--)[a-z0-9-]{0,62}(?<!-)$/
const DUMP_KEY = /^dumps\/\d{4}\/\d{2}\/\d{2}\/[a-z][a-z0-9_]*-\d{8}T\d{6}Z\.dump$/

export const DR_RESTORE_TAG = 'nexgile:dr-restore'
export const DRILL_TAG = 'nexgile:drill'

function errorName(err: unknown): string {
  const e = err as { name?: string; Code?: string; code?: string }
  return e?.name ?? e?.Code ?? e?.code ?? ''
}

function message(err: unknown): string {
  return scrubUrls(err instanceof Error ? err.message : String(err))
}

/** A named SDK command for `send`: the adapter builds plain objects, the SDK's classes are made in `awsClients`. */
function command(name: string, input: unknown): { input: unknown; constructor: { name: string } } {
  return { input, constructor: { name } }
}

export class AwsDrProvider implements DrProvider {
  readonly databaseId: string
  readonly backupBucket: string
  private readonly now: () => Date
  private readonly sleep: (ms: number) => Promise<void>
  private readonly run: Runner

  constructor(private readonly o: AwsProviderOptions) {
    this.databaseId = o.databaseId ?? `nexgile-${o.env}`
    this.backupBucket = o.backupBucket ?? `nexgile-${o.env}-backups`
    this.now = o.now ?? (() => new Date())
    this.sleep = o.sleep ?? ((ms) => Bun.sleep(ms))
    this.run = o.run ?? spawnRunner
  }

  private checkEnv(env: string): void {
    if (env !== this.o.env) throw new DrError(`this provider restores ${this.o.env}, not ${env}`, 2)
  }

  /** The instance a restore into `targetName` makes: `nexgile-<env>-<target>`, underscores as hyphens. */
  instanceIdFor(targetName: string): string {
    checkTargetName(targetName)
    const id = `${this.databaseId}-${targetName.replace(/_/g, '-')}`
    if (!INSTANCE_ID.test(id)) throw new DrError(`--target ${targetName} makes the instance name ${id}, which RDS refuses (letters, digits and single hyphens, at most 63)`, 2)
    return id
  }

  private async describe(id: string): Promise<Record<string, any> | null> {
    try {
      const r = await this.o.clients.rds.send(command('DescribeDBInstancesCommand', { DBInstanceIdentifier: id }))
      return r.DBInstances?.[0] ?? null
    } catch (err) {
      if (errorName(err) === 'DBInstanceNotFoundFault' || errorName(err) === 'DBInstanceNotFound') return null
      throw new DrError(`describing ${id} failed: ${message(err)}`)
    }
  }

  /** The PITR window of the environment's instance: from its automated backups' earliest time to its latest restorable time. */
  async pitrWindow(): Promise<{ earliest: Date | null; latest: Date | null }> {
    const source = await this.describe(this.databaseId)
    if (!source) throw new DrError(`the instance ${this.databaseId} does not exist in ${this.o.region}`)
    const backups = await this.o.clients.rds.send(command('DescribeDBInstanceAutomatedBackupsCommand', { DBInstanceIdentifier: this.databaseId }))
    const earliest = (backups.DBInstanceAutomatedBackups ?? [])
      .map((b: any) => b.RestoreWindow?.EarliestTime)
      .filter(Boolean)
      .map((t: string | Date) => new Date(t))
      .sort((a: Date, b: Date) => a.getTime() - b.getTime())[0]
    return { earliest: earliest ?? null, latest: source.LatestRestorableTime ? new Date(source.LatestRestorableTime) : null }
  }

  async restoreDatabaseToTime(env: string, at: Date, targetName: string): Promise<{ endpoint: string; lastTransactionAt: Date | null; backupsReachedAt: Date | null }> {
    this.checkEnv(env)
    const target = this.instanceIdFor(targetName)
    const source = await this.describe(this.databaseId)
    if (!source) throw new DrError(`the instance ${this.databaseId} does not exist in ${this.o.region}`)
    if (await this.describe(target)) throw new DrError(`${target} already exists; restore into a new name (nothing was changed)`)
    const window = await this.pitrWindow()
    if (window.latest && at > window.latest) throw new DrError(`${at.toISOString()} is after the latest restorable time ${window.latest.toISOString()}`)
    if (window.earliest && at < window.earliest) throw new DrError(`${at.toISOString()} is before the earliest restorable time ${window.earliest.toISOString()}`)
    const drill = targetName.startsWith('drill')
    const tags = [
      { Key: DR_RESTORE_TAG, Value: targetName },
      { Key: 'nexgile:restored-from', Value: this.databaseId },
      { Key: 'nexgile:restored-to', Value: at.toISOString() },
      { Key: 'nexgile:env', Value: this.o.env },
      ...(drill ? [{ Key: DRILL_TAG, Value: 'true' }] : []),
    ]
    try {
      await this.o.clients.rds.send(
        command('RestoreDBInstanceToPointInTimeCommand', {
          SourceDBInstanceIdentifier: this.databaseId,
          TargetDBInstanceIdentifier: target,
          RestoreTime: at,
          DBInstanceClass: source.DBInstanceClass,
          DBSubnetGroupName: source.DBSubnetGroup?.DBSubnetGroupName,
          VpcSecurityGroupIds: (source.VpcSecurityGroups ?? []).map((g: any) => g.VpcSecurityGroupId),
          DBParameterGroupName: source.DBParameterGroups?.[0]?.DBParameterGroupName,
          MultiAZ: false,
          PubliclyAccessible: false,
          DeletionProtection: false,
          CopyTagsToSnapshot: false,
          AutoMinorVersionUpgrade: false,
          Tags: tags,
        }),
      )
    } catch (err) {
      throw new DrError(`the point-in-time restore of ${this.databaseId} was refused: ${message(err)}`)
    }
    try {
      const ready = await this.waitAvailable(target)
      return { endpoint: `postgres://${ready.Endpoint.Address}:${ready.Endpoint.Port}/nexgile`, lastTransactionAt: null, backupsReachedAt: window.latest }
    } catch (err) {
      await this.deleteInstance(target).catch(() => undefined)
      throw err instanceof DrError ? err : new DrError(message(err))
    }
  }

  private async waitAvailable(id: string): Promise<Record<string, any>> {
    const deadline = this.now().getTime() + (this.o.restoreTimeoutMs ?? 2 * 3600_000)
    for (;;) {
      const i = await this.describe(id)
      const status = i?.DBInstanceStatus
      if (status === 'available' && i?.Endpoint?.Address) return i
      if (status && ['failed', 'incompatible-restore', 'incompatible-parameters', 'incompatible-network', 'storage-full'].includes(status)) throw new DrError(`${id} did not become available: ${status}; it is deleted`)
      if (this.now().getTime() >= deadline) throw new DrError(`${id} was not available after ${Math.round((this.o.restoreTimeoutMs ?? 2 * 3600_000) / 60_000)} minutes; it is deleted`)
      await this.sleep(this.o.pollMs ?? 30_000)
    }
  }

  private async deleteInstance(id: string): Promise<void> {
    await this.o.clients.rds.send(command('DeleteDBInstanceCommand', { DBInstanceIdentifier: id, SkipFinalSnapshot: true, DeleteAutomatedBackups: true }))
  }

  /** Deletes an instance this provider made for `targetName` (its `nexgile:dr-restore` tag), and nothing else. */
  async dropRestored(targetName: string): Promise<'dropped' | 'absent'> {
    const id = this.instanceIdFor(targetName)
    const instance = await this.describe(id)
    if (!instance) return 'absent'
    const tags: Array<{ Key: string; Value: string }> = instance.TagList ?? []
    if (!tags.some((t) => t.Key === DR_RESTORE_TAG)) throw new DrError(`${id} was not made by restore-db.ts (no ${DR_RESTORE_TAG} tag); it is not deleted`)
    if (instance.DBInstanceStatus === 'deleting') return 'dropped'
    await this.deleteInstance(id)
    return 'dropped'
  }

  /** The newest dump's key, or `dumpKey` itself once checked. */
  async resolveDumpKey(dumpKey: string): Promise<string> {
    if (dumpKey !== 'latest') {
      if (!DUMP_KEY.test(dumpKey)) throw new DrError(`--from-dump ${JSON.stringify(dumpKey.slice(0, 80))} is not a dump key (dumps/<yyyy>/<mm>/<dd>/<database>-<yyyymmddThhmmssZ>.dump) or latest`, 2)
      return dumpKey
    }
    let newest: string | undefined
    let token: string | undefined
    do {
      const page = await this.o.clients.backupS3.send(command('ListObjectsV2Command', { Bucket: this.backupBucket, Prefix: 'dumps/', ContinuationToken: token }))
      for (const o of page.Contents ?? []) if (DUMP_KEY.test(o.Key) && (!newest || o.Key > newest)) newest = o.Key
      token = page.IsTruncated ? page.NextContinuationToken : undefined
    } while (token)
    if (!newest) throw new DrError(`${this.backupBucket} holds no dump yet`)
    return newest
  }

  async restoreDatabaseFromDump(env: string, dumpKey: string, targetName: string): Promise<{ endpoint: string }> {
    this.checkEnv(env)
    checkTargetName(targetName)
    const server = this.o.restoreServerUrl
    if (!server) throw new DrError('a dump is restored on a scratch PostgreSQL server: set DR_RESTORE_SERVER_URL to its admin URL (a point-in-time copy restore-db.ts made, or the DR account\'s instance)', 2)
    const query = this.o.query ?? defaultQuery
    const exists = await query(server, `select 1 from pg_database where datname = '${targetName}'`)
    if (exists.length > 0) throw new DrError(`${targetName} already exists on ${safeUrl(server)}; restore into a new name (nothing was changed)`)
    const key = await this.resolveDumpKey(dumpKey)
    const dir = this.o.workDir ?? join(process.env.TMPDIR ?? '/tmp', 'nexgile-dr')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${targetName}.dump`)
    let created = false
    try {
      const got = await this.o.clients.backupS3.send(command('GetObjectCommand', { Bucket: this.backupBucket, Key: key, ChecksumMode: 'ENABLED' }))
      const hash = createHash('sha256')
      const body = got.Body as Readable
      body.on('data', (chunk: Buffer) => hash.update(chunk))
      await pipeline(body, createWriteStream(file))
      if (!isCustomDump(file)) throw new DrError(`${key} is not a pg_dump custom-format archive`)
      const expected = got.Metadata?.sha256
      const actual = hash.digest('hex')
      if (!expected) throw new DrError(`${key} carries no sha256 (the dump job stores one with every dump); not restored`)
      if (expected !== actual) throw new DrError(`${key}'s SHA-256 ${actual} differs from the one stored with it (${expected}); not restored`)
      await query(server, `create database "${targetName}"`)
      created = true
      await query(server, `comment on database "${targetName}" is '${RESTORED_MARK} from ${key}'`)
      const target = withDatabase(server, targetName)
      const r = await this.run([this.o.pgRestore ?? 'pg_restore', '--no-owner', '--no-privileges', '--exit-on-error', `--dbname=${target}`, file], {})
      if (r.code !== 0) throw new DrError(`pg_restore exited ${r.code}: ${scrubUrls(r.stderr).trim().split('\n').slice(-3).join(' ')}`)
      return { endpoint: target }
    } catch (err) {
      if (created) await query(server, `drop database if exists "${targetName}" with (force)`).catch(() => undefined)
      throw err instanceof DrError ? err : new DrError(`restoring ${key} failed: ${message(err)}`)
    } finally {
      if (existsSync(file)) rmSync(file, { force: true })
    }
  }

  async restoreObjectVersion(bucket: string, key: string, versionId: string): Promise<void> {
    const name = this.o.buckets?.[bucket] ?? (bucket === 'objects' ? `nexgile-${this.o.env}-objects` : bucket)
    try {
      const v = await this.o.clients.s3.send(command('GetBucketVersioningCommand', { Bucket: name }))
      if (v.Status !== 'Enabled') throw new DrError(`${name} keeps no versions, so there is nothing to restore`)
      await this.o.clients.s3.send(command('HeadObjectCommand', { Bucket: name, Key: key, VersionId: versionId }))
      await this.o.clients.s3.send(command('CopyObjectCommand', { Bucket: name, Key: key, CopySource: `${name}/${key.split('/').map(encodeURIComponent).join('/')}?versionId=${encodeURIComponent(versionId)}` }))
    } catch (err) {
      if (err instanceof DrError) throw err
      if (['NotFound', 'NoSuchVersion', 'NoSuchKey'].includes(errorName(err))) throw new DrError(`${name} has no version ${versionId} of ${key}`)
      throw new DrError(`restoring version ${versionId} of ${key} failed: ${message(err)}`)
    }
  }

  async restoreVolume(snapshotId: string, targetWorkspaceId: string): Promise<void> {
    if (!this.o.volumes) throw new DrError(`a ${this.o.env} volume is restored through OPS-11's hosted VolumeSnapshots, whose binding waits on OPS-11 M2 (RUNNER_PROVIDER); see docs/runbooks/restore-workspace.md`)
    const volumeRef = `nexgile-ws-${targetWorkspaceId}`
    const snapshots = await this.o.volumes.listSnapshots(volumeRef)
    const snapshot = snapshotId === 'latest' ? snapshots[0] : snapshots.find((s) => s.id === snapshotId)
    if (!snapshot) throw new DrError(`no snapshot ${snapshotId} of ${volumeRef}`)
    await this.o.volumes.restoreVolume(snapshot, { workspaceId: targetWorkspaceId })
  }

  async listBackups(env: string): Promise<BackupEntry[]> {
    this.checkEnv(env)
    const out: BackupEntry[] = []
    const window = await this.pitrWindow()
    if (window.earliest) out.push({ kind: 'pitr', id: `${this.databaseId} from ${window.earliest.toISOString()} to ${window.latest?.toISOString() ?? 'now'}`, takenAt: window.latest ?? this.now(), region: this.o.region })
    const snapshots = await this.o.clients.rds.send(command('DescribeDBSnapshotsCommand', { DBInstanceIdentifier: this.databaseId }))
    for (const s of snapshots.DBSnapshots ?? []) if (s.SnapshotCreateTime) out.push({ kind: 'snapshot', id: s.DBSnapshotIdentifier, takenAt: new Date(s.SnapshotCreateTime), region: this.o.region })
    if (this.o.clients.backupRds) {
      const copies = await this.o.clients.backupRds.send(command('DescribeDBInstanceAutomatedBackupsCommand', { DBInstanceIdentifier: this.databaseId }))
      for (const c of copies.DBInstanceAutomatedBackups ?? []) if (c.RestoreWindow?.LatestTime) out.push({ kind: 'pitr', id: `copy ${c.DBInstanceAutomatedBackupsArn ?? this.databaseId}`, takenAt: new Date(c.RestoreWindow.LatestTime), region: this.o.backupRegion })
    }
    try {
      let token: string | undefined
      do {
        const page = await this.o.clients.backupS3.send(command('ListObjectsV2Command', { Bucket: this.backupBucket, Prefix: 'dumps/', ContinuationToken: token }))
        for (const o of page.Contents ?? []) if (DUMP_KEY.test(o.Key)) out.push({ kind: 'dump', id: o.Key, takenAt: new Date(o.LastModified), region: this.o.backupRegion })
        token = page.IsTruncated ? page.NextContinuationToken : undefined
      } while (token)
    } catch (err) {
      // Only the two operators read the backup account (#580 E); the others still see the rest.
      if (errorName(err) !== 'AccessDenied') throw new DrError(`listing ${this.backupBucket} failed: ${message(err)}`)
    }
    return out.sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime())
  }
}

async function defaultQuery(url: string, text: string): Promise<Array<Record<string, unknown>>> {
  const { SQL } = await import('bun')
  const sql = new SQL(url, { max: 1, connectionTimeout: 15 })
  try {
    return [...((await sql.unsafe(text)) as Array<Record<string, unknown>>)]
  } finally {
    await sql.close()
  }
}

/** The SDK's clients for `AwsDrProvider`, with the default credential chain. */
export function awsClients(region: string, backupRegion: string): AwsDrClients {
  const wrap = (sdk: Record<string, any>, client: { send(c: unknown): Promise<unknown> }): AwsApi => ({
    send: (c) => {
      const Command = sdk[c.constructor.name]
      if (!Command) throw new DrError(`no SDK command ${c.constructor.name}`)
      return client.send(new Command(c.input))
    },
  })
  const s3Options = { requestChecksumCalculation: 'WHEN_REQUIRED' as const, responseChecksumValidation: 'WHEN_REQUIRED' as const }
  return {
    rds: wrap(rdsSdk, new rdsSdk.RDSClient({ region })),
    backupRds: wrap(rdsSdk, new rdsSdk.RDSClient({ region: backupRegion })),
    s3: wrap(s3Sdk, new s3Sdk.S3Client({ region, ...s3Options })),
    backupS3: wrap(s3Sdk, new s3Sdk.S3Client({ region: backupRegion, ...s3Options })),
  }
}

/** The environment's settings for the adapter: `DR_REGION` and `BACKUP_REGION` (D2: us-east-2 and us-west-2 by default). */
export function awsProviderFor(env: 'staging' | 'production', settings: Record<string, string | undefined> = process.env): AwsDrProvider {
  const region = settings.DR_REGION || 'us-east-2'
  const backupRegion = settings.BACKUP_REGION || 'us-west-2'
  for (const [name, value] of [['DR_REGION', region], ['BACKUP_REGION', backupRegion]] as const) if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(value)) throw new DrError(`${name} ${JSON.stringify(value.slice(0, 30))} is not an AWS region`, 2)
  return new AwsDrProvider({
    env,
    region,
    backupRegion,
    clients: awsClients(region, backupRegion),
    databaseId: settings.DR_DATABASE_ID || undefined,
    restoreServerUrl: settings.DR_RESTORE_SERVER_URL || undefined,
    workDir: settings.BACKUP_WORK_DIR || undefined,
  })
}
