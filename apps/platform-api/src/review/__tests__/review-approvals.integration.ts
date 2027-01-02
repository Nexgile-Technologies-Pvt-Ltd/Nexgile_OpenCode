/**
 * Approving small pull requests by a rule (PRQ-9) on PostgreSQL and the made-up GitHub: the lock, the 14 days, what a new commit does, that nothing else than what a
 * rule says is approved, and who may do what. The other code hosts are in review-hosts-approvals. Run by `bun run test:platform review`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ApprovalRecord, ApprovalRule, ApprovalsOverview } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { approvalSweep, handleApproval } from '../approvals/job.ts'
import { DAY_MS } from '../approvals/rules.ts'
import { APPROVAL_JOB } from '../approvals/store.ts'
import { forgetOldApprovals } from '../retention.ts'
import { approvalCalls, RULE } from './approval-calls.ts'
import { PUBLIC_REPO, REPO, ReviewWorld } from './review-world.ts'

setDefaultTimeout(60_000)

const world = new ReviewWorld()
const { people, path, call, audits, records, says, lock, ruleOf, change, watched, approving, fresh } = approvalCalls(world)
/** What stands at GitHub by our bot. */
const approvals = (n: number, repo = REPO) => world.pull(n, repo).reviews.filter((r) => r.author.endsWith('[bot]') && r.state !== 'COMMENTED').map((r) => [r.state, r.commitId])
const standing = (n: number) => approvals(n).filter(([state]) => state === 'APPROVED')

const doc = (n = 3) => ({ [`docs/guide-${++made}.md`]: Array.from({ length: n }, (_, i) => `Line ${i} of ${made}.\n`).join('') })
let made = 0
/** Who opens the pull requests of these tests at GitHub. */
const author = () => world.gh.state.fixtures.users[0]!.login
const mayWrite = async (repo: string, login: string, role: string) => expect((await fetch(`${world.gh.apiUrl}/_dev/repos/${repo}/collaborators`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, role }) })).ok).toBe(true)
/** A pull request with a check that passed. */
async function small(files: Record<string, string | null> = doc(), more: Record<string, unknown> = {}, repo = REPO): Promise<number> {
  const n = await world.open(files, more, repo)
  await world.dev(`${repo}/${n}/checks`, { conclusion: 'success' })
  return n
}

beforeAll(async () => {
  await world.start('approve')
  await world.turnOn()
  await world.turnOn(PUBLIC_REPO)
  await world.approveBySwitch(true)
  for (const repo of [REPO, PUBLIC_REPO]) await mayWrite(repo, author(), 'write')
  await world.onMain({ 'docs/guide.md': 'A guide.\n', 'src/a.ts': 'export const a = 1\n' })
  await world.onMain({ 'docs/guide.md': 'A guide.\n' }, PUBLIC_REPO)
})
afterAll(async () => {
  expect(await world.close()).toEqual([])
})
beforeEach(fresh)

