/**
 * What the reviews of a repository may cost (PRQ-2) on PostgreSQL: for one pull request, a day and a month, also when twenty begin at once and each agent uses
 * all that it may, and what happens at the limit and after it was raised. Run by `bun run test:platform review`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import { createUsageRecorder } from '../../modules/usage/record.ts'
import { fencedJson, isLook, REPO, ReviewWorld } from './review-world.ts'

setDefaultTimeout(90_000)

const DAY = 86_400_000
const world = new ReviewWorld()
let n = 0
const own = (): Record<string, string> => ({ [`src/costs-${++n}.ts`]: `export const costs${n} = ${n}\n` })
const NO_LIMITS = { limitPrUsd: null, limitDayUsd: null, limitMonthUsd: null }
const limits = (body: Record<string, number | null>) => world.turnOn(REPO, { isOn: true, ...NO_LIMITS, ...body })
/** An agent that costs `part` of what it was told that it may; 1.1: the answer that it was writing at the limit came on top. */
const costs = (part: number) => (req: SpecAgentJobRequest) => ({
  usage: { model: 'deepseek-chat', inputTokens: 1_000, outputTokens: 100, costUsd: Math.round(req.maxCostUsd * part * 1e6) / 1e6 },
  reply: fencedJson(isLook(req) ? { summary: 'It changes a sum.', findings: [{ file: `src/costs-${n}.ts`, line: 1, code: '', severity: 'note', certainty: 'sure', category: 'clarity', title: 'The name says little', reason: 'It says little.', failure: '', suggestion: null }], earlier: [] } : { findings: [], earlier: [] }),
})
const spend = (part: number) => {
  world.look = world.check = costs(part) as never
}
const sum = (rows: Array<{ costUsd: number }>): number => Math.round(rows.reduce((a, r) => a + r.costUsd, 0) * 1e4) / 1e4
const rowsOf = async (prs: number[]) => (await Promise.all(prs.map((p) => world.rows(p)))).flat()
const states = async (prs: number[]) => (await rowsOf(prs)).map((r) => `${r.status}${r.reason ? ` ${r.reason}` : ''}`)
/** The clocks of the service and of its routes, at this moment. */
const goTo = (at: number): void => {
  world.skew = at - Date.now()
  world.w.clock.now = at
}
const admin = () => world.c.members.A.admin
const path = (rest: string) => `/api/v1/orgs/${world.A}/review/${rest}`
const overview = async () => {
  const res = await world.w.call(admin(), 'GET', path('overview'))

  expect(res.status).toBe(200)
  return res.body as { missed: Array<{ prNumber: number; reason: string; mayBegin: boolean }>; repositories: Array<{ fullName: string; limitReached: string | null; spentDayUsd: number; spentMonthUsd: number }> }
}
const alpha = async () => (await overview()).repositories.find((r) => r.fullName === REPO)!

let start = 0
beforeAll(async () => {
  await world.start('review-limits')
  // tomorrow at ten in UTC: no test runs over the end of a day by accident
  start = Math.floor(Date.now() / DAY) * DAY + DAY + 10 * 3_600_000
  goTo(start)
  await world.turnOn()
}, 120_000)
afterAll(async () => {
  expect(await world.close()).toEqual([])
})
beforeEach(async () => {
  await world.clean()
  // what the tests before spent is not of this one
  await world.w.t.admin`delete from pull_request_reviews where org_id = ${world.A}`
  await world.w.t.admin`delete from usage_daily where org_id = ${world.A}`
  goTo(start)
  await limits({})
})

