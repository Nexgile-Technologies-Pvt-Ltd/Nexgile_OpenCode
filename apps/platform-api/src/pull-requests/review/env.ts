/** What the reviews of people need of the running service besides what the page needs (PRQ-5, docs/cloud/review-pull-requests.md). */
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { PersonGit } from '../../modules/git/person/service.ts'
import { ApiError } from '../../http/errors.ts'
import { reviewEnv } from '../../review/env.ts'
import { HostTrouble } from '../../review/host.ts'
import { hostOf } from '../../review/hosts.ts'
import { wikiModels, type WikiModels } from '../../wiki/model.ts'
import { pullRequestsEnv, type PullRequestsEnv } from '../env.ts'
import type { RepositoryRow } from '../store.ts'
import { talkHosts, type TalkHosts } from '../talk/index.ts'

export interface PeopleReviewsEnv extends PullRequestsEnv {
  /** The accounts of people at the Git hosts. */
  people: PersonGit
  hosts: TalkHosts
  audit: AuditSink
  publicUrl: string
  /** Whether somebody may start an agent from here now. */
  mayStart: (orgId: string, userId: string) => boolean
  /** Whether the branch of an open pull request is in another repository, where nothing of ours is changed; null: it is not open. */
  branchOf: (orgId: string, repository: RepositoryRow, number: number) => Promise<{ isInFork: boolean } | null>
  /** The organisation's own model, for questions. */
  answers: WikiModels
}

export const peopleReviewsEnv = (deps: AppDeps): PeopleReviewsEnv => ({
  ...pullRequestsEnv(deps), people: deps.personGit, hosts: talkHosts(deps), audit: deps.auditSink, publicUrl: deps.config.publicUrl,
  mayStart: (orgId, userId) => deps.flags.isEnabled('cloud.start_outside', { orgId, userId }),
  branchOf: branchReader(deps),
  answers: wikiModels(deps, { work: 'review', source: 'pull_request_question', fakeModel: 'nexgile-fake-answerer' }),
})

function branchReader(deps: AppDeps): PeopleReviewsEnv['branchOf'] {
  const env = reviewEnv(deps)
  return async (orgId, { id, fullName, provider, installationId, htmlUrl }, number) => {
    const host = hostOf(env, orgId, { id, fullName, provider, installationId, htmlUrl, missingFor: null, missingRight: null })
    try {
      const pr = (await host?.readPullRequest(number)) ?? null
      return pr?.state === 'open' ? { isInFork: pr.fork } : null
    } catch (err) {
      if (!(err instanceof HostTrouble)) throw err
      throw new ApiError('unavailable', 'The Git host does not answer now. Try it again in a minute.', { details: { reason: 'host_unavailable', retryAfterSeconds: 30 } })
    }
  }
}
