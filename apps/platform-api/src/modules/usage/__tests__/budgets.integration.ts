/**
 * Budgets in money against PostgreSQL (CTL-1): who sees and sets them, what counts and for whom, the purses of runners, the end of a budget and what goes on
 * after it, use that was never reported, the use from before the switch, and who is told. The rules alone are in budget-rules.test.ts, days and their time
 * zones in local-days.test.ts, the runner's side in apps/cloud-runner. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { BudgetList, budgetEndOf, OwnBudgets, type Budget, type CreateBudgetBody, type SpendWork } from '@nexgile/platform-client'
import type { RunnerSpendPurse } from '@nexgile/platform-client/internal'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import type { AiUse } from '../ai-use.ts'
import { BUDGETS_FLAG, LAST_REPORTS_MS, SILENT_MS } from '../budgets.ts'
import { runUsageRetention } from '../reconcile.ts'
import { BUDGET_ENDED, withBudgets } from '../runner-spending.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let app: WorldApp
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id
const usd = (n: number) => Math.round(n * 1e6)

async function turn(on: boolean): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${BUDGETS_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'bud')
  app = w.app()
  await turn(true)
})
afterAll(async () => {
  await w?.close()
})
/** The 14th of October 2026, 12:00 in Berlin: a Wednesday. */
const NOON = Date.parse('2026-10-14T10:00:00Z')
beforeEach(async () => {
  for (const table of ['spend_requests', 'spend_group_notices', 'spend_group_choices', 'spend_group_budgets', 'spend_groups', 'spend_notices', 'spend_budgets', 'spend_entries', 'spend_buckets', 'spend_purses', 'spend_orgs', 'usage_events', 'usage_daily', 'notifications']) await w.t.admin.unsafe(`delete from ${table}`)
  await w.t.admin`update organizations set settings = coalesce(settings, '{}'::jsonb) || '{"timeZone":"Europe/Berlin"}'::jsonb where id in (${A()}, ${B()})`
  w.clock.now = NOON
})

const path = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/budgets${rest}`
const list = async (who: Person = ctx.members.A.admin) => BudgetList.parse((await app.call(who, 'GET', path())).body)
const mine = async (who: Person) => OwnBudgets.parse((await app.call(who, 'GET', path('/mine'))).body)
async function add(body: CreateBudgetBody, who: Person = ctx.members.A.admin, orgId = A()): Promise<Budget> {
  const answer = await app.call(who, 'POST', path('', orgId), body)
  if (answer.status !== 200) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return answer.body.budget
}
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], orgId = A()) => w.t.db.withOrg(orgId, fn, { name: 'test' })
const services = () => app.deps.usage

let uses = 0
async function use(over: Partial<AiUse> & { usd?: number } = {}, orgId = A()): Promise<number> {
  const { usd: costUsd = 1, ...rest } = over
  return inOrg(
    (tx) =>
      services().aiUse.record(tx, {
        key: `runner-event:${++uses}-${crypto.randomUUID()}`, source: 'test', at: new Date(w.clock.now), model: 'claude-sonnet-5-5', connectionKind: 'byok',
        tokens: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 }, costUsd, userId: ctx.members.A.editor.userId, workspaceId: null, ...rest,
      }),
    orgId,
  )
}

let projects = 0
async function specProject(): Promise<string> {
  const answer = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/spec-projects`, { key: `BU${String.fromCharCode(65 + projects++)}`, name: `Budgets ${projects}`, visibility: 'organisation' })
  if (answer.status !== 201) throw new Error(`the project answered ${answer.status} ${answer.text}`)
  return answer.body.id
}

async function workspace(o: { owner?: Person; kind?: string; also?: Person[]; orgId?: string } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const orgId = o.orgId ?? A()
  const owner = o.owner ?? ctx.members.A.editor
  const project = o.kind === 'specs_agent' ? await specProject() : null
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider) values (${id}, ${orgId}, ${`ws-${id.slice(-8)}`}, ${owner.userId}, ${o.kind ?? 'interactive'}, ${project}, 'running', 'running', 'fake')`
  for (const p of [owner, ...(o.also ?? [])]) {
    await w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role) values (${orgId}, ${id}, ${p.userId}, ${p === owner ? 'owner' : 'editor'}) on conflict do nothing`
  }
  return id
}

const ended = async (who: Person | null, work: SpendWork = 'chat', orgId = A()) => inOrg((tx) => services().budgets.endFor(tx, { userId: who?.userId ?? null, work }), orgId)
const refusal = async (fn: () => Promise<unknown>): Promise<ApiError> => {
  try {
    await fn()
  } catch (error) {
    if (error instanceof ApiError) return error
    throw error
  }
  throw new Error('nothing was refused')
}

const RUNNER = Bun.randomUUIDv7()
const asked = (over: Partial<RunnerSpendPurse> = {}): RunnerSpendPurse => ({ id: crypto.randomUUID(), payer: ctx.members.A.editor.userId, work: 'chat', usedMicrousd: 0, heldMicrousd: 0, needMicrousd: usd(0.1), ...over })
const ask = (workspaceId: string, purses: RunnerSpendPurse[], orgId = A()) => inOrg((tx) => services().budgets.ask(tx, { workspaceId, runnerInstanceId: RUNNER }, purses), orgId)
const askOne = async (workspaceId: string, purse: RunnerSpendPurse) => (await ask(workspaceId, [purse])).purses[0]!
const told = (who: Person) => w.t.admin<{ type: string; payload: Record<string, unknown> }[]>`select type, payload from notifications where user_id = ${who.userId} and type like 'budget.%' order by created_at, id`

