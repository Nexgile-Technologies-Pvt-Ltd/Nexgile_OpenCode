/**
 * MCH-11 (#2336): the disks of the workspaces on a machine without containers, each a folder that belongs to the agent's account, and their snapshots, each a copy of one that
 * belongs to root. Copies share their files with the disk as long as nobody changes them, where the system can do that: APFS on macOS, ReFS on Windows.
 *
 * A disk here has no limit of size: the machine's own disk is the limit, as with Docker.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { VOLUME_PREFIX, volumeName } from '../../../platform-api/src/modules/runners/providers/docker.ts'
import { checkRestoreSize, checkSnapshotTags, checkWorkspaceId, newestFirst, SnapshotError, type RestoreTarget, type SnapshotReason, type SnapshotRef, type VolumeSnapshots } from '../../../platform-api/src/modules/runners/volume-snapshots.ts'
import { writeWhole } from '../identity.ts'
import { REGION } from '../machine.ts'
import { Refusal } from '../refusal.ts'
import { run, type Account } from './account.ts'
import { isId, workspaceNameOf } from './names.ts'
import { foldersIn } from './system.ts'

const Owner = z.object({ workspaceId: z.string(), orgId: z.string() })
const Snapshot = z.object({ id: z.string(), volumeRef: z.string(), takenAt: z.string(), region: z.string(), reason: z.enum(['scheduled', 'stop', 'manual']), orgId: z.string() })
type Snapshot = z.infer<typeof Snapshot>
const SNAPSHOT_ID = /^snap-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A large disk on a slow machine. */
const COPY_MS = 30 * 60_000

/**
 * A copy of everything in `from`, which must not be used meanwhile, to the folder `to`, which must not be there. With links as links, and without the rights of Windows, which
 * the new folder gives.
 */
