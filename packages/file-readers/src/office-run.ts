/**
 * LibreOffice in a process of its own, with an empty profile of its own (`office-profile.ts`): it runs no macro and asks no network.
 * `old-office.ts` turns old files into those of today with it, and `office-pdf.ts` prints one as a PDF.
 */
import { mkdir, mkdtemp, rm, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { OFFICE_COMMAND } from './file-types.ts'
import { hasAllParts } from './office-package.ts'
import { OFFICE_PROFILE } from './office-profile.ts'

/** What a disk says that is full, or of which this user has all that they may have. */
const FULL: ReadonlySet<unknown> = new Set(['ENOSPC', 'EDQUOT'])
export const isDiskFull = (error: unknown): boolean => FULL.has((error as { code?: unknown } | null)?.code)
/** LibreOffice writes this much, also for the smallest file: its profile. */
const LEAST_ROOM = 1_000_000
/** And so many times the file: a workbook of old took six times its size, for a moment. */
const TIMES = 10
/** Whether the disk for temporary files has less room than LibreOffice may need for a file of this size. */
export const hasNoRoom = async (size: number): Promise<boolean> => (await disk.free()) < size * TIMES + LEAST_ROOM
/** An object, so that a test can have a full disk. Where nobody can say how much is free, there is room. */
export const disk = { free: (): Promise<number> => statfs(tmpdir()).then(({ bavail, bsize }) => bavail * bsize, () => Infinity) }

let foundNoRoom = false
/** Whether a file was not opened in this process because the disk had no room. LibreOffice says of it only that it wrote nothing, as of a damaged one. */
export const officeHadNoRoom = (): boolean => foundNoRoom

/**
 * Runs LibreOffice on the bytes of a file with the ending `from`, and gives it as one with the ending `to`. `filter`: how it is written, as
 * LibreOffice names it. Whoever started this process stops both at the time limit; everything is written below TMPDIR, which goes with it.
 */
export async function runOffice(bytes: Uint8Array, from: string, to: string, filter = ''): Promise<Uint8Array> {
  let dir: string | null = null
  let made: Uint8Array | null = null
  let failed: unknown = new Error('LibreOffice left out a part of the file')
  try {
    dir = await mkdtemp(join(tmpdir(), 'office-'))
    made = await runIn(dir, bytes, from, to, filter)
    if (isWhole(made, to)) return made
  } catch (error) {
    failed = error
  }
  // a file that fills the disk by itself is one that nobody can read, so what it wrote does not count
  if (dir !== null) await rm(dir, { recursive: true, force: true }).catch(() => {})
  foundNoRoom ||= isDiskFull(failed) || (await hasNoRoom(bytes.byteLength))
  if (foundNoRoom || made === null) throw failed
  return made
}

/** Whether all of it was written. With a full disk LibreOffice leaves out the parts that had no room, even the text itself, and ends as if all were well. */
function isWhole(bytes: Uint8Array, form: string): boolean {
  if (form === 'pdf') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).subarray(-1024).includes('%%EOF')
  try {
    return hasAllParts(bytes)
  } catch {
    return false
  }
}

async function runIn(dir: string, bytes: Uint8Array, from: string, to: string, filter: string): Promise<Uint8Array> {
  const profile = join(dir, 'profile')
  await mkdir(join(profile, 'user'), { recursive: true })
  await Bun.write(join(profile, 'user', 'registrymodifications.xcu'), OFFICE_PROFILE)
  const source = join(dir, `file.${from}`)
  await Bun.write(source, bytes)
  const child = Bun.spawn(
    [OFFICE_COMMAND, `-env:UserInstallation=${pathToFileURL(profile)}`, '--headless', '--nologo', '--norestore', '--nodefault', '--nolockcheck', '--convert-to', filter === '' ? to : `${to}:${filter}`, '--outdir', join(dir, 'out'), source],
    // what it prints names the file's path only, and nobody reads it
    { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir, TMPDIR: dir } },
  )
  await child.exited
  // it ends with 0 also when it wrote nothing
  const made = Bun.file(join(dir, 'out', `file.${to}`))
  if (!(await made.exists())) throw new Error('LibreOffice could not read the file')
  return made.bytes()
}
