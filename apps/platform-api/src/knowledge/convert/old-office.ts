/**
 * Old Office files, OpenDocument and RTF (DRD-11, docs/adr/0024-old-office-files.md): each becomes a file of today's
 * format, which the readers of those formats then read, so a `.doc` file gives the same text as the `.docx` it would have
 * been. LibreOffice does it, in the converter's child process:
 *
 * - with a new, empty user profile for each file, macros switched off and nothing in it that opens an address
 *   (`office-profile.ts`), and only PATH, HOME and TMPDIR in its environment;
 * - stopped with the converter: `converter-process.ts` ends the whole group of processes at the time limit and counts the
 *   memory of all of them.
 *
 * A file that is something else than its type says is read as what it is when a person would not notice the difference (a
 * web page, a web archive or lines of text named `.xls` or `.doc`; a new format under an old name). Anything else is
 * refused: LibreOffice would open it as plain text and show its bytes.
 */
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { KnowledgeContentType, KnowledgeOldOfficeContentType } from '@nexgile/platform-client/schemas/specs-knowledge'
import { fileKind, hasStream, type FileKind } from './file-kind.ts'
import { OFFICE_COMMAND } from './file-types.ts'
import { FileLocked } from './locked.ts'
import { oldFileNeedsPassword } from './office-lock.ts'
import { OFFICE_PROFILE } from './office-profile.ts'

type Family = 'document' | 'workbook' | 'presentation'

const FAMILY: Readonly<Record<KnowledgeOldOfficeContentType, Family>> = {
  'application/msword': 'document',
  'application/rtf': 'document',
  'application/vnd.oasis.opendocument.text': 'document',
  'application/vnd.ms-excel': 'workbook',
  'application/vnd.oasis.opendocument.spreadsheet': 'workbook',
  'application/vnd.ms-powerpoint': 'presentation',
  'application/vnd.oasis.opendocument.presentation': 'presentation',
}

interface Target {
  extension: string
  contentType: KnowledgeContentType
  /** The names LibreOffice is given the file with, by what it is. */
  from: Partial<Record<FileKind, string>>
  /** The stream every OLE file of this family has. */
  streams: readonly string[]
}

const TARGETS: Readonly<Record<Family, Target>> = {
  document: {
    extension: 'docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    from: { ole: 'doc', 'word-2': 'doc', rtf: 'rtf', odt: 'odt', 'word-xml': 'xml' },
    streams: ['WordDocument'],
  },
  workbook: {
    extension: 'xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    from: { ole: 'xls', biff: 'xls', ods: 'ods', 'excel-xml': 'xml' },
    streams: ['Workbook', 'Book'],
  },
  presentation: {
    extension: 'pptx',
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    from: { ole: 'ppt', odp: 'odp' },
    streams: ['PowerPoint Document', 'PP40'],
  },
}

/** A file as one of the types the converter reads itself. */
export interface ModernFile {
  bytes: Uint8Array
  contentType: KnowledgeContentType
}

/** The old file as one of today's; an error for one that is no such file. */
export async function modernFile(bytes: Uint8Array, contentType: KnowledgeOldOfficeContentType): Promise<ModernFile> {
  const family = FAMILY[contentType]
  const target = TARGETS[family]
  const kind = fileKind(bytes)
  if (kind === target.extension) return { bytes, contentType: target.contentType }
  if (family !== 'presentation') {
    if (kind === 'html') return { bytes, contentType: 'text/html' }
    if (kind === 'web-archive') return { bytes: await (await import('./web-archive.ts')).pageOfArchive(bytes), contentType: 'text/html' }
  }
  if (family === 'workbook' && kind === 'table-text') return { bytes, contentType: 'text/csv' }
  const from = kind && target.from[kind]
  if (!from || (kind === 'ole' && !hasStream(bytes, target.streams))) throw new Error('the file is not what its type says')
  try {
    return { bytes: await convertWithOffice(bytes, from, target.extension), contentType: target.contentType }
  } catch (err) {
    // LibreOffice says nothing of a password; it opens some of these files without one
    throw hasPassword(bytes) ? new FileLocked('needs_password') : err
  }
}

function hasPassword(bytes: Uint8Array): boolean {
  try {
    return oldFileNeedsPassword(bytes)
  } catch {
    return false
  }
}

/**
 * Runs LibreOffice on the bytes. Whoever started this process stops both at the time limit; everything is written below
 * TMPDIR, which goes with it.
 */
async function convertWithOffice(bytes: Uint8Array, from: string, to: string): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), 'office-'))
  const profile = join(dir, 'profile')
  await mkdir(join(profile, 'user'), { recursive: true })
  await Bun.write(join(profile, 'user', 'registrymodifications.xcu'), OFFICE_PROFILE)
  const source = join(dir, `file.${from}`)
  await Bun.write(source, bytes)
  const child = Bun.spawn(
    [OFFICE_COMMAND, `-env:UserInstallation=${pathToFileURL(profile)}`, '--headless', '--nologo', '--norestore', '--nodefault', '--nolockcheck', '--convert-to', to, '--outdir', join(dir, 'out'), source],
    // what it prints names the file's path only, and nobody reads it
    { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir, TMPDIR: dir } },
  )
  await child.exited
  // it ends with 0 also when it wrote nothing
  const made = Bun.file(join(dir, 'out', `file.${to}`))
  if (!(await made.exists())) throw new Error('LibreOffice could not read the file')
  return made.bytes()
}
