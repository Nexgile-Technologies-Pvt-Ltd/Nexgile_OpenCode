/**
 * A person says for one file how much is read on its pages that are pictures (BLD-4), or wants one of them read once more. Nobody waits for it: the pages
 * are read in the background (`later.ts`), for no more money than the area allows. The record of the run says who has asked for it.
 *
 * - Repeat: the same level a second time changes nothing, and a page that is asked for already is not asked for twice.
 * - Two people at the same moment: the second one is told what the first one has chosen.
 * - What a person has put right stays, whatever is chosen and however often a page is read.
 */
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import type { Clock } from '../../contracts/index.ts'
import type { StoredRunRecord } from '../../record/index.ts'
import {
  type AreaTx, askForPieces, countPiecesOfFile, getPagePieces, getReadPage, getRelease, getRun, letPiecesBe, listPagePieces, passOverPieces, readingOfFile, setFileReading, type Store,
} from '../../store/index.ts'
import type { OwnerOfFile } from '../owner.ts'
import type { ReadPages } from '../read-pages.ts'
import type { PagePieces } from './page-pieces.ts'

export type PagesAsked =
  /** So many pages are read next. */
  | { kind: 'done'; pages: number }
  /** Somebody has chosen another level since the person looked. */
  | { kind: 'changed'; level: ReadingLevel | null }
  /** Nobody is there who could read more than the words. */
  | { kind: 'no_reader' }
  /** No agent has read this page as a picture yet. */
  | { kind: 'not_read' }
  /** So many pages of one file the area reads with everything on them, and this one would be one more. */
  | { kind: 'too_many'; most: number }
  /** The file or its run is not there any more. */
  | { kind: 'unknown' }

export interface AskedPagesParts {
  store: Store
  clock: Pick<Clock, 'now'>
  record: Pick<StoredRunRecord, 'appendIn'>
  pages: Pick<ReadPages, 'kept'>
  pieces: Pick<PagePieces, 'planOf'>
}

export class AskedPages {
  constructor(private readonly parts: AskedPagesParts) {}

  /** From now on this level counts for the file, for the pages that are read already and for those that an agent reads later. `was`: what the person has seen. */
  async level(owner: OwnerOfFile, { fileId, was, level, by }: { fileId: string; was: ReadingLevel | null; level: ReadingLevel; by: string }): Promise<PagesAsked> {
    const { store, clock, pages, pieces } = this.parts
    const { areaId, runId } = owner
    const wished = { ...owner, reading: level }
    const plan = level === 'text' ? null : await pieces.planOf(wished)
    if (level !== 'text' && plan === null) return { kind: 'no_reader' }
    const wanted = plan === null ? [] : [...(await pages.kept(wished, fileId)).values()].filter(({ pieces: found }) => found !== undefined && (found.state === 'open' || found.state === 'waiting' || (found.state === 'failed' && found.why !== 'too_many')))
    return store.inArea(areaId, async (tx): Promise<PagesAsked> => {
      const release = await this.releaseOf(tx, runId)
      if (release === null) return { kind: 'unknown' }
      if (!(await setFileReading(tx, { fileId, was, level }))) {
        const now = await readingOfFile(tx, fileId)
        return now === undefined ? { kind: 'unknown' } : now === level ? { kind: 'done', pages: 0 } : { kind: 'changed', level: now }
      }
      let count = 0
      if (plan === null) await letPiecesBe(tx, fileId)
      else {
        const known = new Set((await listPagePieces(tx, fileId)).map(({ page }) => page))
        let room = plan.mostPages - (await countPiecesOfFile(tx, fileId))
        const [next, over]: [number[], number[]] = [[], []]
        for (const { page } of wanted) (known.has(page) || room-- > 0 ? next : over).push(page)
        count = await askForPieces(tx, { fileId, runId, pages: next, now: clock.now() })
        await passOverPieces(tx, { fileId, runId, pages: over })
      }
      await this.tell(tx, owner, release, by, { file: fileId, level, page: null, pages: count })
      return { kind: 'done', pages: count }
    }, 'pieces.level')
  }

  /** This page is read next with everything on it, whatever the file, its field or the area says, and also when it was read before. */
  async page(owner: OwnerOfFile, { fileId, page, by }: { fileId: string; page: number; by: string }): Promise<PagesAsked> {
    const { store, clock, pieces } = this.parts
    const { areaId, runId } = owner
    const plan = await pieces.planOf(owner, { wanted: true })
    if (plan === null) return { kind: 'no_reader' }
    return store.inArea(areaId, async (tx): Promise<PagesAsked> => {
      const release = await this.releaseOf(tx, runId)
      if (release === null) return { kind: 'unknown' }
      const read = await getReadPage(tx, fileId, page)
      if (read === null || read.state === 'reading') return { kind: 'not_read' }
      const row = await getPagePieces(tx, fileId, page)
      if ((row === null || row.why === 'too_many') && (await countPiecesOfFile(tx, fileId)) >= plan.mostPages) return { kind: 'too_many', most: plan.mostPages }
      const now = clock.now()
      if (row?.state === 'reading' || (row?.state === 'waiting' && row.isWanted && row.dueAt! <= now)) return { kind: 'done', pages: 1 }
      if ((await askForPieces(tx, { fileId, runId, pages: [page], now })) > 0) await this.tell(tx, owner, release, by, { file: fileId, level: null, page, pages: 1 })
      return { kind: 'done', pages: 1 }
    }, 'pieces.ask')
  }

  private async releaseOf(tx: AreaTx, runId: string): Promise<string | null> {
    const run = await getRun(tx, runId)
    return (run && (await getRelease(tx, run.releaseId)))?.digest ?? null
  }

  private async tell(tx: AreaTx, { areaId, caseId, runId }: OwnerOfFile, releaseDigest: string, by: string, asked: { file: string; level: ReadingLevel | null; page: number | null; pages: number }): Promise<void> {
    await this.parts.record.appendIn(tx, {
      scope: { areaId, runId, caseId, releaseDigest }, eventKey: `file.reading_asked:${crypto.randomUUID()}`, actor: { kind: 'person', id: by }, event: { type: 'file.reading_asked', v: 1, ...asked },
    })
  }
}