describe('who sees and sets budgets', () => {
  test('owners and admins see and set them; others of the organisation see their own use only; another organisation is not there', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const budget = await add({ scope: 'each_person', period: 'day', amountUsd: 25 }, owner)
    expect(budget).toMatchObject({ scope: 'each_person', user: null, work: 'all', period: 'day', amountUsd: 25, warnPercent: 80, usedUsd: 0, forecastUsd: null, state: 'ok', people: { active: 0, warned: 0, ended: 0 }, version: 1 })
    expect([budget.startedAt, budget.resetsAt]).toEqual(['2026-10-13T22:00:00.000Z', '2026-10-14T22:00:00.000Z'])
    expect((await list(admin)).budgets).toEqual([budget])
    for (const who of [editor, viewer]) {
      for (const [method, at, body] of [
        ['GET', path()],
        ['GET', path('/people')],
        ['POST', path(), { scope: 'organization', period: 'day', amountUsd: 1 }],
        ['PATCH', path(`/${budget.id}`), { expectedVersion: 1, amountUsd: 100 }],
        ['DELETE', path(`/${budget.id}?expectedVersion=1`)],
      ] as const) {
        expect([method, at, (await app.call(who, method, at, body)).status]).toEqual([method, at, 403])
      }
      expect((await mine(who)).budgets).toMatchObject([{ scope: 'each_person', amountUsd: 25, usedUsd: 0 }])
    }
    const stranger = ctx.members.B.owner
    for (const [method, at, body] of [
      ['GET', path()],
      ['GET', path('/mine')],
      ['GET', path('/people')],
      ['POST', path(), { scope: 'organization', period: 'day', amountUsd: 1 }],
      ['PATCH', path(`/${budget.id}`), { expectedVersion: 1, amountUsd: 100 }],
      ['DELETE', path(`/${budget.id}?expectedVersion=1`)],
      // through their own organisation it is not there either
      ['PATCH', path(`/${budget.id}`, B()), { expectedVersion: 1, amountUsd: 100 }],
      ['DELETE', path(`/${budget.id}?expectedVersion=1`, B())],
    ] as const) {
      expect([method, at, (await app.call(stranger, method, at, body)).status]).toEqual([method, at, 404])
    }
    expect((await list()).budgets).toEqual([budget])
  })

  test('without the switch there are no routes, nothing is counted and nothing holds', async () => {
    await add({ scope: 'each_person', period: 'day', amountUsd: 0 })
    expect(await ended(ctx.members.A.editor)).not.toBeNull()
    await turn(false)
    try {
      for (const at of ['', '/people', '/mine']) {
        const answer = await app.call(ctx.members.A.owner, 'GET', path(at))
        expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
      }
      expect(await ended(ctx.members.A.editor)).toBeNull()
      await use()
      expect((await w.t.admin`select 1 from spend_entries`).length).toBe(0)
      // A runner that has not heard of it yet gets what it asks for
      const ws = await workspace()
      expect((await askOne(ws, asked({ needMicrousd: usd(500) }))).state).toBe('granted')
      expect(await inOrg((tx) => services().budgets.stateFor(tx))).toBeNull()
    } finally {
      await turn(true)
    }
  })

  test('what is not a budget is refused with its place', async () => {
    const { admin, viewer } = ctx.members.A
    const post = (body: unknown) => app.call(admin, 'POST', path(), body)
    for (const body of [
      { scope: 'organization', period: 'day', amountUsd: -1 },
      { scope: 'organization', period: 'day', amountUsd: 0.001 },
      { scope: 'organization', period: 'day', amountUsd: 10_000_001 },
      { scope: 'organization', period: 'day', amountUsd: null },
      { scope: 'organization', period: 'day', amountUsd: '25' },
      { scope: 'organization', period: 'year', amountUsd: 1 },
      { scope: 'organization', period: 'day', work: 'lunch', amountUsd: 1 },
      { scope: 'organization', period: 'day', amountUsd: 1, warnPercent: 0 },
      { scope: 'organization', period: 'day', amountUsd: 1, warnPercent: 101 },
      { scope: 'organization', period: 'day', amountUsd: 1, userId: viewer.userId },
      { scope: 'person', period: 'day', amountUsd: 1 },
      { scope: 'person', period: 'day', amountUsd: 1, userId: ctx.members.B.viewer.userId },
      { scope: 'person', period: 'day', amountUsd: 1, userId: crypto.randomUUID() },
      { scope: 'person', period: 'day', amountUsd: 1, userId: 'me' },
      { scope: 'each_person', period: 'day', amountUsd: 1, orgId: B() },
    ]) {
      const answer = await post(body)
      expect([JSON.stringify(body), answer.status, answer.body.error.code]).toEqual([JSON.stringify(body), 400, 'validation_failed'])
    }
    const budget = await add({ scope: 'organization', period: 'day', amountUsd: 1 })
    for (const body of [{ expectedVersion: 1 }, { expectedVersion: 1, amountUsd: null }, { amountUsd: 1 }, { expectedVersion: 0, amountUsd: 1 }]) {
      expect([JSON.stringify(body), (await app.call(admin, 'PATCH', path(`/${budget.id}`), body)).status]).toEqual([JSON.stringify(body), 400])
    }
    expect((await app.call(admin, 'PATCH', path(`/${crypto.randomUUID()}`), { expectedVersion: 1, amountUsd: 1 })).status).toBe(404)
    expect((await app.call(admin, 'DELETE', path(`/${crypto.randomUUID()}?expectedVersion=1`))).status).toBe(404)
    expect((await list()).budgets.length).toBe(1)
  })

  test('one budget for the same people, work and period, also when two administrators press at once; of two changes the second is told', async () => {
    const { owner, admin } = ctx.members.A
    const body = { scope: 'each_person', work: 'automation', period: 'month', amountUsd: 300 }
    const both = await Promise.all([owner, admin].map((who) => app.call(who, 'POST', path(), body)))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const budget = both.find((a) => a.status === 200)!.body.budget as Budget
    expect(both.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'budget_exists', budgetId: budget.id })

    const changes = await Promise.all([400, 500].map((amountUsd) => app.call(admin, 'PATCH', path(`/${budget.id}`), { expectedVersion: 1, amountUsd })))
    expect(changes.map((a) => a.status).sort()).toEqual([200, 409])
    expect(changes.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'version_conflict', currentVersion: 2 })
    // The same again changes nothing, and its version stays
    const amountUsd = changes.find((a) => a.status === 200)!.body.budget.amountUsd
    expect((await app.call(admin, 'PATCH', path(`/${budget.id}`), { expectedVersion: 2, amountUsd })).body.budget.version).toBe(2)

    const day = await add({ scope: 'each_person', work: 'automation', period: 'day', amountUsd: 20 })
    expect((await app.call(admin, 'PATCH', path(`/${day.id}`), { expectedVersion: 1, period: 'month' })).body.error.details).toEqual({ reason: 'budget_exists', budgetId: budget.id })
    expect((await app.call(admin, 'PATCH', path(`/${day.id}`), { expectedVersion: 1, period: 'week' })).body.budget).toMatchObject({ period: 'week', version: 2, startedAt: '2026-10-11T22:00:00.000Z' })
    expect((await app.call(admin, 'DELETE', path(`/${budget.id}?expectedVersion=1`))).status).toBe(409)
    expect((await app.call(admin, 'DELETE', path(`/${budget.id}?expectedVersion=2`))).status).toBe(204)
    expect((await app.call(admin, 'DELETE', path(`/${budget.id}?expectedVersion=2`))).status).toBe(404)
    expect((await list()).budgets.map((b) => b.id)).toEqual([day.id])
  })

  test('every change is in the log with the amounts before and after', async () => {
    const { admin, viewer } = ctx.members.A
    const budget = await add({ scope: 'person', userId: viewer.userId, period: 'month', amountUsd: 50 })
    await app.call(admin, 'PATCH', path(`/${budget.id}`), { expectedVersion: 1, amountUsd: null, warnPercent: 50 })
    await app.call(admin, 'DELETE', path(`/${budget.id}?expectedVersion=2`))
    const rows = await w.t.admin<{ action: string; details: unknown; actor_id: string }[]>`select action, details, actor_id from audit_events where org_id = ${A()} and action like 'budgets.%' order by occurred_at, id`
    const about = { scope: 'person', work: 'all', user_id: viewer.userId }
    expect(rows.slice(-3).map((r) => [r.action, r.actor_id, r.details])).toEqual([
      ['budgets.created', admin.userId, { ...about, period: 'month', amount_usd: 50, warn_percent: 80 }],
      ['budgets.updated', admin.userId, { ...about, from: { period: 'month', amount_usd: 50, warn_percent: 80 }, to: { period: 'month', amount_usd: null, warn_percent: 50 } }],
      ['budgets.deleted', admin.userId, { ...about, period: 'month', amount_usd: null }],
    ])
  })
})