describe('a limit holds', () => {
  test('to the cent, with twenty reviews at once whose agents use all that they may and a tenth more', async () => {
    const { atOnce } = world.env.limits
    world.env.limits.atOnce = 20
    try {
      await limits({ limitMonthUsd: 1, limitPrUsd: 0.3 })
      spend(1.1)
      const prs: number[] = []
      for (let i = 0; i < 20; i++) prs.push(await world.open(own()))
      let most = 0
      for (let i = 0; i < 40 && (await rowsOf(prs)).filter((r) => r.status === 'completed' || r.status === 'skipped').length < 20; i++) {
        // twenty places: all that are due are taken in the same moment
        await world.run('review.run', { places: 20 })
        await world.settle()
        most = Math.max(most, sum(await rowsOf(prs)))
        goTo(world.now() + 60_000)
      }
      const rows = await rowsOf(prs)
      expect(rows).toHaveLength(20)
      expect([...new Set(await states(prs))].sort()).toEqual(['completed', 'skipped repository_month_limit'])
      expect(most).toBe(sum(rows))
      expect(most).toBeLessThanOrEqual(1)
      // and it was there to be used
      expect(most).toBeGreaterThan(0.94)
      expect(rows.filter((r) => r.status === 'completed').every((r) => r.costUsd <= 0.3)).toBe(true)
      const late = prs[rows.findIndex((r) => r.status === 'skipped')]!
      expect(world.checks(late).map((c) => [c.conclusion, c.output!.title])).toEqual([['skipped', 'Not reviewed']])
      expect(world.checks(late)[0]!.output!.summary).toContain('what they may cost in one month. They begin again on ')
      expect(world.summaries(late)[0]).toMatch(/The commit `?[0-9a-f]{7,}`? was not reviewed\./)
      // no amount on the host: the repository may be public
      expect(world.summaries(late)[0]).not.toMatch(/US dollars|USD|\$/)
      expect((await alpha()).limitReached).toBe('month')
    } finally {
      world.env.limits.atOnce = atOnce
    }
  })

  test('for one pull request, over all of its commits; the next one has its own', async () => {
    await limits({ limitPrUsd: 0.5 })
    spend(0.5)
    const pr = await world.open(own())
    await world.settle()
    for (let i = 0; i < 12 && !(await states([pr])).some((s) => s.includes('pr_cost_limit')); i++) {
      await world.push(pr, own())
      expect(await world.settle()).toEqual([])
    }
    const rows = await world.rows(pr)
    expect(rows.at(-1)).toMatchObject({ status: 'skipped', reason: 'pr_cost_limit', costUsd: 0 })
    expect(rows.length).toBeGreaterThan(2)
    expect(sum(rows)).toBeLessThanOrEqual(0.5)
    expect(sum(rows)).toBeGreaterThan(0.44)
    // the comment is still one, and it says why the last commit was not read
    expect(world.summaries(pr)).toHaveLength(1)
    expect(world.summaries(pr)[0]).toContain('It reached what the reviews of this pull request may cost.')
    // a person who asks does not get around it
    await world.w.call(world.c.members.A.editor, 'POST', path('pull-request/again'), { repositoryId: world.repoId[REPO], number: pr })
    await world.settle()
    expect(sum(await world.rows(pr))).toBeLessThanOrEqual(0.5)
    const next = await world.open(own())
    await world.settle()
    expect(await states([next])).toEqual(['completed'])
  })

  test('a day ends in UTC, and so does a month', async () => {
    await limits({ limitDayUsd: 0.2 })
    spend(1)
    const first = [await world.open(own()), await world.open(own())]
    for (let i = 0; i < 4; i++) {
      await world.settle()
      goTo(world.now() + 120_000)
    }
    expect((await states(first)).sort()).toEqual(['completed', 'skipped repository_day_limit'])
    const day = await alpha()
    expect(day).toMatchObject({ limitReached: 'day', spentDayUsd: day.spentMonthUsd })
    const midnight = Math.floor(start / DAY) * DAY + DAY
    goTo(midnight - 60_000)
    const before = await world.open(own())
    await world.settle()
    expect(await states([before])).toEqual(['skipped repository_day_limit'])
    expect(world.summaries(before)[0]).toContain(` on ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(midnight)} (UTC)`)
    goTo(midnight + 60_000)
    const after = await world.open(own())
    await world.settle()
    expect(await states([after])).toEqual(['completed'])

    // the month
    await limits({ limitMonthUsd: 0.3 })
    const at = new Date(world.now())
    const next = Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)
    world.skew = next - 90_000 - Date.now()
    await world.w.t.admin`update pull_request_reviews set finished_at = ${new Date(next - 3_600_000)} where org_id = ${world.A} and finished_at is not null`
    const last = await world.open(own())
    await world.settle()
    expect(await states([last])).toEqual(['skipped repository_month_limit'])
    world.skew = next + 60_000 - Date.now()
    const fresh = await world.open(own())
    await world.settle()
    expect(await states([fresh])).toEqual(['completed'])
  })

  test('what Usage and plan knows counts too, also when the answer of the agent was lost', async () => {
    const pr = await world.open(own())
    await world.settle()
    const { workspaceId } = (await world.rows(pr))[0]!
    await limits({ limitMonthUsd: 5 })
    await world.w.t.db.withOrg(world.A, (tx) => createUsageRecorder({ log: world.log.logger }).record(tx, {
      meter: 'ai.cost_estimate_microusd', quantity: 4_980_000, occurredAt: new Date(world.now()), workspaceId, userId: null, dimensions: { model: 'deepseek-chat' }, source: 'runner', idempotencyKey: crypto.randomUUID(),
    }))
    const next = await world.open(own())
    await world.settle()
    expect(await states([next])).toEqual(['skipped repository_month_limit'])
    expect((await alpha()).spentMonthUsd).toBe(4.98)
  })

  test('an agent that ends at the limit in the middle: the review says which limit, what it cost counts, and nothing is written as if it were done', async () => {
    await limits({ limitDayUsd: 0.4 })
    world.look = () => ({ ok: false, error: 'cost_limit', reply: undefined, usage: { model: 'deepseek-chat', inputTokens: 9_000, outputTokens: 10, costUsd: 0.38 } })
    const pr = await world.open(own())
    await world.settle()
    expect((await world.rows(pr))[0]).toMatchObject({ status: 'failed', reason: 'repository_day_limit', limitedBy: 'day', costUsd: 0.38 })
    expect(world.checks(pr).map((c) => c.conclusion)).toEqual(['neutral'])
    expect((await alpha()).limitReached).toBe('day')
  })

  test('an admin who gives a pull request more than usual gets it, and never more than half of the rest of the day of the organisation', async () => {
    await limits({ limitPrUsd: 20 })
    const day = world.env.orgDailyCostUsd
    try {
      world.env.orgDailyCostUsd = 1000
      await world.open(own())
      await world.settle()
      expect(world.requests[0]!.maxCostUsd).toBe(14)
      world.env.orgDailyCostUsd = 10
      const pr = await world.open(own())
      await world.settle()
      const [row] = await world.rows(pr)
      expect(row!.maxCostUsd).toBeLessThanOrEqual(5)
      expect(row!.maxCostUsd).toBeGreaterThan(4.9)
    } finally {
      world.env.orgDailyCostUsd = day
    }
  })
})

