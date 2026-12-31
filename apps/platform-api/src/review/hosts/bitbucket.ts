/** What the review of Bitbucket Cloud and that of Bitbucket Data Center have in common (PRQ-3). */
import type { BitbucketBuildState, BitbucketHostClient } from '../../specs/repo-sync/bitbucket-host-client.ts'
import { HostRequestError } from '../../specs/repo-sync/host-error-types.ts'
import { REVIEW_CHECK_NAME, type CheckState } from '../host.ts'

export const FILES_MAX = 3_000
/** Bitbucket keeps one build status of this key for each commit. */
export const BITBUCKET_REVIEW_KEY = 'nexgile-review'
/** What a comment says that a push overtook and that cannot be taken away. */
export const OVERTAKEN = '_The branch moved while this was written. The review of the newer commit says what is left of it._'

/** The pull request has a newer commit than the one that was read: the review looks again, and ends. */
export const headMoved = (): HostRequestError => new HostRequestError('bitbucket', 'pull_requests.get', 200, 'The pull request has another commit now.', true)

const STATES: Readonly<Record<NonNullable<CheckState['conclusion']>, BitbucketBuildState>> = {
  success: 'SUCCESSFUL', failure: 'FAILED', cancelled: 'STOPPED',
  // it knows no build that is neither: its words say what it is
  neutral: 'SUCCESSFUL', skipped: 'SUCCESSFUL',
}

/** The check is a build status of the commit, shown with the pull request of its branch. */
export async function bitbucketBuild(client: BitbucketHostClient, { number, headSha }: { number: number; headSha: string }, state: CheckState, url: string): Promise<void> {
  const pr = await client.pullRequest(number)
  await client.setBuildStatus(headSha, {
    key: BITBUCKET_REVIEW_KEY,
    state: state.status !== 'completed' ? 'INPROGRESS' : STATES[state.conclusion ?? 'neutral'],
    name: REVIEW_CHECK_NAME,
    description: state.line ?? state.title ?? '',
    url,
    branch: !pr || pr.fork ? null : pr.sourceBranch,
  })
}
