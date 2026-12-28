/**
 * LibreOffice in a process of its own, with an empty profile of its own (`office-profile.ts`): it runs no macro and asks no network.
 * `old-office.ts` turns old files into those of today with it, and `office-pdf.ts` prints one as a PDF.
 */
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { OFFICE_COMMAND } from './file-types.ts'
import { OFFICE_PROFILE } from './office-profile.ts'

/**
 * Runs LibreOffice on the bytes of a file with the ending `from`, and gives it as one with the ending `to`. `filter`: how it is written, as
 * LibreOffice names it. Whoever started this process stops both at the time limit; everything is written below TMPDIR, which goes with it.
 */
export async function runOffice(bytes: Uint8Array, from: string, to: string, filter = ''): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), 'office-'))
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
