/** What the files of a company map hold for whoever gets them (USE-9): out comes what was approved, as far as they may see it. */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { withoutQuotes } from '../../studio/ontology/view.ts'
import { openSources, type Viewer } from '../access.ts'
import { forFile } from '../papers/hide.ts'
import { withoutClosedParts } from '../parts.ts'
import { readTexts } from '../store.ts'
import { closedFor } from '../view.ts'
import type { FiledEntry } from './format.ts'

/** `digest`: of the whole entry, also of words that are not in the file. */
export interface ApprovedFile extends FiledEntry { digest: string }

/** What was approved, as this person sees it. The words of documents that they may not read are not in it. */
export async function approvedFor(tx: OrgTx, viewer: Viewer, keys: readonly CompanyMapKey[] | null = null): Promise<ApprovedFile[]> {
  const open = await openSources(tx, viewer)
  const texts = await readTexts(tx, open, { keys })
  const shown = await withoutClosedParts(tx, open, 'texts', texts)
  const entries: ApprovedFile[] = []
  for (const [index, text] of texts.entries()) {
    const content = forFile(shown[index]!.content)
    entries.push({ kind: text.kind, id: content.id, area: text.area, digest: text.digest, content: text.documents || viewer.userId === null ? withoutQuotes(content, await closedFor(tx, viewer, text, [content])) : content })
  }
  return entries
}
