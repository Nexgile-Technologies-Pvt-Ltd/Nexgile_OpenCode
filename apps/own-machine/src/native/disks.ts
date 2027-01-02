/**
 * MCH-11 (#2336): the disks of the workspaces on a machine without containers, each a folder that belongs to the agent's account, and their snapshots, each a copy of one that
 * belongs to root. Copies share their files with the disk as long as nobody changes them, where the system can do that: APFS on macOS, ReFS on Windows.
 *
 * A disk here has no limit of size: the machine's own disk is the limit, as with Docker.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { removeFolderNow } from '@nexgile/shared/utils/remove-folder'
import { z } from 'zod'
import { VOLUME_PREFIX, volumeName } from '../../../platform-api/src/modules/runners/providers/docker.ts'
import { checkRestoreSize, checkSnapshotTags, checkWorkspaceId, newestFirst, SnapshotError, type RestoreTarget, type SnapshotReason, type SnapshotRef, type VolumeSnapshots } from '../../../platform-api/src/modules/runners/volume-snapshots.ts'
import { writeWhole } from '../identity.ts'
import type { Log } from '../log.ts'
import { REGION } from '../machine.ts'
import { Refusal } from '../refusal.ts'
import { ofTheSystem, runAs, type Account, type AccountFacts } from './account.ts'
import { isId, workspaceNameOf } from './names.ts'
import { foldersIn } from './system.ts'

const Owner = z.object({ workspaceId: z.string(), orgId: z.string() })
const Snapshot = z.object({
  id: z.string(),
  volumeRef: z.string(),
  takenAt: z.string(),
  region: z.string(),
  reason: z.enum(['scheduled', 'stop', 'manual']),
  orgId: z.string(),
  /** The folder with its files. On Windows the account could open it by its whole name, which so stands nowhere else. The first ones were all called alike. */
  files: z.union([z.uuid(), z.literal('files')]).default('files'),
})
type Snapshot = z.infer<typeof Snapshot>
const SNAPSHOT_ID = /^snap-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A folder among the disks that becomes one, or a snapshot, as soon as everything is in it. */
const UNFINISHED = /\.(?:new|copy)$/
/** A large disk on a slow machine. */
const COPY_MS = 30 * 60_000

/** What the account may not read: a file that it closed for itself, or a second name of a file that is not its own. */
const MAY_NOT = process.platform === 'win32' ? /\(0x00000005\)/ : /: Permission denied$/

/**
 * A copy of everything in `from` in the empty folder `to`, with links as links, and without the rights of Windows, which the new folder gives. Comes back with how many
 * files it had to leave out because the account may not read them.
 *
 * The copy is made by the account `as`, never by this program itself, which may do everything. Agents can write in one of the two folders, often at this very moment: another
 * workspace has the same account. They could put a link in the place of a file or of a folder, or a second name of a file of the system (`ln`), and a program with all
 * rights would read for them or write for them what they may not.
 */