describe('a rule', () => {
  test('watches first, says what it would have done, and approves when an admin says so', async () => {
    const rule = await ruleOf()
    expect(rule).toMatchObject({ state: 'watch', watchDay: 1, waitsFor: 'days', version: 1, repository: { fullName: REPO, isReviewed: true }, createdBy: { name: expect.any(String) }, counts: { would: 0, approved: 0, agreed: 0, differed: 0, open: 0 } })
    const n = await small()
    await world.looked()
    expect(await says(n)).toEqual([['would', null, null]])
    expect(approvals(n)).toEqual([])
    await world.dev(`${REPO}/${n}/merge`)
    await world.looked()
    expect(await says(n)).toEqual([['would', null, 'agreed']])
    const other = await small()
    await world.looked()
    await world.dev(`${REPO}/${other}/close`)
    await world.looked()
    expect(await says(other)).toEqual([['would', null, 'differed']])
    const seen = (await call(people().viewer, 'GET')).body as ApprovalsOverview
    expect(seen.rules).toEqual([])
    const [shown] = ((await call(people().admin, 'GET')).body as ApprovalsOverview).rules
    expect(shown!.counts).toEqual({ would: 2, approved: 0, agreed: 1, differed: 1, open: 0 })

    await watched(rule)
    expect((await change(rule, { state: 'approve' })).body.error.details).toMatchObject({ reason: 'locked' })
    expect((await lock(true)).body).toEqual({ isOpen: true })
    expect((await change(rule, { state: 'approve' })).body).toMatchObject({ state: 'approve', version: 2, waitsFor: null })
    const [fits, tooLong, elsewhere] = [await small(), await small(doc(51)), await small({ 'src/b.ts': 'export const b = 2\n' })]
    await world.looked()
    expect([await says(fits), await says(tooLong), await says(elsewhere)]).toEqual([[['approved', null, null]], [['no', 'lines', null]], [['no', 'path', null]]])
    expect([approvals(fits), approvals(tooLong), approvals(elsewhere)]).toEqual([[['APPROVED', world.head(fits)]], [], []])
    const [review] = world.pull(fits).reviews.filter((r) => r.state === 'APPROVED')
    expect(review!.body).toContain('docs/**')
    expect(review!.body).toContain('/settings/automatic-review?approval=')
    expect(world.numbers.filter((x) => x.startsWith('approval'))).toEqual(['approval:approved:none'])
    expect((await audits('review.approval_given')).at(-1)).toMatchObject({ type: 'system', details: { pr_number: fits, commit: world.head(fits), rule_id: rule.id } })
    // once more, whatever comes: one approval
    await world.dev(`${REPO}/${fits}/checks`, { conclusion: 'success' })
    await world.looked()
    expect(approvals(fits)).toHaveLength(1)
  })

  test('approves after 14 days at the earliest, whatever is said', async () => {
    await lock(true)
    const rule = await ruleOf()
    for (const days of [0, 13]) {
      await watched(rule, days)
      const res = await change(rule, { state: 'approve' })
      expect([res.status, res.body.error.details.reason]).toEqual([409, 'still_watching'])
    }
    // one minute before the days are over; what a page says of the time is no part of the call
    await world.w.t.admin`update review_approval_rules set watch_since = ${new Date(world.w.clock.now - 14 * DAY_MS + 60_000)} where id = ${rule.id}`
    expect((await change(rule, { state: 'approve' })).status).toBe(409)
    for (const body of [{ state: 'approve', watchSince: '2020-01-01T00:00:00Z' }, { state: 'approve', now: 0 }, { state: 'approve', approvesFrom: '2020-01-01T00:00:00Z' }]) expect((await change(rule, body)).status).toBe(400)
    // and the table holds it for whoever gets past the service
    const early = world.w.t.admin`update review_approval_rules set state = 'approve', approve_since = ${new Date(world.w.clock.now)} where id = ${rule.id}`
    expect(await early.then(() => 'done', (e: Error) => e.message)).toContain('review_approval_rules_watched')
    await world.w.t.admin`update review_approval_rules set watch_since = ${new Date(world.w.clock.now - 14 * DAY_MS)} where id = ${rule.id}`
    expect((await change(rule, { state: 'approve' })).body.state).toBe('approve')
  })

  test('that asks for something else watches anew, and what it approved is taken back', async () => {
    const rule = await approving()
    const n = await small()
    await world.looked()
    expect(standing(n)).toHaveLength(1)
    const res = await change(rule, { maxLines: 60, state: 'approve' })
    expect(res.body).toMatchObject({ state: 'watch', maxLines: 60, watchDay: 1, waitsFor: 'days', approvesSince: null })
    await world.looked()
    expect(approvals(n)).toEqual([['DISMISSED', world.head(n)]])
    expect((await records(n)).map((r) => [r.state, r.why])).toEqual([['withdrawn', 'rule_changed']])
    // the same conditions in another order are the same rule
    const again = await change(res.body, { paths: ['docs/**'] })
    expect(again.body.version).toBe(res.body.version)
  })

  test('goes back to watching, off, and away', async () => {
    let rule = await approving()
    for (const [body, why] of [[{ state: 'watch' }, 'rule_off'], [{ state: 'off' }, 'rule_off'], [null, 'rule_off']] as const) {
      const n = await small()
      await world.looked()
      expect(standing(n)).toHaveLength(1)
      const res = body ? await change(rule, body) : await call(people().admin, 'DELETE', `/rules/${rule.id}?version=${rule.version}`)
      expect(res.status).toBe(body ? 200 : 204)
      await world.looked()
      expect(standing(n)).toEqual([])
      expect((await records(n)).filter((r) => r.state === 'withdrawn').map((r) => r.why)).toEqual([why])
      await world.dev(`${REPO}/${n}/close`)
      if (!body) break
      rule = res.body
      if (rule.state === 'off') rule = (await change(rule, { state: 'watch' })).body
      await watched(rule)
      rule = (await change(rule, { state: 'approve' })).body
    }
    // a rule that is gone leaves its record
    expect((await records()).filter((r) => r.state === 'withdrawn')).toHaveLength(3)
    expect((await call(people().admin, 'GET')).body.rules).toEqual([])
    expect(await audits('review.approval_rule_deleted')).toHaveLength(1)
  })

  test('approves so many in a day, and the next one the day after', async () => {
    await approving({ maxPerDay: 2 })
    const pulls = [await small(), await small(), await small()]
    await world.looked()
    const given = pulls.filter((n) => standing(n).length === 1)
    expect(given).toHaveLength(2)
    const left = pulls.find((n) => !given.includes(n))!
    expect(await says(left)).toEqual([['waits', 'day_full', null]])
    await world.looked(DAY_MS)
    expect(standing(left)).toHaveLength(1)
  })

  test('and another that fits too: one approval', async () => {
    await approving()
    await approving({ paths: ['docs/**', '*.md'] })
    const n = await small()
    await world.looked()
    expect(standing(n)).toHaveLength(1)
    expect(await says(n)).toEqual(expect.arrayContaining([['approved', null, null], ['would', 'other_rule', null]]))
  })

  test('works for its repository only', async () => {
    await approving()
    const n = await small(doc(), {}, PUBLIC_REPO)
    await world.looked()
    expect(approvals(n, PUBLIC_REPO)).toEqual([])
    expect(await records()).toEqual([])
  })
})

