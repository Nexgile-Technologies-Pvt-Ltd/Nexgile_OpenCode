/**
 * Who of the people for whom something is done in a workspace does not work there any more (docs/cloud/roles.md#what-the-agent-may-do-for-somebody).
 *
 * An agent works for somebody long after they wrote to it, and "Merge when ready" merges days after they turned it on. Where an organisation has roles of its own
 * the runner gets the whole list of who may work there (`peopleForRunner`). Everywhere else it names whom it works for, and this says who of them left: the
 * organisation, or the workspace, and whoever may only look on there now. Somebody with whom a chat of it is shared to write (SHW-4) works there too.
 */
import type { OrgTx } from '@nexgile/db'
import { writesIn } from '../../cowork/shares/store.ts'
import { thoseWithout } from './access.ts'

export async function whoLeft(tx: OrgTx, workspaceId: string, doneFor: readonly string[], at: Date): Promise<string[]> {
  const left: string[] = []
  const without = await thoseWithout(tx, [...new Set(doneFor)].map((userId) => ({ workspaceId, userId })), 'cowork.threads.start')
  for (const { userId } of without) if (!(await writesIn(tx, workspaceId, userId, at))) left.push(userId)
  return left
}
