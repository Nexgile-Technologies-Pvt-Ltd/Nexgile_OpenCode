/**
 * `DrProvider` for OPS-01's local stack (OPS-06 step 8). There is no backup account: dumps, base backups and the WAL
 * archive stay on this machine.
 *
 * - `pg_dump` and `pg_restore` run inside the stack's `postgres` container (`docker compose -f infra/compose.yaml -p
 *   nexgile-dev exec -T postgres …`), so no PostgreSQL client is needed on the host. Dumps go to `infra/.data/dr/`.
 * - `restoreDatabaseToTime` is point-in-time recovery from the stack's base backups and WAL archive
 *   (`local-pitr.ts`): the platform database as it was at that time is recovered in a throwaway container, dumped and
 *   restored into a new database of the stack, like a dump.
 * - A restore makes a new database, marks it with a comment (`RESTORED_MARK`) and never touches one that exists;
 *   a restore that fails drops what it made. `dropRestored` drops only databases with that mark.
 * - `restoreVolume` restores OPS-11's snapshot of the workspace's own Docker volume (`DockerVolumeSnapshots`, the tar
 *   files the stack's snapshot scheduler keeps in `infra/.data/snapshots/`) as that volume, refusing one that exists,
 *   so the workspace starts on it in the web app. Without such snapshots it copies a folder snapshot
 *   (`infra/.data/dr/volumes/<id>/`) to `infra/.data/dr/restored/<workspace>/`, links copied as links, never followed.
 * - `restoreObjectVersion` copies an old version of an object over the current one in the local S3 server, which keeps
 *   versions of `nexgile-dev-objects` (the `object-storage-buckets` seed turns versioning on).
 */
import { SQL } from 'bun'
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { checkTargetName, databaseOf, DrError, RESTORED_MARK, restoreThrough, safeUrl, scrubUrls, withDatabase, workspaceVolume, type BackupEntry, type DrProvider, type VolumeRestorer } from '../provider.ts'
import { LocalPitr, type PitrRun } from './local-pitr.ts'

export const REPO_ROOT = resolve(import.meta.dir, '../../..')

export interface RunResult {
  code: number
  stderr: string
  /** With `capture`: what the command wrote to stdout. */
  stdout?: string
}

/**
 * Runs a command with stdin from a file (or none) and stdout to a file, captured (`capture`) or discarded. Tests pass a
 * fake.
 */
export type Runner = (cmd: string[], io: { stdinFile?: string; stdoutFile?: string; capture?: boolean }) => Promise<RunResult>

export const spawnRunner: Runner = async (cmd, io) => {
  const proc = Bun.spawn(cmd, {
    stdin: io.stdinFile ? Bun.file(io.stdinFile) : 'ignore',
    stdout: io.stdoutFile ? Bun.file(io.stdoutFile) : io.capture ? 'pipe' : 'ignore',
    stderr: 'pipe',
  })
  const [stderr, stdout] = await Promise.all([new Response(proc.stderr).text(), io.capture && !io.stdoutFile ? new Response(proc.stdout as ReadableStream).text() : Promise.resolve(undefined)])
  return { code: await proc.exited, stderr, stdout }
}

export interface LocalProviderOptions {
  /** The stack's superuser URL (infra/.env.local `DATABASE_URL`). Never printed. */
  adminUrl: string
  repoRoot?: string
  /** `infra/.data/dr` by default. */
  drDir?: string
  composeFile?: string
  composeProject?: string
  run?: Runner
  now?: () => Date
  /** OPS-11's snapshots of the stack's workspace volumes (`DockerVolumeSnapshots`), loaded when a volume restore needs them. */
  volumes?: () => Promise<VolumeRestorer>
  /** The local S3 server's settings (infra/.env.local `OBJECT_STORAGE_*`), for `restoreObjectVersion`. */
  objectStorage?: { endpoint: string; region: string; accessKeyId: string; secretAccessKey: string }
  /** A query on the stack's server as the superuser (default: Bun's SQL on `adminUrl`). Tests pass a fake. */
  query?: (text: string) => Promise<Array<Record<string, unknown>>>
  sleep?: (ms: number) => Promise<void>
  /** How long a point-in-time recovery may take (default 30 minutes). */
  pitrTimeoutMs?: number
}

const SNAPSHOT_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
/** OPS-11's snapshot ids (`DockerVolumeSnapshots`, like the hosted providers'). */
const OPS11_SNAPSHOT_ID = /^snap-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const DUMP_MAGIC = 'PGDMP'

export class LocalDrProvider implements DrProvider {
  readonly drDir: string
  private readonly repoRoot: string
  private readonly run: Runner
  private readonly now: () => Date
  readonly pitr: LocalPitr