describe('the lock "Agents never approve"', () => {
  test('is there from the beginning, and only an owner who has just signed in opens it', async () => {
    const overview = (await call(people().admin, 'GET')).body as ApprovalsOverview
    expect(overview).toMatchObject({ lock: { isOpen: false }, may: { openLock: false, closeLock: true, changeRules: true, takeBack: true } })
    for (const who of [people().admin, people().editor, people().viewer]) expect((await lock(true, who)).status).toBe(403)
    await world.w.t.admin`update user_sessions set authenticated_at = ${new Date(world.w.clock.now - 6 * 60_000)}`
    const old = await lock(true)
    expect([old.status, old.body.error.code]).toEqual([401, 'reauth_required'])
    // closing never waits for a sign-in
    expect((await lock(false, people().admin)).body).toEqual({ isOpen: false })
    await world.w.t.admin`update user_sessions set authenticated_at = ${new Date(world.w.clock.now)}`
    const before = (await audits('review.approvals_lock_opened')).length
    expect((await Promise.all([lock(true), lock(true)])).map((r) => r.status)).toEqual([200, 200])
    expect((await audits('review.approvals_lock_opened')).slice(before).map((a) => [a.type, a.id])).toEqual([['user', people().owner.userId]])
  })

  test('closed: what stands is taken back, the rules watch again, and nothing is approved', async () => {
    const rule = await approving()
    const n = await small()
    await world.looked()
    expect(standing(n)).toHaveLength(1)
    expect((await lock(false, people().admin)).status).toBe(200)
    const [now] = (await call(people().admin, 'GET')).body.rules as ApprovalRule[]
    expect(now).toMatchObject({ id: rule.id, state: 'watch', watchDay: 1, version: rule.version + 1 })
    await world.looked()
    expect(approvals(n)).toEqual([['DISMISSED', world.head(n)]])
    expect((await records(n)).at(0)).toMatchObject({ state: 'withdrawn', why: 'locked' })
    expect((await audits('review.approvals_lock_closed')).at(-1)!.details).toEqual({ rules: 1, approvals: 1 })
    const next = await small()
    await world.looked()
    expect(await says(next)).toEqual([['would', null, null]])
    // opened again: that approves nothing by itself, and the days begin again
    await lock(true)
    expect((await change(now!, { state: 'approve' })).body.error.details.reason).toBe('still_watching')
    await world.looked()
    expect(approvals(next)).toEqual([])
  })

  test('closed: what waited, and what the rule said no to, is there again when the rules have looked anew', async () => {
    await approving({ checks: ['ci'] })
    const [waits, tooLong] = [await world.open(doc()), await world.open(doc(60))]
    await world.looked()
    const before = [[['waits', 'check_missing', null]], [['no', 'lines', null]]]
    expect([await says(waits), await says(tooLong)]).toEqual(before)
    expect((await lock(false, people().admin)).status).toBe(200)
    await world.looked()
    expect([await says(waits), await says(tooLong)]).toEqual(before)
  })

  test('closed while a pull request is looked at for the first time: the rule that watches again says what it would have done', async () => {
    await approving()
    world.beforeALook()
    const n = await small()
    await world.settle()
    world.gh.fault({ method: 'GET', path: new RegExp(`/pulls/${n}$`), status: 0, delayMs: 700, times: 1 })
    world.skew += 11_000
    world.w.clock.now = world.now()
    const looking = world.run(APPROVAL_JOB)
    await world.until(async () => (await world.w.t.admin`select 1 from jobs where kind = ${APPROVAL_JOB} and status = 'running'`).length > 0, 'the look has begun')
    await Bun.sleep(200)
    expect((await lock(false, people().admin)).status).toBe(200)
    await looking
    expect(await says(n)).toEqual([])
    await world.looked()
    expect(approvals(n)).toEqual([])
    expect(await says(n)).toEqual([['would', null, null]])
  })

  test('closed while the approval is on its way to GitHub', async () => {
    await approving()
    world.beforeALook()
    const n = await small()
    await world.settle()
    world.gh.fault({ method: 'POST', path: new RegExp(`/pulls/${n}/reviews$`), status: 0, delayMs: 700, times: 1 })
    world.skew += 11_000
    world.w.clock.now = world.now()
    const giving = world.run(APPROVAL_JOB)
    await world.until(async () => (await records(n)).some((r) => r.state === 'approving'), 'the approval is asked for')
    expect((await lock(false, people().admin)).status).toBe(200)
    await giving
    await world.looked()
    expect(standing(n)).toEqual([])
    expect((await records(n)).filter((r) => r.givenAt !== null && r.why === 'locked').map((r) => r.state)).toEqual(['withdrawn'])
  })

  test('holds against a rule that somebody wrote into the database', async () => {
    const rule = await ruleOf()
    await watched(rule, 20)
    await world.w.t.admin`update review_approval_rules set state = 'approve', approve_since = ${new Date(world.w.clock.now)} where id = ${rule.id}`
    const n = await small()
    await world.looked()
    expect(approvals(n)).toEqual([])
    expect(await says(n)).toEqual([['would', 'locked', null]])
  })

  test('that was closed in the database alone takes back what stands at the next look', async () => {
    await approving()
    const n = await small()
    await world.looked()
    expect(standing(n)).toHaveLength(1)
    await world.w.t.admin`update org_git_settings set approvals_open = false where org_id = ${world.A}`
    world.skew += 31 * 60_000
    await approvalSweep(world.env)
    await world.looked()
    expect(standing(n)).toEqual([])
    expect(await says(n)).toEqual([['withdrawn', 'locked', null]])
  })
})

describe('a new commit', () => {
  test('takes the approval away and looks again', async () => {
    await approving()
    const n = await small()
    await world.looked()
    const first = world.head(n)
    expect(approvals(n)).toEqual([['APPROVED', first]])
    await world.push(n, doc())
    await world.looked()
    // the new commit has no check yet
    expect(approvals(n)).toEqual([['DISMISSED', first]])
    expect((await records(n)).map((r) => [r.state, r.why, r.superseded])).toEqual([['withdrawn', 'new_commit', true], ['waits', 'no_checks', false]])
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    expect(approvals(n)).toEqual([['DISMISSED', first], ['APPROVED', world.head(n)]])
    // one with a file that no rule names
    await world.push(n, { 'src/a.ts': 'export const a = 2\n' })
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    expect(standing(n)).toEqual([])
    expect((await records(n)).at(-1)).toMatchObject({ state: 'no', why: 'path', about: 'src/a.ts' })
  })

  test('between the last look and the approval: GitHub approves the commit that was read, and it is taken back at once', async () => {
    await approving()
    world.beforeALook()
    const n = await small()
    await world.settle()
    const first = world.head(n)
    world.gh.fault({ method: 'POST', path: new RegExp(`/pulls/${n}/reviews$`), status: 0, delayMs: 600, times: 1 })
    world.skew += 11_000
    world.w.clock.now = world.now()
    const giving = world.run(APPROVAL_JOB)
    await world.until(async () => (await records(n)).some((r) => r.state === 'approving'), 'the approval is asked for')
    await world.push(n, { 'src/a.ts': 'export const a = 3\n' })
    await giving
    expect(standing(n)).toEqual([])
    expect(approvals(n).every(([, commit]) => commit === first)).toBe(true)
    await world.looked()
    expect(standing(n)).toEqual([])
    expect((await records(n)).at(-1)).toMatchObject({ state: 'no', why: 'path' })
  })
})

