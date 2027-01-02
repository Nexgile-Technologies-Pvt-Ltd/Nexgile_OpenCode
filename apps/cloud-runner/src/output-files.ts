/**
 * The files with what commands and tools printed (LST-4, #2404). The engine writes the whole of a long output under `/tmp`, tells the agent where it is,
 * and never takes the file away. `/tmp` is a gigabyte of memory here, and all chats of the workspace share it: when it is full, no command runs any more.
 * So the runner lets the newest ones stay and takes the oldest ones away. One command keeps 17 MB at most (`bounded-output.ts` in pi-agent-server).
 */
import { lstatSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const OUTPUT_FILES_BYTES = 256 * 1024 * 1024
export const OUTPUT_FILES_EVERY_MS = 5_000
/** The agent is only now told of it, or it is still written. */
const YOUNG_MS = 15_000
/** `createOutputFilePath` of the engine: `<prefix>-<16 hex digits><extension>`. */
const OURS = /^pi-[a-z]+-[0-9a-f]{16}(\.[a-z0-9]+)?$/

export interface SweepOptions {
  folder?: string
  mostBytes?: number
  youngMs?: number
  now?: number
}

/** Takes the oldest files away until the others are within `mostBytes`. How many went. */
export function sweepOutputFiles({ folder = tmpdir(), mostBytes = OUTPUT_FILES_BYTES, youngMs = YOUNG_MS, now = Date.now() }: SweepOptions = {}): number {
  let names: string[]
  try {
    names = readdirSync(folder).filter(name => OURS.test(name))
  } catch {
    return 0
  }
  const files = names.flatMap((name) => {
    try {
      const path = join(folder, name)
      const file = lstatSync(path)
      return file.isFile() ? [{ path, size: file.size, at: file.mtimeMs }] : []
    } catch {
      // gone meanwhile
      return []
    }
  }).sort((a, b) => b.at - a.at)
  let kept = 0
  let gone = 0
  for (const { path, size, at } of files) {
    if (kept + size <= mostBytes || now - at < youngMs) kept += size
    else {
      try {
        rmSync(path)
        gone++
      } catch {
        // gone meanwhile, or a command put something else in its place
      }
    }
  }
  return gone
}

/** Looks every few seconds, until the function that it gives is called. */
export function keepOutputFilesSmall(log: (gone: number) => void, options: SweepOptions = {}, everyMs = OUTPUT_FILES_EVERY_MS): () => void {
  const timer = setInterval(() => {
    const gone = sweepOutputFiles(options)
    if (gone > 0) log(gone)
  }, everyMs)
  timer.unref()
  return () => clearInterval(timer)
}
