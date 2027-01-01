/** The text of a file of Knowledge as the company map reads it: the one that is searched, with the page on which each sentence stands. */
import type { OrgTx } from '@nexgile/db'
import { type ChunkOnPages, pageOfWords, signsOf } from '../../knowledge/chunk-pages.ts'
import { unbreakTags } from '../../knowledge/chunker.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'

export interface PaperText {
  fileId: string
  /** The version of the file that this is the text of. */
  version: number
  text: string
  /** "page 12", or null for a file without pages. */
  pageOf(sentence: string): string | null
}

/** Null: there is no such file for the person of the transaction, or for its model, or nobody has read a text out of it. */
export async function paperText(tx: OrgTx, fileId: string): Promise<PaperText | 'no_text' | null> {
  const file = await knowledgeFileText(tx, fileId)
  if (!file) return null
  if (file.markdown.trim() === '') return 'no_text'
  const rows = await tx.named('company_map.paper_pages')<{ text: string; page: number | null; pageStarts: number[] | null }>`
    select text, page, page_starts as "pageStarts" from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} order by ordinal`
  let chunks: ChunkOnPages[] | null = null
  return {
    fileId, version: file.version, text: file.markdown,
    pageOf(sentence) {
      if (rows.length === 0 || rows.some(({ page }) => page === null)) return null
      chunks ??= rows.map(({ text, page, pageStarts }) => ({ signs: signsOf(unbreakTags(text)), page: page!, pageStarts }))
      const page = pageOfWords(chunks, sentence)
      return page === null ? null : `page ${page}`
    },
  }
}
