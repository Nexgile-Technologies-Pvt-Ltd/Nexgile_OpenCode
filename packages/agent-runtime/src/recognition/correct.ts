/**
 * A person looks at a word that was recognised, and says what stands there (FIL-2). The word is sure from then on, agents read it as the person wrote
 * it, and what was read before stays with it. The record says who has done it. The documents of a knowledge base that are made of it are made again.
 *
 * - Repeat: the same answer for the same word a second time changes nothing.
 * - Two people at the same moment: for one word, the second one is told. Two words of a page do not get into each other's way.
 */
import { correctPage, getPagePieces, getReadPage, type Store } from '../store/index.ts'
import { heldFor, type ToldParts } from './by-person.ts'
import { openPage, sealPage } from './kept.ts'
import type { Owner } from './owner.ts'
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
  constructor(private readonly options: ToldParts & { store: Store }) {}

  async correct(owner: Owner, correction: Correction): Promise<Corrected> {
    for (;;) {
      const done = await this.tryOnce(owner, correction)
      if (done !== null) return done
    }
  }

  /** Null: another word of the page was corrected at the same moment. */
  private async tryOnce(owner: Owner, { fileId, page, word, was, since, now, by }: Correction): Promise<Corrected | null> {
    const { store, clock } = this.options
    const { areaId, reading } = owner
    const meanwhile = new Error('The page has changed')
    try {
      return await store.inArea(areaId, async (tx): Promise<Corrected> => {
        const held = await heldFor(tx, this.options, owner, by)
        if (!held?.key) return { kind: 'unknown' }
        const { key } = held
        const row = await getReadPage(tx, fileId, page)
        const read = row && row.runId === held.runId ? openPage(areaId, row, key) : null
        const there = read?.content && wordsOf(read.content)[word - 1]
        if (!row || !read || !there) return { kind: 'unknown' }
        // with everything else that stands on the page, as everybody gets it
        const whole = async (first: PageOfFile): Promise<PageOfFile> => withPieces(first, { areaId, fileId, key, row: await getPagePieces(tx, fileId, page), reading, plan: null, now: clock.now() })
        const isAsSeen = there.text === was && (there.corrected?.at ?? null) === since
        // they have said it already, or somebody else says the same
        if (!isAsSeen && there.corrected && there.text === now) return { kind: 'done', page: await whole(read) }
        if (!isAsSeen) return { kind: 'changed', page: await whole(read), is: there.text, by: there.corrected?.by ?? null }
        const at = clock.now()
        const content = withWord(read.content!, word, { text: now, by, at: at.toISOString() })
        const counts = { ...countOf(content), certainty: certaintyOf(content) }
        await held.before(`file.corrected:${fileId}:${page}:${row.version}`, { type: 'file.corrected', v: 1, file: fileId, page, word, was, now })
        if (!(await correctPage(tx, row, { ...counts, content: sealPage(key, { areaId, fileId, page }, content) }))) throw meanwhile
        if (!(await countAgain(tx, key, { areaId, fileId, page }, content))) throw meanwhile
        await held.after('base.page_corrected', { page, word })
        return { kind: 'done', page: await whole({ ...read, ...counts, content, corrections: row.version }) }
      }, 'pages.correct')
    } catch (error) {
      if (error === meanwhile) return null
      throw error
    }
  }
}
