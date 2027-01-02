/**
 * QAL-1: a repository has another name or address than before (it was renamed, or moved to another account, group or project). Its row keeps its id,
 * so whatever holds the id goes on. What was kept with the name does not: the link of a work item to a pull request names its repository, and after a
 * rename the merge of that pull request no longer reached its item.
 *
 * Whoever writes the name (`upsertRepositories`, `updateRepository` in github/store.ts, the messages of the other hosts in host-webhooks.ts) queues
 * `git.repositories.renamed` in the same transaction, with the name and the address from before. Who follows it takes the name that the
 * repository has when the job runs, so that two renames in a row come out right in any order (specs/github/renamed.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { keepFolders } from '../runners/repository-folders.ts'
import { IN_TX } from './read-again-queue.ts'

export const RENAMED_JOB = 'git.repositories.renamed'
/** The repositories of one job: when an account gets another name, all of its repositories do. */
const OF_A_JOB = 200

/** What a repository was called until now. */
export interface EarlierName {
  id: string
  fullName: string
  htmlUrl: string
}

/** Queues the job for repositories whose name or address became another one at `at`. Workspaces that have one keep its folder (runners/repository-folders.ts). */
export async function tellRenamed(tx: OrgTx, earlier: readonly EarlierName[], at: Date): Promise<void> {
  await keepFolders(tx, earlier)
  for (let i = 0; i < earlier.length; i += OF_A_JOB) {
    const some = earlier.slice(i, i + OF_A_JOB)
    await IN_TX.enqueue(
      {
        kind: RENAMED_JOB,
        payload: { repositories: some.map((r) => ({ id: r.id, full_name: r.fullName, html_url: r.htmlUrl })), at: at.toISOString() },
        dedupeKey: `${RENAMED_JOB}:${some[0]!.id}:${some[0]!.fullName}:${at.getTime()}`,
        maxAttempts: 8,
      },
      tx,
    )
  }
}

/** The payload of the job, or null when it is not one. */
export function renamedOf(payload: Record<string, unknown>): { earlier: EarlierName[]; at: Date } | null {
  const at = new Date(typeof payload.at === 'string' ? payload.at : NaN)
  if (!Array.isArray(payload.repositories) || Number.isNaN(at.getTime())) return null
  const earlier: EarlierName[] = []
  for (const r of payload.repositories as ({ id?: unknown; full_name?: unknown; html_url?: unknown } | null)[]) {
    if (typeof r?.id !== 'string' || typeof r.full_name !== 'string' || typeof r.html_url !== 'string') return null
    earlier.push({ id: r.id, fullName: r.full_name, htmlUrl: r.html_url })
  }
  return { earlier, at }
}
