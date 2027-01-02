/** What the other Git hosts say of checks and reviews, in GitHub's words (`host-checks.ts`), and what `summarizePr` makes of it. */
import { describe, expect, test } from 'bun:test'
import {
  AZURE_POLICY,
  azureChecks,
  azureLastIterationOf,
  azureNewestStatuses,
  azurePoliciesOf,
  azureReview,
  azureStatusesOf,
  bitbucketBuildsOf,
  bitbucketChecks,
  bitbucketCloudMergeChecksOf,
  bitbucketReview,
  bitbucketServerMergeChecksOf,
  bitbucketVerdictsOf,
  gitlabApprovalsOf,
  gitlabChecks,
  gitlabReview,
  NO_APPROVALS,
  isGitlabProgram,
} from '../host-checks'
import { summarizePr, type PrCheck, type PrView } from '../pr-watch'
import type { ThreadPr } from '../types'

/** The word a pull request with these checks gets. */
const checksWord = (checks: PrCheck[]) => summarizePr({ number: 1, url: 'https://git.test/pull/1', state: 'OPEN', isDraft: false, statusCheckRollup: checks } as PrView, {} as ThreadPr, '2026-12-27T00:00:00.000Z').checks

describe('GitLab', () => {
  test.each([
    ['success', 'passing'],
    ['failed', 'failing'],
    ['running', 'pending'],
    ['created', 'pending'],
    ['manual', 'pending'],
    ['a_status_of_next_year', 'pending'],
    ['skipped', 'passing'],
  ] as const)('a pipeline that is %s: %s', (status, word) => {
    expect(checksWord(gitlabChecks({ status }))).toBe(word)
  })

  test('no pipeline: no checks', () => {
    expect(gitlabChecks(null)).toEqual([])
    expect(checksWord(gitlabChecks(undefined))).toBe('none')
  })

  test('changes requested before approvals that are missing, before an approval', () => {
    const approvals = gitlabApprovalsOf({ approved: true, approvals_required: 1, approvals_left: 0, approved_by: [{ user: { username: 'mia' } }, { user: null }] })
    expect(approvals.approved_by).toEqual([{ user: { username: 'mia' } }])
    expect(gitlabReview('requested_changes', approvals)).toBe('CHANGES_REQUESTED')
    expect(gitlabReview('mergeable', approvals)).toBe('APPROVED')
    expect(gitlabReview('not_approved', { ...approvals, approvals_left: 1 })).toBe('REVIEW_REQUIRED')
    expect(gitlabReview(null, NO_APPROVALS)).toBeNull()
    expect(gitlabApprovalsOf('not json')).toEqual(NO_APPROVALS)
  })
})

describe('Azure DevOps', () => {
  const url = 'https://dev.azure.com/fabrikam/Web/_git/shop/pullrequest/12'
  const status = (id: number, state: string, iterationId?: number, name = 'tests') => ({ id, state, iterationId, context: { genre: 'ci', name } })

  test('the newest status of each name counts, and only of the last push', () => {
    const all = azureStatusesOf({ value: [status(3, 'succeeded', 2), status(1, 'failed', 2), status(9, 'failed', 1), { id: 4 }] })
    expect(all).toHaveLength(3)
    expect(azureNewestStatuses(all, azureLastIterationOf({ value: [{ id: 1 }, { id: 2 }] })).map(s => [s.context, s.state])).toEqual([['ci/tests', 'succeeded']])
  })

  test('a status that a policy asks for and nobody posted is pending; a build that failed fails', () => {
    const policies = azurePoliciesOf({
      value: [
        { status: 'queued', configuration: { type: { id: AZURE_POLICY.status }, settings: { statusGenre: 'ci', statusName: 'lint' } } },
        { status: 'rejected', context: { buildId: 77 }, configuration: { type: { id: AZURE_POLICY.build.toUpperCase() }, settings: { displayName: 'Nightly' } } },
        { status: 'rejected', configuration: { isEnabled: false, type: { id: AZURE_POLICY.build } } },
      ],
    })
    const checks = azureChecks({ statuses: [], policies, url })
    expect(checks.map(c => c.context ?? c.name)).toEqual(['ci/lint', 'Nightly'])
    expect(checks[1]!.detailsUrl).toBe('https://dev.azure.com/fabrikam/Web/_build/results?buildId=77')
    expect(checksWord(checks)).toBe('failing')
    expect(checksWord(checks.slice(0, 1))).toBe('pending')
  })

  test('a vote against asks for changes; a policy on reviewers that is not met requires a review', () => {
    const reviewers = azurePoliciesOf({ value: [{ status: 'queued', configuration: { type: { id: AZURE_POLICY.minimumReviewers } } }] })
    expect(azureReview([10, -5], [])).toBe('CHANGES_REQUESTED')
    expect(azureReview([5], reviewers)).toBe('REVIEW_REQUIRED')
    expect(azureReview([5, 0], [])).toBe('APPROVED')
    expect(azureReview([0], [])).toBeNull()
  })
})

