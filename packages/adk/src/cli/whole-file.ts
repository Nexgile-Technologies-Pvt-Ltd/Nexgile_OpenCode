/** Files that are written whole or not at all: a full disk or Ctrl+C in between leaves what was there before. */
import { closeSync, constants, copyFileSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { CommandError, EXIT, fileError } from './exit.ts'

export interface NewFile {
  path: string
  bytes: Uint8Array
  /** Only its owner may read it. Windows does not know this: there the file has the rights of its folder. */
  secret?: boolean
}

const SIGNALS = ['SIGINT', 'SIGTERM'] as const
// the types of Bun leave the signals out
const signals = process as NodeJS.EventEmitter

/** Refuses when one of the files is there already. */
export type Existing = 'replace' | 'refuse'

/**
 * `/dev/null` is no file, but the renaming below would put one in its place: for root, as whom build servers often run, and then for every
 * program of the machine.
 */
function refuseDevice(path: string, show: (path: string) => string): void {
  const there = statSync(path, { throwIfNoEntry: false })
  if (there && !there.isFile() && !there.isDirectory()) throw new CommandError(EXIT.problem, 'cannot_write', `Cannot write ${show(path)}: this is a device or a pipe, and no file. Name a file.`)
}

function writeBeside({ path, bytes, secret }: NewFile): string {
  const beside = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}`)
  // `wx`: never through a file or a link that somebody has put there
  const file = openSync(beside, 'wx', secret ? 0o600 : 0o666)
  try {
    for (let at = 0; at < bytes.length; ) at += writeSync(file, bytes, at)
    // else a machine that loses its power after the renaming can have an empty file with the right name
    fsyncSync(file)
  } catch (err) {
    closeSync(file)
    rmSync(beside, { force: true })
    throw err
  }
  closeSync(file)
  return beside
}

/** All of them or none. `show` makes the path for a message. */
export async function writeWhole(files: readonly NewFile[], existing: Existing, show: (path: string) => string): Promise<void> {
  for (const { path } of files) refuseDevice(path, show)
  let stopped = false
  const stop = () => {
    stopped = true
  }
  // while these are there, a signal does not end the program at once. What is below runs to its end without a pause
  for (const signal of SIGNALS) signals.on(signal, stop)
  const beside: Array<{ from: string; to: string }> = []
  const placed: string[] = []
  let now = ''
  try {
    for (const file of files) {
      now = file.path
      mkdirSync(dirname(file.path), { recursive: true })
      beside.push({ from: writeBeside(file), to: file.path })
    }
    for (const { from, to } of beside) {
      now = to
      if (existing === 'replace') renameSync(from, to)
      else {
        // fails when the name is taken, also when somebody took it a moment ago
        try {
          copyFileSync(from, to, constants.COPYFILE_EXCL)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') placed.push(to)
          throw err
        }
        placed.push(to)
      }
    }
  } catch (err) {
    for (const path of placed) rmSync(path, { force: true })
    throw fileError(err, show(now), 'write')
  } finally {
    for (const { from } of beside) rmSync(from, { force: true })
    // a signal that came in the meantime is told now
    await new Promise((resolve) => setImmediate(resolve))
    for (const signal of SIGNALS) signals.off(signal, stop)
  }
  if (stopped) throw new CommandError(EXIT.stopped, 'stopped', 'Stopped. The files are written, and nothing after them was done.')
}
