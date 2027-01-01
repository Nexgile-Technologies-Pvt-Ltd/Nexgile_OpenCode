/** A push to the default branch makes the index of the platform old (WIS-1). It is only noted here; `code_index.hosted_pass` builds, at most every two minutes for a repository. */
import { repositoryOf } from '../store.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import type { HostedCodeEnv } from './env.ts'
import { notePush } from './store.ts'

export const HOSTED_PUSH_SUBSCRIBER = 'code_index.hosted_pushes'

export const followHostedPushes = (env: Pick<HostedCodeEnv, 'db' | 'now' | 'flagOn'>, bus: GitEventBus): (() => void) =>
  bus.subscribe(HOSTED_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, (event) => hostedPush(env, event).then(() => {}))

/** False: nothing has to be built for it. */
export async function hostedPush(env: Pick<HostedCodeEnv, 'db' | 'now' | 'flagOn'>, event: GitEvent): Promise<boolean> {
  const push = pushOf(event)
  const { orgId, repositoryId } = event
  if (!push || push.branch === null || !repositoryId || !env.flagOn(orgId)) return false
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const repository = await repositoryOf(tx, repositoryId)
      const commit = repository ? defaultBranchCommit(push, repository.defaultBranch) : null
      return commit !== null && notePush(tx, repositoryId, commit, new Date(env.now()))
    },
    { name: 'hosted_code.pushed' },
  )
}
