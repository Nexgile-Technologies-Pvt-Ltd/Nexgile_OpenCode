/**
 * The automatic review of pull requests (PRQ-1) when something fails: the model, the runner, GitHub, the limits of cost and places, and a service that is
 * killed, stopped, or runs twice. Nothing is lost, nothing stands there twice, and what did not work is said in words. Run by `bun run test:platform review`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DbUnavailableError } from '@nexgile/db'
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { forgetRunnerWorkspace } from '../../specs/agent-jobs/runner-workspace.ts'
import { agentSpendToday } from '../../specs/agent-jobs/limits.ts'
import { useBudgets } from '../../modules/usage/budget-gate.ts'
import { BUDGET_ENDED } from '../../modules/usage/runner-spending.ts'
import { ask, NoAnswer, noAnswerOf } from '../ask.ts'
import { forgetOldReviews, forgetOldRules } from '../retention.ts'
import { handOnReviews, resetReviewsForTests, reviewsHere, reviewsIdle, runReview } from '../run.ts'
import { fencedJson, isLook, REPO, ReviewWorld, type Said } from './review-world.ts'

setDefaultTimeout(90_000)

const world = new ReviewWorld()
const BEFORE = `export function firstWord(text: string): string {
  return text.split(' ')[0]!
}
`
const AFTER = `export function firstWord(text?: string): string {
  return text.split(' ')[0]!
}
`
const MISSING: Said = { file: 'src/words.ts', line: 2, code: "  return text.split(' ')[0]!", severity: 'must', certainty: 'sure', category: 'correctness', title: 'No text at all crashes', reason: '`text` may be missing now.', failure: 'firstWord() throws.', suggestion: "  return (text ?? '').split(' ')[0]!" }
const change = (i: string | number = 'x') => ({ 'src/words.ts': AFTER, [`src/more-${i}.ts`]: `export const more = '${i}'\n` })
/** One comment, one summary, and one check that is done, for the newest commit. */
const once = (n: number) => ({ comments: world.comments(n).filter((c) => !c.answers).length, summaries: world.summaries(n).length, checks: world.checks(n).map((c): string => c.status) })
const ONCE = { comments: 1, summaries: 1, checks: ['completed'] }
const api = (n: number, rest: string) => new RegExp(`/repos/${REPO}/pulls/${n}${rest}$`)

beforeAll(async () => {
  await world.start('trouble')
  await world.onMain({ 'src/words.ts': BEFORE })
  await world.turnOn()
}, 120_000)
afterAll(async () => {
  expect(await world.close()).toEqual([])
})
beforeEach(async () => {
  await world.clean()
  world.env.limits.tries = 1
  forgetRunnerWorkspace()
})

/** Runs what is due, then lets the time go on, until nothing is open any more. */
async function toTheEnd(n: number, stepMs = 61_000): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await world.settle()
    const rows = await world.rows(n)
    if (rows.length > 0 && rows.every((r) => !['queued', 'running'].includes(r.status))) return void (await world.settle())
    world.skew += stepMs
  }
  const jobs = await world.w.t.admin`select kind, status, attempts, run_at as at, last_error as error from jobs where kind like 'review.%' and status in ('queued', 'failed', 'running') order by run_at limit 5`
  throw new Error(`the review of #${n} did not end: ${JSON.stringify({ rows: await world.rows(n), jobs, now: new Date(world.now()) })}`)
}

