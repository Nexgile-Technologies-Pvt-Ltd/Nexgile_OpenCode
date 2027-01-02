/** Whom somebody means who has typed a name, or has copied it from a page. */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { type AreaTx, partOf } from './internal.ts'

/** What only the name of one of two people with the same name has on a page: "Ada Lindt (ada@example.com, 2027-01-02)". */
const WITH_ADDRESS = /[(),]/

/**
 * Of the people `p`. To see who shares a name takes a look at all of them, so it is done only for what can come from such a name. `byAddress: false`: the list
 * shows no address but that in such a name, and nobody would know why somebody else is in it.
 */
export function isCalled(tx: AreaTx, search: string, { byAddress = true } = {}): SqlFragment {
  const part = partOf(tx)
  const pattern = lookedForIn(search)
  return part`(p.name ~ ${pattern} ${byAddress ? part`or p.email ~ ${pattern}` : part`or (p.email ~ ${pattern} and shown_name(p) ~ ${pattern})`} ${WITH_ADDRESS.test(search) ? part`or shown_name(p) ~ ${pattern}` : part``})`
}
