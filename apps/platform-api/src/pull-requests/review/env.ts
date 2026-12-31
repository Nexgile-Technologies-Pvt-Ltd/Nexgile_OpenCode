/** What the reviews of people need of the running service besides what the page needs (PRQ-5, docs/cloud/review-pull-requests.md). */
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { PersonGit } from '../../modules/git/person/service.ts'
import { pullRequestsEnv, type PullRequestsEnv } from '../env.ts'
import { talkHosts, type TalkHosts } from '../talk/index.ts'

export interface PeopleReviewsEnv extends PullRequestsEnv {
  /** The accounts of people at the Git hosts. */
  people: PersonGit
  hosts: TalkHosts
  audit: AuditSink
  publicUrl: string
  /** Whether somebody may start an agent from here now. */
  mayStart: (orgId: string, userId: string) => boolean
}

export const peopleReviewsEnv = (deps: AppDeps): PeopleReviewsEnv => ({
  ...pullRequestsEnv(deps), people: deps.personGit, hosts: talkHosts(deps), audit: deps.auditSink, publicUrl: deps.config.publicUrl,
  mayStart: (orgId, userId) => deps.flags.isEnabled('cloud.start_outside', { orgId, userId }),
})