describe('the model', () => {
  test.each([
    ['an answer without the list', 'All is fine.'],
    ['an answer that stops in the middle of a sentence', fencedJson({ findings: [MISSING] }).slice(0, 120)],
    ['an answer in another shape', '```json\n["a", 1]\n```'],
    ['no word at all', ''],
    ['a turn that failed', { ok: false, error: 'turn_failed', detail: '429', reply: undefined }],
    ['a turn that took too long', { ok: false, error: 'timeout', reply: undefined }],
  ])('%s: the question is put once more, and the second answer counts', async (_, first) => {
    let n = 0
    world.look = () => (++n === 1 ? (first as string) : { findings: [MISSING] })
    const pr = await world.open(change())
    await toTheEnd(pr)
    const [row] = await world.rows(pr)
    expect(row).toMatchObject({ status: 'completed', costUsd: 0.03 })
    expect(new Set(world.requests.map((r) => r.jobId)).size).toBe(3)
    expect(once(pr)).toEqual(ONCE)
  })

  test('two useless answers: the check is neutral, and the summary says that the review did not come to its end', async () => {
    world.look = () => 'I would say it is fine.'
    const pr = await world.open(change())
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'unreadable_answer', costUsd: 0.02 })
    expect(world.requests).toHaveLength(2)
    expect(world.checks(pr).map((c) => [c.conclusion, c.output!.title])).toEqual([['neutral', 'The review did not come to its end']])
    expect(world.summaries(pr)).toHaveLength(1)
    expect(world.summaries(pr)[0]).toContain('The AI model did not give an answer that could be used.')
    // the next commit begins anew, and the same summary says what it found
    world.look = () => ({ findings: [MISSING] })
    await world.push(pr, { 'src/more-x.ts': 'export const more = 2\n' })
    await toTheEnd(pr)
    expect(once(pr)).toEqual(ONCE)
    expect(world.summaries(pr)[0]).not.toContain('did not come to its end')
  })

  test('the second look fails: what the first one found is not shown as if it were true, and the summary says that something is missing', async () => {
    world.look = () => ({ findings: [MISSING] })
    world.check = () => ''
    const pr = await world.open(change())
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'unreadable_answer' })
    expect(world.comments(pr)).toEqual([])
    expect(world.summaries(pr)[0]).toContain('**This review did not come to its end.**')
    expect(world.summaries(pr)[0]).not.toContain('No text at all crashes')
    expect(world.requests.filter(isLook)).toHaveLength(1)
  })

  test('the limit of cost: it ends in words at once, and what was spent is right', async () => {
    world.look = () => ({ ok: false, error: 'cost_limit', reply: undefined, usage: { model: 'deepseek-chat', inputTokens: 90_000, outputTokens: 10, costUsd: 1.4 } })
    const pr = await world.open(change())
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'pr_cost_limit', costUsd: 1.4, inputTokens: 90_000 })
    expect(world.requests).toHaveLength(1)
    expect(world.summaries(pr)[0]).toContain('It reached what the reviews of this pull request may cost.')
  })

  test('without an AI connection the check says so, and nothing is asked', async () => {
    const [policy] = (await world.w.t.admin`select default_connection_slug as slug from org_ai_policies where org_id = ${world.A}`) as Array<{ slug: string }>
    await world.w.t.admin`update org_ai_policies set default_connection_slug = null where org_id = ${world.A}`
    const pr = await world.open(change())
    await toTheEnd(pr)
    await world.w.t.admin`update org_ai_policies set default_connection_slug = ${policy!.slug} where org_id = ${world.A}`
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'skipped', reason: 'no_ai_connection', costUsd: 0 })
    expect(world.checks(pr).map((c) => c.conclusion)).toEqual(['skipped'])
    expect([world.requests, world.summaries(pr)]).toEqual([[], []])
  })

  test('a budget in money that is used up: the review is left out and says why, before it began and in the middle (CTL-1)', async () => {
    const end = { scope: 'organization', work: 'review', period: 'month', amountUsd: 5, resetsAt: new Date(world.now()).toISOString(), timeZone: 'UTC' } as const
    const asked: unknown[] = []
    useBudgets({ endFor: async (_tx, what) => (asked.push(what), end as never), requireRoom: async () => {} })
    try {
      const pr = await world.open(change('budget'))
      await toTheEnd(pr)
      expect((await world.rows(pr))[0]).toMatchObject({ status: 'skipped', reason: 'budget_ended', costUsd: 0 })
      expect(asked[0]).toEqual({ userId: null, work: 'review' })
      expect([world.requests, world.checks(pr).map((c) => c.conclusion)]).toEqual([[], ['skipped']])
      expect(world.checks(pr)[0]!.output?.summary).toContain('The budget of this organisation is used up.')
    } finally {
      useBudgets(null)
    }
    expect(noAnswerOf(new RunnerCallError('refused', 'The budget of the organisation is used up.', BUDGET_ENDED))).toMatchObject({ kind: 'end', reason: 'budget_ended' })
  })

  test('the limit of a day: a review waits while others hold the rest, and is left out when the day is spent', async () => {
    const spent = await world.env.db.withOrg(world.A, (tx) => agentSpendToday(tx, world.A, world.now()))
    world.env.orgDailyCostUsd = spent + 3
    try {
      world.look = () => null
      const a = await world.open(change('a'))
      const b = await world.open(change('b'))
      await world.settle({ idle: false })
      await world.until(() => world.requests.length === 1, 'one began')
      await world.settle({ idle: false })
      // the first may cost 2 of the 3
      expect([(await world.rows(a))[0]!.status, (await world.rows(b))[0]!.status].sort()).toEqual(['queued', 'running'])
      for (const n of [a, b]) await world.dev(`${REPO}/${n}/close`)
      await world.settle()
      world.env.orgDailyCostUsd = 0.001
      const c = await world.open(change('c'))
      await toTheEnd(c)
      expect((await world.rows(c))[0]).toMatchObject({ status: 'skipped', reason: 'day_cost_limit' })
      expect(world.checks(c)[0]!.output!.summary).toContain('reached what they may cost today')
    } finally {
      world.env.orgDailyCostUsd = 1000
    }
  })
})

