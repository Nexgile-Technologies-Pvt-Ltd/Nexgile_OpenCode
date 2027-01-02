/** #2305: the merge queue, the merge train and the rules of a branch, as each host says them. */
import { describe, expect, it } from 'bun:test'
import { azureWants, bitbucketCloudMergeChecksOf, bitbucketServerMergeChecksOf, AZURE_POLICY, type AzurePolicy } from './host-checks'
import { githubRulesOf, githubRulesQuery, githubWants, gitlabOutOfTrain, gitlabWants, KNOWS_NO_QUEUE, wantsOf } from './pr-holds'
import { heldKey, prQueueRepairMessage, prSignature, queueOutKey, readyToMerge, summarizePr, type PrView } from './pr-watch'
import { prWantsText, threadPrButtons, threadPrStatusTexts } from './pull-requests'
import type { ThreadPr } from './types'

const pull = (more: Record<string, unknown> = {}) => ({ data: { repository: { pullRequest: { id: 'PR_1', baseRefName: 'main', isMergeQueueEnabled: false, isInMergeQueue: false, mergeQueueEntry: null, timelineItems: { nodes: [] }, reviewThreads: { nodes: [] }, baseRef: { refUpdateRule: null }, ...more } } } })
const NOTHING = { isLinear: false, asks: { conversations: false, signatures: false, checks: [] }, unresolved: 0 }
const HEAD = 'a'.repeat(40)
const AT = '2027-01-02T12:00:00Z'
const last: ThreadPr = { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop', state: 'open', checks: 'passing', review: 'none', at: AT }
const view = (more: Partial<PrView> = {}): PrView => ({ number: 7, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', statusCheckRollup: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }], headRefOid: HEAD, ...more })
/** As the English of the app; a key that is not there would be shown as it is. */
const en = (await import('../i18n/locales/en.json')).default as Record<string, string>
const t = ((key: string, values: Record<string, unknown> = {}) => (en[key] ?? en[`${key}_${values.count === 1 ? 'one' : 'other'}`] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))) as Parameters<typeof threadPrStatusTexts>[1]

describe('GitHub', () => {
  it('a repository without rules asks for nothing', () => {
    expect(githubRulesOf(pull(), [])).toEqual({ id: 'PR_1', ...NOTHING })
    for (const nothing of [undefined, null, 'x', {}, { data: null }, { data: { repository: null } }]) expect(githubRulesOf(nothing, nothing)).toEqual(NOTHING)
  })

  it('the queue: waiting in it with its place, or out of it and why, and only the last time counts', () => {
    const outs = (reason: string | null, more: Record<string, unknown> = {}) => githubRulesOf(pull({ isMergeQueueEnabled: true, timelineItems: { nodes: [{ __typename: 'RemovedFromMergeQueueEvent', createdAt: AT, reason }] }, ...more }), []).queue
    expect(githubRulesOf(pull({ isMergeQueueEnabled: true }), []).queue).toEqual({ isIn: false })
    expect(githubRulesOf(pull({ isMergeQueueEnabled: true, isInMergeQueue: true, mergeQueueEntry: { position: 3 } }), []).queue).toEqual({ isIn: true, place: 3 })
    expect(outs('failed_checks', { isInMergeQueue: true })).toEqual({ isIn: true })
    expect(outs('failed_checks')).toEqual({ isIn: false, out: { at: AT, why: 'checks' } })
    expect(['CI_TIMEOUT', 'merge_conflict', 'manual', 'DEQUEUED', 'something_new', null].map((reason) => outs(reason)?.out?.why)).toEqual(['checks', 'conflict', 'person', 'person', 'unknown', 'unknown'])
    // it went in again and was merged: the last event is no removal
    expect(githubRulesOf(pull({ isMergeQueueEnabled: true, timelineItems: { nodes: [{ __typename: 'AddedToMergeQueueEvent' }] } }), []).queue).toEqual({ isIn: false })
  })

  it('the ways to merge: each set that names some lets only those through, and a straight history has no merge commits', () => {
    const only = (...ways: string[]) => ({ type: 'pull_request', parameters: { allowed_merge_methods: ways } })
    expect(githubRulesOf(pull(), [only('squash', 'rebase')]).methods).toEqual(['squash', 'rebase'])
    expect(githubRulesOf(pull(), [only('squash', 'rebase'), only('merge', 'rebase')]).methods).toEqual(['rebase'])
    expect(githubRulesOf(pull(), [only('merge'), { type: 'required_linear_history' }]).methods).toEqual([])
    expect(githubRulesOf(pull({ baseRef: { refUpdateRule: { requiresLinearHistory: true } } }), []).methods).toEqual(['squash', 'rebase'])
    expect(githubRulesOf(pull(), [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }])).not.toHaveProperty('methods')
  })

  it('what holds it: open conversations, checks that never began, else signatures, else a rule that it does not name', () => {
    const own = { requiresConversationResolution: true, requiresSignatures: true, requiredStatusCheckContexts: ['build'] }
    const rules = githubRulesOf(pull({ baseRef: { refUpdateRule: own }, reviewThreads: { nodes: [{ isResolved: true }, { isResolved: false }] } }), [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'e2e' }, { context: 'build' }] } }])
    expect(rules.asks).toEqual({ conversations: true, signatures: true, checks: ['build', 'e2e'] })
    expect(githubWants(rules, ['build'])).toEqual([{ what: 'conversations' }, { what: 'checks', names: ['e2e'] }])
    expect(githubWants({ ...rules, unresolved: 0 }, ['build', 'e2e'])).toEqual([{ what: 'signatures' }])
    expect(githubWants(githubRulesOf(pull(), []), [])).toEqual([{ what: 'rule' }])
  })

  it('a server from before the queues is asked without them', () => {
    expect(githubRulesQuery(false)).not.toMatch(KNOWS_NO_QUEUE)
    expect("Field 'isMergeQueueEnabled' doesn't exist on type 'PullRequest'").toMatch(KNOWS_NO_QUEUE)
    expect('Could not resolve to a Repository').not.toMatch(KNOWS_NO_QUEUE)
  })
})