describe('what counts, and for whom', () => {
  test('the person, the organisation and the kind of work; a new day begins at midnight where the organisation is', async () => {
    const { editor, viewer } = ctx.members.A
    await add({ scope: 'each_person', period: 'day', amountUsd: 25 })
    await add({ scope: 'organization', period: 'month', amountUsd: 2000 })
    await add({ scope: 'organization', work: 'automation', period: 'month', amountUsd: 300 })
    // 23:59 in Berlin, and 0:00
    w.clock.now = Date.parse('2026-10-14T21:59:30Z')
    await use({ usd: 19.4 })
    await use({ usd: 5, userId: viewer.userId, work: 'automation' })
    const before = await list()
    expect(before.budgets.map((b) => [b.scope, b.work, b.usedUsd, b.people?.active])).toEqual([
      ['organization', 'all', 24.4, undefined],
      ['organization', 'automation', 5, undefined],
      ['each_person', 'all', 19.4, 2],
    ])
    expect(before.month).toMatchObject({ usedUsd: 24.4, byWork: [{ work: 'chat', usedUsd: 19.4 }, { work: 'automation', usedUsd: 5 }], startedAt: '2026-09-30T22:00:00.000Z', resetsAt: '2026-10-31T23:00:00.000Z' })
    expect(before.month.forecastUsd).toBeCloseTo((24.4 * 31) / 14, 0)
    expect((await mine(editor)).today).toEqual({ usedUsd: 19.4, byWork: [{ work: 'chat', usedUsd: 19.4 }] })
    w.clock.now = Date.parse('2026-10-14T22:00:00Z')
    await use({ usd: 1 })
    const after = await mine(editor)
    expect([after.today.usedUsd, after.month.usedUsd]).toEqual([1, 20.4])
    expect((await list()).budgets[2]!.usedUsd).toBe(1)
  })

  test('the same report twice counts once, also at the same time', async () => {
    const key = `runner-event:${crypto.randomUUID()}`
    expect((await Promise.all([1, 2, 3, 4].map(() => use({ key, usd: 2 })))).filter((n) => n > 0).length).toBe(1)
    expect(await use({ key, usd: 2 })).toBe(0)
    expect((await list()).month.usedUsd).toBe(2)
  })

  test('forty reports at once are all there', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const people = [owner, admin, editor, viewer]
    await Promise.all(Array.from({ length: 40 }, (_, i) => use({ usd: 0.25, userId: people[i % 4]!.userId })))
    expect((await list()).month.usedUsd).toBe(10)
    for (const who of people) expect((await mine(who)).today.usedUsd).toBe(2.5)
  })

  test('whoever writes in a chat that is shared with them pays for what they ask there, and nobody else can be named so', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const ws = await workspace({ owner: editor })
    const chat = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
      values (${chat}, ${A()}, ${ws}, 'one', 'Bills', '{"files":false,"until":null,"steps":[],"shown":[]}'::jsonb, ${editor.userId}, ${at}, ${at})`
    const share = async (who: Person, can: 'read' | 'write', until: Date | null = null) => {
      await w.t.admin`delete from shared_chat_people where shared_chat_id = ${chat}`
      await w.t.admin`insert into shared_chat_people (id, org_id, shared_chat_id, user_id, can, until, given_by, given_at) values (${Bun.randomUUIDv7()}, ${A()}, ${chat}, ${who.userId}, ${can}, ${until}, ${editor.userId}, ${at})`
    }
    const payer = async (who: Person, workspaceId = ws) => {
      const purse = asked({ payer: who.userId, needMicrousd: 1 })
      await askOne(workspaceId, purse)
      return (await w.t.admin<{ user_id: string | null }[]>`select user_id from spend_purses where id = ${purse.id}`)[0]!.user_id
    }
    await share(admin, 'write')
    expect(await payer(admin)).toBe(admin.userId)
    // the same for what is reported without a purse, and in the machine of a thread of this workspace; in another workspace they have no such chat
    await use({ workspaceId: ws, userId: null, payer: admin.userId })
    expect((await w.t.admin<{ user_id: string }[]>`select user_id from spend_entries where org_id = ${A()}`).map((row) => row.user_id)).toEqual([admin.userId])
    const machine = Bun.randomUUIDv7()
    await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, thread_of, desired_state, state, provider) values (${machine}, ${A()}, 'a thread', ${editor.userId}, 'thread', ${ws}, 'running', 'running', 'fake')`
    expect(await payer(admin, machine)).toBe(admin.userId)
    expect(await payer(admin, await workspace({ owner: editor }))).toBe(editor.userId)
    expect(await payer(owner)).toBe(editor.userId)

    // Their budget holds there: at its end nothing is granted, whatever the owner of the workspace has left
    await add({ scope: 'person', userId: admin.userId, period: 'month', amountUsd: 1 })
    await use({ userId: admin.userId, usd: 2 })
    expect((await askOne(ws, asked({ payer: admin.userId }))).state).toBe('ended')
    expect((await askOne(ws, asked({ payer: editor.userId }))).state).toBe('granted')

    // Whoever only reads along asks for nothing, so no name of theirs counts: for reading, after the day that was named, by their roles, or by the rule of the organisation
    await share(admin, 'read')
    expect(await payer(admin)).toBe(editor.userId)
    await share(admin, 'write', new Date(w.clock.now - 1))
    expect(await payer(admin)).toBe(editor.userId)
    await share(viewer, 'write')
    expect(await payer(viewer)).toBe(editor.userId)
    await share(admin, 'write', new Date(w.clock.now + 60_000))
    expect(await payer(admin)).toBe(admin.userId)
    await w.t.admin`insert into shared_chat_rules (org_id, most, updated_at, updated_by) values (${A()}, 'read', ${at}, ${owner.userId})`
    try {
      expect(await payer(admin)).toBe(editor.userId)
    } finally {
      await w.t.admin`delete from shared_chat_rules where org_id = ${A()}`
    }
  })

  test('nobody is no way around: work without a name counts for the owner of the workspace, that of an automation for whoever answers for it', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const ws = await workspace({ owner: editor, also: [admin] })
    const entries = async () => (await w.t.admin<{ user_id: string | null; work: string }[]>`select user_id, work from spend_entries where org_id = ${A()} order by recorded_at, key`).map((r) => [r.user_id, r.work])
    const one = async (over: Partial<AiUse>) => {
      await w.t.admin`delete from spend_entries`
      await use({ workspaceId: ws, userId: null, ...over })
      return (await entries())[0]
    }
    expect(await one({})).toEqual([editor.userId, 'chat'])
    expect(await one({ threadId: 't1' })).toEqual([editor.userId, 'thread'])
    expect(await one({ userId: admin.userId })).toEqual([admin.userId, 'chat'])
    expect(await one({ payer: admin.userId, work: 'review' })).toEqual([admin.userId, 'review'])
    // Somebody who has nothing to do with the workspace, of this organisation or of another, or nobody at all
    for (const payer of [viewer.userId, ctx.members.B.owner.userId, crypto.randomUUID(), 'automation:none', `automation:${crypto.randomUUID()}`]) expect([payer, await one({ payer })]).toEqual([payer, [editor.userId, 'chat']])
    // The machine of a thread (MCH-1) works for the people of its workspace, and for nobody else
    const machine = Bun.randomUUIDv7()
    await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, thread_of, desired_state, state, provider) values (${machine}, ${A()}, 'a thread', ${editor.userId}, 'thread', ${ws}, 'running', 'running', 'fake')`
    expect(await one({ workspaceId: machine })).toEqual([editor.userId, 'thread'])
    expect(await one({ workspaceId: machine, payer: admin.userId })).toEqual([admin.userId, 'thread'])
    expect(await one({ workspaceId: machine, payer: viewer.userId })).toEqual([editor.userId, 'thread'])
    // The workspaces of the agents belong to nobody: any member may ask there
    const specs = await workspace({ owner, kind: 'specs_agent' })
    expect(await one({ workspaceId: specs, payer: viewer.userId })).toEqual([viewer.userId, 'specs'])
    expect(await one({ workspaceId: specs, payer: null })).toEqual([null, 'specs'])
    expect(await one({ workspaceId: specs, payer: ctx.members.B.owner.userId })).toEqual([null, 'specs'])
    expect(await one({ workspaceId: await workspace({ owner, kind: 'studio_agent' }), userId: viewer.userId })).toEqual([viewer.userId, 'studio'])
    // Nobody asked for the review of a pull request that reviews itself (PRQ-1)
    expect(await one({ workspaceId: await workspace({ owner, kind: 'review_agent' }) })).toEqual([null, 'review'])
  })

  test('a cloud run counts for whoever asked for it, in its own workspace only', async () => {
    const { owner, admin, editor } = ctx.members.A
    const [ws, other] = [await workspace({ owner: editor }), await workspace({ owner: editor })]
    const project = await specProject()
    const [item, repository, run] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const [account] = await w.t.admin<{ id: string }[]>`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection) values (${Bun.randomUUIDv7()}, ${A()}, 'github', '4711', 'acme', 'organization', 'all') returning id`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repository}, ${A()}, ${account!.id}, 'github', '9001', 'acme/shop', 'main', true, 'https://github.com/acme/shop', 'https://github.com/acme/shop.git', now())`
    await w.t.admin`insert into work_items (id, org_id, project_id, number, title, status, created_by) values (${item}, ${A()}, ${project}, 901, 'Count me', 'in_progress', ${owner.userId})`
    await w.t.admin`insert into work_item_runs (id, org_id, project_id, work_item_id, requested_by, source, workspace_id, repository_id, status, budget_usd, created_at)
      values (${run}, ${A()}, ${project}, ${item}, ${admin.userId}, 'person', ${ws}, ${repository}, 'running', 5, now())`
    const payerOf = async (workspaceId: string, payer: string) => {
      await w.t.admin`delete from spend_entries`
      await use({ workspaceId, userId: null, payer, work: 'cloud_run' })
      return (await w.t.admin<{ user_id: string | null; work: string }[]>`select user_id, work from spend_entries where org_id = ${A()}`).map((r) => [r.user_id, r.work])[0]
    }
    expect(await payerOf(ws, `run:${run}`)).toEqual([admin.userId, 'cloud_run'])
    // The number of somebody else's run is no way to make them pay
    expect(await payerOf(other, `run:${run}`)).toEqual([editor.userId, 'cloud_run'])
    expect(await payerOf(ws, `run:${crypto.randomUUID()}`)).toEqual([editor.userId, 'cloud_run'])
  })

  test('a dictation is told in money and without tokens; one that nobody knows the price of is named', async () => {
    const { editor } = ctx.members.A
    const speech = { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, work: 'transcription' as const, workspaceId: await workspace({ owner: editor }) }
    await use({ ...speech, model: 'gpt-transcribe', usd: 0.0045, priced: true })
    await use({ ...speech, model: 'whisper-1', usd: 0, priced: false })
    const seen = await list()
    expect([seen.withoutPrice, seen.month.byWork]).toEqual([['whisper-1'], [{ work: 'transcription', usedUsd: 0.0045 }]])
  })

  test('somebody who left costs the organisation, and nobody else; an exception for them is not in the list any more', async () => {
    const { owner, editor } = ctx.members.A
    const leaver = await w.signIn(`leaver-${crypto.randomUUID().slice(0, 8)}@acme.test`)
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${leaver.userId}, 'editor')`
    const ws = await workspace({ owner: editor, also: [leaver] })
    await add({ scope: 'person', userId: leaver.userId, period: 'month', amountUsd: 5 }, owner)
    await use({ workspaceId: ws, userId: leaver.userId, usd: 5 })
    expect((await list()).near).toMatchObject([{ user: { id: leaver.userId }, state: 'ended', usedUsd: 5 }])
    await w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${leaver.userId}`
    await use({ workspaceId: ws, userId: null, payer: leaver.userId, usd: 3 })
    const after = await list()
    expect([after.month.usedUsd, after.exceptions, after.near]).toEqual([8, 0, []])
    expect((await app.call(owner, 'GET', path('/people'))).body).toEqual({ items: [], nextCursor: null })
    expect((await mine(editor)).month.usedUsd).toBe(0)
  })

  test('a model without a price is named and counts as nothing; one that costs nothing is not named', async () => {
    await use({ model: 'house-model', usd: 0 })
    await use({ model: 'free-model', usd: 0, priced: true })
    await use({ model: 'dear-model', usd: 1 })
    const seen = await list()
    expect([seen.withoutPrice, seen.month.usedUsd]).toEqual([['house-model'], 1])
  })

  test('a report with a date far away, or with more than anything can cost, stays within bounds', async () => {
    await use({ at: new Date(w.clock.now + 86_400_000), usd: 1 })
    await use({ at: new Date(w.clock.now - 400 * 86_400_000), usd: 2 })
    await use({ usd: 5_000_000 })
    const rows = await w.t.admin<{ at: Date; microusd: string }[]>`select at, microusd from spend_entries order by microusd::bigint`
    expect(rows.map((r) => [r.at.toISOString(), Number(r.microusd) / 1e6])).toEqual([
      [new Date(w.clock.now).toISOString(), 1],
      [new Date(w.clock.now - 35 * 86_400_000).toISOString(), 2],
      [new Date(w.clock.now).toISOString(), 1000],
    ])
  })

  test('the use from before the switch is copied once, also when many ask first', async () => {
    const { admin, editor } = ctx.members.A
    const event = (at: string, microusd: number, userId: string | null, key: string) =>
      w.t.admin`insert into usage_events (id, org_id, meter, quantity, occurred_at, user_id, dimensions, rollup_keys, source, idempotency_key)
        values (${Bun.randomUUIDv7()}, ${A()}, 'ai.cost_estimate_microusd', ${microusd}, ${new Date(at)}, ${userId}, '{"model":"claude-sonnet-5-5","connectionKind":"byok"}'::jsonb, '{}', 'runner_event', ${key})`
    await event('2026-10-14T08:00:00Z', usd(3), editor.userId, 'runner-event:e1:ai.cost_estimate_microusd')
    await event('2026-10-02T08:00:00Z', usd(4), editor.userId, 'runner-event:e2:ai.cost_estimate_microusd')
    await event('2026-10-02T08:00:00Z', usd(5), null, 'runner-event:e3:ai.cost_estimate_microusd')
    await event('2026-07-02T08:00:00Z', usd(6), editor.userId, 'runner-event:e4:ai.cost_estimate_microusd')
    // A program that has not looked yet, as after a deploy
    app = w.app()
    await turn(true)
    await Promise.all([list(admin), list(admin), mine(editor), use({ usd: 1 })])
    expect((await list()).month).toMatchObject({ usedUsd: 13, byWork: [{ work: 'other', usedUsd: 12 }, { work: 'chat', usedUsd: 1 }] })
    expect(await mine(editor)).toMatchObject({ today: { usedUsd: 4 }, month: { usedUsd: 8 } })
    // One of these reports again is still the same use
    expect(await use({ key: 'runner-event:e1', usd: 3 })).toBeGreaterThan(0)
    expect((await list()).month.usedUsd).toBe(13)
  })
})