  constructor(private readonly o: LocalProviderOptions) {
    this.repoRoot = o.repoRoot ?? REPO_ROOT
    this.drDir = o.drDir ?? join(this.repoRoot, 'infra', '.data', 'dr')
    this.run = o.run ?? spawnRunner
    this.now = o.now ?? (() => new Date())
    const captured = async (cmd: string[]): Promise<PitrRun> => {
      const r = await this.run(cmd, { capture: true })
      return { code: r.code, stderr: r.stderr, stdout: r.stdout ?? '' }
    }
    this.pitr = new LocalPitr({
      execInStack: (args) => captured(this.composeCmd(['exec', '-T', '-u', 'postgres', 'postgres', ...args])),
      docker: (args) => captured(['docker', ...args]),
      query: (text) => this.query(text),
      stackContainer: async () => (await captured(this.composeCmd(['ps', '-q', 'postgres']))).stdout.trim().split('\n')[0] ?? '',
      user: this.user,
      now: this.now,
      sleep: o.sleep ?? ((ms) => Bun.sleep(ms)),
    })
  }

  private composeCmd(args: string[]): string[] {
    return ['docker', 'compose', '-f', this.o.composeFile ?? join(this.repoRoot, 'infra', 'compose.yaml'), '-p', this.o.composeProject ?? 'nexgile-dev', ...args]
  }

  private compose(args: string[]): string[] {
    return this.composeCmd(['exec', '-T', 'postgres', ...args])
  }

  /** A query on the stack's server (the `postgres` database) as its superuser. */
  query(text: string): Promise<Array<Record<string, unknown>>> {
    if (this.o.query) return this.o.query(text)
    return this.admin(async (sql) => [...((await sql.unsafe(text)) as Array<Record<string, unknown>>)])
  }

  private get user(): string {
    return decodeURIComponent(new URL(this.o.adminUrl).username) || 'postgres'
  }

  private async admin<T>(fn: (sql: SQL) => Promise<T>): Promise<T> {
    const sql = new SQL(withDatabase(this.o.adminUrl, 'postgres'), { max: 1, connectionTimeout: 5 })
    try {
      return await fn(sql)
    } catch (err) {
      if (err instanceof DrError) throw err
      throw new DrError(`the local PostgreSQL (${safeUrl(this.o.adminUrl)}): ${scrubUrls(err instanceof Error ? err.message : String(err))}; is the stack running (bun run cloud:dev)?`)
    } finally {
      await sql.close().catch(() => {})
    }
  }

  async databaseExists(name: string): Promise<boolean> {
    checkTargetName(name)
    return (await this.query(`select 1 from pg_database where datname = '${name}'`)).length > 0
  }

  /** A fresh custom-format dump of `database` (the platform's own by default) in `infra/.data/dr/`; its path. */
  async dumpDatabase(database = databaseOf(this.o.adminUrl)): Promise<string> {
    mkdirSync(this.drDir, { recursive: true })
    const stamp = this.now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
    const file = join(this.drDir, `${database}-${stamp}.dump`)
    const r = await this.run(this.compose(['pg_dump', '--format=custom', '--no-password', '-U', this.user, '-d', database]), { stdoutFile: file })
    if (r.code !== 0) {
      rmSync(file, { force: true })
      throw new DrError(`pg_dump of ${database} failed (exit ${r.code}): ${scrubUrls(r.stderr).trim().slice(0, 400)}`)
    }
    if (!isCustomDump(file)) {
      rmSync(file, { force: true })
      throw new DrError(`pg_dump of ${database} wrote no custom-format dump`)
    }
    return file
  }

  /** The dump file a `--from-dump` value names: `latest` makes a fresh one; a path must be a custom-format dump. */
  async resolveDump(dumpKey: string): Promise<string> {
    if (dumpKey === 'latest') return this.dumpDatabase()
    const file = resolve(dumpKey)
    if (!existsSync(file) || !statSync(file).isFile()) throw new DrError(`--from-dump ${basename(file)}: no such file`)
    if (!isCustomDump(file)) throw new DrError(`--from-dump ${basename(file)} is not a pg_dump custom-format file`)
    return file
  }

