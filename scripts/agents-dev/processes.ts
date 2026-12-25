/**
 * The processes that `bun run agents:dev` started (AFD-5, #1357): how to tell later that a process number still names
 * the process that was started, and how to end one with everything it started itself.
 *
 * A number alone is not enough. After the machine was switched off, or after a long time, the system gives the same
 * number to another program, and `stop` must never end that one. So each process is recorded with a mark: when the
 * system says it started.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { uptime } from 'node:os'

export interface Started {
  name: string
  pid: number
  /** When the system says the process started; null where it does not say. */
  mark: string | null
  /** How long a stop waits for it before it ends it, when that is not the usual time. */
  stopMs?: number
}

/** Field 22 of `/proc/<pid>/stat` (the start, in ticks since the machine started) and field 3 (the state). The program's name may hold spaces and brackets. */
export function readStat(stat: string): { state: string; start: string } | null {
  const close = stat.lastIndexOf(')')
  if (close < 0) return null
  const rest = stat.slice(close + 2).trim().split(' ')
  const state = rest[0]
  const start = rest[19]
  return state && start && /^\d+$/.test(start) ? { state, start } : null
}

function linuxStat(pid: number): { state: string; start: string } | null {
  try {
    return readStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return null
  }
}

/** The mark of a running process, or null when the system does not say or the process is gone. */
export function processMark(pid: number, platform: NodeJS.Platform = process.platform): string | null {
  try {
    if (platform === 'linux') {
      const stat = linuxStat(pid)
      if (!stat) return null
      // The ticks start again with the machine: the id of this start of the machine makes the mark unique
      return `${readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()}:${stat.start}`
    }
    if (platform === 'win32') {
      const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).StartTime.ToFileTimeUtc()`], { encoding: 'utf8', windowsHide: true })
      const text = (r.stdout ?? '').trim()
      return r.status === 0 && /^\d+$/.test(text) ? text : null
    }
    const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' })
    const text = (r.stdout ?? '').trim()
    return r.status === 0 && text !== '' ? text : null
  } catch {
    return null
  }
}

/** True while a process has this number. A process that ended and was not collected yet does not count. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return (error as { code?: string }).code === 'EPERM'
  }
  return process.platform !== 'linux' || linuxStat(pid)?.state !== 'Z'
}

export interface Probe {
  alive(pid: number): boolean
  mark(pid: number): string | null
  /** Seconds since the machine started. */
  uptime(): number
  now(): number
}

const REAL: Probe = { alive, mark: pid => processMark(pid), uptime, now: () => Date.now() }

/** True when the number of `started` still names the process that was started at `startedAt`. */
export function stillOurs(started: Started, startedAt: string, probe: Probe = REAL): boolean {
  if (!probe.alive(started.pid)) return false
  if (started.mark !== null) {
    const now = probe.mark(started.pid)
    if (now !== null) return now === started.mark
  }
  // The system does not say when the process started. It is ours unless the machine was started after it was.
  const began = Date.parse(startedAt)
  return Number.isFinite(began) && began > probe.now() - probe.uptime() * 1000
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return (error as { code?: string }).code === 'EPERM'
  }
}

function signal(pid: number, name: 'SIGTERM' | 'SIGKILL'): void {
  // The process was started as the leader of a group of its own: the signal reaches what it started too
  try {
    process.kill(-pid, name)
  } catch {
    try {
      process.kill(pid, name)
    } catch {
      /* gone */
    }
  }
}

/** Ends a process and everything it started: asks first, and after `graceMs` ends what is left. */
export async function endTree(pid: number, graceMs = 5000): Promise<void> {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true })
    return
  }
  signal(pid, 'SIGTERM')
  const until = Date.now() + graceMs
  while (alive(pid) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 50))
  if (alive(pid) || groupAlive(pid)) signal(pid, 'SIGKILL')
}
