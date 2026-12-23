/**
 * RPO-11: the submodules of the checkouts of a workspace, as its runner last reported them (`index_status`), for the
 * instructions of the agent that works there: an unread submodule is an empty folder in the checkout.
 */
import type { OrgTx } from '@nexgile/db'
import type { Submodule } from '@nexgile/shared/codebase-index/git-pointers'
import { submodulesText } from '@nexgile/shared/codebase-index/submodule-text'
import { indexRows } from './store.ts'

export interface CheckoutSubmodules {
  /** `owner/name` of the repository that has them. */
  repository: string
  submodules: Submodule[]
}

/** The repositories of `workspaceId` that have submodules, of `repositoryIds` only; none before the runner's first report. */
export async function checkoutSubmodules(tx: OrgTx, workspaceId: string | null, repositoryIds: readonly string[]): Promise<CheckoutSubmodules[]> {
  if (!workspaceId || repositoryIds.length === 0) return []
  const rows = await indexRows(tx, workspaceId)
  return rows.flatMap((r) => (repositoryIds.includes(r.repositoryId) && !r.removed && r.status && r.status.submodules.length > 0 ? [{ repository: r.fullName, submodules: r.status.submodules }] : []))
}

/** A name from a repository in a prompt: on one line, without the marks that would end its quotes. */
const quoted = (text: string): string => `"${text.replace(/["\u0000-\u001f\u007f\u2028\u2029]/g, ' ')}"`

/** The last lines of a job's prompt when its checkouts have submodules. */
export function submodulesNote(checkouts: readonly CheckoutSubmodules[]): string {
  return checkouts.map((c) => `\n\nSubmodules of ${c.repository}: ${submodulesText(c.submodules, quoted)}`).join('')
}
