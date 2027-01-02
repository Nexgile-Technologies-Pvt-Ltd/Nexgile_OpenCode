/** What is in an archive, or attached to an email or a PDF, and the text of each file in it (FIL-3). This runs only in the process of `child.ts`. */
import type { Cutting } from '@nexgile/agent-spec/documents'
import { ArchiveRefused, type ArchiveRefusal } from '@nexgile/file-readers/archive'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import type { ReadableContentType } from '@nexgile/file-readers/file-types'
import type { FileInside, WhyNotOpened } from '@nexgile/file-readers/inside'
import { plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { pagesOfPicture, PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import { pagesOfPdf } from '../pdf.ts'
import { readerTypeOf } from './kinds.ts'
import { insideOf } from './open-inside.ts'
import type { Paper } from './papers.ts'
import { readWhole, type WholeFile } from './read-whole.ts'

/** So many files of one archive are read. The others are named. */
export const MOST_FILES_INSIDE = 200

export interface Listed extends Pick<FileInside, 'name' | 'at'> {
  /** Null: nothing here reads a text from it. */
  reader: ReadableContentType | null
  form: Paper['form'] | null
  /** Of a paper. */
  pages: number
  why: WhyNotOpened | 'too_many' | null
}
/** `refused`: nothing of it is read. `pages`: of a PDF with files. */
export type FilesInside = { refused: ArchiveRefusal | 'damaged' } | { files: Listed[]; pages?: number }

/** `mostMs`: so long the pages of a PDF are looked at for files. */
export async function listInside(bytes: FileBytes, type: string, mostMs?: number): Promise<FilesInside> {
  const papers = new Map<string, { form: Paper['form']; pages: number }>()
  try {
    const files = await insideOf(bytes, type, mostMs).list(async ({ at, type: kind }, content) => {
      const form = kind === TYPES.pdf ? 'pdf' : PICTURE_TYPES.includes(plainType(kind)) ? 'picture' : null
      if (form !== null) papers.set(at.join('.'), { form, pages: form === 'pdf' ? await pagesOfPdf(content) : pagesOfPicture(content) })
    })
    return {
      ...(type === TYPES.pdf && { pages: await pagesOfPdf(bytes) }),
      files: files.map(({ name, at, type: kind, why }, index): Listed => {
        const paper = papers.get(at.join('.'))
        const reader = why === null ? readerTypeOf({ type: kind, name }) : null
        // a photo that nobody can open, or a PDF: its reader says what is wrong with it
        const { form, pages } = paper && paper.pages > 0 ? paper : { form: null, pages: 0 }
        return { name, at, reader: reader === TYPES.zip ? null : reader, form, pages, why: why ?? (index >= MOST_FILES_INSIDE ? 'too_many' : paper?.form === 'picture' && paper.pages === 0 ? 'damaged' : null) }
      }),
    }
  } catch (error) {
    return { refused: error instanceof ArchiveRefused ? error.code : 'damaged' }
  }
}

/** What the process is asked for. */
export interface InsideOrder {
  files: ReadonlyArray<{ at: readonly number[]; reader: ReadableContentType }>
  /** So many characters all of them may have. */
  most: number
  /** How long the parts of each are. Left out: the usual length. */
  cutting?: Cutting
}

/** After that it begins with no other file, and whoever has asked starts another process for the rest. */
const MOST_MS = 30_000

/** Reads one after the other, and says each at once: when one of them brings the process down, the others are there. */
export async function* readInside(bytes: FileBytes, type: string, { files, most, cutting }: InsideOrder): AsyncGenerator<WholeFile> {
  const inside = insideOf(bytes, type)
  const end = performance.now() + MOST_MS
  let left = most
  for (const [index, { at, reader }] of files.entries()) {
    if (index > 0 && performance.now() > end) return
    const read = left <= 0 ? null : await inside.open(at).then(({ bytes: own }) => readWhole(own, reader, cutting), () => null)
    if (read?.kind === 'text') left -= read.parts.reduce((sum, { text }) => sum + text.length, 0)
    yield read ?? { kind: 'unreadable', why: left <= 0 ? 'too_much' : 'damaged', about: { holds: {}, noticed: [] } }
  }
}
