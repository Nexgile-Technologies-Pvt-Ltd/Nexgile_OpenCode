/**
 * A person looks at a word that was recognised, and says what stands there (FIL-2). The word is sure from then on, agents read it as the person wrote
 * it, and what was read before stays with it. The record says who has done it.
 *
 * - Repeat: the same answer for the same word a second time changes nothing.
 * - Two people at the same moment: for one word, the second one is told. Two words of a page do not get into each other's way.
 */
import type { Clock } from '../contracts/index.ts'
import { type RuntimeKeys, readCaseKey, type StoredRunRecord } from '../record/index.ts'
import { correctPage, getPagePieces, getReadPage, getRelease, getRun, type Store } from '../store/index.ts'
import { openPage, sealPage } from './kept.ts'
import type { OwnerOfFile } from './owner.ts'
import { countAgain } from './pieces/correct-piece.ts'
import { withPieces } from './pieces/page-pieces.ts'
import type { PageOfFile } from './text.ts'
import { certaintyOf, countOf, withWord, wordsOf } from './words.ts'

export interface Correction {
  fileId: string
  page: number
  /** The place of the word on its page. The first one is 1. */
  word: number
  /** What the person has seen there, and since when somebody says so. Null: nobody had looked at it. */
  was: string
  since: string | null
  /** What stands in the picture. Empty: no word does. */
  now: string
  /** The person. */
  by: string
}

export type Corrected =
  | { kind: 'done'; page: PageOfFile }
  /** Somebody else has corrected it meanwhile. */
  | { kind: 'changed'; page: PageOfFile; is: string; by: string | null }
  /** There is no such word, or its words are deleted. */
  | { kind: 'unknown' }

export class WordCorrections {
  constructor(private readonly options: { store: Store; keys: RuntimeKeys; record: Pick<StoredRunRecord, 'appendIn'>; clock: Pick<Clock, 'now'> }) {}

  async correct(owner: OwnerOfFile, correction: Correction): Promise<Corrected> {
    for (;;) {
      const done = await this.tryOnce(owner, correction)
      if (done !== null) return done
    }
  }

  /** Null: another word of the page was corrected at the same moment. */
  private async tryOnce({ areaId, caseId, runId, reading }: OwnerOfFile, { fileId, page, word, was, since, now, by }: Correction): Promise<Corrected | null> {
    const { store, keys, record, clock } = this.options
    const meanwhile = new Error('The page has changed')
    try {
      return await store.inArea(areaId, async (tx): Promise<Corrected> => {
        const row = await getReadPage(tx, fileId, page)
        const run = await getRun(tx, runId)
        const release = run && (await getRelease(tx, run.releaseId))
        const key = await readCaseKey(keys, tx, { areaId, caseId })
        const read = row && row.runId === runId ? openPage(areaId, row, key) : null
        const there = read?.content && wordsOf(read.content)[word - 1]
        if (!row || !read || !release || !key || !there) return { kind: 'unknown' }
        // with everything else that stands on the page, as everybody gets it
        const whole = async (first: PageOfFile): Promise<PageOfFile> => withPieces(first, { areaId, fileId, key, row: await getPagePieces(tx, fileId, page), reading, plan: null, now: clock.now() })
        const isAsSeen = there.text === was && (there.corrected?.at ?? null) === since
        // they have said it already, or somebody else says the same
        if (!isAsSeen && there.corrected && there.text === now) return { kind: 'done', page: await whole(read) }
        if (!isAsSeen) return { kind: 'changed', page: await whole(read), is: there.text, by: there.corrected?.by ?? null }
        const at = clock.now()
        const content = withWord(read.content!, word, { text: now, by, at: at.toISOString() })
        const counts = { ...countOf(content), certainty: certaintyOf(content) }
        // the run before the page, as everybody who deletes the values of a run holds them
        await record.appendIn(tx, { scope: { areaId, runId, caseId, releaseDigest: release.digest }, eventKey: `file.corrected:${fileId}:${page}:${row.version}`, actor: { kind: 'person', id: by }, event: { type: 'file.corrected', v: 1, file: fileId, page, word, was, now } })
        if (!(await correctPage(tx, row, { ...counts, content: sealPage(key, { areaId, fileId, page }, content) }))) throw meanwhile
        if (!(await countAgain(tx, key, { areaId, fileId, page }, content))) throw meanwhile
        return { kind: 'done', page: await whole({ ...read, ...counts, content }) }
      }, 'pages.correct')
    } catch (error) {
      if (error === meanwhile) return null
      throw error
    }
  }
}