describe('the runner', () => {
  test('its connection is lost while the agent reads: the same question joins the same turn, and is paid once', async () => {
    world.look = () => null
    const pr = await world.open(change())
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1 && world.runner.subscribers('specs:agentJobFinished') === 1, 'the agent began')
    const [jobId, turn] = [...world.turns][0]!
    world.runner.end()
    await world.until(() => world.runner.subscribers('specs:agentJobFinished') === 1, 'it listens again')
    world.answer({ jobId, sessionId: turn.sessionId, ok: true, reply: fencedJson({ summary: '', findings: [MISSING], earlier: [] }), usage: { model: 'deepseek-chat', inputTokens: 10, outputTokens: 1, costUsd: 0.02 }, checkout: { commit: world.head(pr) } })
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', tries: 0, costUsd: 0.03 })
    expect(world.requests.filter(isLook)).toHaveLength(1)
    expect(once(pr)).toEqual(ONCE)
  })

  test('it is away for a minute: the review waits and goes on by itself', async () => {
    let away = 2
    world.runner.onCall('workspaces:get', () => {
      if (away-- > 0) throw new RunnerCallError('workspace_unavailable', 'the workspace does not answer', 'starting_timeout')
      return [{ id: 'engine-ws-review', rootPath: '/data/config/workspaces/cloud' }]
    })
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]!.status).toBe('completed')
    expect(once(pr)).toEqual(ONCE)
  })

  test('it never answers: after four tries the review ends, with the reason', async () => {
    world.runner.onCall('workspaces:get', () => {
      throw new RunnerCallError('workspace_unavailable', 'the workspace does not answer', 'starting_timeout')
    })
    const pr = await world.open(change())
    await toTheEnd(pr)
    world.runner.onCall('workspaces:get', () => [{ id: 'engine-ws-review', rootPath: '/data/config/workspaces/cloud' }])
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'runner_unavailable', tries: 3, costUsd: 0 })
    expect(world.summaries(pr)[0]).toContain('Its workspace could not be reached.')
  })

  test('the commit cannot be checked out: tried once more, then said', async () => {
    world.begin = () => ({ checkout: { error: 'ref_not_found' } })
    const pr = await world.open(change())
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'checkout_failed', costUsd: 0 })
    expect(world.requests).toHaveLength(2)
  })

  test('the code host does not give the commit to the workspace for some minutes: the review waits, and goes on', async () => {
    let n = 0
    world.begin = () => (++n <= 4 ? { checkout: { error: 'fetch_failed' } } : null)
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', reason: null })
    expect(once(pr)).toEqual(ONCE)
    // the same question each time: nothing of it reached a model
    const looks = world.requests.map((r) => r.jobId).filter((id) => id.includes('look'))
    expect([looks.length, new Set(looks).size]).toEqual([5, 1])
  })

  test('its workspace was given up or deleted: it is not asked there again and again, the next try gets a new one', async () => {
    let calls = 0
    world.runner.onCall('workspaces:get', () => {
      calls++
      throw new RunnerCallError('workspace_unavailable', 'gone', 'not_found')
    })
    const pr = await world.open(change())
    await toTheEnd(pr)
    world.runner.onCall('workspaces:get', () => [{ id: 'engine-ws-review', rootPath: '/data/config/workspaces/cloud' }])
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'runner_unavailable', tries: 3 })
    expect(calls).toBe(4)
  })

  test('its answer for another commit is not used', async () => {
    let n = 0
    world.look = () => (++n === 1 ? { ok: true, reply: fencedJson({ findings: [{ ...MISSING, title: 'Read somewhere else' }] }), checkout: { commit: 'b'.repeat(40) } } : { findings: [MISSING] })
    const pr = await world.open(change())
    await toTheEnd(pr)
    expect((await world.found(pr)).map((f) => f.title)).toEqual(['No text at all crashes'])
  })
})

