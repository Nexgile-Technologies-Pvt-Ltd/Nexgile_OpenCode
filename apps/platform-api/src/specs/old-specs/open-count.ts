/** SHL-5: how many differences between the code and old documents wait in a project, for its results. */
import type { OrgTx } from '@nexgile/db'
import { differencesOf } from './differences.ts'
import { listPlans } from './store.ts'

/**
 * Those that nobody decided and nobody was asked about, each once: a second comparison with the same files finds them again.
 * `inTime` is asked before each comparison is read, and throws when there is no time left.
 */
export async function openDifferences(tx: OrgTx, projectId: string, at: Date, inTime: () => void): Promise<number> {
  const open = new Set<string>()
  for (const plan of await listPlans(tx, projectId)) {
    inTime()
    const { all } = await differencesOf(tx, plan, at)
    for (const d of all) if (d.state === 'open') open.add(JSON.stringify([d.kind, d.oldKeys.toSorted(), d.nowSide, d.nowKeys.toSorted()]))
  }
  return open.size
}
