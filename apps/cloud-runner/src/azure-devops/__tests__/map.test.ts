/**
 * RPO-3.3 (#972): a pull request of Azure DevOps in the shapes that the thread's card, its watcher and the chat's chip read:
 * checks from statuses, builds and statuses that a policy waits for; the review from votes and policies; whether it can be
 * merged and how; whose comments count as a member's; the card's record.
 */
import { describe, expect, test } from 'bun:test'
import { checkFailed } from '@nexgile/shared/threads/pr-watch'
import type { AzureComment, AzurePolicy, AzurePr, AzureStatus } from '../client.ts'
import { checksOf, inlineCommentsOf, mergeStateOf, methodOf, POLICY, prViewOf, reviewDecisionOf, strategiesOf, strategyOf, watchedOf, type AzurePrFacts } from '../map.ts'
import { threadPrOf } from '../../host-pull-requests.ts'

const HEAD = 'a'.repeat(40)
const URL_ = 'https://dev.azure.com/contoso/Order%20shop/_git/web/pullrequest/12'
const person = (id: string, over: Partial<AzurePr['votes'][number]['person']> = {}) => ({ id, login: `${id}@contoso.test`, program: false, ...over })
const pr = (over: Partial<AzurePr> = {}): AzurePr => ({ number: 12, title: 'Limits', description: '', status: 'active', draft: false, sourceBranch: 'nexgile/limits', targetBranch: 'main', headSha: HEAD, baseSha: null, mergeStatus: 'succeeded', mergeFailure: null, votes: [], autoComplete: false, ...over })
const status = (context: string, state: string, over: Partial<AzureStatus> = {}): AzureStatus => ({ id: 1, context, state, targetUrl: null, iteration: null, ...over })
const policy = (type: string, state: string, over: Partial<AzurePolicy> = {}): AzurePolicy => ({ type, status: state, blocking: true, settings: {}, buildId: null, ...over })
const comment = (over: Partial<AzureComment> = {}): AzureComment => ({ id: '5:1', threadId: 5, commentId: 1, author: person('p-1'), body: 'Why 500?', status: 'active', path: null, line: null, ...over })
const facts = (over: Partial<AzurePrFacts> = {}): AzurePrFacts => ({ pr: pr(), url: URL_, statuses: [], policies: [], comments: [], visibility: 'private', viewer: { id: 'me', login: 'nexgile-app' }, ...over })

