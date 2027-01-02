/**
 * Pure helpers for deciding whether the live process holding a server-lock PID
 * is the same server that wrote the lock. Extracted from headless-start.ts so
 * the decision logic is unit-testable without real process inspection (#978).
 */

export interface LockIdentity {
  pid: number
  startedAt: number
  /** basename of process.execPath at acquire time. Absent in pre-0.11.3 locks. */
  execName?: string
  /** When the writer started, in clock ticks since the boot (Linux). Absent in locks from before MCH-8. */
  startTicks?: number
}

/**
 * Parse `tasklist /FO CSV /NH` output into the image name of the first row.
 * Row format: "Image Name","PID","Session Name","Session#","Mem Usage".
 * Returns null for the "INFO: No tasks are running..." message or anything
 * that isn't a CSV data row (image names cannot contain `"` on Windows).
 */
export function parseTasklistImageName(output: string): string | null {
  const line = output.trim().split(/\r?\n/)[0] ?? ''
  if (!line.startsWith('"')) return null
  const end = line.indexOf('"', 1)
  if (end <= 1) return null
  return line.slice(1, end)
}

/**
 * Decide whether the live process holding the lock PID matches the lock writer.
 *
 * - Locks that record `execName` (0.11.3+) are compared name-to-name against the
 *   live process's executable name — exact, case-insensitive. This is the check
 *   Windows can actually answer (`tasklist` returns image names, not command
 *   lines), and it works for dev shapes (`bun`, `electron`) the old substring
 *   heuristic missed.
 * - Legacy locks without `execName` fall back to that heuristic: treat the holder
 *   as ours only when its command line references craft.
 * - An uninspectable process (both live inputs null) fails OPEN (not a match):
 *   PID reuse is the common case here, and a false "already running" silently
 *   and permanently bricks the app (#978). Single-instancing has independent
 *   backstops (Electron's requestSingleInstanceLock, the WS port bind).
 */
export function lockHolderMatchesLock(
  lock: LockIdentity,
  liveExecName: string | null,
  liveCommandLine: string | null
): boolean {
  if (lock.execName) {
    if (!liveExecName) return false
    return liveExecName.toLowerCase() === lock.execName.toLowerCase()
  }
  if (!liveCommandLine) return false
  return /craft/i.test(liveCommandLine)
}

/**
 * The start time field (22nd, clock ticks since boot) of a `/proc/<pid>/stat` line. The process name in
 * field 2 is in parentheses and may hold spaces and `)`, so the fields are counted after the last `)`.
 */
export function parseProcStatStartTicks(stat: string): number | null {
  const close = stat.lastIndexOf(')')
  if (close < 0) return null
  // After ") " come field 3 (state) onwards: field 22 is the 20th of them
  const fields = stat.slice(close + 2).trim().split(/\s+/)
  const ticks = Number(fields[19])
  return Number.isSafeInteger(ticks) && ticks >= 0 ? ticks : null
}

/**
 * Whether a `/proc/<pid>/stat` line is that of a process that has ended and only waits for its parent to look: `Z` or `X`. Such a one
 * still takes signal 0 like a live one. In a container whose first process never looks after others it stays like that for ever.
 */
export function procStatHasEnded(stat: string): boolean {
  const close = stat.lastIndexOf(')')
  return close >= 0 && /^[ZXx]$/.test(stat.slice(close + 2, close + 3))
}

/** The `btime` line of `/proc/stat`: the boot time in seconds since the epoch. */
export function parseProcBootTime(procStat: string): number | null {
  const match = /^btime\s+(\d+)\s*$/m.exec(procStat)
  return match ? Number(match[1]) : null
}

/** The slack for `startedAfterLock`: `btime` is whole seconds, so a start time read from /proc is off by up to 1 s. */
export const LOCK_START_SLACK_MS = 2000

/**
 * Whether the live process holding the lock's PID started after the lock was written, so it cannot be the
 * lock's writer (a process writes its lock after it starts). This is what a new container sees: PID
 * numbers start again in each one, and the lock a killed container left on the volume can name a PID that a
 * process of the new container holds, often a `bun` too, which the name check takes for the server
 * (RUN-04). Unknown start times (not Linux, no /proc, a lock without `startedAt`) answer false, so the
 * other checks decide.
 */
export function startedAfterLock(lock: LockIdentity, liveStartMs: number | null, slackMs = LOCK_START_SLACK_MS): boolean {
  if (liveStartMs === null || !(lock.startedAt > 0)) return false
  return liveStartMs > lock.startedAt + slackMs
}

/**
 * Whether the live process with the lock's PID is another one than the writer, by the very moment at which each of them started. `startedAfterLock` leaves two
 * seconds open, so a container that was killed within them and started again refused itself (MCH-8). The same moment proves nothing: where each
 * container has a clock of its own, two of them start alike, so the other checks decide.
 */
export const startedAnotherTime = (lock: LockIdentity, liveTicks: number | null): boolean => lock.startTicks !== undefined && liveTicks !== null && liveTicks !== lock.startTicks
