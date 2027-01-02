/**
 * The disk watcher (RUN-09 step 6; README.md, "Disk").
 *
 * Every 30 s it reads the space used on the volume (`NEXGILE_RUNNER_DATA_DIR`, `/data`) and on `/tmp`. At
 * 95% used on the volume the workspace is full: new sessions (created or imported), thread starts and clones
 * are refused with `DISK_FULL`, and the runner pushes `cloud-workspace:status-changed` with `diskFull: true`.
 * Below 90% the refusal is lifted. Between the two it stays as it was, so a volume near the line does not
 * flap. Existing sessions keep working, so the agent or the person can delete files. `isFull()` is what
 * PLT-15's status heartbeat carries as `diskFull` (`heartbeat.ts`). `/tmp` is read and logged, never refused on.
 *
 * Used is counted as `df` does: blocks in use over blocks in use plus blocks free for an unprivileged user. A file system such as ext4 also has
 * places for so many files and no more (`df -i`), one for each 16 KB. Twenty threads of a repository with many small files, or a few with what a
 * package manager installs, take them all while half of the blocks are free, and every command then says "No space left on device". So the
 * larger of the two shares counts.
 */
import { statfsSync } from 'node:fs'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { newWorkRefusal, type NewWorkKind } from '@nexgile/shared/utils/new-work-guard'
import type { ChannelOverride } from './channel-guard.ts'

export const DISK_FULL_AT = 0.95
export const DISK_CLEAR_BELOW = 0.9
export const DISK_CHECK_MS = 30_000
export const DISK_FULL_MESSAGE = 'This cloud workspace is out of disk space. Delete files until less than 90% of it is used.'
/** The words clients show for `DISK_FULL` (packages/shared/src/i18n/locales/en.json; the message above is the same, for logs) */
export const DISK_FULL_I18N_KEY = 'cloud.errors.diskFull'
export const STATUS_CHANGED_PUSH = 'cloud-workspace:status-changed'

export interface StatFsLike { blocks: number | bigint; bfree: number | bigint; bavail: number | bigint; bsize: number | bigint; files?: number | bigint; ffree?: number | bigint }

/** Share of the places for files in use (0 to 1); null where the file system makes them as it needs them, such as Btrfs, or does not say. */
export function usedFiles(stats: StatFsLike): number | null {
  const files = Number(stats.files)
  const free = Number(stats.ffree)
  return files > 0 && free >= 0 && free <= files ? (files - free) / files : null
}

/** Share of the file system in use (0 to 1), of its blocks or of its places for files, or null when it cannot be read. */
export function usedRatio(stats: StatFsLike): number | null {
  const blocks = usedBlocks(stats)
  return blocks === null ? null : Math.max(blocks, usedFiles(stats) ?? 0)
}

/** Share of the blocks in use (0 to 1), or null when it cannot be read. */
export function usedBlocks(stats: StatFsLike): number | null {
  const blocks = Number(stats.blocks)
  const used = blocks - Number(stats.bfree)
  const available = Number(stats.bavail)
  if (!(blocks > 0) || used < 0 || used + available <= 0) return null
  return Math.min(1, used / (used + available))
}

/** How many bytes may still be written before the volume counts as full, or null when it cannot be read. */
export function roomLeft(stats: StatFsLike): number | null {
  if (usedRatio(stats) === null) return null
  const used = Number(stats.blocks) - Number(stats.bfree)
  return Math.max(0, Math.floor((DISK_FULL_AT * (used + Number(stats.bavail)) - used) * Number(stats.bsize)))
}

/** Full from 95% used, clear below 90%, unchanged in between or when the volume cannot be read. */
export function nextFull(wasFull: boolean, ratio: number | null): boolean {
  if (ratio === null) return wasFull
  if (ratio >= DISK_FULL_AT) return true
  if (ratio < DISK_CLEAR_BELOW) return false
  return wasFull
}

export interface DiskReading {
  path: string
  usedRatio: number | null
  error?: string
}

export interface DiskState {
  full: boolean
  data: DiskReading
  tmp: DiskReading
  checkedAt: string
}

export interface DiskWatchOptions {
  dataDir: string
  tmpDir?: string
  statfs?: (path: string) => StatFsLike
  intervalMs?: number
  /** Called after each check whose `full` differs from the last one (and not for the first, when not full) */
  onChange?: (state: DiskState) => void
  /** Called after each check, after `onChange` (`disk-room.ts`) */
  onCheck?: (state: DiskState) => void
  now?: () => Date
}

export interface DiskWatch {
  check(): DiskState
  state(): DiskState
  isFull(): boolean
  /** Bytes that may still be written before the volume counts as full, read now; null when it cannot be read (SHW-8) */
  room(): number | null
  /** For the engine's new-work guard: DISK_FULL while full */
  refusal(kind: NewWorkKind): CodedError | null
  start(): void
  stop(): void
}

export function createDiskWatch(opts: DiskWatchOptions): DiskWatch {
  const statfs = opts.statfs ?? ((path: string) => statfsSync(path))
  const now = opts.now ?? (() => new Date())
  const read = (path: string): DiskReading => {
    try {
      return { path, usedRatio: usedRatio(statfs(path)) }
    } catch (error) {
      return { path, usedRatio: null, error: (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error)) }
    }
  }
  let current: DiskState = { full: false, data: { path: opts.dataDir, usedRatio: null }, tmp: { path: opts.tmpDir ?? '/tmp', usedRatio: null }, checkedAt: now().toISOString() }
  let timer: ReturnType<typeof setInterval> | null = null

  const check = (): DiskState => {
    const data = read(opts.dataDir)
    const tmp = read(opts.tmpDir ?? '/tmp')
    const full = nextFull(current.full, data.usedRatio)
    const changed = full !== current.full
    current = { full, data, tmp, checkedAt: now().toISOString() }
    if (changed) opts.onChange?.(current)
    opts.onCheck?.(current)
    return current
  }

  return {
    check,
    state: () => current,
    isFull: () => current.full,
    room() {
      if (current.full) return 0
      try {
        return roomLeft(statfs(opts.dataDir))
      } catch {
        return null
      }
    },
    refusal: () => (current.full ? new CodedError('DISK_FULL', DISK_FULL_MESSAGE) : null),
    start() {
      if (timer) return
      check()
      timer = setInterval(check, opts.intervalMs ?? DISK_CHECK_MS)
      // Never keeps the process alive on its own
      ;(timer as { unref?: () => void }).unref?.()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}

/**
 * The RPC channels the runner refuses while full: each makes a new session (thread starts are refused
 * inside the engine, clones by RUN-03). Everything else, sending to an existing session included, goes on.
 * `sessions:importRemoteTransfer` also makes one, but the cloud does not offer it (HND-05).
 */
export const DISK_FULL_CHANNELS: ReadonlySet<string> = new Set([RPC_CHANNELS.sessions.CREATE, RPC_CHANNELS.sessions.IMPORT])

/**
 * The runner's override (RUN-10) for each of `DISK_FULL_CHANNELS`: after the channel guard's own checks,
 * refuse with the new-work guard's error (`DISK_FULL` while full, set by index.ts), else run core's handler.
 */
export function diskFullOverride(): ChannelOverride {
  return core => (ctx, ...args: unknown[]) => {
    const refusal = newWorkRefusal('session')
    if (refusal) throw refusal
    return core(ctx, ...args)
  }
}
