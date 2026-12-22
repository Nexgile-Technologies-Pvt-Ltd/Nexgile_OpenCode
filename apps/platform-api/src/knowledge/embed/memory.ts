/**
 * The memory a new process may take here: what the machine has available, or what is left of the container's own limit
 * (cgroup v2) when that is less. Pages of files count as free, as the kernel gives them back.
 */
import { readFileSync } from 'node:fs'
import { freemem } from 'node:os'

export function freeMemoryBytes(read: (path: string) => string = (path) => readFileSync(path, 'utf8'), machine: () => number = freemem): number {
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
  const files = /^inactive_file (\d+)/m.exec(text('/sys/fs/cgroup/memory.stat'))
  return Math.min(free, Math.max(0, limit - used + Number(files?.[1] ?? 0)))
}