describe('checks', () => {
  test('none without a status or a policy; each state of a status', () => {
    expect(checksOf(facts())).toEqual([])
    const states = ['succeeded', 'failed', 'error', 'pending', 'notSet', 'notApplicable', 'somethingNew']
    const checks = checksOf(facts({ statuses: states.map(s => status(`ci/${s}`, s, { targetUrl: 'https://ci.example.test/1' })) }))
    expect(checks.map(c => (c.__typename === 'CheckRun' ? c.conclusion : c.state))).toEqual(['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'PENDING', 'SKIPPED', 'PENDING'])
    expect(checks.map(c => checkFailed(c))).toEqual([false, true, true, false, false, false, false])
  })

  test("a build that a policy asks for, with its page; a policy that doesn't apply is none", () => {
    const states = { approved: 'SUCCESS', rejected: 'FAILURE', broken: 'FAILURE', running: null, queued: null }
    for (const [state, conclusion] of Object.entries(states)) {
      expect(checksOf(facts({ policies: [policy(POLICY.build, state, { settings: { displayName: 'PR build' }, buildId: 44 })] }))).toEqual([expect.objectContaining({ name: 'PR build', workflowName: 'Azure Pipelines', conclusion, detailsUrl: 'https://dev.azure.com/contoso/Order%20shop/_build/results?buildId=44' })])
    }
    expect(checksOf(facts({ policies: [policy(POLICY.build, 'queued')] }))).toMatchObject([{ name: 'Build', detailsUrl: null, status: 'QUEUED' }])
    expect(checksOf(facts({ policies: [policy(POLICY.build, 'notApplicable'), policy(POLICY.minimumReviewers, 'running')] }))).toEqual([])
  })

  test('a status that a policy waits for is pending until somebody posts it, in any case of its name', () => {
    const asked = policy(POLICY.status, 'queued', { settings: { statusName: 'drift check', statusGenre: 'Nexgile' } })
    expect(checksOf(facts({ policies: [asked] }))).toEqual([{ __typename: 'StatusContext', context: 'Nexgile/drift check', state: 'PENDING', targetUrl: null }])
    expect(checksOf(facts({ policies: [asked], statuses: [status('nexgile/Drift check', 'succeeded')] }))).toHaveLength(1)
    expect(checksOf(facts({ policies: [{ ...asked, status: 'approved' }] }))).toEqual([])
    expect(checksOf(facts({ policies: [policy(POLICY.status, 'queued')] }))).toEqual([])
  })
})

describe('review and merge', () => {
  test('a vote against comes before a policy on reviewers, and that before a vote for', () => {
    const vote = (v: number) => ({ person: person(`v${v}`), vote: v })
    const needed = policy(POLICY.minimumReviewers, 'running')
    expect(reviewDecisionOf(pr(), [])).toBeNull()
    expect(reviewDecisionOf(pr({ votes: [vote(0)] }), [])).toBeNull()
    for (const v of [10, 5]) expect(reviewDecisionOf(pr({ votes: [vote(v)] }), [])).toBe('APPROVED')
    for (const v of [-5, -10]) expect(reviewDecisionOf(pr({ votes: [vote(10), vote(v)] }), [needed])).toBe('CHANGES_REQUESTED')
    for (const type of [POLICY.minimumReviewers, POLICY.requiredReviewers]) expect(reviewDecisionOf(pr({ votes: [vote(10)] }), [policy(type, 'queued')])).toBe('REVIEW_REQUIRED')
    expect(reviewDecisionOf(pr({ votes: [vote(10)] }), [{ ...needed, blocking: false }])).toBe('APPROVED')
  })

  test('whether it can be merged', () => {
    const state = (over: Partial<AzurePr>, policies: AzurePolicy[] = []) => mergeStateOf(pr(over), policies).mergeStateStatus
    expect(state({})).toBe('CLEAN')
    expect(state({ mergeStatus: 'conflicts', draft: true })).toBe('DIRTY')
    expect(state({ draft: true })).toBe('DRAFT')
    expect(state({ mergeStatus: 'queued' })).toBe('UNKNOWN')
    expect(state({ mergeStatus: 'notSet' })).toBe('UNKNOWN')
    for (const mergeStatus of ['rejectedByPolicy', 'failure']) expect(state({ mergeStatus })).toBe('BLOCKED')
    for (const s of ['queued', 'running', 'rejected', 'broken']) expect(state({}, [policy('any', s)])).toBe('BLOCKED')
    for (const s of ['approved', 'notApplicable']) expect(state({}, [policy('any', s)])).toBe('CLEAN')
    expect(state({}, [policy('any', 'rejected', { blocking: false })])).toBe('CLEAN')
    // how it may be merged is no condition of whether
    expect(state({}, [policy(POLICY.mergeStrategy, 'queued', { settings: { allowSquash: true } })])).toBe('CLEAN')
    // only what is sure is offered as mergeable
    expect(mergeStateOf(pr(), []).mergeable).toBe('MERGEABLE')
    expect(mergeStateOf(pr(), [policy('any', 'queued')]).mergeable).toBe('UNKNOWN')
  })

  test('how the target branch lets it be merged: every way without a policy, what all policies allow with them', () => {
    const limit = (settings: Record<string, unknown>, over: Partial<AzurePolicy> = {}) => policy(POLICY.mergeStrategy, 'approved', { settings, ...over })
    expect(strategiesOf([])).toEqual(['noFastForward', 'squash', 'rebase', 'rebaseMerge'])
    expect(strategiesOf([limit({ allowSquash: true, allowRebase: true }), limit({ allowSquash: true })])).toEqual(['squash'])
    expect(strategiesOf([limit({ useSquashMerge: true })])).toEqual(['squash'])
    expect(strategiesOf([limit({ useSquashMerge: false })])).toHaveLength(4)
    expect(strategiesOf([limit({ allowSquash: true }, { blocking: false }), limit({ allowSquash: true }, { status: 'notApplicable' })])).toHaveLength(4)

    expect(methodOf(strategiesOf([]))).toBe('merge')
    expect(methodOf(['squash', 'rebase'])).toBe('squash')
    expect(methodOf(['rebaseMerge'])).toBe('rebase')
    expect(methodOf([])).toBe('merge')
    expect([strategyOf('merge', []), strategyOf('squash', []), strategyOf('rebase', ['rebase', 'rebaseMerge']), strategyOf('rebase', ['rebaseMerge']), strategyOf('rebase', [])]).toEqual(['noFastForward', 'squash', 'rebase', 'rebaseMerge', 'rebase'])
  })
})

describe('comments', () => {
  test('open threads and comments without a state; with a file they are inline comments; the connection is named as the viewer', () => {
    const f = facts({
      comments: [
        comment(),
        comment({ id: '6:1', threadId: 6, status: null, author: person('svc', { login: 'Build Service', program: true }) }),
        comment({ id: '7:3', threadId: 7, commentId: 3, path: 'src/limits.ts', line: 8, author: person('me', { login: 'whatever' }) }),
        ...['fixed', 'wontFix', 'closed', 'byDesign'].map(s => comment({ status: s })),
        comment({ body: '  ' }),
      ],
    })
    expect(prViewOf(f).comments).toEqual([
      { id: 'thread:5:1', author: { login: 'p-1@contoso.test' }, authorAssociation: 'MEMBER', body: 'Why 500?', url: `${URL_}?discussionId=5`, ref: '5.1', talk: '5' },
      { id: 'thread:6:1', author: { login: 'Build Service', is_bot: true }, authorAssociation: 'MEMBER', body: 'Why 500?', url: `${URL_}?discussionId=6`, ref: '6.1', talk: '6' },
    ])
    expect(inlineCommentsOf(f)).toEqual([{ id: 70_003, user: { login: 'nexgile-app', type: 'User' }, author_association: 'MEMBER', body: 'Why 500?', path: 'src/limits.ts', line: 8, html_url: `${URL_}?discussionId=7`, ref: '7.3', talk: '7' }])
    expect(watchedOf(f).unresolvedThreads).toBe(2)
  })

  test('in a public project, or one that is not known, only who approved counts as a member: anybody can comment there', () => {
    const f = (visibility: string | null, votes: AzurePr['votes'] = []) => prViewOf(facts({ visibility, pr: pr({ votes }), comments: [comment()] })).comments![0]!.authorAssociation
    expect([f('private'), f('Private'), f('public'), f(null)]).toEqual(['MEMBER', 'MEMBER', 'NONE', 'NONE'])
    expect(f('public', [{ person: person('p-1'), vote: 10 }])).toBe('MEMBER')
    expect(f('public', [{ person: person('p-1'), vote: -10 }, { person: person('p-2'), vote: 10 }])).toBe('NONE')
  })
})

describe('the shapes', () => {
  test("gh's shape, the card's record and the chip's", () => {
    const f = facts({ pr: pr({ votes: [{ person: person('p-2'), vote: 10 }], autoComplete: true, baseSha: 'b'.repeat(40) }), statuses: [status('Nexgile/drift check', 'succeeded')] })
    expect(prViewOf(f)).toMatchObject({ number: 12, title: 'Limits', url: URL_, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: 'APPROVED', headRefOid: HEAD, baseRefOid: 'b'.repeat(40), baseRefName: 'main', autoMergeRequest: { by: 'azure_devops' }, reviews: [{ id: 'vote:p-2:10', state: 'APPROVED', authorAssociation: 'MEMBER' }] })
    expect(threadPrOf(prViewOf(f), 'contoso/Order shop/web', '2026-12-22T10:00:00.000Z')).toMatchObject({ number: 12, url: URL_, repo: 'contoso/Order shop/web', title: 'Limits', state: 'open', checks: 'passing', review: 'approved', at: '2026-12-22T10:00:00.000Z' })
    expect(watchedOf(f)).toMatchObject({ number: 12, state: 'open', headRef: 'nexgile/limits', baseRef: 'main', checks: 'success', reviewDecision: 'approved', mergeState: 'clean', unresolvedThreads: 0, headOid: HEAD })
    expect(prViewOf(facts({ pr: pr({ headSha: null }) }))).not.toHaveProperty('headRefOid')
    expect(prViewOf(facts()).autoMergeRequest).toBeNull()
  })

  test('completed is merged, abandoned is closed, a draft is a draft; a check that failed counts before one that waits', () => {
    const at = '2026-12-22T10:00:00.000Z'
    const state = (over: Partial<AzurePr>) => [threadPrOf(prViewOf(facts({ pr: pr(over) })), 'r', at).state, watchedOf(facts({ pr: pr(over) })).state]
    expect(state({ status: 'completed' })).toEqual(['merged', 'merged'])
    expect(state({ status: 'abandoned' })).toEqual(['closed', 'closed'])
    expect(state({ draft: true })).toEqual(['draft', 'draft'])
    const chip = (...states: string[]) => watchedOf(facts({ statuses: states.map((s, n) => status(`c${n}`, s)) })).checks
    expect([chip(), chip('succeeded'), chip('succeeded', 'pending'), chip('pending', 'failed'), chip('notApplicable')]).toEqual(['none', 'success', 'pending', 'failure', 'success'])
    expect(watchedOf(facts({ pr: pr({ mergeStatus: 'conflicts' }) })).mergeState).toBe('conflicting')
  })
})