describe('GitHub', () => {
  test('it refuses one line that is gone: the others stand beside theirs, this one at its file', async () => {
    world.look = () => ({ findings: [MISSING, { ...MISSING, file: 'src/more-x.ts', line: 1, code: "export const more = 'x'", title: 'More is a text', suggestion: null }] })
    const pr = await world.open(change())
    // the first comment alone is refused, as for a line that somebody took away a moment ago
    world.gh.fault({ method: 'POST', path: api(pr, '/reviews'), status: 422, times: 1, body: { message: 'Unprocessable Entity', errors: ['Line could not be resolved'] } })
    world.gh.fault({ method: 'POST', path: api(pr, '/comments'), status: 422, times: 1, body: { message: 'Validation Failed' } })
    await toTheEnd(pr)
    expect(world.comments(pr).map((c) => c.subject).sort()).toEqual(['file', 'line'])
    expect((await world.found(pr)).map((f) => f.written).sort()).toEqual(['file', 'line'])
    expect((await world.rows(pr))[0]!.status).toBe('completed')
    expect(world.summaries(pr)).toHaveLength(1)
  })

  test('it refuses a finding altogether: the summary has it in full', async () => {
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    world.gh.fault({ method: 'POST', path: api(pr, '/reviews'), status: 422, times: 1 })
    world.gh.fault({ method: 'POST', path: api(pr, '/comments'), status: 422, times: 2 })
    await toTheEnd(pr)
    expect(world.comments(pr)).toEqual([])
    expect(world.summaries(pr)[0]).toContain('How it goes wrong: firstWord() throws.')
    expect(world.checks(pr)[0]!.conclusion).toBe('failure')
  })

  test('its answer to the review is lost after it wrote the comments: they are found, and not written again', async () => {
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    let lost = 0
    const { client } = world.env.github
    world.env.github.client = { ...client, apiUrl: client.apiUrl, request: async (o: Parameters<typeof client.request>[0]) => {
      const res = await client.request(o)
      if (o.endpoint === 'review.review' && ++lost === 1) throw new (await import('../../modules/git/github/client.ts')).GitHubRequestError('review.review', 502, 'Bad gateway', true)
      return res
    } } as typeof client
    await toTheEnd(pr)
    world.env.github.client = client
    expect(lost).toBe(1)
    expect(once(pr)).toEqual(ONCE)
    expect((await world.found(pr))[0]!.commentId).toBe(world.comments(pr)[0]!.id)
  })

  test.each([500, 502, 503])('it answers %i for a while: the review waits, and nothing that an agent did is lost', async (status) => {
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    world.gh.fault({ method: 'POST', path: api(pr, '/reviews'), status, times: 5 })
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', costUsd: 0.02 })
    expect(world.requests).toHaveLength(2)
    expect(once(pr)).toEqual(ONCE)
  })

  test('too many calls: it waits for as long as GitHub says', async () => {
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    const reset = Math.ceil((world.now() + 600_000) / 1000)
    world.gh.fault({ method: 'GET', path: api(pr, '/files'), status: 403, times: 1, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, body: { message: 'API rate limit exceeded' } })
    await world.settle()
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'queued', tries: 0 })
    world.skew += 120_000
    await world.settle()
    expect((await world.rows(pr))[0]!.status).toBe('queued')
    world.skew += 600_000
    await toTheEnd(pr)
    expect(once(pr)).toEqual(ONCE)
  })

  test('it answers 500 while the check is written: the review begins without it, and the check is written when GitHub is back', async () => {
    const pr = await world.open(change('check'))
    // first the check cannot be made, then it cannot be ended
    world.gh.fault({ method: 'POST', path: /\/check-runs$/, status: 500, times: 2, body: {} })
    world.gh.fault({ method: 'PATCH', path: /\/check-runs\/\d+$/, status: 500, times: 3, body: {} })
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', costUsd: 0.01 })
    for (let i = 0; i < 10 && world.checks(pr).some((c) => c.status !== 'completed'); i++) {
      world.skew += 600_000
      await world.settle()
    }
    expect(world.checks(pr).map((c) => [c.status, c.conclusion])).toEqual([['completed', 'success']])
    expect(once(pr)).toEqual({ ...ONCE, comments: 0 })
  })

  test('GitHub makes the check and its answer is lost: the next try goes on with it, and there is one', async () => {
    const pr = await world.open(change('lost check'))
    world.gh.fault({ method: 'POST', path: /\/check-runs$/, status: 502, times: 1, body: {}, isDone: true })
    await toTheEnd(pr)
    for (let i = 0; i < 10 && world.checks(pr).some((c) => c.status !== 'completed'); i++) {
      world.skew += 600_000
      await world.settle()
    }
    expect(world.checks(pr).map((c) => [c.status, c.conclusion])).toEqual([['completed', 'success']])
  })

  test('the App was taken away: the review ends without another try, and says to Nexgile why', async () => {
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    world.gh.fault({ method: 'GET', path: api(pr, '/files'), status: 404 })
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'host_unavailable', hostError: 'access_lost', tries: 0 })
    expect(world.requests).toEqual([])
  })

  test('the installation may not close conversations: the comment says that it is solved all the same', async () => {
    world.look = () => ({ findings: [MISSING] })
    const pr = await world.open(change())
    await toTheEnd(pr)
    const { tokens } = world.env.github
    world.env.github.tokens = { installationToken: (o) => (o.permissionSet === 'review_resolve' ? tokens!.installationToken({ ...o, permissionSet: 'review' }) : tokens!.installationToken(o)) }
    world.look = () => ({ findings: [], earlier: [{ id: 'E1', state: 'solved' }] })
    await world.push(pr, { 'src/words.ts': AFTER.replace('text.split', "(text ?? '').split") })
    await toTheEnd(pr)
    world.env.github.tokens = tokens
    expect(world.comments(pr).map((c) => [c.body.startsWith('**Solved in'), c.resolved])).toEqual([[true, false]])
    expect(world.checks(pr)[0]!.conclusion).toBe('success')
  })
})