describe('the other hosts', () => {
  it('GitLab: what its status asks for that is said nowhere else, and a status that is new to us', () => {
    expect(['discussions_not_resolved', 'jira_association_missing', 'locked_paths', 'merge_time', 'title_regex', 'status_checks_must_pass', 'merge_request_blocked', 'security_policy_violations'].map((status) => gitlabWants(status)[0]?.what)).toEqual(['conversations', 'issue', 'locked', 'time', 'title', 'checks', 'other_request', 'security'])
    for (const said of ['mergeable', 'ci_must_pass', 'not_approved', 'conflict', 'draft_status', 'checking', '', null, undefined]) expect(gitlabWants(said)).toEqual([])
    expect(gitlabWants('a_rule_of_next_year')).toEqual([{ what: 'rule' }])
  })

  it('GitLab: its own notes say when and why one left the train', () => {
    expect(gitlabOutOfTrain('removed this merge request from the merge train because the pipeline did not succeed')).toBe('checks')
    expect(gitlabOutOfTrain('removed this merge request from the merge train because the source branch conflicts with the target branch')).toBe('conflict')
    expect(gitlabOutOfTrain('removed this merge request from the merge train')).toBe('person')
    expect(gitlabOutOfTrain('removed this merge request from the merge train because the moon is full')).toBe('unknown')
    for (const other of ['added 1 commit', 'started a merge train', 'added this merge request to the merge train at position 2', 'please do not say: removed this merge request from the merge train']) expect(gitlabOutOfTrain(other)).toBeNull()
  })

  it('Azure DevOps: a policy that holds it, by what it asks for', () => {
    const policy = (type: string, status: string, more: object = {}) => ({ type, status, blocking: true, settings: {}, buildId: null, ...more }) satisfies AzurePolicy
    expect(azureWants([policy(AZURE_POLICY.comments, 'rejected'), policy(AZURE_POLICY.workItems, 'rejected')]).map((one) => one.what)).toEqual(['conversations', 'issue'])
    expect(azureWants([policy('of-a-plugin', 'queued', { name: 'Licence check' })])).toEqual([{ what: 'rule', names: ['Licence check'] }])
    // said elsewhere on the card, met, or only advice
    expect(azureWants([policy(AZURE_POLICY.build, 'rejected'), policy(AZURE_POLICY.minimumReviewers, 'running'), policy(AZURE_POLICY.comments, 'approved'), policy(AZURE_POLICY.comments, 'rejected', { blocking: false })])).toEqual([])
  })

  it('one of each kind, each with at most five names', () => {
    expect(wantsOf([{ what: 'checks', names: ['a', ' a ', 'b\nc'] }, { what: 'checks', names: ['d', 'e', 'f', 'g'] }, { what: 'rule' }])).toEqual([{ what: 'checks', names: ['a', 'b c', 'd', 'e', 'f'] }, { what: 'rule' }])
  })

  it('Bitbucket: what its checks say that is no build, no approval and no conflict', () => {
    const cloud = (...checks: object[]) => bitbucketCloudMergeChecksOf({ values: checks }).wants
    const check = (kind: string, blocking = true) => ({ type: 'standard_merge_check', check: { kind }, blocking })
    expect(cloud(check('no_incomplete_tasks'), check('minimum_approvals'), check('minimum_successful_builds'))).toEqual([{ what: 'conversations' }])
    expect(cloud(check('a_check_of_next_year'))).toEqual([{ what: 'rule', names: ['a check of next year'] }])
    expect(cloud(check('no_incomplete_tasks', false), { type: 'git_mergeability_check', status: 'FAILED', reason: 'conflicts', blocking: true })).toBeUndefined()
    const server = (...vetoes: string[]) => bitbucketServerMergeChecksOf({ canMerge: false, conflicted: false, vetoes: vetoes.map((summaryMessage) => ({ summaryMessage })) }).wants
    expect(server('You still have 2 open tasks')).toEqual([{ what: 'conversations' }])
    expect(server('Needs 2 approvals', 'Not all required builds are successful yet')).toBeUndefined()
    expect(server('Jira says no')).toEqual([{ what: 'rule', names: ['Jira says no'] }])
  })
})