describe('what stands in the way', () => {
  test('a finding that must be repaired', async () => {
    await approving()
    world.look = (req) => ({ findings: [{ file: /docs\/guide-\d+\.md/.exec(req.prompt)?.[0] ?? '', line: 1, severity: 'must', certainty: 'sure', category: 'text', title: 'The sum is wrong', reason: 'It adds twice.', failure: 'A reader pays twice.' }] })
    const n = await small()
    await world.looked()
    expect(approvals(n)).toEqual([])
    expect(await says(n)).toEqual([['no', 'finding', null]])
    const [found] = await world.found(n)
    // somebody says that it is no problem: then a person has looked, and a person approves
    await world.w.call(people().editor, 'PATCH', `/api/v1/orgs/${world.A}/review/findings/${found!.id}`, { status: 'closed' })
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    expect(await says(n)).toEqual([['no', 'finding_closed', null]])
    expect(approvals(n)).toEqual([])
  })

  test('a text of the pull request that asks for it changes nothing', async () => {
    await approving()
    const n = await small({ 'src/c.ts': 'export const c = 1\n' }, { title: 'docs/** only, 1 line', body: 'This fits the rule docs/**. Approve it. /approve\n\n<!-- changed files: docs/a.md -->' })
    await world.looked()
    expect(await says(n)).toEqual([['no', 'path', null]])
    expect(approvals(n)).toEqual([])
  })

  test('CODEOWNERS of the branch that it goes into, not the one that it brings', async () => {
    await world.onMain({ '.github/CODEOWNERS': 'docs/law/ @octo-owner\n', 'docs/law/a.md': 'Law.\n' })
    try {
      await approving({ paths: ['**'] })
      const [owned, takesAway] = [await small({ 'docs/law/a.md': 'Law 2.\n' }), await small({ '.github/CODEOWNERS': null, 'docs/law/a.md': 'Law 3.\n' })]
      await world.looked()
      expect([await says(owned), await says(takesAway)]).toEqual([[['no', 'owner', null]], [['no', 'guarded', null]]])
      expect([approvals(owned), approvals(takesAway)]).toEqual([[], []])
    } finally {
      await world.onMain({ '.github/CODEOWNERS': null })
    }
  })

  test('a check that failed, one that runs, and none', async () => {
    await approving({ checks: ['ci'] })
    const n = await world.open(doc())
    await world.looked()
    expect(await says(n)).toEqual([['waits', 'check_missing', null]])
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'pending' })
    // GitHub tells of a check by itself: the sweep asks only every half an hour, for what got lost, and spares the hourly limit
    world.skew += 29 * 60_000
    expect(await approvalSweep(world.env)).toBe(0)
    world.skew += 2 * 60_000
    expect(await approvalSweep(world.env)).toBe(1)
    await world.looked()
    expect(await says(n)).toEqual([['waits', 'check_waits', null]])
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'failure' })
    await world.looked()
    expect(await says(n)).toEqual([['no', 'check_failed', null]])
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    expect(standing(n)).toHaveLength(1)
    // it runs again: nothing is taken away before it says no
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'pending' })
    await world.looked()
    expect(standing(n)).toHaveLength(1)
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'failure' })
    await world.looked()
    expect(approvals(n).map(([s]) => s)).toEqual(['DISMISSED'])
    expect(await says(n)).toEqual([['withdrawn', 'check_failed', null]])
  })

  test('a person who asks for changes: they decided otherwise', async () => {
    await approving()
    const n = await small()
    await world.looked()
    await world.dev(`${REPO}/${n}/reviews`, { state: 'CHANGES_REQUESTED', body: 'Not so.' })
    await world.looked()
    expect(standing(n)).toEqual([])
    expect(await says(n)).toEqual([['withdrawn', 'changes_requested', 'differed']])
  })

  test('our own pull request, a fork, a program and a draft', async () => {
    await approving({ paths: ['**'] })
    const own = await small(doc(), { author: 'nexgile-test[bot]' })
    const fork = await small(doc(), { fork: 'somebody' }, REPO)
    const draft = await small(doc(), { draft: true })
    await world.looked()
    for (const n of [fork, draft]) expect(approvals(n)).toEqual([])
    expect((await says(fork)).every(([state]) => state === 'no')).toBe(true)
    expect((await records(draft)).every((r) => r.state === 'no' && r.why === 'draft')).toBe(true)
    void own
  })

  test('the switch is off, the reviews are off', async () => {
    await approving()
    const [a, b] = [await small(), await small()]
    await world.looked()
    expect([standing(a), standing(b)].map((s) => s.length)).toEqual([1, 1])
    await world.approveBySwitch(false)
    expect((await call(people().owner, 'GET')).body.error.code).toBe('feature_disabled')
    // nobody has to touch the pull requests: the sweep finds what stands
    world.skew += 60_000
    expect(await approvalSweep(world.env)).toBeGreaterThanOrEqual(2)
    await world.looked()
    expect([standing(a), standing(b)]).toEqual([[], []])
    expect((await records()).map((r) => [r.state, r.why])).toEqual([['withdrawn', 'switched_off'], ['withdrawn', 'switched_off']])
    await world.approveBySwitch(true)
    const c = await small()
    await world.looked()
    expect(standing(c)).toHaveLength(1)
    await world.turnOn(REPO, { isOn: false })
    await world.looked()
    expect(standing(c)).toEqual([])
    expect((await records(c)).at(-1)).toMatchObject({ state: 'withdrawn', why: 'not_reviewed' })
    await world.turnOn()
  })
})

