/**
 * OLD-2: a push to the default branch has the code of every sorting of that repository read again (read.ts): only the files
 * that changed, and only the pieces in them that say something else wait for the agents again. The pushes are those of
 * PLT-05's Git event bus, of every host (`modules/git/push.ts`). One push makes one job for each project, however often the
 * host sends it.
 */
import type { Db } from '@nexgile/db'
import { repositoryOf } from '../../code-index/store.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import { queueRead } from './read.ts'
import { sortedConnections } from './store.ts'

export const CODE_SORT_PUSH_SUBSCRIBER = 'specs.code_sorts.pushes'

export interface CodeSortPushOptions {
  bus: GitEventBus
  db: Db
  /** The kill switch for an organisation: a push while it is off is read when somebody starts the sorting again. */
  enabled: (orgId: string) => boolean
}

/** Queues the reading for each project that sorts the repository; answers how many. Idempotent. */
export async function readsForPush({ db, enabled }: Omit<CodeSortPushOptions, 'bus'>, e: GitEvent): Promise<number> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (!push || push.branch === null || !repositoryId || !enabled(e.orgId)) return 0
  return db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, repositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return 0
      const sorted = await sortedConnections(tx, repositoryId)
      for (const { id } of sorted) await queueRead(tx, id, `push:${pushKey(commit, e.deliveryId)}`)
      return sorted.length
    },
    { name: 'specs.code_sorts.pushes' },
  )
}

export const registerCodeSortPushes = (o: CodeSortPushOptions): (() => void) =>
  o.bus.subscribe(CODE_SORT_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await readsForPush(o, e)
  })
