/** Which papers are in a file (FIL-3): the file itself, or each photo, scan and PDF in an archive, or on an email or another PDF. What a file holds never changes, so it is opened once. */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { isMessageType } from '@nexgile/file-readers/file-types'
import { mayHoldFiles } from '@nexgile/file-readers/pdf-signs'
import { type DocumentReader, type Paper, readerTypeOf } from '../documents/index.ts'
import { type GivenBytes, isAskedFor } from '../own-process/index.ts'
import type { FileRow } from '../store/index.ts'
import { formOfFile } from './form.ts'

/** So many files are remembered. */
const MOST_KNOWN = 2_000

type Named = Pick<FileRow, 'told' | 'type' | 'name'>
/** The type of the archive or the email. Null: it is none, or somebody made it up for a try. */
export function containerOf({ told, type, name }: Named): string | null {
  const kind = told === null ? readerTypeOf({ type, name }) : null
  return kind !== null && (kind === TYPES.zip || isMessageType(kind)) ? kind : null
}

export class PapersOfFiles {
  private readonly known = new Map<string, readonly Paper[]>()

  constructor(private readonly reader: Pick<DocumentReader, 'papers'>) {}

  /**
   * None: nobody can see a page of it. How many pages a file has that is a paper itself is said only for a PDF with other papers on it: for the rest,
   * `PageShower.count` does. `bytes`: is asked for a PDF, an archive or an email that nobody has opened yet. Null: they are lost.
   */
  async of(areaId: string, file: Named & Pick<FileRow, 'id'> & Partial<Pick<FileRow, 'unlocked'>>, bytes: () => Promise<GivenBytes | null>, signal?: AbortSignal): Promise<readonly Paper[]> {
    const form = formOfFile(file)
    const self: Paper[] = form === null ? [] : [{ name: '', inside: null, form, first: 1, count: Infinity, scans: [] }]
    const type = form === 'pdf' ? TYPES.pdf : containerOf(file)
    if (type === null) return self
    // one that was opened with a password since has other papers in it
    const key = `${areaId}/${file.id}/${file.unlocked?.digest ?? ''}`
    const before = this.known.get(key)
    if (before) return before
    const content = await bytes()
    if (content === null) return self
    const found = form === 'pdf' && !isAskedFor(content) && !mayHoldFiles(content) ? [] : await this.reader.papers(type, content, signal)
    // most PDFs have no files, and the files of most others have no pages to look at
    const papers = form === 'pdf' && found.length <= 1 ? self : found
    if (this.known.size >= MOST_KNOWN) this.known.delete(this.known.keys().next().value!)
    this.known.set(key, papers)
    return papers
  }
}