describe('the end of a budget', () => {
  test('nothing starts any more, with whose budget it was and when there is a new one; a raise opens it at once', async () => {
    const { admin, editor, viewer } = ctx.members.A
    const budget = await add({ scope: 'each_person', period: 'day', amountUsd: 25 })
    await use({ usd: 24.99 })
    expect(await ended(editor)).toBeNull()
    await use({ usd: 0.01 })
    expect(await ended(viewer)).toBeNull()
    const error = await refusal(() => inOrg((tx) => services().budgets.requireRoom(tx, { userId: editor.userId, work: 'specs' })))
    expect([error.status, error.code]).toEqual([402, 'quota_exceeded'])
    expect(budgetEndOf(error.details)).toEqual({ limitKey: 'budget', scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2026-10-14T22:00:00.000Z', timeZone: 'Europe/Berlin' })
    expect((await app.call(admin, 'PATCH', path(`/${budget.id}`), { expectedVersion: 1, amountUsd: 30 })).body.budget).toMatchObject({ state: 'warned', people: { active: 1, warned: 1, ended: 0 } })
    expect(await ended(editor)).toBeNull()
    await use({ usd: 5 })
    expect(await ended(editor)).not.toBeNull()
    w.clock.now = Date.parse('2026-10-14T22:00:00Z')
    expect(await ended(editor)).toBeNull()
  })

  test('that of the organisation ends for everybody and says no amount to whoever may not see it', async () => {
    const { editor } = ctx.members.A
    await add({ scope: 'organization', period: 'month', amountUsd: 10 })
    await use({ usd: 9 })
    expect((await mine(editor)).budgets).toMatchObject([{ scope: 'organization', amountUsd: null, usedUsd: null, state: 'ok' }])
    await use({ usd: 2, userId: ctx.members.A.viewer.userId })
    expect(await ended(editor)).toMatchObject({ scope: 'organization', amountUsd: null, period: 'month' })
    expect(await ended(null)).not.toBeNull()
    expect((await mine(editor)).budgets).toMatchObject([{ amountUsd: null, usedUsd: null, state: 'ended' }])
    // The other organisation has its own
    expect(await ended(ctx.members.B.editor, 'chat', B())).toBeNull()
  })

  test('a budget for one kind of work ends that work only; an exception stands in place of what each person has', async () => {
    const { editor, viewer } = ctx.members.A
    await add({ scope: 'organization', work: 'automation', period: 'month', amountUsd: 5 })
    await add({ scope: 'each_person', period: 'day', amountUsd: 2 })
    const exception = await add({ scope: 'person', userId: editor.userId, period: 'month', amountUsd: 60 })
    expect(exception).toMatchObject({ user: { id: editor.userId }, usedUsd: 0, people: null })
    await use({ usd: 5, work: 'automation' })
    expect(await ended(editor, 'automation')).toMatchObject({ work: 'automation' })
    expect(await ended(editor, 'chat')).toBeNull()
    await use({ usd: 2, userId: viewer.userId })
    expect(await ended(viewer, 'chat')).toMatchObject({ scope: 'person', amountUsd: 2 })
    const free = await app.call(ctx.members.A.admin, 'PATCH', path(`/${exception.id}`), { expectedVersion: 1, amountUsd: null })
    expect(free.body.budget).toMatchObject({ amountUsd: null, state: 'ok', usedUsd: 5 })
    await use({ usd: 900 })
    expect(await ended(editor, 'chat')).toBeNull()
  })

  test('0 dollars stops everything that costs from the first moment', async () => {
    await add({ scope: 'person', userId: ctx.members.A.viewer.userId, period: 'day', amountUsd: 0 })
    expect(await ended(ctx.members.A.viewer)).toMatchObject({ amountUsd: 0 })
    expect(await ended(ctx.members.A.editor)).toBeNull()
    expect((await askOne(await workspace({ owner: ctx.members.A.viewer }), asked({ payer: ctx.members.A.viewer.userId, needMicrousd: 1 }))).state).toBe('ended')
  })

  test('a call to a runner that begins work does not leave, whoever it acts for; one that costs nothing does', async () => {
    const { editor } = ctx.members.A
    const calls: string[] = []
    const guarded = withBudgets({ callRunner: (async (_t: unknown, channel: string) => void calls.push(channel)) as never, subscribeRunner: (() => {}) as never, openConnections: () => 0, close: () => {} }, { db: w.t.db, budgets: services().budgets })
    const target = { orgId: A(), workspaceId: await workspace({ kind: 'specs_agent' }) }
    const call = (channel: string, actingFor: { userId: string } | { automation: string }) => guarded.callRunner(target, channel, [], { service: 'specs-agent', actingFor }).then(() => 'went', (e: { reason: string; detail: string }) => [e.reason, e.detail])
    await add({ scope: 'each_person', work: 'specs', period: 'day', amountUsd: 1 })
    expect(await call('specs:runAgentJob', { userId: editor.userId })).toBe('went')
    await use({ workspaceId: target.workspaceId, usd: 1 })
    expect(await call('specs:runAgentJob', { userId: editor.userId })).toEqual(['refused', BUDGET_ENDED])
    expect(await call('specs:agentChatSend', { userId: editor.userId })).toEqual(['refused', BUDGET_ENDED])
    expect(await call('specs:cancelAgentJob', { userId: editor.userId })).toBe('went')
    expect(await call('specs:runAgentJob', { userId: ctx.members.A.viewer.userId })).toBe('went')
    expect(await call('specs:runAgentJob', { automation: 'nightly' })).toBe('went')
    expect(calls).toEqual(['specs:runAgentJob', 'specs:cancelAgentJob', 'specs:runAgentJob', 'specs:runAgentJob'])
  })

  test('a review of a pull request has the budget for reviews, and not that of Specs, though its runner knows only an agent’s job (PRQ-1)', async () => {
    const guarded = withBudgets({ callRunner: (async () => 'went') as never, subscribeRunner: (() => {}) as never, openConnections: () => 0, close: () => {} }, { db: w.t.db, budgets: services().budgets })
    const ws = await workspace({ kind: 'review_agent' })
    const look = () => guarded.callRunner({ orgId: A(), workspaceId: ws }, 'specs:runAgentJob', [], { service: 'specs-agent', actingFor: { automation: 'auto-review' } }).then(() => 'went', (e: { detail: string }) => e.detail)
    await add({ scope: 'organization', work: 'specs', period: 'day', amountUsd: 0 })
    expect(await look()).toBe('went')
    expect((await askOne(ws, asked({ work: 'specs', payer: null, needMicrousd: usd(0.1) }))).state).toBe('granted')
    await add({ scope: 'organization', work: 'review', period: 'day', amountUsd: 0 })
    expect(await look()).toBe(BUDGET_ENDED)
    expect((await askOne(ws, asked({ work: 'specs', payer: null, needMicrousd: usd(0.1) }))).state).toBe('ended')
  })
})

describe('the purses of runners', () => {
  test('a purse holds what the calls can cost, gives back what they did not, and what was used counts before its report comes', async () => {
    const { editor } = ctx.members.A
    const ws = await workspace()
    await add({ scope: 'each_person', period: 'day', amountUsd: 10 })
    const purse = asked({ needMicrousd: usd(1) })
    const first = await askOne(ws, purse)
    expect(first).toMatchObject({ id: purse.id, state: 'granted' })
    expect(first.grantedMicrousd).toBeGreaterThanOrEqual(usd(1))
    expect(first.grantedMicrousd).toBeLessThanOrEqual(usd(1.3))
    // Used 0.4, and nothing goes on: the rest comes back
    expect(await askOne(ws, { ...purse, usedMicrousd: usd(0.4), needMicrousd: 0 })).toMatchObject({ state: 'granted', grantedMicrousd: usd(0.4) })
    expect((await mine(editor)).today.usedUsd).toBe(0.4)
    await use({ workspaceId: ws, purseId: purse.id, usd: 0.4 })
    expect((await mine(editor)).today.usedUsd).toBe(0.4)
    // A smaller number later is not believed
    expect((await askOne(ws, { ...purse, usedMicrousd: 0, needMicrousd: 0 })).grantedMicrousd).toBe(usd(0.4))
    expect((await list()).unreportedUsd).toBe(0)
  })

  test('twenty threads at the end of a budget: together they stay below 2 % or 1 dollar over it, and all of them hear that it ended', async () => {
    const { editor } = ctx.members.A
    const ws = await workspace()
    const budgetUsd = 20
    await add({ scope: 'each_person', period: 'day', amountUsd: budgetUsd })
    await use({ workspaceId: ws, usd: budgetUsd - 2 })
    // Each thread calls again and again; each call can cost 0.30 and costs what it can in the worst case
    const most = usd(0.3)
    let calls = 0
    const thread = async (i: number) => {
      const purse = asked({ needMicrousd: most })
      let used = 0
      for (;;) {
        const answer = await askOne(ws, { ...purse, usedMicrousd: used, needMicrousd: most })
        if (answer.state === 'ended') return
        if (answer.state === 'wait') {
          await Bun.sleep(5)
          continue
        }
        calls += 1
        await Bun.sleep(i % 7)
        used += most
        await use({ workspaceId: ws, purseId: purse.id, usd: 0.3, threadId: `t${i}`, work: 'thread' })
      }
    }
    await Promise.all(Array.from({ length: 20 }, (_, i) => thread(i)))
    const total = (await mine(editor)).today.usedUsd
    expect(calls).toBeGreaterThanOrEqual(6)
    expect(total).toBeGreaterThanOrEqual(budgetUsd)
    expect(total).toBeLessThanOrEqual(budgetUsd + Math.max(1, budgetUsd * 0.02))
  }, 30_000)

  test('one call may cost more than a whole small budget, a second one waits for it', async () => {
    const ws = await workspace()
    await add({ scope: 'each_person', period: 'day', amountUsd: 0.05 })
    const first = asked({ needMicrousd: usd(0.5) })
    expect((await askOne(ws, first)).state).toBe('granted')
    const second = await askOne(ws, asked({ needMicrousd: usd(0.5) }))
    expect([second.state, second.retryMs]).toEqual(['wait', 1500])
    expect((await askOne(ws, { ...first, usedMicrousd: usd(0.06), needMicrousd: 0 })).state).toBe('ended')
    const end = await askOne(ws, asked())
    expect([end.state, end.end?.scope]).toEqual(['ended', 'person'])
  })

  test('a purse belongs to its workspace: another one gets not_found, and another organisation has another purse', async () => {
    const ws = await workspace()
    const purse = asked()
    await askOne(ws, purse)
    const other = await workspace()
    expect((await refusal(() => ask(other, [purse]))).code).toBe('not_found')
    const theirs = await workspace({ orgId: B(), owner: ctx.members.B.editor })
    expect((await ask(theirs, [{ ...purse, payer: null }], B())).purses[0]!.state).toBe('granted')
    // Nor does a report name the purse of another workspace
    await use({ workspaceId: other, purseId: purse.id, payer: null, usd: 2 })
    const [row] = await w.t.admin<{ recorded: string }[]>`select recorded_microusd as recorded from spend_purses where org_id = ${A()} and id = ${purse.id}`
    expect(Number(row!.recorded)).toBe(0)
  })

  test('what a workspace used and never reported counts after half an hour, is in the log, and is taken back when the report comes after all', async () => {
    const { editor } = ctx.members.A
    const ws = await workspace()
    const purse = asked({ needMicrousd: usd(1) })
    await add({ scope: 'each_person', period: 'day', amountUsd: 10 })
    await askOne(ws, purse)
    await askOne(ws, { ...purse, usedMicrousd: usd(3), needMicrousd: usd(1) })
    await use({ workspaceId: ws, purseId: purse.id, usd: 1 })
    w.clock.now += SILENT_MS - 1000
    expect(await services().budgets.settle()).toEqual({ settled: 0, gaps: 0 })
    w.clock.now += 1000
    expect(await services().budgets.settle()).toEqual({ settled: 1, gaps: 1 })
    expect(await services().budgets.settle()).toEqual({ settled: 0, gaps: 0 })
    expect((await mine(editor)).today.usedUsd).toBe(3)
    expect(await list()).toMatchObject({ unreportedUsd: 2, month: { usedUsd: 3 } })
    const [logged] = await w.t.admin<{ details: unknown }[]>`select details from audit_events where org_id = ${A()} and action = 'budgets.use_not_reported' order by occurred_at desc, id desc limit 1`
    expect(logged!.details).toEqual({ amount_usd: 2, work: 'chat', workspace_id: ws, user_id: editor.userId })
    // The workspace is back and sends what it had kept, in two parts
    await use({ workspaceId: ws, purseId: purse.id, usd: 1.5 })
    expect(await list()).toMatchObject({ unreportedUsd: 0.5, month: { usedUsd: 3 } })
    await use({ workspaceId: ws, purseId: purse.id, usd: 1 })
    expect(await list()).toMatchObject({ unreportedUsd: 0, month: { usedUsd: 3.5 } })
    expect((await mine(editor)).today.usedUsd).toBe(3.5)
    // And its purse goes on
    expect((await askOne(ws, { ...purse, usedMicrousd: usd(4), needMicrousd: usd(1) })).state).toBe('granted')
    expect((await mine(editor)).today.usedUsd).toBe(4)
  })

  test('what the calls of a turn cost by the measure of the runner counts at once, and the report of the turn takes its place', async () => {
    const { editor } = ctx.members.A
    const ws = await workspace()
    await add({ scope: 'each_person', period: 'day', amountUsd: 10 })
    const purse = asked({ needMicrousd: usd(1) })
    await askOne(ws, purse)
    expect(await askOne(ws, { ...purse, measuredMicrousd: usd(6), needMicrousd: usd(1) })).toMatchObject({ state: 'granted' })
    expect((await mine(editor)).today.usedUsd).toBe(6)
    // The end is reached inside of the turn: nothing of anybody in this budget starts, before the turn reported anything
    expect((await askOne(ws, { ...purse, measuredMicrousd: usd(10.2), needMicrousd: usd(1) })).state).toBe('ended')
    expect((await askOne(ws, asked({ work: 'thread' }))).state).toBe('ended')
    // The report is a little lower. It never counts twice: neither when it comes before the runner says so, nor after
    await use({ workspaceId: ws, purseId: purse.id, usd: 9.8 })
    expect((await mine(editor)).today.usedUsd).toBe(10.2)
    expect((await askOne(ws, { ...purse, usedMicrousd: usd(9.8), measuredMicrousd: 0, needMicrousd: usd(0.1) })).state).toBe('granted')
    expect((await mine(editor)).today.usedUsd).toBe(9.8)
    await askOne(ws, { ...purse, usedMicrousd: usd(9.8), needMicrousd: 0, done: true })
    w.clock.now += LAST_REPORTS_MS
    expect(await services().budgets.settle()).toEqual({ settled: 1, gaps: 0 })
    expect((await list()).unreportedUsd).toBe(0)
  })

  test('a workspace that was killed in a turn, and one whose report is much lower than what was measured: the measure counts', async () => {
    const { editor } = ctx.members.A
    const ws = await workspace()
    await add({ scope: 'each_person', period: 'day', amountUsd: 100 })
    const killed = asked()
    await askOne(ws, killed)
    await askOne(ws, { ...killed, measuredMicrousd: usd(3), heldMicrousd: usd(1), needMicrousd: 0 })
    w.clock.now += SILENT_MS
    expect(await services().budgets.settle()).toEqual({ settled: 1, gaps: 1 })
    expect((await mine(editor)).today.usedUsd).toBe(3)
    // Somebody changed the report: 1 of 5 dollars
    const changed = asked()
    await askOne(ws, changed)
    await askOne(ws, { ...changed, measuredMicrousd: usd(5), needMicrousd: 0 })
    await use({ workspaceId: ws, purseId: changed.id, usd: 1 })
    await askOne(ws, { ...changed, usedMicrousd: usd(1), measuredMicrousd: 0, needMicrousd: 0, done: true })
    expect((await mine(editor)).today.usedUsd).toBe(4)
    w.clock.now += LAST_REPORTS_MS
    expect(await services().budgets.settle()).toEqual({ settled: 1, gaps: 1 })
    expect([(await mine(editor)).today.usedUsd, (await list()).unreportedUsd]).toEqual([8, 7])
  })

  test('a purse that was closed is settled ten minutes later, without a word when all is there', async () => {
    const ws = await workspace()
    const purse = asked()
    await askOne(ws, purse)
    await askOne(ws, { ...purse, usedMicrousd: usd(0.05), needMicrousd: 0, done: true })
    await use({ workspaceId: ws, purseId: purse.id, usd: 0.05 })
    w.clock.now += LAST_REPORTS_MS
    expect(await services().budgets.settle()).toEqual({ settled: 1, gaps: 0 })
    expect((await list()).unreportedUsd).toBe(0)
  })

  test('a workspace that sleeps because a budget ended is woken by a change of one, and no other', async () => {
    const { editor } = ctx.members.A
    const budget = await add({ scope: 'each_person', period: 'day', amountUsd: 1 })
    const [waits, sleeps, stopped] = [await workspace(), await workspace(), await workspace()]
    for (const id of [waits, sleeps]) await askOne(id, asked())
    await use({ usd: 2 })
    expect((await askOne(waits, asked({ payer: editor.userId }))).state).toBe('ended')
    expect((await askOne(stopped, asked({ payer: editor.userId }))).state).toBe('ended')
    const later = new Date(Date.now() + 8 * 3_600_000)
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped', next_wake_at = ${later} where id in (${waits}, ${sleeps})`
    // Nobody waits in this one: it has no time to wake
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped', next_wake_at = null where id = ${stopped}`
    expect((await app.call(ctx.members.A.admin, 'PATCH', path(`/${budget.id}`), { expectedVersion: 1, amountUsd: 10 })).status).toBe(200)
    const rows = await w.t.admin<{ id: string; at: Date | null }[]>`select id::text as id, next_wake_at as at from workspaces where id in (${waits}, ${sleeps}, ${stopped})`
    const wakeOf = (id: string) => rows.find((r) => r.id === id)!.at
    expect(wakeOf(waits)!.getTime()).toBeLessThan(later.getTime() - 3_600_000)
    expect([wakeOf(sleeps)!.getTime(), wakeOf(stopped)]).toEqual([later.getTime(), null])
  })

  test('the heartbeat says whether there is a budget, and its number goes up with each change', async () => {
    const state = () => inOrg((tx) => services().budgets.stateFor(tx))
    expect(await state()).toEqual({ budgets: false, version: 0, groups: true })
    const budget = await add({ scope: 'each_person', period: 'day', amountUsd: 10 })
    const { version } = (await state())!
    expect((await state())!.budgets).toBe(true)
    await app.call(ctx.members.A.admin, 'PATCH', path(`/${budget.id}`), { expectedVersion: 1, amountUsd: 11 })
    expect(await state()).toEqual({ budgets: true, version: version + 1, groups: true })
    await app.call(ctx.members.A.admin, 'DELETE', path(`/${budget.id}?expectedVersion=2`))
    expect(await state()).toEqual({ budgets: false, version: version + 2, groups: true })
  })

  test('an answer that the platform asks for by itself holds its money too, and what is certain counts when nobody comes back', async () => {
    const { editor } = ctx.members.A
    const what = { userId: editor.userId, work: 'chat' as const }
    const open = (most: number, certain: number) => inOrg((tx) => services().budgets.open(tx, what, { most: usd(most), certain: usd(certain) }))
    expect(await open(1, 0.1)).toEqual({ state: 'granted', purseId: null })
    await add({ scope: 'each_person', period: 'day', amountUsd: 1 })
    const first = await open(0.9, 0.1)
    if (first.state !== 'granted' || !first.purseId) throw new Error('no purse')
    expect((await open(0.9, 0.1)).state).toBe('wait')
    await inOrg((tx) => services().aiUse.record(tx, { key: 'cowork:1', source: 'cowork', at: new Date(w.clock.now), model: 'm', connectionKind: 'byok', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.2, userId: editor.userId, workspaceId: null, purseId: first.purseId }))
    await inOrg((tx) => services().budgets.close(tx, first.purseId!, true))
    expect((await mine(editor)).today.usedUsd).toBe(0.2)
    const second = await open(0.8, 0.3)
    if (second.state !== 'granted' || !second.purseId) throw new Error('no purse')
    w.clock.now += SILENT_MS
    expect(await services().budgets.settle()).toEqual({ settled: 1, gaps: 1 })
    expect((await mine(editor)).today.usedUsd).toBe(0.5)
  })
})

describe('who is told', () => {
  test('a person at the warning and at the end, once a day each, and again after a change; administrators hear of the budget of the organisation', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const each = await add({ scope: 'each_person', period: 'day', amountUsd: 10 })
    await use({ usd: 7.9 })
    expect(await told(editor)).toEqual([])
    await use({ usd: 0.1 })
    await use({ usd: 0.1 })
    expect((await told(editor)).map((n) => [n.type, n.payload])).toEqual([['budget.person', { mark: 'warning', work: 'all', period: 'day', amountUsd: 10, percent: 80, resetsAt: '2026-10-14T22:00:00.000Z', timeZone: 'Europe/Berlin' }]])
    await Promise.all([use({ usd: 1 }), use({ usd: 1 }), use({ usd: 1 })])
    expect((await told(editor)).map((n) => n.payload.mark)).toEqual(['warning', 'end'])
    await app.call(admin, 'PATCH', path(`/${each.id}`), { expectedVersion: 1, amountUsd: 12 })
    await use({ usd: 1 })
    expect((await told(editor)).map((n) => [n.payload.mark, n.payload.amountUsd])).toEqual([['warning', 10], ['end', 10], ['end', 12]])
    w.clock.now += 86_400_000
    await use({ usd: 9.6 })
    expect((await told(editor)).map((n) => n.payload.mark)).toEqual(['warning', 'end', 'end', 'warning'])
    for (const who of [owner, admin, viewer]) expect(await told(who)).toEqual([])

    // One that is over at once is told at once, though nobody may use anything any more
    await add({ scope: 'organization', period: 'month', amountUsd: 20 })
    for (const who of [owner, admin]) expect((await told(who)).map((n) => [n.type, n.payload.mark])).toEqual([['budget.organization', 'end']])
    for (const who of [editor, viewer]) expect((await told(who)).filter((n) => n.type === 'budget.organization')).toEqual([])
  })
})

describe('the exceptions', () => {
  test('are found by name, fifty at a time, each with its use', async () => {
    const { admin, editor } = ctx.members.A
    const ids = Array.from({ length: 60 }, () => Bun.randomUUIDv7())
    for (const [i, id] of ids.entries()) {
      await w.t.admin`insert into users (id, display_name, primary_email) values (${id}, ${`Person ${String(i).padStart(2, '0')}`}, ${`bud-${String(i).padStart(2, '0')}@acme.test`})`
      await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${id}, 'viewer')`
      await w.t.admin`insert into spend_budgets (org_id, id, scope, user_id, work, period, amount_microusd, created_at) values (${A()}, ${Bun.randomUUIDv7()}, 'person', ${id}, 'all', 'month', ${usd(5)}, ${new Date(w.clock.now + i * 1000)})`
    }
    await use({ userId: ids[59]!, usd: 4.5 })
    const first = (await app.call(admin, 'GET', path('/people'))).body
    expect([first.items.length, first.items[0].user.name, first.items[0].usedUsd, first.items[0].state]).toEqual([50, 'Person 59', 4.5, 'warned'])
    const rest = (await app.call(admin, 'GET', path(`/people?cursor=${encodeURIComponent(first.nextCursor)}`))).body
    expect([rest.items.length, rest.items.at(-1).user.name, rest.nextCursor]).toEqual([10, 'Person 00', null])
    expect((await app.call(admin, 'GET', path('/people?q=person%2007'))).body.items.map((b: Budget) => b.user!.name)).toEqual(['Person 07'])
    for (const q of ['%', '_', '\\', 'nobody']) expect([q, (await app.call(admin, 'GET', path(`/people?q=${encodeURIComponent(q)}`))).body.items]).toEqual([q, []])
    expect((await app.call(admin, 'GET', path('/people?cursor=wrong'))).status).toBe(400)
    const all = await list()
    expect([all.exceptions, all.near.map((n) => n.user.name), all.budgets]).toEqual([60, ['Person 59'], []])
    expect((await mine(editor)).budgets).toEqual([])
    await w.t.admin`delete from memberships where org_id = ${A()} and user_id = any(${ids}::uuid[])`.catch(async () => {
      for (const id of ids) await w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${id}`
    })
  }, 30_000)
})

