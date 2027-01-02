/** What a process of this machine holds now: for tests that let a program work for a whole day and look at what is left of it. */
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

export interface Held {
  mb: number
  /** Its processes, and theirs. */
  children: number
  childrenMb: number
  /** Its open files and sockets. */
  files: number
  threads: number
  /** What lies in the folder for temporary files, of anybody. */
  inTmp: number
}

const statusOf = (pid: string | number, field: string): number | null => {
  try { return Number(new RegExp(`^${field}:\\s+(\\d+)`, 'm').exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? Number.NaN) || null } catch { return null }
}

/** A process that ends at this moment counts as gone. Where there is no `/proc` (macOS, Windows) everything but the temporary files is 0. */
export function heldBy(pid: number): Held {
  const inTmp = readdirSync(tmpdir()).length
  if (process.platform !== 'linux') return { mb: 0, children: 0, childrenMb: 0, files: 0, threads: 0, inTmp }
  const parents = new Map(readdirSync('/proc').filter((id) => /^\d+$/.test(id)).map((id) => [Number(id), statusOf(id, 'PPid')] as const))
  const isOf = (id: number | null | undefined): boolean => !!id && (id === pid || isOf(parents.get(id)))
  const children = [...parents.keys()].filter((id) => id !== pid && isOf(id))
  const mbOf = (id: number): number => (statusOf(id, 'VmRSS') ?? 0) / 1024
  return {
    mb: Math.round(mbOf(pid)), children: children.length, childrenMb: Math.round(children.reduce((all, id) => all + mbOf(id), 0)),
    files: readdirSync(`/proc/${pid}/fd`).length, threads: statusOf(pid, 'Threads') ?? 0, inTmp,
  }
}