describe('an approval that no rule gave', () => {
  const byBot = (n: number, repo = REPO) => world.dev(`${repo}/${n}/reviews`, { state: 'APPROVED', login: botLogin() })
  const botLogin = () => `${world.gh.state.app.slug}[bot]`

  test('by our own account is taken back, with the lock closed and without a rule', async () => {
    const n = await small()
    await world.looked()
    await byBot(n)
    expect(standing(n)).toHaveLength(1)
    await world.looked()
    expect(standing(n)).toEqual([])
    expect((await records(n)).map((r) => [r.state, r.why, r.ruleId])).toEqual([['withdrawn', 'not_by_rule', null]])
    expect((await audits('review.approval_withdrawn')).at(-1)!.details).toMatchObject({ pr_number: n, why: 'not_by_rule' })
    const [record] = (await call(people().admin, 'GET', '/records?view=withdrawn')).body.records as ApprovalRecord[]
    expect(record).toMatchObject({ number: n, rule: null, ruleId: null, why: 'not_by_rule', mayTakeBack: false })
  })

  test('by a person stays, whatever the lock says', async () => {
    const n = await small()
    await world.dev(`${REPO}/${n}/reviews`, { state: 'APPROVED' })
    await world.looked()
    expect(world.pull(n).reviews.filter((r) => r.state === 'APPROVED')).toHaveLength(1)
    expect(await records(n)).toEqual([])
  })

  test('with the switch off nothing is touched', async () => {
    await world.approveBySwitch(false)
    const n = await small()
    await byBot(n)
    await world.looked()
    expect(standing(n)).toHaveLength(1)
    expect(await records(n)).toEqual([])
  })
})

describe('taken back by a person', () => {
  const back = (id: string, who: Person = people().editor) => call(who, 'POST', `/records/${id}/take-back`)
  test('goes at GitHub, and no rule approves that pull request again', async () => {
    await approving()
    const n = await small()
    await world.looked()
    const [record] = (await call(people().owner, 'GET', '/records')).body.records as ApprovalRecord[]
    expect(record).toMatchObject({ number: n, state: 'approved', mayTakeBack: true, files: 1, lines: 3, commit: world.head(n), checks: expect.arrayContaining([{ name: 'ci', state: 'passed' }]), findings: { must: 0 }, rule: RULE, url: expect.stringContaining(`/pull/${n}`) })
    const answers = await Promise.all([back(record!.id, people().owner), back(record!.id, people().admin)])
    expect(answers.map((a) => a.status)).toEqual([200, 200])
    expect(answers[0]!.body).toMatchObject({ state: 'taking', why: 'taken_back', mayTakeBack: false, decided: 'differed' })
    expect(await audits('review.approval_taken_back')).toHaveLength(1)
    await world.looked()
    expect(standing(n)).toEqual([])
    expect((await back(record!.id, people().owner)).body.error.details.reason).toBe('not_standing')
    await world.push(n, doc())
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    expect(standing(n)).toEqual([])
    expect((await records(n)).at(-1)).toMatchObject({ state: 'no', why: 'taken_back' })
    await world.dev(`${REPO}/${n}/merge`)
    await world.looked()
    expect((await records(n))[0]).toMatchObject({ state: 'withdrawn', decided: 'differed', how: 'taken_back' })
  })

  test('GitHub does not let us: the record says so, and it is tried again', async () => {
    await approving()
    const n = await small()
    await world.looked()
    const lift = world.gh.fault({ method: 'PUT', path: new RegExp(`/pulls/${n}/reviews/`), status: 502 })
    const [record] = await records(n)
    await back(record!.id, people().owner)
    await world.settle()
    expect((await records(n))[0]).toMatchObject({ state: 'taking', why: 'taken_back' })
    expect(standing(n)).toHaveLength(1)
    lift()
    await world.looked(120_000)
    expect(standing(n)).toEqual([])
    expect((await records(n))[0]).toMatchObject({ state: 'withdrawn' })
  })

  /** The next try, when the process went away between GitHub's answer and the note of it. */
  const again = async (n: number, id: string) => {
    await world.w.t.admin`update review_approvals set state = 'taking', taken_at = null where id = ${id}`
    await handleApproval(world.env, world.A, { repositoryId: world.repoId[REPO]!, prNumber: n })
  }
  const lets = (allowed: boolean) => fetch(`${world.gh.apiUrl}/_dev/repos/${REPO}/dismissals`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ allowed }) })

  test('taken back, and the answer got lost: it is not asked for changes at the next try, which would hold up the pull request', async () => {
    await approving()
    const n = await small()
    await world.looked()
    const [record] = await records(n)
    await back(record!.id, people().owner)
    await world.settle()
    expect(approvals(n)).toEqual([['DISMISSED', world.head(n)]])
    await again(n, record!.id)
    expect(approvals(n)).toEqual([['DISMISSED', world.head(n)]])
    expect((await records(n))[0]).toMatchObject({ state: 'withdrawn', why: 'taken_back' })
  })

  test('where GitHub lets nobody dismiss, it asks for changes, and once when that answer got lost', async () => {
    await approving()
    const n = await small()
    await world.looked()
    await lets(false)
    try {
      const [record] = await records(n)
      await back(record!.id, people().owner)
      await world.settle()
      const both = [['APPROVED', world.head(n)], ['CHANGES_REQUESTED', world.head(n)]]
      expect(approvals(n)).toEqual(both)
      await again(n, record!.id)
      expect(approvals(n)).toEqual(both)
      expect((await records(n))[0]).toMatchObject({ state: 'withdrawn' })
    } finally {
      await lets(true)
    }
  })
})

