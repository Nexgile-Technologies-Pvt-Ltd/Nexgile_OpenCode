/**
 * What agents may spend, against PostgreSQL: who sees and sets the numbers, their bounds, two administrators at once, the audit
 * row, the setup step they finish, and the day as the page shows it. What each number does to the work itself is tested where
 * that work is: specs/agent-jobs, specs/agent-chat, specs/__tests__/recovery-work and test/handoff. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { AGENT_LIMIT_NAMES, AgentLimits, type AgentLimitName } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { agentLimitBounds, standardAgentLimits } from '../limits.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let app: WorldApp
const A = () => ctx.orgA.id

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'agl')
  app = w.app()
})
afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  if (w) w.clock.now += 61_000
})

const path = (orgId: string) => `/api/v1/orgs/${orgId}/agent-limits`
const NONE = Object.fromEntries(AGENT_LIMIT_NAMES.map((name) => [name, null])) as Record<AgentLimitName, null>
const read = async (who: Person, orgId = A()) => {
  const answer = await app.call(who, 'GET', path(orgId))
  if (answer.status !== 200) throw new Error(`get answered ${answer.status} ${answer.text}`)
  return AgentLimits.parse(answer.body.agentLimits)
}
const put = (who: Person, own: Partial<Record<AgentLimitName, number | null>>, expectedVersion: number, orgId = A()) => app.call(who, 'PUT', path(orgId), { expectedVersion, own: { ...NONE, ...own } })

describe('what agents may spend', () => {
  test('owners and admins see the standards, the bounds and today; nobody else of the organisation does, and another one is not there', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const seen = await read(admin)
    expect(seen).toMatchObject({ own: NONE, defaults: standardAgentLimits(w.config), ...agentLimitBounds(w.config), version: 0, updatedAt: null })
    expect(seen.today).toEqual({ specsDayUsd: 0, recoveryDayUsd: 0, runsDayUsd: 0, runsAtOnce: 0, jobsAtOnce: 0, runsHeld: 0, resetsAt: expect.stringMatching(/T00:00:00\.000Z$/) })
    expect(await read(owner)).toEqual(seen)
    for (const who of [editor, viewer]) {
      expect((await app.call(who, 'GET', path(A()))).status).toBe(403)
      expect((await put(who, { specsDayUsd: 100 }, 0)).status).toBe(403)
    }
    expect((await app.call(ctx.members.B.owner, 'GET', path(A()))).status).toBe(404)
    expect((await put(ctx.members.B.owner, { specsDayUsd: 100 }, 0)).status).toBe(404)
  })

  test('a number out of bounds is named and nothing is saved; the bounds themselves are fine', async () => {
    const { admin } = ctx.members.A
    const { min, max } = agentLimitBounds(w.config)
    const refused = await put(admin, { specsDayUsd: min.specsDayUsd / 2, runsAtOnce: max.runsAtOnce + 1, runUsd: 20 }, 0)
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([
      400,
      'validation_failed',
      [
        { path: 'body.own.specsDayUsd', message: `must be at least ${min.specsDayUsd}` },
        { path: 'body.own.runsAtOnce', message: `must be at most ${max.runsAtOnce}` },
      ],
    ])
    for (const wrong of [{ runsAtOnce: 1.5 }, { runsAtOnce: 0 }, { runUsd: -1 }]) expect((await put(admin, wrong, 0)).status).toBe(400)
    expect((await read(admin)).version).toBe(0)
    expect((await put(admin, { ...max }, 0)).status).toBe(200)
    expect((await put(admin, { ...min }, 1)).status).toBe(200)
    expect((await read(admin)).own).toEqual(min)
    expect((await put(admin, {}, 2)).status).toBe(200)
  })

  test('a change says what it was before; the same again changes nothing; of two administrators the second is told', async () => {
    const { owner, admin } = ctx.members.A
    const { version } = await read(admin)
    const standard = standardAgentLimits(w.config)
    const saved = await put(admin, { runsDayUsd: 500.129, jobsAtOnce: 5 }, version)
    expect([saved.status, saved.body.agentLimits.own, saved.body.agentLimits.version]).toEqual([200, { ...NONE, runsDayUsd: 500.13, jobsAtOnce: 5 }, version + 1])
    const rows = async () => (await w.t.admin`select actor_id::text as actor, details from audit_events where org_id = ${A()} and action = 'agent_limits.updated' order by occurred_at, id`) as Array<{ actor: string; details: unknown }>
    const before = await rows()
    expect(before.at(-1)).toEqual({ actor: admin.userId, details: { changes: [{ limit: 'runsDayUsd', from: standard.runsDayUsd, to: 500.13 }, { limit: 'jobsAtOnce', from: standard.jobsAtOnce, to: 5 }] } })

    expect((await put(owner, { runsDayUsd: 500.13, jobsAtOnce: 5 }, version + 1)).body.agentLimits.version).toBe(version + 1)
    const late = await put(owner, { runsDayUsd: 100 }, version)
    expect([late.status, late.body.error.code, late.body.error.details]).toEqual([409, 'conflict', { reason: 'version_conflict', currentVersion: version + 1 }])
    expect(await rows()).toHaveLength(before.length)

    const both = await Promise.all([put(owner, { runsDayUsd: 300 }, version + 1), put(admin, { runsDayUsd: 400 }, version + 1)])
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(await rows()).toHaveLength(before.length + 1)
    // back to the standard
    const back = await put(owner, {}, version + 2)
    expect(back.body.agentLimits).toMatchObject({ own: NONE, version: version + 3 })
    expect((await rows()).at(-1)!.details).toMatchObject({ changes: expect.arrayContaining([{ limit: 'runsDayUsd', from: expect.any(Number), to: standard.runsDayUsd }]) })
  })

  test('TIM-1: a page that was open before there was a number for one request leaves that number as it is', async () => {
    const { owner } = ctx.members.A
    const { version } = await read(owner)
    expect((await put(owner, { requestUsd: 42.5 }, version)).body.agentLimits.own.requestUsd).toBe(42.5)
    const { requestUsd: _new, ...asBefore } = NONE
    const old = await app.call(owner, 'PUT', path(A()), { expectedVersion: version + 1, own: { ...asBefore, runUsd: 7 } })
    expect([old.status, old.body.agentLimits.own]).toEqual([200, { ...NONE, requestUsd: 42.5, runUsd: 7 }])
    expect((await put(owner, {}, version + 2)).body.agentLimits.own).toEqual(NONE)
  })

  test('they finish the step of the setup, which shows the numbers that hold', async () => {
    const { owner } = ctx.members.B
    const org = ctx.orgB.id
    const setup = async () => (await app.call(owner, 'GET', `/api/v1/orgs/${org}/setup`)).body.limits
    expect(await setup()).toEqual({ policySaved: false, taskLimitUsd: w.config.handoff.defaultBudgetUsd, dayLimitUsd: w.config.handoff.orgDailyBudgetUsd, withoutPrice: false })
    expect((await put(owner, { runsDayUsd: 3, runUsd: 2 }, 0, org)).status).toBe(200)
    expect(await setup()).toEqual({ policySaved: true, taskLimitUsd: 2, dayLimitUsd: 3, withoutPrice: false })
    // the other organisation keeps its own
    expect((await read(ctx.members.A.owner)).own.runsDayUsd).toBeNull()
  })
})
