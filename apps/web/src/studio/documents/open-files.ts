/**
 * The files in an archive and those on an email, opened in the browser (FIL-3): each one then goes the same way as a file that somebody has chosen by
 * itself, with the same limits and checks. Loaded when somebody gives such a file.
 */
import { ArchiveRefused } from '@nexgile/file-readers/archive'
import { type ContainerType, Inside, type WhyNotOpened, ZIP } from '@nexgile/file-readers/inside'
import { documentTypeOf, pickProblem, type DocumentTypes } from '../assistant/attached'
import type { StudioProblem } from '../studio-errors'

/** So many files of one archive are opened. */
export const MOST_FILES = 200

export interface OpenedFile {
  /** Its way, such as `claim.zip/letters/offer.docx`. */
  name: string
  /** Null: it is not read, and `problem` says why. */
  file: File | null
  problem: StudioProblem | null
}

class TooMany extends Error {}

const LOCKED: StudioProblem = { key: 'studio.documents.errors.needs_password' }
const NOT_READ: StudioProblem = { key: 'studio.documents.errors.convert_error' }
const problemOf = (why: WhyNotOpened): StudioProblem => (why === 'password' ? LOCKED : why === 'too_large' ? { key: 'studio.documents.errors.too_large' } : why === 'archive_names' || why === 'archive_size' || why === 'archive_depth' ? { key: `studio.documents.errors.${why}` } : NOT_READ)

/** By its name, as for a file that is chosen: the service looks at the bytes. An archive that is a file of a program is no archive for us. */
function kindOf(types: DocumentTypes, bytes: Uint8Array, name: string): string {
  const isZip = /\.zip$/i.test(name) || (!/\.[^./]+$/.test(name) && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3)
  return isZip ? ZIP : documentTypeOf({ name }, types) ?? ''
}

/** All files in it, in their order. `problem`: nothing of it is opened. */
export async function openFiles(given: File, type: string, types: DocumentTypes): Promise<{ files: OpenedFile[] } | { problem: StudioProblem }> {
  const opened = new Map<string, OpenedFile>()
  try {
    const inside = new Inside(new Uint8Array(await given.arrayBuffer()), type as ContainerType, async (bytes, name) => kindOf(types, bytes, name))
    const all = await inside.list(async ({ name, at }, bytes) => {
      if (opened.size >= MOST_FILES) throw new TooMany()
      const file = new File([bytes as Uint8Array<ArrayBuffer>], `${given.name}/${name}`)
      const problem = pickProblem(file, types)
      opened.set(at.join('.'), { name: file.name, file: problem ? null : file, problem })
      // the page answers in between
      await new Promise((go) => setTimeout(go))
    })
    if (all.length > MOST_FILES) throw new TooMany()
    if (all.length === 0 && type === ZIP) return { problem: { key: 'studio.documents.errors.archive_empty' } }
    return { files: all.map(({ name, at, why }) => (why === null ? opened.get(at.join('.'))! : { name: `${given.name}/${name}`, file: null, problem: problemOf(why) })) }
  } catch (error) {
    if (error instanceof TooMany) return { problem: { key: 'studio.documents.errors.archive_many', values: { max: MOST_FILES } } }
    // written as templates with their beginning, so that the build finds the texts
    return { problem: { key: `studio.documents.errors.${error instanceof ArchiveRefused ? error.code : 'archive_damaged'}` } }
  }
}