  /**
   * Point-in-time recovery (`local-pitr.ts`): the platform database as it was at `at`, from the newest base backup that
   * ended before it and the WAL archive, restored into the new database `targetName`.
   */
  async restoreDatabaseToTime(env: string, at: Date, targetName: string): Promise<{ endpoint: string; lastTransactionAt: Date | null }> {
    if (env !== 'local') throw new DrError(`the local provider restores only --env local (got ${env})`, 2)
    checkTargetName(targetName)
    if (await this.databaseExists(targetName)) throw new DrError(`--target ${targetName} already exists; nothing was changed (drop it with --cleanup, or choose another name)`)
    const database = databaseOf(this.o.adminUrl)
    mkdirSync(this.drDir, { recursive: true })
    const file = join(this.drDir, `pitr-${targetName}-${this.now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}.dump`)
    try {
      return await this.pitr.restoreToTime(at, targetName, async (container, lastTransactionAt, base) => {
        const r = await this.run(['docker', 'exec', '-u', 'postgres', container, 'pg_dump', '--format=custom', '--no-password', '-U', this.user, '-d', database], { stdoutFile: file })
        if (r.code !== 0 || !isCustomDump(file)) throw new DrError(`pg_dump of the recovered ${database} failed (exit ${r.code}): ${scrubUrls(r.stderr).trim().slice(0, 400)}`)
        const endpoint = await this.restoreDumpFile(file, targetName, `${RESTORED_MARK} ${this.now().toISOString()} to ${at.toISOString()} from base backup ${base.id}`)
        return { endpoint, lastTransactionAt }
      }, { timeoutMs: this.o.pitrTimeoutMs })
    } finally {
      rmSync(file, { force: true })
    }
  }

  async restoreDatabaseFromDump(env: string, dumpKey: string, targetName: string): Promise<{ endpoint: string }> {
    if (env !== 'local') throw new DrError(`the local provider restores only --env local (got ${env})`, 2)
    checkTargetName(targetName)
    if (await this.databaseExists(targetName)) throw new DrError(`--target ${targetName} already exists; nothing was changed (drop it with --cleanup, or choose another name)`)
    const file = await this.resolveDump(dumpKey)
    return { endpoint: await this.restoreDumpFile(file, targetName, `${RESTORED_MARK} ${this.now().toISOString()} from ${basename(file)}`) }
  }

  /** Creates `targetName` with the restore mark and restores the dump into it; drops it again when that fails. */
  private async restoreDumpFile(file: string, targetName: string, mark: string): Promise<string> {
    await this.query(`create database "${targetName}"`)
    await this.query(`comment on database "${targetName}" is '${mark.replace(/'/g, "''")}'`)
    const r = await this.run(this.compose(['pg_restore', '--no-owner', '--exit-on-error', '--no-password', '-U', this.user, '-d', targetName]), { stdinFile: file })
    if (r.code !== 0) {
      await this.query(`drop database if exists "${targetName}" with (force)`).catch(() => {})
      throw new DrError(`pg_restore into ${targetName} failed (exit ${r.code}); ${targetName} was dropped again: ${scrubUrls(r.stderr).trim().slice(0, 400)}`)
    }
    return withDatabase(this.o.adminUrl, targetName)
  }

  /** Drops a database a restore made (it carries `RESTORED_MARK`); refuses any other. */
  async dropRestored(targetName: string): Promise<'dropped' | 'absent'> {
    checkTargetName(targetName)
    return this.admin(async (sql) => {
      const rows = (await sql`select shobj_description(d.oid, 'pg_database') as comment from pg_database d where datname = ${targetName}`) as Array<{ comment: string | null }>
      if (rows.length === 0) return 'absent'
      if (!(rows[0]!.comment ?? '').startsWith(RESTORED_MARK)) throw new DrError(`${targetName} was not made by restore-db.ts (no ${RESTORED_MARK} comment); it is not dropped`)
      await sql.unsafe(`drop database "${targetName}" with (force)`)
      return 'dropped'
    })
  }

