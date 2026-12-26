/**
 * The files that people give in the tests of a package (#1691). A test says the name of a file and its text. The answer to a question brings
 * the file in as the Console does, with every rule of the form. Only its text comes from the test: nobody has made a PDF for it, and what the
 * reader makes of a real one is no matter of a package.
 */
import type { CaseFiles, FileOfCase } from '@nexgile/agent-runtime/agent-step'
import { createDocumentReader, type DocumentReader, type Form, formOf } from '@nexgile/agent-runtime/documents'
import type { TestFile } from '@nexgile/agent-spec/schema'

/** Those that are text already are read as such. For PDF and Word, the test says what the reader would have found: a PDF has no headings, only pages. */
const AS_TEXT: Readonly<Record<Form, Form>> = { pdf: 'text', docx: 'markdown', html: 'html', markdown: 'markdown', table: 'table', text: 'text' }
/** Where a part of it stands. The lines are those of the test, and neither a PDF nor a Word file has any. */
const placeIn = (form: Form, place: string): string => (form === 'pdf' ? 'Page 1' : form === 'docx' ? place.replace(/^Line \d+$/, '') : place)

export class TestFiles {
  /** By the number of the file. */
  private readonly given = new Map<string, { areaId: string; file: TestFile }>()

  constructor(private readonly reader: DocumentReader = createDocumentReader()) {}

  give(areaId: string, id: string, file: TestFile): void {
    this.given.set(id, { areaId, file })
  }

  /** The test in this area is over. */
  forget(areaId: string): void {
    for (const [id, one] of this.given) if (one.areaId === areaId) this.given.delete(id)
  }

  /** What an agent reads: a file of its test, and nothing of another one. */
  around(stored: CaseFiles): CaseFiles {
    return {
      read: async (scope, id, signal) => {
        const found = this.given.get(id)
        return found?.areaId === scope.areaId ? await this.read(found.file, signal) : await stored.read(scope, id, signal)
      },
    }
  }

  private async read({ name, text }: TestFile, signal?: AbortSignal): Promise<FileOfCase> {
    const form = formOf(name)
    if (/\.doc$/i.test(name)) return { name, kind: 'no_text', why: 'old_word' }
    if (form === null) return { name, kind: 'no_text', why: 'other_kind' }
    if (text === undefined) return { name, kind: 'no_text', why: form === 'pdf' ? 'scan' : 'empty' }
    const read = await this.reader.read(AS_TEXT[form], new TextEncoder().encode(text), signal)
    return read.kind === 'text' ? { name, kind: 'text', parts: read.parts.map((part) => ({ ...part, place: placeIn(form, part.place) })), notes: read.notes } : { name, kind: 'no_text', why: read.why }
  }
}

/** The bytes that the area keeps. An empty file is none, so one without a text has a sentence that says so. */
export const bytesOf = ({ text }: TestFile): Uint8Array => new TextEncoder().encode(text ?? 'This file of a test has no text.')
