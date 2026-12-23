/** RUL-9: what a run reads of an old file: its text, or of a near-copy what the original does not say. */
import type { OrgTx } from '@nexgile/db'
import type { QuotePassage } from '@nexgile/spec-model'
import { ownParagraphs } from '@nexgile/spec-model/old-specs'
import { knowledgeFilePassages, knowledgeFileText } from '../../knowledge/text.ts'
import type { SortedFile } from './sort.ts'

/** The passages of files, each read once. */
export class Passages {
  private readonly read = new Map<string, Promise<{ version: number; passages: QuotePassage[] } | null>>()
  constructor(private readonly tx: OrgTx) {}
  of(fileId: string) {
    let found = this.read.get(fileId)
    if (!found) this.read.set(fileId, (found = knowledgeFilePassages(this.tx, fileId)))
    return found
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