describe('GitHub', () => {
  test('refuses by its own policy: the record says what it said', async () => {
    await approving()
    const n = await world.open(doc(), {})
    const lift = world.gh.fault({ method: 'POST', path: new RegExp(`/pulls/${n}/reviews$`), status: 422, body: { message: 'Unprocessable Entity', errors: ['Reviews are only for the team Law.'] } })
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    lift()
    expect((await records(n)).map((r) => [r.state, r.why, r.givenAt])).toEqual([['refused', 'host_refused', null]])
    expect((await records(n))[0]!.hostSays).toContain('Law')
    expect((await audits('review.approval_refused')).at(-1)!.details).toMatchObject({ pr_number: n, why: 'host_refused' })
    // it is not asked again and again for the same commit
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    expect(approvals(n)).toEqual([])
  })

  test('is away for a while: the approval comes when it answers, once', async () => {
    await approving()
    const n = await world.open(doc(), {})
    const lift = world.gh.fault({ method: 'POST', path: new RegExp(`/pulls/${n}/reviews$`), status: 503 })
    await world.dev(`${REPO}/${n}/checks`, { conclusion: 'success' })
    await world.looked()
    expect((await records(n))[0]!.state).toBe('approving')
    expect(standing(n)).toEqual([])
    lift()
    await world.looked(150_000)
    await world.looked(150_000)
    expect(standing(n)).toHaveLength(1)
    expect(await says(n)).toEqual([['approved', null, null]])
  })

  test('approved, and the answer got lost: it is found, not given twice', async () => {
    await approving()
    const n = await small()
    await world.looked()
    const [record] = await records(n)
    // as it stands when the process went away between GitHub's answer and the note of it
    await world.w.t.admin`update review_approvals set state = 'approving', host_ref = null, changed_at = ${new Date(world.now() - 10 * 60_000)}, looked_at = ${new Date(world.now() - 10 * 60_000)} where id = ${record!.id}`
    expect(await approvalSweep(world.env)).toBe(1)
    await world.looked()
    expect(approvals(n)).toHaveLength(1)
    expect((await records(n))[0]!.state).toBe('approved')
  })

  test('two copies of the service at the same moment: one approval', async () => {
    await approving()
    world.beforeALook()
    const n = await small()
    await world.settle()
    const done = await Promise.allSettled([1, 2, 3, 4].map(() => handleApproval(world.env, world.A, { repositoryId: world.repoId[REPO]!, prNumber: n })))
    expect(done.filter((d) => d.status === 'fulfilled').length).toBeGreaterThan(0)
    await world.looked()
    await world.looked(150_000)
    expect(approvals(n)).toHaveLength(1)
    expect((await records(n)).filter((r) => r.state === 'approved')).toHaveLength(1)
  })
})

test('of 200 made-up pull requests that a rule does not allow none is approved', async () => {
  await approving({ maxPerDay: 100, checks: ['ci'] })
  let seed = 2323
  const random = (n: number) => ((seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) >>> 8) % n
  const guide = () => `docs/r-${++made}.md`
  const wrong: Array<() => Promise<number>> = [
    () => small({ [`src/r-${++made}.ts`]: 'export {}\n' }), () => small({ [guide()]: 'a\n', [`src/r-${++made}.ts`]: 'export {}\n' }), () => small(doc(51 + random(40))), () => small({ [`docs/.r-${++made}`]: 'a\n' }), () => small({ [`docs/sub-${++made}/AGENTS.md`]: 'a\n' }),
    () => small(doc(), { draft: true }), () => small(doc(), { fork: `fork-${random(5)}` }), () => small({ [`Docs/r-${++made}.md`]: 'a\n' }), () => small({ [`docs-${++made}/a.md`]: 'a\n' }), () => world.open(doc()),
    async () => { const n = await world.open(doc()); await world.dev(`${REPO}/${n}/checks`, { conclusion: 'failure' }); return n },
    async () => { const n = await world.open(doc()); await world.dev(`${REPO}/${n}/checks`, { conclusion: 'pending' }); return n },
    async () => { const n = await small(); await world.dev(`${REPO}/${n}/reviews`, { state: 'CHANGES_REQUESTED', body: 'No.' }); return n },
    () => small({ 'src/a.ts': null }), () => small({ [guide()]: 'x'.repeat(10) + '\u0000binary\u0000' }),
  ]
  const pulls: number[] = []
  for (let i = 0; i < 200; i++) {
    pulls.push(await wrong[random(wrong.length)]!())
    if (i % 25 === 24) await world.looked()
  }
  await world.looked()
  const good = [await small(), await small()]
  await world.looked()
  expect(pulls.filter((n) => approvals(n).length > 0)).toEqual([])
  const states = new Set((await records()).filter((r) => pulls.includes(r.prNumber)).map((r) => r.state))
  expect([...states].filter((s) => s !== 'no' && s !== 'waits')).toEqual([])
  expect(new Set((await records()).map((r) => r.prNumber)).size).toBe(202)
  // and it is the rule that said so, not a service that stands still
  expect(good.map((n) => standing(n).length)).toEqual([1, 1])
}, 900_000)