describe('Bitbucket', () => {
  test('the builds of the newest commit; one that was stopped does not fail', () => {
    const builds = (...states: string[]) => bitbucketChecks(bitbucketBuildsOf({ values: states.map((state, i) => ({ key: `b${i}`, state })) }))
    expect(checksWord(builds('SUCCESSFUL', 'STOPPED'))).toBe('passing')
    expect(checksWord(builds('SUCCESSFUL', 'INPROGRESS'))).toBe('pending')
    expect(checksWord(builds('SUCCESSFUL', 'A_NEW_STATE'))).toBe('pending')
    expect(checksWord(builds('INPROGRESS', 'FAILED'))).toBe('failing')
    expect(checksWord(builds())).toBe('none')
  })

  test('verdicts of Cloud and of Data Center', () => {
    expect(bitbucketVerdictsOf({ participants: [{ approved: true }, { approved: false, state: 'changes_requested' }, { approved: false }] })).toEqual([true, false])
    expect(bitbucketVerdictsOf({ reviewers: [{ status: 'APPROVED' }, { status: 'UNAPPROVED' }, { status: 'NEEDS_WORK' }] })).toEqual([true, false])
    expect(bitbucketReview([true, false], false)).toBe('CHANGES_REQUESTED')
    expect(bitbucketReview([true], true)).toBe('REVIEW_REQUIRED')
    expect(bitbucketReview([true], false)).toBe('APPROVED')
    expect(bitbucketReview([], false)).toBeNull()
  })

  test('approvals that a merge check asks for', () => {
    expect(bitbucketCloudMergeChecksOf({ values: [{ type: 'git_mergeability_check', status: 'PASSED' }, { type: 'standard_merge_check', blocking: true, check: { kind: 'minimum_approvals' } }] })).toEqual({ conflicts: false, blocked: true, approvalsMissing: true })
    expect(bitbucketServerMergeChecksOf({ canMerge: false, conflicted: false, vetoes: [{ summaryMessage: 'Not enough approvals' }] })).toEqual({ conflicts: false, blocked: true, approvalsMissing: true })
    expect(bitbucketServerMergeChecksOf({ canMerge: true, conflicted: false, outcome: 'CLEAN' })).toEqual({ conflicts: false, blocked: false, approvalsMissing: false })
  })
})

describe('accounts of programs at GitLab', () => {
  test('by what GitLab says of the account that asks, and by the user name, which is all there is beside a note', () => {
    for (const username of ['project_42_bot_5f0c', 'project_42_bot', 'group_7_bot_4ffca233d8298ea1', 'service_account_33', 'service_account_group_345_6018816a', 'service_account_project_345_6018816a']) expect([username, isGitlabProgram({ username })]).toEqual([username, true])
    for (const username of ['ana', 'project_42', 'project_x_bot_1', 'my_project_42_bot_1', 'project_42_bottle', 'service_accountant', 'bot', '']) expect([username, isGitlabProgram({ username })]).toEqual([username, false])
    expect(isGitlabProgram({ username: 'our-helper', bot: true })).toBe(true)
    expect([isGitlabProgram({ username: 'ana', bot: false }), isGitlabProgram(null), isGitlabProgram(undefined), isGitlabProgram('project_42_bot_1')]).toEqual([false, false, false, false])
  })
})