test('old entries, sums, purses and notices go; what a budget still counts stays', async () => {
  await use({ usd: 1 })
  const old = (days: number) => new Date(w.clock.now - days * 86_400_000)
  await w.t.admin`insert into spend_entries (org_id, key, at, work, model, connection_kind, microusd) values (${A()}, 'old', ${old(401)}, 'chat', 'm', 'byok', 1), (${A()}, 'kept', ${old(399)}, 'chat', 'm', 'byok', 1)`
  await w.t.admin`insert into spend_buckets (org_id, subject, at, work, microusd) values (${A()}, '', ${old(790)}, 'chat', 1), (${A()}, '', ${old(700)}, 'chat', 1)`
  await w.t.admin`insert into spend_purses (org_id, id, work, opened_at, seen_at, closed_at, settled_at) values (${A()}, ${crypto.randomUUID()}, 'chat', ${old(40)}, ${old(40)}, ${old(40)}, ${old(40)}), (${A()}, ${crypto.randomUUID()}, 'chat', ${old(40)}, ${old(40)}, null, null)`
  await runUsageRetention(w.t.db, new Date(w.clock.now))
  expect((await w.t.admin<{ key: string }[]>`select key from spend_entries where microusd = 1 order by key`).map((r) => r.key)).toEqual(['kept'])
  expect((await w.t.admin`select 1 from spend_buckets where microusd = 1`).length).toBe(1)
  expect((await w.t.admin`select 1 from spend_purses`).length).toBe(1)
})
