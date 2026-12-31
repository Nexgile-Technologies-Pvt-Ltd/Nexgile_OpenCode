/**
 * A person looks at a thing that was found on a page (BLD-4), and says what it is: what was written by hand, a value of a chart, that a box has no mark, or
 * that nothing stands there at all. It is certain from then on, also when the page is read again. The record says who has done it.
 *
 * - Repeat: the same answer for the same thing a second time changes nothing.
 * - Two people at the same moment: for one thing, the second one is told. Two things of a page do not get into each other's way.
 */
import type { PieceContent } from '@nexgile/text-recognition/pieces/piece'
import type { Clock, JsonObject } from '../../contracts/index.ts'
import { type RuntimeKeys, readCaseKey, type StoredRunRecord } from '../../record/index.ts'
import { type AreaTx, correctPieces, getPagePieces, getReadPage, getRelease, getRun, type Store } from '../../store/index.ts'
import { openPage } from '../kept.ts'
import type { OwnerOfFile } from '../owner.ts'
import type { PageOfFile } from '../text.ts'
import type { KeptPage } from '../words.ts'
import { type KeptPiece, type KeptPieces, openPieces, sealPieces } from './kept.ts'
import { countsOf, withPieces } from './page-pieces.ts'

export interface PieceCorrection {
  fileId: string
  page: number
  /** The place of the thing in the list of the page. The first one is 1. */
  piece: number
  /** What the person has seen there, and since when somebody says so. Null: nobody had looked at it. */
  was: PieceContent
  since: string | null
  /** What stands in the picture. Null: nothing does. */
  now: PieceContent | null
  /** The person. */
  by: string
}

export type PieceCorrected =
  | { kind: 'done'; page: PageOfFile }
  /** Somebody else has said something about it meanwhile, or the page was read again. */
  | { kind: 'changed'; page: PageOfFile; is: PieceContent | null; by: string | null }
  /** There is no such thing, or it is deleted. */
  | { kind: 'unknown' }

/** A line of print can be one that somebody wrote, and the other way round. Every other thing stays what it is. */
const isSameKind = (a: PieceContent['kind'], b: PieceContent['kind']): boolean => a === b || [a, b].every((kind) => kind === 'print' || kind === 'handwriting')

/** Without its place, its certainty and who has looked at it. */
export function contentOf({ place: _, certainty: __, corrected: ___, ...content }: KeptPiece): PieceContent {
  return content
}

export class PieceCorrections {
  constructor(private readonly options: { store: Store; keys: RuntimeKeys; record: Pick<StoredRunRecord, 'appendIn'>; clock: Pick<Clock, 'now'> }) {}

  async correct(owner: OwnerOfFile, correction: PieceCorrection): Promise<PieceCorrected> {
    if (correction.now !== null && !isSameKind(correction.was.kind, correction.now.kind)) throw new Error('A thing on a page stays of its kind.')
    for (;;) {
      const done = await this.tryOnce(owner, correction)
      if (done !== null) return done
    }
  }

  /** Null: another thing of the page was corrected at the same moment. */
  private async tryOnce({ areaId, caseId, runId, reading }: OwnerOfFile, { fileId, page, piece: number, was, since, now, by }: PieceCorrection): Promise<PieceCorrected | null> {
    const { store, keys, record, clock } = this.options
    const meanwhile = new Error('The page has changed')
    const place = { areaId, fileId, page }
    try {
      return await store.inArea(areaId, async (tx): Promise<PieceCorrected> => {
        const [row, words] = [await getPagePieces(tx, fileId, page), await getReadPage(tx, fileId, page)]
        const run = await getRun(tx, runId)
        const release = run && (await getRelease(tx, run.releaseId))
        const key = await readCaseKey(keys, tx, { areaId, caseId })
        if (!row?.content || !words || row.runId !== runId || !release || !key) return { kind: 'unknown' }
        const found = openPieces(key, place, row.content)
        const there = found.pieces[number - 1]
        if (!there) return { kind: 'unknown' }
        const at = clock.now()
        const first = openPage(areaId, words, key)
        const seen = (as: typeof row) => withPieces(first, { areaId, fileId, key, row: as, reading, plan: null, now: at })
        const is = there.corrected?.isGone ? null : contentOf(there)
        const isAsSeen = Bun.deepEquals(contentOf(there), was) && (there.corrected?.at ?? null) === since
        // they have said it already, or somebody else says the same
        if (!isAsSeen && there.corrected && Bun.deepEquals(is, now)) return { kind: 'done', page: seen(row) }
        if (!isAsSeen) return { kind: 'changed', page: seen(row), is, by: there.corrected?.by ?? null }
        const right: KeptPiece = { ...(now ?? contentOf(there)), place: there.place, certainty: 100, corrected: { was: there.corrected?.was ?? was, by, at: at.toISOString(), isGone: now === null } }
        const content: KeptPieces = { ...found, pieces: found.pieces.map((piece, index) => (index === number - 1 ? right : piece)) }
        // the run before the page, as everybody who deletes the values of a run holds them
        await record.appendIn(tx, {
          scope: { areaId, runId, caseId, releaseDigest: release.digest }, eventKey: `file.piece_corrected:${fileId}:${page}:${row.version}`, actor: { kind: 'person', id: by },
          event: { type: 'file.piece_corrected', v: 1, file: fileId, page, piece: number, kind: was.kind, was: was as unknown as JsonObject, now: now as unknown as JsonObject | null },
        })
        const kept = { ...countsOf(first.content, content), content: sealPieces(key, place, content) }
        if (!(await correctPieces(tx, row, kept))) throw meanwhile
        return { kind: 'done', page: seen({ ...row, ...kept, version: row.version + 1 }) }
      }, 'pieces.correct')
    } catch (error) {
      if (error === meanwhile) return null
      throw error
    }
  }
}

/** A word of the first reading was put right: the numbers of the page are those of both readings together, so they are counted again. False: a thing on the page has changed meanwhile. */
export async function countAgain(tx: AreaTx, key: Uint8Array, place: { areaId: string; fileId: string; page: number }, first: KeptPage): Promise<boolean> {
  const row = await getPagePieces(tx, place.fileId, place.page)
  if (!row?.content) return true
  return correctPieces(tx, row, { ...countsOf(first, openPieces(key, place, row.content)), content: row.content })
}