export async function copyFolder(from: string, to: string): Promise<void> {
  if (process.platform === 'win32') {
    const robocopy = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\robocopy.exe`
    const r = await run([robocopy, from, to, '/E', '/COPY:DAT', '/DCOPY:DAT', '/SL', '/SJ', '/MT:8', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { timeoutMs: COPY_MS })
    // below 8 it says what it copied
    if (r.code >= 8) throw new Error(`the files could not be copied: ${r.out.split('\n').find((line) => /ERROR/.test(line))?.trim().slice(0, 300) ?? `robocopy ${r.code}`}`)
    return
  }
  const r = await run(process.platform === 'darwin' ? ['/bin/cp', '-cRp', from, to] : ['cp', '-a', '--reflink=auto', from, to], { timeoutMs: COPY_MS })
  if (r.code !== 0) throw new Error(`the files could not be copied: ${r.err.split('\n').at(-1)?.slice(0, 300) || `cp ${r.code}`}`)
}

/** Out of everybody's reach at once; the rest may take its time, and is done again at the next start when it broke off. */
export function takeAway(folder: string, path: string): void {
  const { gone } = foldersIn(folder)
  mkdirSync(gone, { recursive: true, mode: 0o700 })
  const to = join(gone, crypto.randomUUID())
  for (let tries = 0; ; tries++) {
    try {
      if (existsSync(path)) renameSync(path, to)
      break
    } catch (err) {
      // Windows, while something holds a file of it open for a moment more
      if (tries === 20) throw err
      Bun.sleepSync(100)
    }
  }
  sweep(folder)
}

export function sweep(folder: string): void {
  const { gone } = foldersIn(folder)
  for (const name of existsSync(gone) ? readdirSync(gone) : []) {
    try {
      rmSync(join(gone, name), { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // the next time
    }
  }
}

export class Disks {
  constructor(
    private readonly folder: string,
    private readonly account: Account,
  ) {
    const at = foldersIn(folder)
    for (const [path, mode] of [[at.disks, 0o711], [at.owners, 0o700], [at.givens, 0o711], [at.runners, 0o700]] as const) mkdirSync(path, { recursive: true, mode })
    sweep(folder)
  }

  /** The workspace of a disk's name as the platform knows it; null: no such name. */
  workspaceOf(volumeRef: string): string | null {
    const id = volumeRef.startsWith(VOLUME_PREFIX) ? volumeRef.slice(VOLUME_PREFIX.length) : ''
    return isId(id) ? id : null
  }

  private ownerFile(workspaceId: string): string {
    return join(foldersIn(this.folder).owners, `${workspaceNameOf(workspaceId)}.json`)
  }

  private ownerAt(workspaceId: string): z.infer<typeof Owner> | null {
    try {
      return Owner.parse(JSON.parse(readFileSync(this.ownerFile(workspaceId), 'utf8')))
    } catch {
      return null
    }
  }

  /** The folder of a disk that is here. Throws where another workspace has one of this name. */
  has(workspaceId: string): string | null {
    const path = foldersIn(this.folder).disk(workspaceId)
    if (!existsSync(path)) return null
    if (this.ownerAt(workspaceId)?.workspaceId !== workspaceId) throw new Refusal('refused', 'a disk of that name is here, and it is of another workspace')
    return path
  }

  orgOf(workspaceId: string): string | null {
    return this.has(workspaceId) ? (this.ownerAt(workspaceId)?.orgId ?? null) : null
  }

  async ensure({ workspaceId, orgId }: { workspaceId: string; orgId: string }, files?: string): Promise<string> {
    const there = this.has(workspaceId)
    if (there) return there
    const path = foldersIn(this.folder).disk(workspaceId)
    const beside = `${path}.new`
    rmSync(beside, { recursive: true, force: true, maxRetries: 5 })
    await this.account.give(beside)
    if (files) {
      await copyFolder(process.platform === 'win32' ? files : `${files}/.`, beside)
      await this.account.take(beside)
    }
    // whose it is first: a folder without an owner is taken for somebody else's
    writeWhole(this.ownerFile(workspaceId), JSON.stringify({ workspaceId, orgId } satisfies z.infer<typeof Owner>))
    renameSync(beside, path)
    return path
  }

  remove(workspaceId: string): void {
    const path = this.has(workspaceId)
    if (!path) return
    takeAway(this.folder, path)
    rmSync(this.ownerFile(workspaceId), { force: true })
  }
}

export class DiskSnapshots implements VolumeSnapshots {
  /** One restore for each workspace at a time. */
  private readonly restoring = new Set<string>()
  constructor(
    private readonly folder: string,
    private readonly disks: Disks,
  ) {
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
  }

  private get root(): string {
    return foldersIn(this.folder).snapshots
  }

  async snapshotVolume(volumeRef: string, reason: SnapshotReason, tags: Record<string, string>): Promise<SnapshotRef> {
    checkSnapshotTags(tags, reason)
    const workspaceId = this.disks.workspaceOf(volumeRef)
    if (!workspaceId) throw new SnapshotError('invalid', `a volume ref is ${VOLUME_PREFIX}<workspace id>`)
    const disk = this.disks.has(workspaceId)
    if (!disk) throw new SnapshotError('not_found', 'no such volume')
    const id = `snap-${crypto.randomUUID()}`
    const taken: Snapshot = { id, volumeRef, takenAt: new Date().toISOString(), region: REGION, reason, orgId: tags['nexgile:org-id']! }
    const at = join(this.root, id)
    mkdirSync(at, { mode: 0o700 })
    try {
      await copyFolder(disk, join(at, 'files'))
    } catch (err) {
      takeAway(this.folder, at)
      throw new SnapshotError('failed', `snapshot of the volume failed: ${err instanceof Error ? err.message : 'it broke off'}`)
    }
    // with this file it is one; without it what is left of a try, which `sweepSnapshots` takes away
    writeWhole(join(at, 'snapshot.json'), JSON.stringify(taken))
    return refOf(taken)
  }

  async restoreVolume(snapshot: SnapshotRef, target: RestoreTarget): Promise<{ volumeRef: string }> {
    checkWorkspaceId(target.workspaceId)
    checkRestoreSize(target.sizeGiB)
    const found = this.find(snapshot.id)
    if (!found) throw new SnapshotError('not_found', 'no such snapshot')
    const { workspaceId } = target
    if (this.restoring.has(workspaceId) || this.disks.has(workspaceId)) throw new SnapshotError('exists', 'the target workspace already has a volume; a restore never overwrites one')
    this.restoring.add(workspaceId)
    try {
      await this.disks.ensure({ workspaceId, orgId: found.orgId }, join(this.root, found.id, 'files'))
      return { volumeRef: volumeName(workspaceId) }
    } catch (err) {
      if (err instanceof Refusal) throw err
      throw new SnapshotError('failed', `restoring the snapshot failed: ${err instanceof Error ? err.message : 'it broke off'}`)
    } finally {
      this.restoring.delete(workspaceId)
    }
  }

  async listSnapshots(volumeRef: string): Promise<SnapshotRef[]> {
    return this.all().filter((one) => one.volumeRef === volumeRef).map(refOf).sort(newestFirst)
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    if (SNAPSHOT_ID.test(snapshotId)) takeAway(this.folder, join(this.root, snapshotId))
  }

  copySnapshotToRegion(): Promise<SnapshotRef> {
    return Promise.reject(new SnapshotError('invalid', 'a snapshot of this machine stays on it'))
  }

  private find(id: string): Snapshot | null {
    if (!SNAPSHOT_ID.test(id)) return null
    try {
      return Snapshot.parse(JSON.parse(readFileSync(join(this.root, id, 'snapshot.json'), 'utf8')))
    } catch {
      return null
    }
  }

  private all(): Snapshot[] {
    return readdirSync(this.root).flatMap((id) => this.find(id) ?? [])
  }

  /** What a try left behind that was broken off, at the start of the program. */
  sweep(): void {
    for (const id of readdirSync(this.root)) if (SNAPSHOT_ID.test(id) && !this.find(id)) takeAway(this.folder, join(this.root, id))
  }
}

const refOf = ({ id, volumeRef, takenAt, region, reason }: Snapshot): SnapshotRef => ({ id, volumeRef, takenAt, region, reason })
