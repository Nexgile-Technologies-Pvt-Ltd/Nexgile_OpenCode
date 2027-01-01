/**
 * Approving small pull requests by a rule (PRQ-9) on GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center on PostgreSQL: the same tests on each. Each
 * host is a made-up one that refuses what the real one refuses (`host-review-world.ts`). The rules themselves are in review-approvals.
 * Run by `bun run test:platform review-hosts-approvals`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test, onTestFinished } from 'bun:test'
import { approvalSweep } from '../approvals/job.ts'
import { APPROVAL_MARK } from '../host.ts'
import { wordsOfHost, type HostWords } from '../hosts/words.ts'
import { approvalCalls } from './approval-calls.ts'
import { HostReviewWorld, OTTO, REVIEWED_HOSTS, type Opened, type ReviewHostDriver, type Writer } from './host-review-world.ts'
import type { Said } from './review-world.ts'

setDefaultTimeout(60_000)

const world = new HostReviewWorld()
const { people, call, audits, records, says, lock, ruleOf, watched, change, approving, fresh } = approvalCalls(world)
const FILES = { 'docs/guide.md': 'A guide.\n', 'src/orders.ts': 'export const orders = 1\n' }
let made = 0
const doc = () => ({ [`docs/guide-${++made}.md`]: `One line of ${made}.\n` })
const VERA: Writer = { id: '7003', name: 'vera' }
/** Where a host is asked who pushed. The comments of Bitbucket Data Center are in the same list, asked for 500 at once. */
const PUSHES = /\/(?:activity|events|pushes)(?:\?|$)|\/activities\?limit=100$/
const MISTAKE: Said = { file: 'src/orders.ts', line: 1, code: 'export const orders = 2', severity: 'must', certainty: 'sure', category: 'correctness', title: 'Two orders are one too many', reason: 'There is one.', failure: 'orders is 2.' }

beforeAll(async () => {
  await world.start('approve-hosts')
}, 120_000)
afterAll(async () => {
  expect(await world.close()).toEqual([])
}, 60_000)
beforeEach(fresh)

