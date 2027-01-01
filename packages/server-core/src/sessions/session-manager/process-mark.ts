/**
 * Which process wrote something into a file, so that the next one knows whether that process still runs.
 *
 * A process id alone does not say it: ids are given again. In a container that happens at every start, where the runner is number 6 or 7,
 * and the number that it had before may now be one of its own threads, which answers like a process. So the mark also holds when the
 * process began, where the system tells it (Linux).
 */
import { readFileSync } from 'node:fs'
import { parseProcStatStartTicks, procStatHasEnded } from '../../bootstrap/lock-identity'

export interface ProcessMark {
  pid: number
  /** When it began, in clock ticks since the computer started. Only compared, never shown. */
  born?: number
}

/** A process that ended, and that its parent did not look after yet, still has its number (Linux). */
export function hasEnded(pid: number): boolean {
  if (process.platform !== 'linux') return false
  try {
    return procStatHasEnded(readFileSync(`/proc/${pid}/stat`, 'utf-8'))
  } catch {
    return false
  }
}

export interface ProcessProbe {
  runs: (pid: number) => boolean
  born: (pid: number) => number | null
}

const system: ProcessProbe = {
  runs(pid) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM'
    }
    return !hasEnded(pid)
  },
  born(pid) {
    if (process.platform !== 'linux') return null
    try {
      return parseProcStatStartTicks(readFileSync(`/proc/${pid}/stat`, 'utf-8'))
    } catch {
      return null
    }
  },
}

let own: ProcessMark | undefined

/** The mark of the process that asks. */
export function thisProcess(): ProcessMark {
  if (own) return own
  const born = system.born(process.pid)
  own = { pid: process.pid, ...(born === null ? {} : { born }) }
  return own
}

/** Whether what a stored mark names has ended, asked by a process that does not run it itself. */
export function processIsGone(mark: ProcessMark, probe: ProcessProbe = system): boolean {
  // The own number says nothing: the process before may have had it too
  if (mark.pid === process.pid || !probe.runs(mark.pid)) return true
  if (mark.born === undefined) return false
  const born = probe.born(mark.pid)
  return born !== null && born !== mark.born
}