describe('what the thread and its card make of it', () => {
  const ready = (more: Partial<PrView> = {}) => { const v = view(more); return readyToMerge(v, summarizePr(v, last, AT)) }

  it('one that waits in the queue is not put in again; one that only the queue may merge is ready', () => {
    expect(ready()).toBe(true)
    expect(ready({ queue: { isIn: false } })).toBe(true)
    expect(ready({ queue: { isIn: true, place: 1 } })).toBe(false)
    expect(ready({ mergeStateStatus: 'BLOCKED', queue: { isIn: false }, wants: [{ what: 'rule' }] })).toBe(true)
    expect(ready({ mergeStateStatus: 'BLOCKED', queue: { isIn: false }, wants: [{ what: 'conversations' }] })).toBe(false)
    expect(ready({ mergeStateStatus: 'BLOCKED', wants: [{ what: 'rule' }] })).toBe(false)
  })

  it('a rule that wants something counts at once; a check that did not begin after ten minutes', () => {
    const key = (more: Partial<PrView>, ms: number) => { const v = view({ mergeStateStatus: 'BLOCKED', ...more }); return heldKey(v, summarizePr(v, last, AT), ms) }
    expect(key({ wants: [{ what: 'conversations' }] }, 0)).toBe(`held:${HEAD}:conversations`)
    expect(key({ wants: [{ what: 'checks', names: ['e2e'] }] }, 9 * 60_000)).toBeUndefined()
    expect(key({ wants: [{ what: 'checks', names: ['e2e'] }] }, 10 * 60_000)).toBe(`held:${HEAD}:checks,e2e`)
    // while its checks run, its reviews are missing or it conflicts, that is what is said
    expect(key({ wants: [{ what: 'conversations' }], statusCheckRollup: [{ name: 'test', status: 'IN_PROGRESS' }] }, 0)).toBeUndefined()
    expect(key({ wants: [{ what: 'conversations' }], reviewDecision: 'REVIEW_REQUIRED' }, 0)).toBeUndefined()
    expect(key({ wants: [{ what: 'conversations' }], mergeable: 'CONFLICTING' }, 0)).toBeUndefined()
    expect(key({}, 60 * 60_000)).toBeUndefined()
  })

  it('each time that it was thrown out is one time, and nothing of it is left when the request is merged', () => {
    const out = { isIn: false, out: { at: AT, why: 'checks' as const } }
    expect(queueOutKey(view({ queue: out }), summarizePr(view({ queue: out }), last, AT))).toBe(`queue-out:${AT}`)
    const merged = view({ state: 'MERGED', queue: out, wants: [{ what: 'rule' }] })
    expect(queueOutKey(merged, summarizePr(merged, last, AT))).toBeUndefined()
    expect(summarizePr(merged, { ...last, queue: { place: 1 }, wants: [{ what: 'rule' }] }, AT)).not.toHaveProperty('wants')
    expect(summarizePr(merged, { ...last, queue: { place: 1 } }, AT)).not.toHaveProperty('queue')
  })

  it('a thread of before has the same signature, so nothing is read as new after an update of the app', () => {
    expect(prSignature(view(), [])).not.toContain('null,[]')
    expect(prSignature(view({ queue: { isIn: false } }), [])).not.toBe(prSignature(view({ queue: { isIn: true } }), []))
  })

  it('the card says that it waits in the queue and at which place, or what a rule wants, and offers no merge meanwhile', () => {
    const pr = (more: Partial<PrView>) => summarizePr(view(more), last, AT)
    expect(threadPrStatusTexts(pr({ queue: { isIn: true, place: 2 } }), t).join(' ')).toContain('2')
    expect(threadPrButtons({ state: 'finished', pr: pr({ queue: { isIn: true } }) })).not.toContain('merge_it')
    expect(threadPrButtons({ state: 'finished', pr: pr({ queue: { isIn: false } }) })).toContain('merge_it')
    const held = pr({ mergeStateStatus: 'BLOCKED', wants: [{ what: 'conversations' }, { what: 'checks', names: ['e2e'] }] })
    expect(threadPrStatusTexts(held, t).join(' ')).toContain('e2e')
    // conversations that have to be resolved are work for the thread
    expect(threadPrButtons({ state: 'finished', pr: held })).toContain('address_comments')
    for (const what of ['conversations', 'checks', 'signatures', 'issue', 'title', 'locked', 'security', 'time', 'other_request', 'rule'] as const) {
      for (const names of [undefined, ['one', 'two']]) {
        const text = prWantsText({ what, ...(names ? { names } : {}) }, t)
        expect([what, text.length > 10, /threads\.pr|\{\{|undefined/.test(text)]).toEqual([what, true, false])
      }
    }
  })

  it('a thread is told to bring its branch up to date, and never to force', () => {
    const told = prQueueRepairMessage(7, 'main', 'thread/one', 'checks')
    expect(told).toContain('the merge queue of main took pull request #7 out')
    expect(told).toContain('Never rebase or force-push')
    expect(prQueueRepairMessage(7, 'main', 'thread/one', 'conflict', 'gitlab')).toContain('the merge train of main took merge request !7 out, because it conflicts')
  })
})
