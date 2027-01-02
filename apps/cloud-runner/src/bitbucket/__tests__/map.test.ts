/**
 * RPO-4 (#973): a pull request of Bitbucket in the shapes that the thread's card, its watcher and the chat's chip read: checks
 * from build statuses; the review and whether it can be merged from Bitbucket's merge checks; the ways of merging of both
 * products; which comments are shown, and whose count as a member's.
 */
import { describe, expect, test } from 'bun:test'
import { checkFailed } from '@nexgile/shared/threads/pr-watch'
import { threadPrOf } from '../../host-pull-requests.ts'
import type { BitbucketComment, BitbucketMergeChecks, BitbucketPerson, BitbucketPr } from '../client.ts'
import { checksOf, inlineCommentsOf, mergeStateOf, methodOf, prViewOf, reviewDecisionOf, strategyOf, watchedOf, type BitbucketPrFacts } from '../map.ts'

const HEAD = 'a'.repeat(40)
const URL_ = 'https://bitbucket.org/contoso/shop/pull-requests/12'
const person = (login: string, over: Partial<BitbucketPerson> = {}): BitbucketPerson => ({ id: `{${login}}`, login, program: false, ...over })
const pr = (over: Partial<BitbucketPr> = {}): BitbucketPr => ({ number: 12, title: 'Limits', description: '', state: 'open', draft: false, url: URL_, sourceBranch: 'nexgile/limits', targetBranch: 'main', headSha: HEAD, baseSha: null, strategies: [], defaultStrategy: null, verdicts: [], reviewers: [], commentsAt: '1', ...over })
const checks = (over: Partial<BitbucketMergeChecks> = {}): BitbucketMergeChecks => ({ conflicts: false, blocked: false, approvalsMissing: false, ...over })
const comment = (over: Partial<BitbucketComment> = {}): BitbucketComment => ({ id: 5, author: person('mia'), body: 'Why 500?', threadId: 5, resolved: false, path: null, line: null, url: null, ...over })
const facts = (over: Partial<BitbucketPrFacts> = {}): BitbucketPrFacts => ({ pr: pr(), builds: [], checks: checks(), comments: [], private: true, ...over })
const yes = { person: person('ann'), approved: true }
const no = { person: person('ben'), approved: false }

describe('checks, review and merge', () => {
  test('each state of a build status', () => {
    const builds = ['SUCCESSFUL', 'FAILED', 'INPROGRESS', 'STOPPED', 'CANCELLED', 'UNKNOWN', ''].map(state => ({ name: `ci ${state}`, state, url: 'https://ci.example.test/1' }))
    const made = checksOf(builds)
    expect(made.map(c => (c.__typename === 'CheckRun' ? c.conclusion : c.state))).toEqual(['SUCCESS', 'FAILURE', 'PENDING', 'CANCELLED', 'CANCELLED', 'PENDING', 'PENDING'])
    expect(made.map(c => checkFailed(c)).slice(0, 3)).toEqual([false, true, false])
    const chip = (...states: string[]) => watchedOf(facts({ builds: states.map(state => ({ name: state, state, url: null })) })).checks
    expect([chip(), chip('SUCCESSFUL'), chip('SUCCESSFUL', 'INPROGRESS'), chip('INPROGRESS', 'FAILED')]).toEqual(['none', 'success', 'pending', 'failure'])
  })

  test('changes asked for come before approvals that are missing, and those before an approval', () => {
    const review = (verdicts: BitbucketPr['verdicts'], over: Partial<BitbucketMergeChecks> = {}) => reviewDecisionOf({ pr: pr({ verdicts }), checks: checks(over) })
    expect([review([]), review([yes]), review([yes], { approvalsMissing: true }), review([yes, no], { approvalsMissing: true })]).toEqual([null, 'APPROVED', 'REVIEW_REQUIRED', 'CHANGES_REQUESTED'])
    expect(reviewDecisionOf({ pr: pr({ verdicts: [yes] }), checks: null })).toBe('APPROVED')
  })

  test('only what Bitbucket said it would merge is mergeable', () => {
    const state = (c: BitbucketMergeChecks | null, over: Partial<BitbucketPr> = {}) => Object.values(mergeStateOf({ pr: pr(over), checks: c })).join(' ')
    expect(state(checks())).toBe('MERGEABLE CLEAN')
    expect(state(checks({ conflicts: true, blocked: true }), { draft: true })).toBe('CONFLICTING DIRTY')
    expect(state(checks(), { draft: true })).toBe('UNKNOWN DRAFT')
    expect(state(checks({ blocked: true }))).toBe('UNKNOWN BLOCKED')
    expect(state(checks({ conflicts: null }))).toBe('UNKNOWN UNKNOWN')
    expect(state(null)).toBe('UNKNOWN UNKNOWN')
  })

  test('the way of merging that is offered first, when the branch allows it; else the first that it allows', () => {
    const way = (strategies: string[], defaultStrategy: string | null = null) => methodOf('cloud', { strategies, defaultStrategy })
    expect([way([]), way([], 'squash'), way(['merge_commit', 'squash'], 'squash'), way(['squash_fast_forward'], 'merge_commit'), way(['fast_forward', 'rebase_merge']), way(['something_new'], 'something_new')]).toEqual(['merge', 'squash', 'squash', 'squash', 'rebase', 'merge'])
    const server = (strategies: string[], defaultStrategy: string | null = null) => methodOf('data_center', { strategies, defaultStrategy })
    expect([server(['no-ff', 'squash'], 'no-ff'), server(['ff', 'squash-ff-only'], 'squash-ff-only'), server(['ff-only'])]).toEqual(['merge', 'squash', 'rebase'])
  })

  test('the strategy for a way: the closest that the branch allows, else its usual name, which Bitbucket then refuses', () => {
    expect(strategyOf('cloud', 'merge', { strategies: ['merge_commit'] })).toBe('merge_commit')
    expect(strategyOf('cloud', 'squash', { strategies: ['squash_fast_forward'] })).toBe('squash_fast_forward')
    expect(strategyOf('cloud', 'rebase', { strategies: ['fast_forward', 'rebase_merge'] })).toBe('fast_forward')
    expect(strategyOf('cloud', 'merge', { strategies: ['squash'] })).toBe('merge_commit')
    expect(strategyOf('data_center', 'merge', { strategies: [] })).toBe('no-ff')
    expect(strategyOf('data_center', 'rebase', { strategies: ['ff', 'rebase-no-ff'] })).toBe('ff')
  })
})