describe('the service', () => {
  test('30 reviews are killed at a random place each, one of them again and again: nothing is lost, nothing is there twice, no question is paid twice', async () => {
    world.look = () => ({ findings: [MISSING] })
    const numbers: number[] = []
    const random = seeded(20_261_230)
    for (let i = 0; i < 30; i++) {
      const pr = await world.open(change(i))
      numbers.push(pr)
      const going = world.settle({ idle: false })
      await Bun.sleep(random() * 260)
      resetReviewsForTests(true)
      await going
      // until the hold of the one that is gone is over nobody else touches the review
      world.skew += 61_000
      if (i % 5 === 0) {
        const more = world.settle({ idle: false })
        await Bun.sleep(random() * 200)
        resetReviewsForTests(true)
        await more
        world.skew += 61_000
      }
      await toTheEnd(pr)
    }
    const wrong: unknown[] = []
    for (const pr of numbers) {
      const rows = await world.rows(pr)
      const is = { ...once(pr), status: rows.map((r) => r.status), reviews: world.pull(pr).reviews.length }
      if (JSON.stringify(is) !== JSON.stringify({ ...ONCE, status: ['completed'], reviews: 1 })) wrong.push({ pr, ...is, row: rows[0] })
    }
    expect(wrong).toEqual([])
    // the runner got each question once: two for each review
    const ids = world.requests.map((r) => r.jobId)
    expect(ids.length).toBe(new Set(ids).size)
    expect(ids.length).toBe(60)
    const [{ taken } = { taken: 0 }] = (await world.w.t.admin`select count(*)::int as taken from pull_request_reviews where taken_over > 0`) as Array<{ taken: number }>
    console.log(`[review] ${taken} of 30 were in the middle when the service was killed`)
    expect(taken).toBeGreaterThan(5)
  }, 180_000)

  test('a copy that looked after its own review, and is killed after that, is noticed too', async () => {
    world.look = () => null
    const pr = await world.open(change())
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1, 'the agent began')
    // the review takes long: the job that looks whether somebody has it comes to the copy that has it, more than once
    for (let i = 0; i < 3; i++) {
      world.skew += 61_000
      // it said in the meantime that it still has it
      await world.until(async () => ((await world.w.t.admin`select 1 from pull_request_reviews where pr_number = ${pr} and held_until > ${new Date(world.now() + 30_000)}`) as unknown[]).length === 1, 'the hold was renewed')
      await world.settle({ idle: false })
    }
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'running', takenOver: 0 })
    resetReviewsForTests(true)
    const [jobId, turn] = [...world.turns][0]!
    turn.result = { jobId, sessionId: turn.sessionId, ok: true, reply: fencedJson({ summary: '', findings: [], earlier: [] }), usage: { model: 'deepseek-chat', inputTokens: 10, outputTokens: 1, costUsd: 0.02 }, checkout: { commit: world.head(pr) } }
    await toTheEnd(pr)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', takenOver: 1 })
    expect(world.requests).toHaveLength(1)
  })

  test('it stops for a new release: the other copy goes on at once, with the same question', async () => {
    world.look = () => null
    const pr = await world.open(change())
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1, 'the agent began')
    await handOnReviews()
    await reviewsIdle()
    expect(world.runner.calls.filter((c) => c.channel === 'specs:cancelAgentJob' && c.args[1] === world.requests[0]!.jobId)).toEqual([])
    const [jobId, turn] = [...world.turns][0]!
    turn.result = { jobId, sessionId: turn.sessionId, ok: true, reply: fencedJson({ summary: '', findings: [MISSING], earlier: [] }), usage: { model: 'deepseek-chat', inputTokens: 10, outputTokens: 1, costUsd: 0.02 }, checkout: { commit: world.head(pr) } }
    resetReviewsForTests()
    // no waiting for the end of a hold
    await world.settle()
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', takenOver: 0, costUsd: 0.03 })
    expect(world.requests.filter(isLook)).toHaveLength(1)
    expect(once(pr)).toEqual(ONCE)
  })

  test('two copies of the service get the same review at the same moment: one of them does it', async () => {
    const other = (await import(`../run.ts?copy=${'two'}`)) as typeof import('../run.ts')
    expect(other.runReview).not.toBe(runReview)
    world.look = () => ({ findings: [MISSING] })
    for (let i = 0; i < 5; i++) {
      const pr = await world.open(change(`two-${i}`))
      await world.run('github.webhook')
      await world.run('review.pull_request')
      const [{ id }] = (await world.rows(pr)) as unknown as [{ id: string }]
      await Promise.all([runReview(world.env, world.A, id), other.runReview(world.env, world.A, id), runReview(world.env, world.A, id), other.runReview(world.env, world.A, id)])
      expect(reviewsHere() + other.reviewsHere()).toBe(1)
      await Promise.all([reviewsIdle(), other.reviewsIdle()])
      await world.settle()
      expect(once(pr)).toEqual(ONCE)
      expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', costUsd: 0.02, takenOver: 0 })
    }
  })

  test('a review that ends every copy that takes it is given up after five', async () => {
    world.look = () => null
    const pr = await world.open(change())
    for (let i = 0; i < 7; i++) {
      await world.settle({ idle: false })
      await world.until(async () => reviewsHere() > 0 || (await world.rows(pr))[0]!.status === 'failed')
      resetReviewsForTests(true)
      world.skew += 90_000
    }
    await world.settle({ idle: false })
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'interrupted', takenOver: 5 })
    expect(world.summaries(pr)[0]).toContain('It was interrupted again and again.')
  })

  test('the database is away while the agent reads: the review goes on when it is there again', async () => {
    world.look = () => ({ findings: [MISSING] })
    const { db } = world.env
    let isAway = false
    let refused = 0
    world.env.db = {
      ...db,
      withOrg: ((...args: Parameters<typeof db.withOrg>) => {
        if (!isAway) return db.withOrg(...args)
        refused++
        return Promise.reject(new DbUnavailableError('connection', 'the database is away'))
      }) as typeof db.withOrg,
    }
    const pr = await world.open(change())
    world.begin = async (req: SpecAgentJobRequest) => {
      if (!isLook(req)) return
      isAway = true
      setTimeout(() => (isAway = false), 1_500)
    }
    await toTheEnd(pr)
    world.env.db = db
    expect(refused).toBeGreaterThan(0)
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'completed', costUsd: 0.02 })
    expect(world.requests).toHaveLength(2)
    expect(once(pr)).toEqual(ONCE)
  })

  test('what is a year old goes with what was found in it, and what is younger stays', async () => {
    world.look = () => ({ findings: [MISSING] })
    const [old, young] = [await world.open(change('old')), await world.open(change('young'))]
    await toTheEnd(old)
    await toTheEnd(young)
    await world.w.t.admin`update pull_request_reviews set created_at = created_at - interval '400 days', finished_at = finished_at - interval '400 days' where pr_number = ${old}`
    await world.w.t.admin`update pull_request_review_findings set created_at = created_at - interval '400 days', status_at = status_at - interval '400 days' where pr_number = ${old}`
    expect(await forgetOldReviews(world.env, world.now())).toBe(1)
    expect([await world.rows(old), await world.found(old)]).toEqual([[], []])
    expect([(await world.rows(young)).length, (await world.found(young)).length]).toEqual([1, 1])
  })

  test('the copies of the rules go after 90 days without a review, and a workspace of reviews when it is gone and its last cost is 400 days old (PRQ-2)', async () => {
    const { admin } = world.w.t
    const pr = await world.open(change('kept'))
    await toTheEnd(pr)
    const { workspaceId } = (await world.rows(pr))[0]!
    const ago = (days: number) => new Date(world.now() - days * 86_400_000)
    const left = async () => [(await admin`select 1 from review_rules where org_id = ${world.A}`).length, (await admin`select 1 from review_workspaces where org_id = ${world.A} and workspace_id = ${workspaceId}`).length]
    expect(await left()).toEqual([1, 1])
    await admin`update review_rules set read_at = ${ago(89)} where org_id = ${world.A}`
    await admin`update review_workspaces set created_at = ${ago(500)} where org_id = ${world.A}`
    // the workspace is there
    expect([await forgetOldRules(world.env, world.now()), await left()]).toEqual([0, [1, 1]])
    await admin`update workspaces set state = 'deleted', desired_state = 'deleted' where id = ${workspaceId}`
    await admin`insert into usage_daily (org_id, day, meter, dimension_key, quantity) values (${world.A}, ${ago(300).toISOString().slice(0, 10)}::date, 'ai.cost_estimate_microusd', ${`workspaceId=${workspaceId}`}, 5)`
    await admin`update review_rules set read_at = ${ago(91)} where org_id = ${world.A}`
    expect([await forgetOldRules(world.env, world.now()), await left()]).toEqual([1, [0, 1]])
    await admin`delete from usage_daily where org_id = ${world.A}`
    expect([await forgetOldRules(world.env, world.now()), await left()]).toEqual([1, [0, 0]])
  })
})