describe('after a limit was raised', () => {
  /** Three pull requests that were left out, and one that was closed since. */
  const leftOut = async (): Promise<{ prs: number[]; closed: number }> => {
    await limits({ limitMonthUsd: 0.2 })
    spend(1)
    await world.open(own())
    await world.settle()
    const prs = [await world.open(own()), await world.open(own()), await world.open(own()), await world.open(own())]
    await world.settle()
    expect(new Set(await states(prs))).toEqual(new Set(['skipped repository_month_limit']))
    const closed = prs.pop()!
    await world.dev(`${REPO}/${closed}/close`)
    await world.settle()
    return { prs, closed }
  }
  const makeUp = (body: Record<string, unknown> = {}, who = admin()) => world.w.call(who, 'POST', path('missed'), body)

  test('the reviews that were left out are offered, and one press makes them up, once, also when two press at the same moment', async () => {
    const { prs, closed } = await leftOut()
    expect((await overview()).missed.map((m) => [m.prNumber, m.reason, m.mayBegin]).sort()).toEqual(prs.map((p) => [p, 'repository_month_limit', false]).sort())
    // nothing has changed yet: nothing begins
    expect([(await makeUp()).status, (await makeUp()).body]).toEqual([202, { queued: 0 }])
    await limits({ limitMonthUsd: 50 })
    expect((await overview()).missed.map((m) => m.mayBegin)).toEqual([true, true, true])
    spend(0.01)
    world.requests.length = 0
    const both = await Promise.all([makeUp(), makeUp({ repositoryId: world.repoId[REPO] })])
    expect(both.map((r) => [r.status, r.body.queued])).toEqual([[202, 3], [202, 3]])
    expect(await world.settle()).toEqual([])
    expect(await states(prs)).toEqual(['completed', 'completed', 'completed'])
    expect(world.requests.filter(isLook)).toHaveLength(3)
    expect(prs.map((p) => world.summaries(p).length)).toEqual([1, 1, 1])
    expect(await states([closed])).toEqual(['skipped repository_month_limit'])
    expect((await overview()).missed).toEqual([])
    expect((await makeUp()).body).toEqual({ queued: 0 })
  })

  test('a new commit is enough as well, and one that came to its end is not done again', async () => {
    const { prs } = await leftOut()
    await limits({ limitMonthUsd: null })
    await world.push(prs[0]!, own())
    await world.settle()
    expect((await states([prs[0]!])).at(-1)).toBe('completed')
    expect((await overview()).missed.map((m) => m.prNumber).sort()).toEqual(prs.slice(1).sort())
    world.requests.length = 0
    await makeUp()
    await world.settle()
    expect(world.requests.filter(isLook)).toHaveLength(2)
  })
})
