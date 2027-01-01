/** CMP-6: the terms of Specs in the list "Who uses it" of an entry (CMP-7). */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { endUse, reportUse } from '../versions/uses.ts'
import type { From } from './store.ts'

/** A term that an entry belongs to is in the list "Who uses it" of that one (CMP-7), and whoever looks after the term hears when the entry changes. */
export async function termsUse(tx: OrgTx, terms: ReadonlyArray<{ from: From; id: string; entry: CompanyMapKey | null }>, at: Date): Promise<void> {
  const ofTerms = terms.filter(({ from }) => from === 'term')
  for (const { id, entry } of ofTerms) if (entry) await reportUse(tx, { part: 'term', id, entries: [{ kind: entry.kind, id: entry.id }], version: null, at })
  const over = ofTerms.filter(({ entry }) => entry === null).map(({ id }) => id)
  if (over.length > 0) await endUse(tx, 'term', ...over)
}