describe('comments', () => {
  test('those of open threads, on a line as inline comments; not what Nexgile wrote itself', () => {
    const f = facts({ comments: [
      comment(),
      comment({ id: 6, threadId: 6, author: person('CI', { program: true }), url: `${URL_}#comment-6` }),
      comment({ id: 7, threadId: 7, path: 'src/limits.ts', line: 8 }),
      comment({ id: 8, threadId: 7, path: 'src/limits.ts', line: 8, body: 'Or two.' }),
      comment({ id: 9, threadId: 9, resolved: true, path: 'src/limits.ts' }),
      comment({ id: 10, threadId: 10, body: '  ' }),
      comment({ id: 11, threadId: 11, body: 'Two links moved.\n\n[//]: # (nexgile-drift-check)' }),
    ] })
    expect(prViewOf(f).comments).toEqual([
      { id: 'comment:5', author: { login: 'mia' }, authorAssociation: 'MEMBER', body: 'Why 500?', url: URL_, ref: '5', talk: '5' },
      { id: 'comment:6', author: { login: 'CI', is_bot: true }, authorAssociation: 'NONE', body: 'Why 500?', url: `${URL_}#comment-6`, ref: '6', talk: '6' },
    ])
    expect(inlineCommentsOf(f)).toMatchObject([{ id: 7, path: 'src/limits.ts', line: 8, author_association: 'MEMBER', user: { login: 'mia', type: 'User' }, html_url: URL_, ref: '7', talk: '7' }, { id: 8, body: 'Or two.', ref: '8', talk: '7' }])
    expect(watchedOf(f).unresolvedThreads).toBe(1)
  })

  test('in a public repository only a reviewer of the pull request counts as a member: anybody can comment there', () => {
    const f = (isPrivate: boolean, reviewers: string[] = [], author = person('mia')) => prViewOf(facts({ private: isPrivate, pr: pr({ reviewers }), comments: [comment({ author })] })).comments![0]!.authorAssociation
    expect([f(true), f(false), f(false, ['{mia}']), f(false, ['{ann}'])]).toEqual(['MEMBER', 'NONE', 'MEMBER', 'NONE'])
    // the account of a token or an app never does, also as a reviewer
    expect(f(true, ['{ci}'], person('ci', { program: true }))).toBe('NONE')
    // an approval of a passer-by neither
    expect(prViewOf(facts({ private: false, pr: pr({ verdicts: [yes] }) })).reviews).toEqual([{ id: 'verdict:{ann}:approved', author: { login: 'ann' }, authorAssociation: 'NONE', body: '', state: 'APPROVED' }])
  })
})

describe('the shapes', () => {
  test("gh's shape, the card's record and the chip's", () => {
    const f = facts({ pr: pr({ verdicts: [yes], baseSha: 'b'.repeat(12) }), builds: [{ name: 'Nexgile drift check', state: 'SUCCESSFUL', url: null }] })
    expect(prViewOf(f)).toMatchObject({ number: 12, title: 'Limits', url: URL_, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: 'APPROVED', headRefOid: HEAD, baseRefOid: 'b'.repeat(12), baseRefName: 'main', autoMergeRequest: null })
    expect(threadPrOf(prViewOf(f), 'contoso/shop', '2026-12-23T10:00:00.000Z')).toMatchObject({ number: 12, url: URL_, repo: 'contoso/shop', title: 'Limits', state: 'open', checks: 'passing', review: 'approved' })
    expect(watchedOf(f)).toMatchObject({ number: 12, state: 'open', headRef: 'nexgile/limits', baseRef: 'main', checks: 'success', reviewDecision: 'approved', mergeState: 'clean', unresolvedThreads: 0, headOid: HEAD })
    expect(prViewOf(facts({ pr: pr({ headSha: null }) }))).not.toHaveProperty('headRefOid')
  })

  test('merged, declined and a draft', () => {
    const state = (over: Partial<BitbucketPr>) => [threadPrOf(prViewOf(facts({ pr: pr(over) })), 'r', '2026-12-23T10:00:00.000Z').state, watchedOf(facts({ pr: pr(over) })).state]
    expect([state({ state: 'merged' }), state({ state: 'closed' }), state({ draft: true })]).toEqual([['merged', 'merged'], ['closed', 'closed'], ['draft', 'draft']])
  })
})