describe.each(REVIEWED_HOSTS)('%s', (name, connect) => {
  let h: ReviewHostDriver
  let words: HostWords
  const isGitHub = name === 'GitHub'
  /** Hosts whose own account is that of a person, or may be: nobody can say who pressed the button. */
  const mayBeAPerson = name === 'Azure DevOps'
  const kept = (n: number) => says(n, h.fullName)
  const given = (n: number) => h.approved(n)
  const passes = (ms: number) => {
    world.skew += ms
    world.w.clock.now = Math.max(world.w.clock.now, world.now())
  }
  /** A look at everything that waits, as one comes by itself: every few minutes, at GitHub every half an hour. */
  const later = async (ms = (isGitHub ? 31 : 10) * 60_000) => {
    passes(ms)
    await approvalSweep(world.env)
    return world.looked()
  }
  /** What stands in the pull request about approvals by rules: in the approval itself at GitHub, in one comment elsewhere. */
  const texts = (n: number) => (isGitHub ? world.pull(n, h.fullName).reviews.map((r) => r.body ?? '') : h.said(n)).filter((s) => s.startsWith(words.hidden(APPROVAL_MARK)))
  const small = async (files: Record<string, string | null> = doc(), more: Opened = {}) => {
    const n = await world.pr(h, files, more)
    await h.ci(n, 'passed')
    return n
  }

  beforeAll(async () => {
    h = await connect(world, FILES)
    words = wordsOfHost(h.product)
    await world.turnOn(h.fullName)
    await world.approveBySwitch(true)
    if (isGitHub) await fetch(`${world.gh.apiUrl}/_dev/repos/${h.fullName}/collaborators`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: world.gh.state.fixtures.users[0]!.login, role: 'write' }) })
    await h.hook()
  }, 60_000)
  beforeEach(() => h.repair())
  afterAll(() => world.leave(h))

  test('watches first, approves this commit once afterwards, and says by which rule', async () => {
    const rule = await ruleOf({}, h.fullName)
    const n = await small()
    expect(await world.looked()).toEqual([])
    expect([await kept(n), given(n), texts(n)]).toEqual([[['would', null, null]], [], []])
    await watched(rule)
    await lock(true)
    expect((await change(rule, { state: 'approve' })).body.state).toBe('approve')
    await later()
    const [mine, ...more] = given(n)
    expect([await kept(n), more]).toEqual([[['approved', null, null]], []])
    expect([null, world.newest(h, n)]).toContain(mine!.commit)
    const [text, ...others] = texts(n)
    expect(others).toEqual([])
    expect(text).toContain('**Approved by a rule of the organisation, not by a person**: only `docs/**`')
    expect(text).toContain(`?approval=${h.repositoryId}:${n}`)
    expect((await audits('review.approval_given')).at(-1)).toMatchObject({ type: 'system', details: { pr_number: n, commit: world.newest(h, n), rule_id: rule.id } })
    await later()
    await later()
    expect([given(n).length, texts(n).length]).toEqual([1, 1])
    // a person merges it: the record knows that they agreed
    h.end(n, 'merged')
    await h.tell(n, 'merged')
    await later()
    expect(await kept(n)).toEqual([['approved', null, 'agreed']])
  })

  test('a look comes with every round of the first hour, however short ago the last one was; GitHub tells by itself', async () => {
    await approving({}, h.fullName)
    const n = await world.pr(h, doc())
    await h.ci(n, 'running')
    await later()
    expect((await records(n, h.fullName))[0]!.state).toBe('waits')
    passes(20_000)
    expect(await approvalSweep(world.env)).toBe(isGitHub ? 0 : 1)
    await world.looked()
    // in the second hour the looks become rarer: ten minutes apart after two hours
    passes(2 * 3_600_000)
    expect(await approvalSweep(world.env)).toBe(1)
    await world.looked()
    passes(9 * 60_000)
    expect(await approvalSweep(world.env)).toBe(0)
  })

  test('a new commit takes the approval away, and is looked at anew', async () => {
    await approving({}, h.fullName)
    const n = await small()
    await later()
    expect(given(n)).toHaveLength(1)
    await world.commit(h, n, { 'src/orders.ts': 'export const orders = 1 // one\n' })
    await h.ci(n, 'passed')
    await world.looked()
    await later()
    expect(given(n)).toEqual([])
    expect(await kept(n)).toEqual([['withdrawn', 'new_commit', null], ['no', 'path', null]])
    await world.commit(h, n, { 'src/orders.ts': FILES['src/orders.ts'] })
    await h.ci(n, 'passed')
    await world.looked()
    await later()
    expect((await records(n, h.fullName)).at(-1)).toMatchObject({ state: 'approved', headSha: world.newest(h, n) })
    expect(given(n)).toHaveLength(1)
  })

  test('a rule for certain accounts looks at who pushed, not only at who opened it', async () => {
    await h.mayPush(VERA, true)
    await approving({ authors: [h.loginOf(VERA)] }, h.fullName)
    const last = async (n: number) => {
      await h.ci(n, 'passed')
      await world.looked()
      await later()
      const record = (await records(n, h.fullName)).at(-1)!
      expect([record.headSha, given(n).length]).toEqual([world.newest(h, n), record.state === 'approved' ? 1 : 0])
      return [record.state, record.why, record.about]
    }
    const n = await world.pr(h, doc(), { who: VERA })
    expect(await last(n)).toEqual(['approved', null, null])
    await world.commit(h, n, doc(), { who: VERA })
    expect(await last(n)).toEqual(['approved', null, null])
    // somebody else who may write there puts a commit on the branch
    await world.commit(h, n, doc(), { who: OTTO })
    expect(await last(n)).toEqual(['no', 'pusher', h.loginOf(OTTO)])
    // it stays in the pull request, whoever pushes after it
    await world.commit(h, n, doc(), { who: VERA })
    expect(await last(n)).toEqual(['no', 'pusher', h.loginOf(OTTO)])
    await world.commit(h, n, doc(), { who: VERA, force: true })
    expect(await last(n)).toEqual(['approved', null, null])
    // and in the place of everything that was there
    await world.commit(h, n, doc(), { who: OTTO, force: true })
    expect(await last(n)).toEqual(['no', 'pusher', h.loginOf(OTTO)])
  })

  test('who pushed before the opening counts where the code host tells it', async () => {
    await h.mayPush(VERA, true)
    await approving({ authors: [h.loginOf(VERA)] }, h.fullName)
    const n = await small(doc(), { who: VERA, pushedBy: OTTO })
    await later()
    if (name.startsWith('Bitbucket')) expect(await kept(n)).toEqual([['approved', null, null]])
    else expect([await kept(n), given(n)]).toEqual([[['no', 'pusher', null]], []])
  })

  test('a push that more than a hundred others followed counts as well', async () => {
    await h.mayPush(VERA, true)
    await approving({ authors: [h.loginOf(VERA)] }, h.fullName)
    const [theirs, all] = [await world.pr(h, doc(), { who: VERA }), await world.pr(h, doc(), { who: VERA })]
    for (const [n, who] of [[theirs, OTTO], [all, VERA]] as const) {
      await h.push(n, doc(), { who })
      const [after, before] = h.git.history(h.branch(n), 2).map((c) => c.sha) as [string, string]
      // there and back, without a commit more
      h.git.moveAlong(h.branch(n), Array.from({ length: 120 }, (_, i) => (i % 2 === 0 ? before : after)), h.loginOf(VERA))
      await world.commit(h, n, doc(), { who: VERA })
      await h.ci(n, 'passed')
    }
    await world.looked()
    await later()
    expect([(await records(theirs, h.fullName)).at(-1), given(theirs)]).toEqual([expect.objectContaining({ state: 'no', why: 'pusher', about: h.loginOf(OTTO) }), []])
    expect([(await records(all, h.fullName)).at(-1), given(all).length]).toEqual([expect.objectContaining({ state: 'approved', headSha: world.newest(h, all) }), 1])
  })

  test('without an answer about the pushes a rule for certain accounts waits, and one for everybody does not', async () => {
    await h.mayPush(VERA, true)
    await approving({ authors: [h.loginOf(VERA)] }, h.fullName)
    h.fail(PUSHES, 403, { times: 99 })
    const n = await small(doc(), { who: VERA })
    await later()
    expect([await kept(n), given(n)]).toEqual([[['waits', 'pushers_unknown', null]], []])
    h.repair()
    await later()
    expect([await kept(n), given(n).length]).toEqual([[['approved', null, null]], 1])
    await fresh()
    await approving({ paths: ['docs/**', 'src/**'] }, h.fullName)
    h.fail(PUSHES, 403, { times: 99 })
    const any = await small(doc(), { who: VERA, pushedBy: OTTO })
    await later()
    h.repair()
    expect([await kept(any), given(any).length]).toEqual([[['approved', null, null]], 1])
  })

  test('approves nothing without a check, while one runs, or when one failed; and takes it back when a check fails afterwards', async () => {
    await approving({}, h.fullName)
    const n = await world.pr(h, doc())
    await later()
    expect([await kept(n), given(n)]).toEqual([[['waits', 'no_checks', null]], []])
    await h.ci(n, 'running')
    await later()
    expect([await kept(n), given(n)]).toEqual([[['waits', 'check_waits', null]], []])
    await h.ci(n, 'failed')
    await later()
    expect([await kept(n), given(n)]).toEqual([[['no', 'check_failed', null]], []])
    await h.ci(n, 'passed')
    await later(20 * 60_000)
    expect([await kept(n), given(n).length]).toEqual([[['approved', null, null]], 1])
    await h.ci(n, 'failed')
    await later()
    await later()
    expect([await kept(n), given(n)]).toEqual([[['withdrawn', 'check_failed', null]], []])
  })

  test('what a policy or a status said before the last push says nothing about it', async () => {
    const { loose } = h
    if (!loose) return
    await approving({}, h.fullName)
    const n = await world.pr(h, doc())
    loose.build(n, 'passed')
    onTestFinished(() => loose.noPolicy())
    await later()
    expect([await kept(n), given(n).length]).toEqual([[['approved', null, null]], 1])
    // the policy goes on showing the build of the commit before
    await world.commit(h, n, doc())
    await later()
    await later()
    expect([(await kept(n)).at(-1), given(n)]).toEqual([['waits', 'check_waits', null], []])
    loose.build(n, 'passed')
    await later()
    expect([(await kept(n)).at(-1), given(n).length]).toEqual([['approved', null, null], 1])

    const other = await world.pr(h, doc())
    loose.build(other, 'passed')
    loose.showBuilds(false)
    try {
      await later()
      expect([await kept(other), given(other)]).toEqual([[['no', 'checks_unknown', null]], []])
    } finally {
      loose.showBuilds(true)
    }
  })

  test('a status without its push counts when it came after the last one', async () => {
    const { loose } = h
    if (!loose) return
    await approving({ checks: ['tests'] }, h.fullName)
    const n = await world.pr(h, doc())
    loose.status(n, 'tests')
    await later()
    expect([await kept(n), given(n).length]).toEqual([[['approved', null, null]], 1])
    await world.commit(h, n, doc())
    await later()
    await later()
    expect([(await kept(n)).at(-1), given(n)]).toEqual([['waits', 'check_missing', null], []])
    loose.status(n, 'tests')
    await later()
    expect(given(n)).toHaveLength(1)
  })

  test('approves nothing of a draft, of a fork, outside its files, or with a finding of the review', async () => {
    await approving({}, h.fullName)
    const [draft, fork, elsewhere] = [await small(doc(), { draft: true }), await small(doc(), { fork: true }), await small({ 'src/orders.ts': 'export const orders = 3\n' })]
    await world.settle()
    world.look = () => ({ findings: [MISTAKE] })
    const wrong = await small({ 'src/orders.ts': 'export const orders = 2\n' })
    await later()
    for (const n of [draft, fork, elsewhere, wrong]) expect([n, given(n), (await kept(n)).map(([state]) => state).filter((s) => s !== 'no' && s !== 'waits')]).toEqual([n, [], []])
    // the same finding under a rule that takes the file
    await approving({ paths: ['src/**'] }, h.fullName)
    await later(20 * 60_000)
    expect([given(wrong), (await records(wrong, h.fullName)).at(-1)]).toEqual([[], expect.objectContaining({ state: 'no', why: 'finding' })])
  })

  test('closing the lock takes it back, and so does a person', async () => {
    await approving({}, h.fullName)
    const [a, b] = [await small(), await small()]
    await later()
    expect([given(a).length, given(b).length]).toEqual([1, 1])
    const record = (await records(a, h.fullName))[0]!
    expect((await call(people().editor, 'POST', `/records/${record.id}/take-back`)).status).toBeLessThan(400)
    await world.looked()
    expect([given(a), given(b).length, await kept(a)]).toEqual([[], 1, [['withdrawn', 'taken_back', 'differed']]])
    await lock(false, people().admin)
    await world.looked()
    expect([given(a), given(b), await kept(b)]).toEqual([[], [], [['withdrawn', 'locked', null]]])
    // GitHub keeps it with the approval that was dismissed
    if (!isGitHub) expect(texts(b)).toEqual([expect.stringContaining('**The approval by a rule was taken back**: an owner or admin locked approvals by rules')])
    await later()
    expect([given(a), given(b)]).toEqual([[], []])
  })

  test('is away while it is asked: one approval when it answers again', async () => {
    await approving({}, h.fullName)
    world.beforeALook()
    const n = await small()
    await world.settle()
    h.fail(/reviews$|approve$|reviewers\/|participants\//, 503, { times: 3 })
    await later()
    h.repair()
    await later()
    await later()
    expect([await kept(n), given(n).length]).toEqual([[['approved', null, null]], 1])
  })

  if (!isGitHub)
    test('with an account that may not approve the record says so, and nothing is asked again and again', async () => {
      await approving({}, h.fullName)
      world.beforeALook()
      const n = await small()
      await world.settle()
      expect(given(n)).toEqual([])
      // on Bitbucket Data Center whoever reads may approve: a plugin there may refuse it
      if (name === 'Bitbucket Data Center') h.fail(/participants\//, 403, { method: 'PUT', times: 9 })
      else h.weaken(name === 'Azure DevOps' ? 'read' : 'comment')
      await later()
      const [record] = await records(n, h.fullName)
      expect([record!.state, given(n)]).toEqual(['refused', []])
      expect(record!.hostSays?.length ?? 0).toBeGreaterThan(0)
      h.repair()
      h.weaken('all')
    })

  if (!isGitHub)
    test('an approval that no rule gave goes only where the account is a program', async () => {
      const n = await small()
      await world.settle()
      h.approvedByHand(n)
      await ruleOf({}, h.fullName)
      await world.looked()
      await later()
      expect(given(n).length).toBe(mayBeAPerson ? 1 : 0)
      expect((await records(n, h.fullName)).filter((r) => r.why === 'not_by_rule').length).toBe(mayBeAPerson ? 0 : 1)
    })
})