describe('a question', () => {
  test('a runner that says nothing is given up, and stopped', async () => {
    world.look = () => null
    const pr = await world.open(change('late'))
    world.env.limits.timeoutMs = 300
    world.env.limits.tries = 0
    const stopped = () => world.runner.calls.filter((c) => c.channel === 'specs:cancelAgentJob').length
    const before = stopped()
    const target = { orgId: world.A, workspaceId: Bun.randomUUIDv7() }
    const err = await ask({ ...world.env, lateMs: 100 }, {
      target, jobId: 'late-question', prompt: '# Agent job: review of a pull request', maxCostUsd: 1, timeoutMs: 300, startingMs: 1_000, repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${REPO}`, ref: `refs/pull/${pr}/head`,
      signal: new AbortController().signal, stops: () => true, began: async () => {},
    }).catch((e: unknown) => e)
    world.env.limits.timeoutMs = 20_000
    expect(err).toBeInstanceOf(NoAnswer)
    expect(err).toMatchObject({ kind: 'model', reason: 'timeout', usage: { costUsd: 0.005 } })
    expect(stopped()).toBe(before + 1)
  })
})

/** The same places at each run. */
function seeded(seed: number): () => number {
  let x = seed >>> 0
  return () => {
    x = (x + 0x6d2b79f5) >>> 0
    let t = x
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}
