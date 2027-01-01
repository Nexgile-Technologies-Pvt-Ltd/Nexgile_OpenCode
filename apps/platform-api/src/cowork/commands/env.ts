/** What the commands in comments need from the process (DOR-9). */
import type { AppDeps } from '../../http/deps.ts'
import { driftEnv } from '../../drift/env.ts'
import { talkHosts } from '../../pull-requests/talk/index.ts'
import { reviewEnv } from '../../review/env.ts'
import { START_OUTSIDE_FLAG } from '../threads/service.ts'
import type { CommandsEnv } from './job.ts'
import { rightsEnv } from './rights.ts'

export const COMMANDS_FLAG = 'cloud.comment_commands' as const

/** Both switches: a command starts a thread from outside, as every other door does. */
export const commandsOn = (deps: Pick<AppDeps, 'flags'>, orgId: string): boolean => deps.flags.isEnabled(COMMANDS_FLAG, { orgId }) && deps.flags.isEnabled(START_OUTSIDE_FLAG, { orgId })

export function commandsEnv(deps: AppDeps): CommandsEnv {
  const review = reviewEnv(deps)
  const drift = driftEnv(deps)
  const talks = talkHosts(deps)
  return {
    db: deps.db, logger: deps.logger, audit: deps.auditSink, now: deps.now,
    enabled: (orgId) => commandsOn(deps, orgId),
    driftEnabled: (orgId) => drift.enabled(orgId),
    review, rights: rightsEnv(deps, review),
    commitsAs: async (orgId) => (await deps.db.withOrg(orgId, (tx) => deps.personGit.choiceOf(tx), { name: 'comment_commands.commits_as' })).identity,
    talk: (orgId, place) => talks.talk(orgId, place),
    publicUrl: review.publicUrl,
  }
}