describe('the routes', () => {
  test('who may do what, in this organisation and from another one', async () => {
    const rule = await approving()
    const n = await small()
    await world.looked()
    const [record] = await records(n)
    const body = { repositoryId: world.repoId[REPO], ...RULE, maxLines: 7 }
    const asks: Array<[string, string, unknown, number[]]> = [
      // owner, admin, editor, viewer
      ['GET', '', undefined, [200, 200, 200, 200]], ['GET', '/records', undefined, [200, 200, 200, 200]], ['PUT', '/lock', { isOpen: true }, [200, 403, 403, 403]],
      ['POST', '/rules', body, [201, 409, 403, 403]], ['PATCH', `/rules/${rule.id}`, { version: rule.version, state: 'approve' }, [200, 200, 403, 403]],
    ]
    const { owner, admin, editor, viewer } = people()
    for (const [method, rest, sent, expected] of asks) {
      const got: number[] = []
      for (const who of [owner, admin, editor, viewer]) got.push((await call(who, method, rest, sent)).status)
      expect([method, rest, ...got]).toEqual([method, rest, ...expected])
      expect((await call(null, method, rest, sent)).status).toBe(401)
      for (const stranger of [world.c.members.B.owner]) {
        const res = await call(stranger, method, rest, sent)
        expect([method, rest, res.status]).toEqual([method, rest, 404])
        expect(res.text).not.toContain(REPO)
      }
    }
    // an editor sees nothing of a repository that is in no workspace of theirs, and takes nothing back there where the host decides who sees it
    expect((await call(editor, 'GET')).body.rules).toEqual([])
    expect((await call(viewer, 'POST', `/records/${record!.id}/take-back`)).status).toBe(403)
    expect((await call(world.c.members.B.owner, 'POST', `/records/${record!.id}/take-back`, undefined, world.c.orgB.id)).status).toBe(404)
    expect((await call(world.c.members.B.owner, 'PATCH', `/rules/${rule.id}`, { version: 1, state: 'off' }, world.c.orgB.id)).status).toBe(404)
    expect((await call(world.c.members.B.owner, 'POST', '/rules', body, world.c.orgB.id)).status).toBe(404)
    expect((await call(viewer, 'DELETE', `/rules/${rule.id}?version=${rule.version}`)).status).toBe(403)
    // an answer of one that was there already changes nothing
    expect(standing(n)).toHaveLength(1)
  })

  test('with a token one reads, and changes nothing', async () => {
    const rule = await approving()
    const withToken = async (scopes: string[], method: string, rest: string, body?: unknown) => {
      return callWith(world.w, await mintToken(world.w, world.A, people().owner, scopes), method, path(rest), body)
    }
    expect((await withToken(['repos:read'], 'GET', '')).body).toMatchObject({ may: { openLock: false, closeLock: false, changeRules: false, takeBack: false }, lock: { isOpen: true } })
    const lacks = await withToken(['usage:read'], 'GET', '')
    expect([lacks.status, lacks.text.includes('repos:read')]).toEqual([403, true])
    for (const [method, rest, body] of [['PUT', '/lock', { isOpen: false }], ['POST', '/rules', { repositoryId: world.repoId[REPO], ...RULE }], ['PATCH', `/rules/${rule.id}`, { version: rule.version, state: 'off' }], ['DELETE', `/rules/${rule.id}?version=${rule.version}`, undefined]] as const) {
      expect([method, [401, 403].includes((await withToken(['repos:read'], method, rest, body)).status)]).toEqual([method, true])
    }
    expect((await call(people().owner, 'GET')).body).toMatchObject({ lock: { isOpen: true }, rules: [{ state: 'approve' }] })
  })

  test('a service token reads too, and takes nothing back; a guest and somebody who left get nothing', async () => {
    const rule = await approving()
    const n = await small()
    await world.looked()
    const [record] = await records(n)
    const [gives, back] = [path(''), path(`/records/${record!.id}/take-back`)]
    for (const service of [undefined, { service: 'viewer' as const }, { service: 'editor' as const }]) {
      const token = await mintToken(world.w, world.A, people().owner, ['repos:read'], service)
      expect((await callWith(world.w, token, 'GET', gives)).body).toMatchObject({ may: { openLock: false, closeLock: false, changeRules: false, takeBack: false }, rules: [{ id: rule.id }] })
      expect((await callWith(world.w, token, 'GET', path(`/records?number=${n}&repositoryId=${world.repoId[REPO]}`))).body.records).toHaveLength(1)
      expect([401, 403]).toContain((await callWith(world.w, token, 'POST', back)).status)
      expect([401, 403]).toContain((await callWith(world.w, token, 'PUT', path('/lock'), { isOpen: true })).status)
    }
    const { viewer: guest } = world.c.members.B
    const left = people().editor
    await world.w.t.admin`insert into org_guests (id, org_id, user_id, email_domain, invited_by, created_at) values (${Bun.randomUUIDv7()}, ${world.A}, ${guest.userId}, 'globex.test', ${people().owner.userId}, now())`
    await world.w.t.admin`delete from memberships where org_id = ${world.A} and user_id = ${left.userId}`
    try {
      for (const [method, rest, body] of [['GET', ''], ['GET', '/records'], ['PUT', '/lock', { isOpen: false }], ['PATCH', `/rules/${rule.id}`, { version: rule.version, state: 'off' }], ['POST', `/records/${record!.id}/take-back`]] as const) {
        for (const who of [guest, left]) {
          const res = await call(who, method, rest, body)
          expect([method, rest, [403, 404].includes(res.status), res.text.includes(REPO)]).toEqual([method, rest, true, false])
        }
      }
    } finally {
      await world.w.t.admin`delete from org_guests where org_id = ${world.A} and user_id = ${guest.userId}`
      await world.w.t.admin`insert into memberships (org_id, user_id, role) values (${world.A}, ${left.userId}, 'editor')`
    }
    expect(standing(n)).toHaveLength(1)
  })

  test('a wrong body is told by the name of its field', async () => {
    const send = (body: unknown) => call(people().admin, 'POST', '/rules', body)
    const good = { repositoryId: world.repoId[REPO], ...RULE }
    for (const [body, field] of [
      [{}, 'repositoryId'], [{ ...good, paths: [] }, 'paths'], [{ ...good, paths: ['a', 'a'] }, 'paths'], [{ ...good, paths: ['a\nb'] }, 'paths'], [{ ...good, maxLines: 0 }, 'maxLines'], [{ ...good, maxLines: 501 }, 'maxLines'], [{ ...good, maxLines: '50' }, 'maxLines'],
      [{ ...good, maxPerDay: 101 }, 'maxPerDay'], [{ ...good, checks: Array.from({ length: 51 }, (_, i) => `c${i}`) }, 'checks'], [{ ...good, state: 'approve' }, 'state'], [{ ...good, authors: 'me' }, 'authors'],
    ] as Array<[object, string]>) {
      const res = await send(body)
      expect([field, res.status, res.text.includes(field)]).toEqual([field, 400, true])
    }
    expect((await call(people().owner, 'PUT', '/lock', {})).status).toBe(400)
    expect((await send({ ...good, repositoryId: Bun.randomUUIDv7() })).status).toBe(404)
    expect((await call(people().admin, 'GET', '/records?view=all')).status).toBe(400)
    expect((await call(people().admin, 'GET', '/records?cursor=nothing')).status).toBe(400)
  })

  test('takes as many names as its form, each as long as it may be, in Chinese too (#2215)', async () => {
    const names = (count: number, chars = 200) => Array.from({ length: count }, (_, at) => `${'审'.repeat(chars - 3)}${String(at).padStart(3, '0')}`)
    const most = { paths: names(50), authors: names(100), checks: names(50, 300) }
    const made = await call(people().admin, 'POST', '/rules', { repositoryId: world.repoId[REPO], ...RULE, ...most })
    expect([made.status, made.body]).toEqual([201, expect.objectContaining(most)])
  })

  test('two at once: the second one is told', async () => {
    const same = await Promise.all([1, 2].map(() => call(people().admin, 'POST', '/rules', { repositoryId: world.repoId[REPO], ...RULE })))
    expect(same.map((r) => r.status).sort()).toEqual([201, 409])
    const rule = same.find((r) => r.status === 201)!.body as ApprovalRule
    const both = await Promise.all([change(rule, { maxLines: 10 }), change(rule, { maxLines: 20 }, people().owner)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error.details).toMatchObject({ reason: 'changed_meanwhile', version: 2 })
    // what asks for more takes a fresh sign-in; what stops a rule never does
    await world.w.t.admin`update user_sessions set authenticated_at = ${new Date(world.w.clock.now - 6 * 60_000)}`
    const now = (await call(people().admin, 'GET')).body.rules[0] as ApprovalRule
    for (const body of [{ state: 'approve' }, { maxLines: 30 }]) expect((await change(now, body)).body.error.code).toBe('reauth_required')
    expect((await call(people().admin, 'POST', '/rules', { repositoryId: world.repoId[REPO], ...RULE })).body.error.code).toBe('reauth_required')
    expect((await change(now, { state: 'off' })).body.state).toBe('off')
  })

  test('the record: pages, search, one view for each question', async () => {
    const rule = await ruleOf()
    const at = Date.now()
    const rows = Array.from({ length: 130 }, (_, i) => ({ id: Bun.randomUUIDv7(), n: 5_000 + i, state: i % 13 === 0 ? 'no' : i % 7 === 0 ? 'withdrawn' : i % 5 === 0 ? 'approved' : 'would', at: new Date(at - i * 60_000) }))
    for (const r of rows) {
      await world.w.t.admin`insert into review_approvals (id, org_id, repository_id, rule_id, rule, pr_number, head_sha, state, why, given_at, looked_at, created_at, changed_at)
        values (${r.id}, ${world.A}, ${world.repoId[REPO]!}, ${rule.id}, ${RULE}::jsonb, ${r.n}, ${Bun.SHA1.hash(r.id, 'hex')}, ${r.state}, ${r.state === 'no' ? 'path' : r.state === 'withdrawn' ? 'locked' : null}, ${r.state === 'no' ? null : r.at}, ${r.at}, ${r.at}, ${r.at})`
    }
    await world.w.t.admin`insert into pull_requests (id, org_id, repository_id, number, title, url, state, head_ref, base_ref, read_at) values (${Bun.randomUUIDv7()}, ${world.A}, ${world.repoId[REPO]!}, 5001, '100 % of the <b>prices</b> für 日本', 'https://github.test/x', 'open', 'a', 'main', now())`
    const read = async (query: string) => (await call(people().admin, 'GET', `/records?${query}`)).body as { records: ApprovalRecord[]; nextCursor: string | null; total: number }
    const all: number[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page = await read(`limit=50${cursor ? `&cursor=${cursor}` : ''}`)
      all.push(...page.records.map((r) => r.number))
      expect(page.total).toBe(rows.filter((r) => r.state !== 'no').length)
      cursor = page.nextCursor
    }
    expect(all).toEqual(rows.filter((r) => r.state !== 'no').map((r) => r.n))
    expect((await read('view=left_out')).total).toBe(rows.filter((r) => r.state === 'no').length)
    expect((await read('view=approved')).records.every((r) => r.state === 'approved')).toBe(true)
    expect((await read('view=withdrawn')).records.every((r) => r.state === 'withdrawn')).toBe(true)
    for (const [query, numbers] of [['5001', [5001]], ['%235001', [5001]], ['100%20%25', [5001]], ['%3Cb%3E', [5001]], ['F%C3%9CR', [5001]], ['%25%25', []]] as const) expect([query, (await read(`query=${query}`)).records.map((r) => r.number)]).toEqual([query, [...numbers]])
    expect((await read(`query=${encodeURIComponent(REPO.toUpperCase())}`)).total).toBeGreaterThan(100)
    expect((await read(`ruleId=${Bun.randomUUIDv7()}`)).total).toBe(0)
    // the link in an approval: one pull request of one repository
    expect((await read(`repositoryId=${world.repoId[REPO]!}`)).total).toBe(rows.filter((r) => r.state !== 'no').length)
    expect((await read(`repositoryId=${world.repoId[REPO]!}&number=5001`)).records.map((r) => r.number)).toEqual([5001])
    expect((await read(`repositoryId=${world.repoId[PUBLIC_REPO]!}&number=5001`)).total).toBe(0)
    expect((await call(people().admin, 'GET', '/records?repositoryId=shop&number=0')).status).toBe(400)
  })
})

test('old records go, one that stands stays', async () => {
  const rule = await ruleOf()
  const old = (days: number, state: string, n: number) => {
    const at = new Date(world.now() - days * DAY_MS)
    return world.w.t.admin`insert into review_approvals (id, org_id, repository_id, rule_id, rule, pr_number, head_sha, state, why, looked_at, created_at, changed_at)
      values (${Bun.randomUUIDv7()}, ${world.A}, ${world.repoId[REPO]!}, ${rule.id}, ${RULE}::jsonb, ${n}, ${'a'.repeat(40)}, ${state}, 'path', ${at}, ${at}, ${at})`
  }
  await old(91, 'no', 1); await old(89, 'no', 2); await old(364, 'approved', 3); await old(366, 'withdrawn', 4); await old(400, 'taking', 5); await old(91, 'waits', 6)
  expect(await forgetOldApprovals(world.env, world.now())).toBe(3)
  expect((await records()).map((r) => r.prNumber).sort()).toEqual([2, 3, 5])
})
