/**
 * The pages of which nobody could find everything when their file was read (BLD-4): the service was away, the money of the day was spent, or the program
 * ended. Their time comes, and they are read in the background. What an agent has done without them stays done; whoever looks at the file, looks for a
 * word or asks the knowledge base finds them from then on.
 */
import { type FileRow, getFile, getQuestionFile, type Store } from '../../store/index.ts'
import { FileLost } from '../../files/parts.ts'
import { type Owner } from '../owner.ts'
import type { GivenPages } from '../given.ts'
import type { PapersOfFiles } from '../papers-of-files.ts'
import type { ReadPages } from '../read-pages.ts'
import type { GivenBytes } from '../../own-process/index.ts'
import type { PagePieces } from './page-pieces.ts'

export interface LaterPagesParts {
  store: Store
  pages: Pick<ReadPages, 'read'>
  pieces: Pick<PagePieces, 'due' | 'postpone' | 'isStopped'>
  papers: Pick<PapersOfFiles, 'of'>
  /** Null: they are lost. */
  opened(areaId: string, file: { kind: 'start'; file: FileRow } | { kind: 'answer'; file: NonNullable<Awaited<ReturnType<typeof getQuestionFile>>> }): Promise<GivenBytes | null>
  /** What goes wrong with one file holds up no other. */
  onError(areaId: string, fileId: string, error: unknown): void
}

export class LaterPages {
  constructor(private readonly parts: LaterPagesParts) {}

  /** Reads those of an area whose time has come, or those of one of its files. How many. */
  async round(areaId: string, signal: AbortSignal, file: string | null = null): Promise<number> {
    const { pieces, onError } = this.parts
    let read = 0
    for (const { fileId, pages } of await pieces.due(areaId, file)) {
      signal.throwIfAborted()
      const done = await this.read(areaId, fileId, pages, signal).catch((error: unknown) => {
        signal.throwIfAborted()
        if (!(error instanceof FileLost)) onError(areaId, fileId, error)
        return [] as number[]
      })
      read += done.length
      const left = pages.filter((page) => !done.includes(page))
      // somebody has stopped the area in the middle: the others are the first ones once it goes on
      if (left.length > 0 && (await pieces.isStopped(areaId))) return read
      if (left.length > 0) await pieces.postpone(areaId, fileId, left)
    }
    return read
  }

  /** Those that somebody has at least tried. */
  private async read(areaId: string, fileId: string, pages: readonly number[], signal: AbortSignal): Promise<number[]> {
    const file = await fileToRead(this.parts, areaId, fileId, signal)
    if (file === null) return []
    const read = await this.parts.pages.read(file.owner, file.given, pages, signal)
    return read.flatMap(({ page, pieces }) => (pieces === undefined || pieces.state === 'open' || pieces.state === 'reading' ? [] : [page]))
  }
}

/** A file whose pages somebody reads who has only its number. Null: it is gone, or nobody can see a page of it. */
export async function fileToRead({ store, papers, opened }: Pick<LaterPagesParts, 'store' | 'papers' | 'opened'>, areaId: string, fileId: string, signal: AbortSignal): Promise<{ owner: Owner; given: GivenPages } | null> {
  const found = await store.inArea(areaId, async (tx) => {
    const file = await getFile(tx, fileId)
    if (file) return { kind: 'start' as const, file }
    const answer = await getQuestionFile(tx, fileId)
    return answer && { kind: 'answer' as const, file: answer }
  }, 'pieces.file')
  if (found === null || (found.kind === 'start' && found.file.state !== 'ready')) return null
  const owner = ownerOf(areaId, found.file, found.kind === 'start' ? found.file : null)
  const bytes = owner && (await opened(areaId, found))
  if (!owner || !bytes) return null
  const inside = await papers.of(areaId, found.file, () => Promise.resolve(bytes), signal)
  return inside.length === 0 ? null : { owner, given: { id: fileId, bytes, papers: inside } }
}

/** A file that a run began with or that somebody gave with an answer belongs to a case, and one of a knowledge base to nobody (`base`). */
function ownerOf(areaId: string, { runId, caseId, reading }: Pick<FileRow, 'runId' | 'caseId' | 'reading'>, base: FileRow | null): Owner | null {
  if (runId !== null && caseId !== null) return { areaId, runId, caseId, reading }
  return base && { areaId, file: base, reading }
}
