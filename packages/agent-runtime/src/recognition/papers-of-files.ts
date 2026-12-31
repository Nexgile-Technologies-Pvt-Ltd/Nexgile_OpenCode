/** Which papers are in a file (FIL-3): the file itself, or each photo, scan and PDF in an archive or on an email. What a file holds never changes, so it is opened once. */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { isMessageType } from '@nexgile/file-readers/file-types'
import { type DocumentReader, type Paper, readerTypeOf } from '../documents/index.ts'
import type { GivenBytes } from '../own-process/index.ts'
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
   * None: nobody can see a page of it. How many pages a file has that is a paper itself is not said here: `PageShower.count` does. `bytes`: is asked
   * only for an archive or an email that nobody has opened yet. Null: they are lost.
   */
  async of(areaId: string, file: Named & Pick<FileRow, 'id'>, bytes: () => Promise<GivenBytes | null>, signal?: AbortSignal): Promise<readonly Paper[]> {
    const form = formOfFile(file)
    if (form !== null) return [{ name: '', inside: null, form, first: 1, count: Infinity, scans: [] }]
    const type = containerOf(file)
    if (type === null) return []
    const key = `${areaId}/${file.id}`
    const before = this.known.get(key)
    if (before) return before
    const content = await bytes()
    if (content === null) return []
    const papers = await this.reader.papers(type, content, signal)
    if (this.known.size >= MOST_KNOWN) this.known.delete(this.known.keys().next().value!)
    this.known.set(key, papers)
    return papers
  }
}
