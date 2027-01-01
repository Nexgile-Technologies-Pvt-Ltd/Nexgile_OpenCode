/**
 * The memory a new process may take here: what the machine has available, or what is left of the container's own limit
 * (cgroup v2) when that is less. Pages of files count as free, as the kernel gives them back. On a Mac `freemem` leaves
 * them out, and says a few hundred MB on a machine with nothing to do: there `vm_stat` is asked.
 */
import { execFile, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { freemem } from 'node:os'

/** What `vm_stat` prints of the pages that are free or given back at once, in bytes; null when it is not its output. */
export function macAvailableBytes(vmStat: string): number | null {
  const pageSize = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1])
  const pages = ['free', 'speculative', 'inactive'].map((kind) => Number(new RegExp(`^Pages ${kind}:\\s+(\\d+)\\.`, 'm').exec(vmStat)?.[1]))
  const available = pageSize * pages.reduce((sum, n) => sum + n, 0)
  return Number.isFinite(available) ? available : null
}

function machineFreeBytes(): number {
  if (process.platform !== 'darwin') return freemem()
  const { stdout } = spawnSync('/usr/bin/vm_stat', { encoding: 'utf8', timeout: 2000 })
  return macAvailableBytes(stdout ?? '') ?? freemem()
}

export function freeMemoryBytes(read: (path: string) => string = (path) => readFileSync(path, 'utf8'), machine: () => number = machineFreeBytes): number {
  const text = (path: string): string => {
    try {
      return read(path)
    } catch {
      return ''
    }
  }
  const available = /^MemAvailable:\s+(\d+) kB/m.exec(text('/proc/meminfo'))
  const free = available ? Number(available[1]) * 1024 : machine()
  const limit = Number.parseInt(text('/sys/fs/cgroup/memory.max'), 10) // `max` is no number: no limit
  const used = Number.parseInt(text('/sys/fs/cgroup/memory.current'), 10)
  if (!Number.isFinite(limit) || !Number.isFinite(used)) return free
  const stat = text('/sys/fs/cgroup/memory.stat')
  const said = (name: string) => Number(new RegExp(`^${name} (\\d+)`, 'm').exec(stat)?.[1] ?? 0)
  // The file cache can be dropped, a file that was read twice (`active`) too, but not the program that runs
  const files = Math.max(0, said('inactive_file') + said('active_file') - said('file_mapped'))
  return Math.min(free, Math.max(0, limit - used + files))
}

/** The same as `ps` says it, in kilobytes: a Mac has no /proc. */
export function residentBytesOfPs(pid: number): Promise<number | null> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-o', 'rss=', '-p', String(pid)], { timeout: 2000 }, (_error, stdout) => resolve(Number(stdout.trim()) * 1024 || null))
  })
}

/** Resident memory of a process in bytes, or null when it is not there any more or this system does not say it (Windows). */
export async function residentBytes(pid: number): Promise<number | null> {
  if (process.platform === 'darwin') return residentBytesOfPs(pid)
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8')
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(status)
    return m ? Number(m[1]) * 1024 : null
  } catch {
    return null
  }
}
