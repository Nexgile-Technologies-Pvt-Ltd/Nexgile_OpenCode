/**
 * Five invoices in the scan of one pile (#2215): whoever reads the file hears where each of them begins and ends, and which page a paper counts that is not
 * there. Without that, an agent takes the amount of one and the account of the next, and both stand in "the file".
 */
import { documentsIn, type DocumentInFile, pagesOfDocument, type Part } from '@nexgile/agent-spec/documents'
import { type NoteCode, NOTHING_ABOUT } from '../documents/index.ts'
import type { FileOfCase } from './input-files.ts'

export interface DocumentOfFile extends DocumentInFile {
  /** The file in an archive, or on an email or a PDF, in which it stands. Null: the file itself. */
  inside: string | null
}

/** What a list says of the file. No step fails because of it. */
const PAGES_MISSING: NoteCode = 'pages_missing'
/** So many are named. The marks in the text stand at each of them. */
const MOST_NAMED = 40

/** The same file with its documents, when it holds several or lacks a page. */
export function withDocuments<File extends FileOfCase>(file: File): File {
  if (file.kind === 'no_text') return file
  const documents = documentsOf(file.parts, file.files)
  if (documents.length === 0) return file
  const several = ofSeveral(documents)
  const missing = documents.reduce((all, one) => all + one.missing.length, 0)
  const { holds, noticed } = file.about ?? NOTHING_ABOUT
  return {
    ...file,
    documents,
    notes: [...notesOf(documents), ...file.notes],
    about: {
      holds: { ...holds, ...(several.length > 0 && { documents: several.length }) },
      noticed: missing === 0 ? noticed : [...noticed, { code: PAGES_MISSING, count: missing }],
    },
  }
}

function documentsOf(parts: readonly Part[], files: ReadonlyArray<{ name: string; parts: number }> | undefined): DocumentOfFile[] {
  if (files === undefined) return documentsIn(parts).map((one) => ({ ...one, inside: null }))
  let from = 0
  return files.flatMap(({ name, parts: count }) => {
    const own = parts.slice(from, (from += count))
    const before = `${name}, `
    const inside = name === '' ? null : name
    return documentsIn(inside === null ? own : own.map((part) => ({ ...part, place: part.place.startsWith(before) ? part.place.slice(before.length) : '' }))).map((one) => ({ ...one, inside }))
  })
}

/** Those that share a file with others. */
const ofSeveral = (documents: readonly DocumentOfFile[]): DocumentOfFile[] => documents.filter(({ inside }) => documents.filter((one) => one.inside === inside).length > 1)

const nameOf = (one: DocumentInFile): string => `${pagesOfDocument(one)}${one.number === null ? '' : ` (${one.number})`}`

function notesOf(documents: readonly DocumentOfFile[]): string[] {
  const notes: string[] = []
  for (const inside of new Set(documents.map((one) => one.inside))) {
    const own = documents.filter((one) => one.inside === inside)
    const which = inside === null ? 'This file' : `"${inside}"`
    if (own.length > 1) {
      const more = own.length - MOST_NAMED
      notes.push(
        `${which} holds ${own.length} documents, one behind the other: ${own.slice(0, MOST_NAMED).map(nameOf).join('; ')}${more > 0 ? `; and ${more} more` : ''}. ` +
          'Keep them apart: take the values of one action or of one answer from one of them only. When you work on some of them alone, say which ones are left.',
      )
    }
    for (const one of own) {
      if (one.missing.length === 0) continue
      const counted = one.to - one.from + 1 + one.missing.length
      notes.push(`Of a document with ${counted} pages, ${one.missing.length === 1 ? 'page' : 'the pages'} ${one.missing.join(', ')} ${one.missing.length === 1 ? 'is' : 'are'} not in ${inside === null ? 'this file' : which}: it has ${nameOf(one)} of it. Say so, and do not guess what stands there.`)
    }
  }
  return notes
}

/** The places of the pages with which a document begins that is not the first one of its file, and what it calls itself. */
export function beginningsIn({ documents = [] }: { documents?: readonly DocumentOfFile[] }): ReadonlyMap<string, string> {
  return new Map(ofSeveral(documents).filter(({ inside, from }) => documents.some((one) => one.inside === inside && one.from < from))
    .map((one) => [`${one.inside === null ? '' : `${one.inside}, `}Page ${one.from}`, `another document begins here${one.number === null ? '' : `: ${one.number}`}`]))
}
