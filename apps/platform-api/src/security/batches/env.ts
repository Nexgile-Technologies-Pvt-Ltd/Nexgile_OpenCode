/** What the groups work with in the running service (SCN-3). */
import { createJobQueue } from '@nexgile/db'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { START_OUTSIDE_FLAG } from '../../cowork/threads/service.ts'
import type { AppDeps } from '../../http/deps.ts'
import { openRepositories } from '../findings/access.ts'
import { findingsEnv } from '../findings/index.ts'
import type { BatchesEnv } from './run.ts'

/** Threads that begin from outside, for this person. */
export const startsOutside = (deps: Pick<AppDeps, 'flags'>, orgId: string, userId: string): boolean =>
  ([START_OUTSIDE_FLAG, 'cloud.tasks.start'] as const).every((flag) => deps.flags.isEnabled(flag, { orgId, userId }))

export function batchesEnv(deps: AppDeps): BatchesEnv {
  return {
    app: deps, queue: createJobQueue(deps.db), logger: deps.logger, now: deps.now, findings: findingsEnv(deps),
    openFor: (orgId, userId) => openRepositories(deps, { orgId, userId }),
    async mayRepair(orgId, userId) {
      if (!startsOutside(deps, orgId, userId)) return false
      const who = await deps.db.withOrg(orgId, (tx) => standingIn(tx, userId), { name: 'security.batch_member' })
      return who !== null && memberAllows(who, 'security.write')
    },
  }
}
