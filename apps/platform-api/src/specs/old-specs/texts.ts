/** RUL-9: what a run reads of an old file: its text, or of a near-copy what the original does not say. */
import type { OrgTx } from '@nexgile/db'
import type { QuotePassage } from '@nexgile/spec-model'
import { ownParagraphs } from '@nexgile/spec-model/old-specs'
import { pageOfWords, signsOf, type ChunkOnPages } from '../../knowledge/chunk-pages.ts'
import { unbreakTags } from '../../knowledge/chunker.ts'
import { knowledgeFilePassages, knowledgeFileText } from '../../knowledge/text.ts'
import type { SortedFile } from './sort.ts'

type PagePart = ChunkOnPages & { headingPath: string[] }

/** The passages of files, each read once. */
export class Passages {
  private readonly read = new Map<string, Promise<{ version: number; passages: QuotePassage[] } | null>>()
  private readonly parts = new Map<string, Promise<PagePart[]>>()
  constructor(private readonly tx: OrgTx) {}
  of(fileId: string) {
    let found = this.read.get(fileId)
    if (!found) this.read.set(fileId, (found = knowledgeFilePassages(this.tx, fileId)))
    return found
  }

  /** The page that the words begin on; null for a file without pages, and where it is not known. */
  async pageOf(fileId: string, place: { exact: string; headingPath: readonly string[] }): Promise<number | null> {
    let parts = this.parts.get(fileId)
    if (!parts) {
      parts = this.tx.named('specs.old_specs.pages')<Omit<PagePart, 'signs'> & { text: string }>`
        select heading_path as "headingPath", text, page, page_starts as "pageStarts" from knowledge_chunks where org_id = ${this.tx.orgId} and file_id = ${fileId} and page is not null order by ordinal`.then((rows) => rows.map(({ text, ...r }) => ({ ...r, signs: signsOf(unbreakTags(text)) })))
      this.parts.set(fileId, parts)
    }
    return pageOfWords(await parts, place.exact, ({ headingPath }) => headingPath.length === place.headingPath.length && headingPath.every((h, k) => h === place.headingPath[k]))
  }
}

/** The text of a file that the agent compares, with its version; null while there is none that the transaction's reader may read. */
export async function textToCompare(tx: OrgTx, passages: Passages, file: Pick<SortedFile, 'fileId' | 'copyOf'>): Promise<{ version: number; text: string } | null> {
  const original = file.copyOf === null ? null : await passages.of(file.copyOf)
  if (original) {
    const copy = await passages.of(file.fileId)
    return copy && { version: copy.version, text: ownParagraphs(copy.passages, original.passages) }
  }
  const whole = await knowledgeFileText(tx, file.fileId)
  return whole && whole.markdown.trim() ? { version: whole.version, text: whole.markdown } : null
}
