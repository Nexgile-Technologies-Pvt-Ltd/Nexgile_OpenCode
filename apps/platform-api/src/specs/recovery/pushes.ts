/**
 * WLK-2: a run says how many files of each area changed since it read them. That is counted when the run ends (jobs.ts), and once more
 * after a push to the default branch of a repository that its project has: of the newest run that ended there and wrote something. So
 * whoever comes back a day later reads what is true then. The pushes are those of PLT-05's Git event bus, of every host
 * (`modules/git/push.ts`). One push makes one job for each project, however often the host sends it.
 */
import { createJobQueue, type Db } from '@nexgile/db'
import { repositoryOf } from '../../code-index/store.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import { RECOVERY_COMPARE_ATTEMPTS, RECOVERY_COMPARE_JOB } from './service.ts'
import { lastEndedRuns } from './store.ts'

export const RECOVERY_PUSH_SUBSCRIBER = 'specs.recovery.pushes'

export interface RecoveryPushOptions {
  bus: GitEventBus
  db: Db
  enabled: (orgId: string) => boolean
}

/** Queues the count for each project that has the repository; answers of which runs. Idempotent. */
export async function comparesForPush({ db, enabled }: Omit<RecoveryPushOptions, 'bus'>, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (!push || push.branch === null || !repositoryId || !enabled(e.orgId)) return []
  return db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, repositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return []
      const runs = await lastEndedRuns(tx, repositoryId)
      for (const runId of runs) await createJobQueue(db).enqueue({ kind: RECOVERY_COMPARE_JOB, payload: { runId }, dedupeKey: `specs-recovery-compare:${runId}:${pushKey(commit, e.deliveryId)}`, maxAttempts: RECOVERY_COMPARE_ATTEMPTS }, tx)
      return runs
    },
    { name: 'specs.recovery.pushes' },
  )
}

export const registerRecoveryPushes = (o: RecoveryPushOptions): (() => void) =>
  o.bus.subscribe(RECOVERY_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await comparesForPush(o, e)
  })
