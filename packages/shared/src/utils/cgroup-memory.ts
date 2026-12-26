/**
 * The memory of the container or VM this process runs in, as the kernel keeps it: what it may use at most and what is
 * still free. `free` and `os.totalmem()` show the whole machine's memory in a container, which can be many times that.
 */

import { readFileSync } from 'node:fs'

function readBytes(path: string, read: (path: string) => string): number | null {
  try {
    const value = Number(read(path).trim())
    return Number.isFinite(value) && value >= 0 ? value : null
  } catch {
    return null
  }
}

/** Where the kernel keeps a container's memory: cgroup v2's names, and v1's (some nodes, and gVisor's sandboxes). */
const CGROUP_V2 = { max: 'memory.max', current: 'memory.current', stat: 'memory.stat', inStat: '', mapped: 'file_mapped' }
const CGROUP_V1 = { max: 'memory/memory.limit_in_bytes', current: 'memory/memory.usage_in_bytes', stat: 'memory/memory.stat', inStat: 'total_', mapped: 'mapped_file' }
/** cgroup v1 says "no limit" with the largest number of pages it can count. */
const NO_LIMIT_BYTES = 2 ** 62

function cgroupLimit(root: string, read: (path: string) => string): { bytes: number; files: typeof CGROUP_V2 } | null {
  for (const files of [CGROUP_V2, CGROUP_V1]) {
    let text: string
    try {
      text = read(`${root}/${files.max}`)
    } catch {
      continue
    }
    const bytes = Number(text.trim())
    return bytes >= 0 && bytes < NO_LIMIT_BYTES ? { bytes, files } : null
  }
  return null
}

/**
 * What the cgroup (the runner's container or VM) can still give, in MB: its limit minus what is in use, where the file
 * cache the kernel can drop does not count. The files of the programs that run now do. Null without a limit.
 */
export function cgroupFreeMb(root = '/sys/fs/cgroup', read: (path: string) => string = path => readFileSync(path, 'utf8')): number | null {
  const limit = cgroupLimit(root, read)
  const current = limit && readBytes(`${root}/${limit.files.current}`, read)
  if (!limit || current === null) return null
  let stat = ''
  try {
    stat = read(`${root}/${limit.files.stat}`)
  } catch { /* all of it counts as used */ }
  const said = (name: string) => Number(new RegExp(`^${limit.files.inStat}${name} (\\d+)$`, 'm').exec(stat)?.[1] ?? 0)
  // A file that was read twice, such as by a clone and by the code index, is on the active list, and dropped as well
  const cache = Math.max(0, said('inactive_file') + said('active_file') - said(limit.files.mapped))
  return Math.max(0, limit.bytes - Math.max(0, current - cache)) / 1024 / 1024
}

/** The memory of the runner's container or VM, in MB; null without a limit. */
export function cgroupLimitMb(root = '/sys/fs/cgroup', read: (path: string) => string = path => readFileSync(path, 'utf8')): number | null {
  const limit = cgroupLimit(root, read)
  return limit && limit.bytes / 1024 / 1024
}
