/**
 * Restore tooling of OPS-06 (docs/cloud/backups.md): one adapter per hosting provider behind `DrProvider`, so the restore
 * commands (`restore-db.ts`, `restore-volume.ts`, `verify-db.ts`) are the same in every environment.
 *
 * Adapters: `providers/local.ts` for OPS-01's local stack (dumps, and PITR from its own base backups and WAL archive; the
 * backup account exists in staging and production only) and one adapter per D2 provider. A connection URL is never printed: `safeUrl`
 * drops its user and password, and every message the tools print goes through it.
 */

export type BackupKind = 'pitr' | 'snapshot' | 'dump' | 'volume'

export interface BackupEntry {
  kind: BackupKind
  id: string
  takenAt: Date
  region: string
  /** A workspace's volume snapshot: whose, and why it was taken (`stop`, `scheduled`, `manual`, `environment`). */
  workspaceId?: string
  reason?: string
}

/** OPS-11's `VolumeSnapshots`, as much of it as a restore needs (apps/platform-api/src/modules/runners/volume-snapshots.ts). */
export interface VolumeRestorer {
  /** The volume's snapshots, newest first. */
  listSnapshots(volumeRef: string): Promise<Array<{ id: string; volumeRef: string; takenAt: string; region: string; reason: string }>>
  /** Every snapshot of every volume, newest first, where the provider can tell without a volume (the local stack's). */
  allSnapshots?(): Promise<Array<{ id: string; volumeRef: string; takenAt: string; region: string; reason: string }>>
  restoreVolume(snapshot: { id: string; volumeRef: string; takenAt: string; region: string; reason: string }, target: { workspaceId: string }): Promise<{ volumeRef: string }>
}

/** OPS-11's volume of a workspace (apps/platform-api/src/modules/runners: `nexgile-ws-<workspace id>`). */
export const workspaceVolume = (workspaceId: string) => `nexgile-ws-${workspaceId}`

export interface DrProvider {
  /**
   * `lastTransactionAt`: when the last transaction the copy holds committed, where the provider can tell.
   * `backupsReachedAt`: the newest time the backups could restore to when the restore started (RDS's latest restorable
   * time), where the provider tells it instead: how far the backups lagged behind, the RPO of a loss at that moment.
   */
  restoreDatabaseToTime(env: string, at: Date, targetName: string): Promise<{ endpoint: string; lastTransactionAt?: Date | null; backupsReachedAt?: Date | null }>
  restoreDatabaseFromDump(env: string, dumpKey: string, targetName: string): Promise<{ endpoint: string }>
  /**
   * A snapshot (its id, or `latest`: the workspace's newest) restored as the workspace's volume, never over one that
   * exists. Through OPS-11's `VolumeSnapshots` (`VolumeRestorer`). The snapshot restored, by id.
   */
  restoreVolume(snapshotId: string, targetWorkspaceId: string): Promise<string>
  restoreObjectVersion(bucket: string, key: string, versionId: string): Promise<void>
  listBackups(env: string): Promise<BackupEntry[]>
}

/** What a restore tool refuses or could not do; `exitCode` 1 (refused or failed) or 2 (wrong usage). */
export class DrError extends Error {
  constructor(
    message: string,
    readonly exitCode: 1 | 2 = 1,
  ) {
    super(message)
    this.name = 'DrError'
  }
}

export const ENVIRONMENTS = ['local', 'staging', 'production'] as const
export type DrEnvironment = (typeof ENVIRONMENTS)[number]

/** A restore target: a new database's name, lower case, at most 63 characters (PostgreSQL's limit). */
const TARGET_NAME = /^[a-z][a-z0-9_]{0,62}$/

/** Databases a restore never writes to and `--cleanup` never drops. */
export const PROTECTED_DATABASES = ['nexgile', 'postgres', 'template0', 'template1']

/** The comment a restored database carries; `--cleanup` drops only databases that have it. */
export const RESTORED_MARK = 'nexgile-dr-restore'

export function checkTargetName(name: string): void {
  if (!TARGET_NAME.test(name)) throw new DrError(`--target must be a new database name: lower-case letters, digits and underscores, starting with a letter, at most 63 characters (got ${JSON.stringify(name.slice(0, 70))})`, 2)
  if (PROTECTED_DATABASES.includes(name) || name.startsWith('nexgile_test')) throw new DrError(`--target ${name} is a database the platform or its tests use; restore into a new name`, 2)
}

/** `url` without its user, password and query: safe to print. Never throws; an unreadable value prints as `<url>`. */
export function safeUrl(url: string): string {
  try {
    const u = new URL(url)
    const port = u.port ? `:${u.port}` : ''
    return `${u.protocol}//${u.hostname}${port}${u.pathname}`
  } catch {
    return '<url>'
  }
}

/** `text` with every user:password@ of a URL in it removed (for error messages of drivers and tools). */
export function scrubUrls(text: string): string {
  return text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@'"]+@/gi, '$1')
}

/** The database name of a PostgreSQL URL. */
export function databaseOf(url: string): string {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''))
  if (!name) throw new DrError(`${safeUrl(url)} names no database`, 2)
  return name
}

/** `url` pointing at another database on the same server, with the same credentials. */
export function withDatabase(url: string, database: string): string {
  const u = new URL(url)
  u.pathname = `/${encodeURIComponent(database)}`
  return u.toString()
}

/** `snapshotId` (or `latest`, the newest) of the workspace's own volume restored through OPS-11's `VolumeSnapshots`. */
export async function restoreThrough(volumes: VolumeRestorer, snapshotId: string, workspaceId: string): Promise<string> {
  const volumeRef = workspaceVolume(workspaceId)
  const snapshots = await volumes.listSnapshots(volumeRef)
  const snapshot = snapshotId === 'latest' ? snapshots[0] : snapshots.find((s) => s.id === snapshotId)
  if (!snapshot) throw new DrError(snapshotId === 'latest' ? `no snapshot of ${volumeRef} to restore` : `no snapshot ${snapshotId} of ${volumeRef}`)
  try {
    await volumes.restoreVolume(snapshot, { workspaceId })
  } catch (err) {
    throw new DrError(`restoring ${snapshot.id} as ${volumeRef} failed: ${scrubUrls(err instanceof Error ? err.message : String(err))}`)
  }
  return snapshot.id
}