  async restoreVolume(snapshotId: string, targetWorkspaceId: string): Promise<string> {
    if (!SNAPSHOT_ID.test(snapshotId)) throw new DrError(`snapshot ${JSON.stringify(snapshotId.slice(0, 40))} is not a snapshot id`, 2)
    if (!SNAPSHOT_ID.test(targetWorkspaceId)) throw new DrError(`workspace ${JSON.stringify(targetWorkspaceId.slice(0, 40))} is not a workspace id`, 2)
    // OPS-11's snapshots of the workspace's own volume, when the stack keeps any (or when one is named by its id)
    if (this.o.volumes && (snapshotId === 'latest' || OPS11_SNAPSHOT_ID.test(snapshotId))) {
      const volumes = await this.o.volumes()
      if (OPS11_SNAPSHOT_ID.test(snapshotId) || (await volumes.listSnapshots(workspaceVolume(targetWorkspaceId))).length > 0) {
        return restoreThrough(volumes, snapshotId, targetWorkspaceId)
      }
    }
    if (snapshotId === 'latest') {
      const dir = join(this.drDir, 'volumes')
      const newest = existsSync(dir) ? readdirSync(dir).map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at)[0] : undefined
      if (!newest) throw new DrError(`no volume snapshot of ${targetWorkspaceId} to restore`)
      snapshotId = newest.f
    }
    const source = join(this.drDir, 'volumes', snapshotId)
    const target = join(this.drDir, 'restored', targetWorkspaceId)
    if (!existsSync(source) || !statSync(source).isDirectory()) throw new DrError(`no local volume snapshot ${snapshotId} in infra/.data/dr/volumes`)
    if (existsSync(target)) throw new DrError(`a restored volume of ${targetWorkspaceId} already exists; nothing was changed`)
    mkdirSync(join(this.drDir, 'restored'), { recursive: true })
    cpSync(source, target, { recursive: true, dereference: false, verbatimSymlinks: true, errorOnExist: true })
    return snapshotId
  }

  /** Takes a local volume snapshot: a copy of `folder` (inside the repository's `infra/.data/`). Its id. */
  snapshotFolder(folder: string): string {
    const source = resolve(folder)
    const dataDir = join(this.repoRoot, 'infra', '.data')
    // `sep`: the folder is an OS path, with `\` on Windows (DSK-06)
    if (!source.startsWith(`${dataDir}${sep}`) || source === this.drDir || source.startsWith(`${this.drDir}${sep}`)) throw new DrError(`a local volume is a folder in infra/.data/ outside infra/.data/dr/ (got ${basename(source)})`, 2)
    if (!existsSync(source) || !statSync(source).isDirectory()) throw new DrError(`${basename(source)} is not a folder`)
    const id = `${basename(source)}-${this.now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`
    cpSync(source, join(this.drDir, 'volumes', id), { recursive: true, dereference: false, verbatimSymlinks: true, errorOnExist: true })
    return id
  }

  async restoreObjectVersion(bucket: string, key: string, versionId: string): Promise<void> {
    const s3 = this.o.objectStorage
    if (!s3) throw new DrError('restoreObjectVersion needs the local object storage settings (OBJECT_STORAGE_* in infra/.env.local)')
    const { S3Client, CopyObjectCommand, GetBucketVersioningCommand } = await import('@aws-sdk/client-s3')
    const client = new S3Client({ endpoint: s3.endpoint, region: s3.region, forcePathStyle: true, credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey } })
    try {
      const v = await client.send(new GetBucketVersioningCommand({ Bucket: bucket }))
      if (v.Status !== 'Enabled') throw new DrError(`${bucket} keeps no versions in the local S3 server, so there is nothing to restore`)
      await client.send(new CopyObjectCommand({ Bucket: bucket, Key: key, CopySource: `${bucket}/${key.split('/').map(encodeURIComponent).join('/')}?versionId=${encodeURIComponent(versionId)}` }))
    } catch (err) {
      if (err instanceof DrError) throw err
      throw new DrError(`restoring version ${versionId} of ${key} failed: ${scrubUrls(err instanceof Error ? err.message : String(err))}`)
    } finally {
      client.destroy()
    }
  }

  async listBackups(env: string): Promise<BackupEntry[]> {
    if (env !== 'local') throw new DrError(`the local provider lists only --env local (got ${env})`, 2)
    const out: BackupEntry[] = []
    if (existsSync(this.drDir)) {
      for (const f of readdirSync(this.drDir)) {
        if (f.endsWith('.dump')) out.push({ kind: 'dump', id: join(this.drDir, f), takenAt: statSync(join(this.drDir, f)).mtime, region: 'local' })
      }
      const volumes = join(this.drDir, 'volumes')
      if (existsSync(volumes)) for (const f of readdirSync(volumes)) out.push({ kind: 'volume', id: f, takenAt: statSync(join(volumes, f)).mtime, region: 'local' })
    }
    // The snapshots platform-api takes of the stack's workspaces, which `restore-volume.ts --snapshot` restores
    const prefix = workspaceVolume('')
    for (const v of (await (await this.o.volumes?.())?.allSnapshots?.()) ?? []) {
      out.push({ kind: 'volume', id: v.id, takenAt: new Date(v.takenAt), region: v.region, workspaceId: v.volumeRef.startsWith(prefix) ? v.volumeRef.slice(prefix.length) : v.volumeRef, reason: v.reason })
    }
    for (const b of await this.pitr.listBaseBackups().catch(() => [])) out.push({ kind: 'pitr', id: `base backup ${b.id}`, takenAt: b.finishedAt, region: 'local' })
    return out.sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime())
  }

  /** The times `restoreDatabaseToTime` can reach: from the oldest base backup's end to the last WAL archived. */
  async pitrWindow(): Promise<{ earliest: Date | null; latest: Date | null }> {
    const w = await this.pitr.window()
    return { earliest: w.earliest, latest: w.lastArchivedAt }
  }

}

/** True when the file starts like a pg_dump custom-format archive. */
export function isCustomDump(file: string): boolean {
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(DUMP_MAGIC.length)
    return readSync(fd, head, 0, head.length, 0) === head.length && head.toString('latin1') === DUMP_MAGIC
  } finally {
    closeSync(fd)
  }
}