export async function copyFolder(from: string, to: string, as: AccountFacts): Promise<number> {
  const isWindows = process.platform === 'win32'
  const argv = isWindows
    ? [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\robocopy.exe`, from, to, '/E', '/COPY:DAT', '/DCOPY:DAT', '/SL', '/SJ', '/MT:8', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP']
    : process.platform === 'darwin' ? ['/bin/cp', '-cRp', '.', to] : ['/bin/cp', '-a', '--reflink=auto', '.', to]
  // from inside of `from`: the account may not go through the folders above a snapshot
  const r = await runAs(as, { argv, cwd: isWindows ? to : from, env: isWindows ? ofTheSystem() : { PATH: '/usr/bin:/bin', LC_ALL: 'C' } }, { timeoutMs: COPY_MS })
  // robocopy: below 8 it says what it copied, 8 is that some could not be
  if (isWindows ? r.code < 8 : r.code === 0) return 0
  const wrong = (isWindows ? r.out : r.err).split('\n').map((line) => line.trim().replace(/^[\d/]+ [\d:]+ /, '')).filter((line) => (isWindows ? /\(0x[0-9A-F]{8}\)/.test(line) : line !== ''))
  const other = wrong.find((line) => !MAY_NOT.test(line))
  if (wrong.length === 0 || other !== undefined || (isWindows && r.code > 15)) throw new Error(`the files could not be copied: ${(other ?? wrong[0] ?? r.err.split('\n').at(-1))?.slice(0, 300) || `exit ${r.code}`}`)
  if (readdirSync(from).length > 0 && readdirSync(to).length === 0) throw new Error('the files could not be copied: nothing in the folder may be read')
  return new Set(wrong).size
}

/** Windows opens a longer name only for whoever asks in a way of its own. */
const LONGEST = 240

/**
 * Whether each folder of `from` is a folder in `to` as well, and not a link. `robocopy` says that all went well when a program of an agent put a link in the place of a folder
 * meanwhile that leads to where the account may not write: what belongs into that folder is missing then. It looks at names alone, and behind no link.
 */
export async function hasEachFolder(from: string, to: string): Promise<boolean> {
  const left = ['']
  while (left.length > 0) {
    const each = await Promise.all(left.splice(0, 32).map(async (path) => {
      const at = join(to, path)
      if (at.length > LONGEST) return []
      if (!(await lstat(at).catch(() => null))?.isDirectory()) return null
      return (await readdir(join(from, path), { withFileTypes: true })).filter((one) => one.isDirectory()).map((one) => join(path, one.name))
    }))
    for (const more of each) {
      if (more === null) return false
      left.push(...more)
    }
  }
  return true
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
      removeFolderNow(join(gone, name))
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
    for (const name of readdirSync(at.disks)) {
      try {
        if (UNFINISHED.test(name)) takeAway(folder, join(at.disks, name))
      } catch {
        // something holds a file of it open: the next time
      }
    }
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
    takeAway(this.folder, beside)
    await this.account.give(beside)
    if (files) {
      try {
        // what is in a snapshot the account could read once: one that lacks files now would pass for whole
        if ((await copyFolder(files, beside, this.account.facts())) > 0) throw new Error('not every file of the snapshot could be copied')
        if (process.platform === 'win32' && !(await hasEachFolder(files, beside))) throw new Error('something took the place of a folder of the snapshot while it was copied')
      } catch (err) {
        takeAway(this.folder, beside)
        throw err
      }
    }
    // whose it is first: a folder without an owner is taken for somebody else's
    writeWhole(this.ownerFile(workspaceId), JSON.stringify({ workspaceId, orgId } satisfies z.infer<typeof Owner>))
    renameSync(beside, path)
    return path
  }

  /** A copy of a disk at the place `to`, and how many files are not in it because the account may not read them. */
  async copyTo(workspaceId: string, to: string): Promise<number> {
    const disk = this.has(workspaceId)
    if (!disk) throw new SnapshotError('not_found', 'no such volume')
    const beside = join(foldersIn(this.folder).disks, `${crypto.randomUUID()}.copy`)
    try {
      await this.account.give(beside)
      const left = await copyFolder(disk, beside, this.account.facts())
      // out of reach of the account from here on
      renameSync(beside, to)
      return left
    } catch (err) {
      takeAway(this.folder, beside)
      throw err
    }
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
    private readonly log?: Log,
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
    if (!this.disks.has(workspaceId)) throw new SnapshotError('not_found', 'no such volume')
    const id = `snap-${crypto.randomUUID()}`
    const taken: Snapshot = { id, volumeRef, takenAt: new Date().toISOString(), region: REGION, reason, orgId: tags['nexgile:org-id']!, files: crypto.randomUUID() }
    const at = join(this.root, id)
    mkdirSync(at, { mode: 0o700 })
    try {
      const left = await this.disks.copyTo(workspaceId, join(at, taken.files))
      if (left > 0) this.log?.warn('snapshot.files_left_out', { workspace: workspaceId, snapshot: id, files: left })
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
      await this.disks.ensure({ workspaceId, orgId: found.orgId }, join(this.root, found.id, found.files))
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
