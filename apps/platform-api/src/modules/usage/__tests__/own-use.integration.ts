/**
 * A person's own use against PostgreSQL (CTL-12): the sums by day, model, workspace, chat and thread are those of the budgets and of the administrator's page;
 * nobody reads somebody else's; what a workspace says of its turns gives a chat its name and its time. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { BudgetList, OWN_USE_LIMITS, OwnBudgets, OwnUse, OwnUseOfChat, OwnUsePlaces, UsageDaily, UseOfEach, type OwnUsePlace } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { setShowsPeople } from '../../../studio/builders/store.ts'
import type { AiUse } from '../ai-use.ts'
import { BUDGETS_FLAG } from '../budgets.ts'
import { ownUsePart } from '../privacy.ts'
import { runUsageRetention } from '../reconcile.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let app: WorldApp
const A = () => ctx.orgA.id
const usd = (n: number) => Math.round(n * 1e6)

async function turn(on: boolean): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${BUDGETS_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'own')
  app = w.app()
  await turn(true)
})
afterAll(async () => {
  await w?.close()
})
/** The 14th of October 2026, 12:00 in Berlin: a Wednesday. */
const NOON = Date.parse('2026-10-14T10:00:00Z')
beforeEach(async () => {
  for (const table of ['spend_notices', 'spend_budgets', 'spend_entries', 'spend_buckets', 'spend_purses', 'spend_places', 'spend_orgs', 'usage_events', 'usage_daily']) await w.t.admin.unsafe(`delete from ${table} where org_id is not null`)
  await zone('Europe/Berlin')
  w.clock.now = NOON
})
const zone = (timeZone: string) => w.t.admin`update organizations set settings = coalesce(settings, '{}'::jsonb) || ${{ timeZone }}::jsonb where id in (${A()}, ${ctx.orgB.id})`

const path = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/budgets${rest}`
async function get<T>(shape: { parse(body: unknown): T }, who: Person, at: string): Promise<T> {
  const answer = await app.call(who, 'GET', path(at))
  if (answer.status !== 200) throw new Error(`${at} answered ${answer.status} ${answer.text}`)
  return shape.parse(answer.body)
}
const useOf = (who: Person, query = '') => get(OwnUse, who, `/mine/use${query}`)
const placesOf = (who: Person, query = '') => get(OwnUsePlaces, who, `/mine/places${query}`)
const mine = (who: Person) => get(OwnBudgets, who, '/mine')
const each = (who: Person, query = '') => get(UseOfEach, who, `/each${query}`)
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], orgId = A()) => w.t.db.withOrg(orgId, fn, { name: 'test' })

let uses = 0
async function use(over: Partial<AiUse> & { usd?: number } = {}, orgId = A()): Promise<void> {
  const { usd: costUsd = 1, ...rest } = over
  await inOrg(
    (tx) =>
      app.deps.usage.aiUse.record(tx, {
        key: `runner-event:${++uses}-${crypto.randomUUID()}`, source: 'test', at: new Date(w.clock.now), model: 'claude-sonnet-5-5', connectionKind: 'byok',
        tokens: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 }, costUsd, userId: ctx.members.A.editor.userId, workspaceId: null, ...rest,
      }),
    orgId,
  )
}

async function workspace(o: { owner?: Person; also?: Person[]; name?: string; threadOf?: string; kind?: string } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const owner = o.owner ?? ctx.members.A.editor
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, thread_of, desired_state, state, provider)
    values (${id}, ${A()}, ${o.name ?? `ws-${id.slice(-8)}`}, ${owner.userId}, ${o.kind ?? 'interactive'}, ${o.threadOf ?? null}, 'running', 'running', 'fake')`
  for (const p of o.threadOf ? [] : [owner, ...(o.also ?? [])]) {
    await w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role) values (${A()}, ${id}, ${p.userId}, ${p === owner ? 'owner' : 'editor'}) on conflict do nothing`
  }
  return id
}

interface Told { id?: string; type?: string; workspaceId: string; sessionId: string; threadId?: string; projectSlug?: string; userId?: string | null; title?: string; ms?: number; model?: string | null; at?: number }
/** What a runner says when a turn is over. */
async function over(o: Told): Promise<void> {
  const type = o.type ?? 'session.turn_finished'
  const event = {
    id: o.id ?? crypto.randomUUID(), type, at: new Date(o.at ?? w.clock.now).toISOString(), sessionId: o.sessionId, userId: o.userId === undefined ? ctx.members.A.editor.userId : o.userId,
    ...(o.threadId ? { threadId: o.threadId } : {}), ...(o.projectSlug ? { projectSlug: o.projectSlug } : {}), ...(o.title ? { title: o.title } : {}),
    data: type === 'session.turn_finished' ? { ...(o.model === null ? {} : { model: o.model ?? 'claude-sonnet-5-5' }), durationMs: o.ms ?? 60_000 } : {},
  }
  await inOrg((tx) => app.deps.usage.runnerEventSink(event as never, { tx, orgId: A(), workspaceId: o.workspaceId } as never))
}
const line = (p: OwnUsePlace) => [p.kind, p.work, p.title, p.usedUsd, p.seconds]

describe('the sums', () => {
  test('a chat, a thread, a dictation and a question without a workspace: each has its line with its sum, its time and its name', async () => {
    const { editor } = ctx.members.A
    const shop = await workspace({ name: 'Shop' })
    await use({ usd: 6, workspaceId: shop, sessionId: 's-1', work: 'chat', payer: editor.userId })
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Voucher makes the total 0.00', ms: 90_000 })
    await use({ usd: 0.9, workspaceId: shop, sessionId: 's-1', work: 'chat', payer: editor.userId, model: 'claude-haiku-5' })
    await use({ usd: 11.2, workspaceId: shop, sessionId: 's-2', work: 'thread', payer: editor.userId })
    await over({ workspaceId: shop, sessionId: 's-2', title: 'Tests under a minute', ms: 600_400 })
    await over({ type: 'thread.turn_finished', workspaceId: shop, sessionId: 's-2', threadId: 't-9', projectSlug: 'till', title: 'Tests under a minute' })
    await use({ usd: 0.02, workspaceId: shop, work: 'transcription', payer: editor.userId, model: 'whisper-1' })
    await use({ usd: 1.3, work: 'chat' })

    const places = (await placesOf(editor)).items
    expect(places.map(line)).toEqual([
      ['thread', 'thread', 'Tests under a minute', 11.2, 600],
      ['chat', 'chat', 'Voucher makes the total 0.00', 6.9, 90],
      ['work', 'chat', null, 1.3, 0],
      ['work', 'transcription', null, 0.02, 0],
    ])
    expect(places[0]).toMatchObject({ workspace: { id: shop, name: 'Shop', isGone: false }, opens: { sessionId: 's-2', threadId: 't-9', runnerProjectId: 'till' }, hasPrice: true, lastAt: '2026-10-14T10:00:00.000Z' })
    expect(places[2]).toMatchObject({ workspace: null, opens: null })

    const all = await useOf(editor)
    expect(all).toMatchObject({ period: 'month', from: '2026-10-01', to: '2026-10-31', startedAt: '2026-09-30T22:00:00.000Z', timeZone: 'Europe/Berlin', asOf: '2026-10-14T10:00:00.000Z', usedUsd: 19.42, seconds: 690, onTheWayUsd: 0 })
    expect(all.days).toEqual([{ day: '2026-10-14', usedUsd: 19.42, seconds: 690 }])
    expect(all.models.map((m) => [m.model, m.usedUsd, m.seconds])).toEqual([['claude-sonnet-5-5', 18.5, 690], ['claude-haiku-5', 0.9, 0], ['whisper-1', 0.02, 0]])
    expect(all.workspaces.map((s) => [s.name, s.usedUsd, s.seconds])).toEqual([['Shop', 18.12, 690], [null, 1.3, 0]])
    expect(all.works.map((o) => [o.work, o.usedUsd, o.seconds])).toEqual([['thread', 11.2, 600], ['chat', 8.2, 90], ['transcription', 0.02, 0]])
    expect((await mine(editor)).month.usedUsd).toBe(all.usedUsd)

    // what a chat used of the budget of whoever asks
    expect(await get(OwnUseOfChat, editor, `/mine/chat?workspaceId=${shop}&sessionId=s-1`)).toEqual({ usedUsd: 6.9, seconds: 90, todayUsd: 6.9, monthUsd: 6.9, works: ['chat'], isKnown: true })
    expect((await get(OwnUseOfChat, editor, `/mine/chat?workspaceId=${shop}&threadId=t-9`)).usedUsd).toBe(11.2)
    expect((await get(OwnUseOfChat, editor, `/mine/chat?workspaceId=${shop}&runnerProjectId=till`)).usedUsd).toBe(11.2)
    expect(await get(OwnUseOfChat, editor, `/mine/chat?workspaceId=${shop}&runnerProjectId=other`)).toMatchObject({ usedUsd: 0, isKnown: false })
    // a thread with the chat that it has now: a workspace of an older version names only the chat
    expect((await get(OwnUseOfChat, editor, `/mine/chat?workspaceId=${shop}&threadId=t-unknown&sessionId=s-1`)).usedUsd).toBe(6.9)
    for (const wrong of ['', '&runnerProjectId=till&sessionId=s-1', '&runnerProjectId=till&threadId=t-9']) expect([wrong, (await app.call(editor, 'GET', path(`/mine/chat?workspaceId=${shop}${wrong}`))).status]).toEqual([wrong, 400])
  })

  test('a made-up month of three people: no difference between what each reads and what an administrator reads of them, by day, model, workspace and chat too', async () => {
    const { admin, editor, owner } = ctx.members.A
    const people = [admin, editor, owner]
    const spaces = [await workspace({ owner: editor, also: [admin, owner] }), await workspace({ owner: admin, also: [editor, owner] }), null]
    // the clocks go back on the 25th; the days before the month and after it do not count
    let seed = 7
    const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
    const last = Date.parse('2026-10-31T22:59:00Z')
    w.clock.now = last
    for (let i = 0; i < 400; i++) {
      const workspaceId = spaces[next(3)]!
      const person = people[next(3)]!
      const at = new Date(Date.parse('2026-09-29T00:00:00Z') + next(33 * 86_400) * 1000)
      if (at.getTime() > last) continue
      await use({ at, usd: next(10_000) / 1e4, userId: person.userId, payer: person.userId, workspaceId, sessionId: workspaceId ? `s-${next(12)}` : null, work: (['chat', 'thread', 'automation', 'transcription'] as const)[next(4)]!, model: `model-${next(5)}` })
    }
    const near = (n: number) => Math.round(n * 1e6)
    const theirs = new Map((await each(admin)).items.map((e) => [e.user.id, e.usedUsd]))
    const list = BudgetList.parse((await app.call(admin, 'GET', path())).body)
    let sum = 0
    for (const person of people) {
      const own = await useOf(person)
      expect(own.usedUsd).toBeGreaterThan(10)
      expect(theirs.get(person.userId)).toBe(own.usedUsd)
      expect((await mine(person)).month.usedUsd).toBe(own.usedUsd)
      for (const lines of [own.days, own.works, own.models, own.workspaces, (await placesOf(person)).items]) expect(near(lines.reduce((n, l) => n + l.usedUsd, 0))).toBe(near(own.usedUsd))
      sum += own.usedUsd
      // each day by itself is the same day of the month
      for (const day of own.days.slice(0, 4)) expect((await useOf(person, `?period=day&at=${day.day}`)).usedUsd).toBe(day.usedUsd)
    }
    expect(near(list.month.usedUsd)).toBe(near(sum))
    // an exception of a person says the same on the administrator's page
    await app.call(admin, 'POST', path(), { scope: 'person', userId: editor.userId, period: 'month', amountUsd: 5000 })
    expect((await app.call(admin, 'GET', path('/people'))).body.items[0].usedUsd).toBe((await useOf(editor)).usedUsd)
  })

  test('the page of the use counts by days of UTC and by who asked: where these are the same, so are its sums', async () => {
    await zone('UTC')
    const { admin, editor } = ctx.members.A
    const shop = await workspace()
    for (const day of ['02', '05', '14']) await use({ at: new Date(`2026-10-${day}T09:00:00Z`), usd: 2.5, workspaceId: shop, sessionId: 's-1' })
    const daily = (await app.call(admin, 'GET', `/api/v1/orgs/${A()}/usage/daily?meter=ai.cost_estimate_microusd&from=2026-10-01&to=2026-10-31&groupBy=user`)).body
    const own = await useOf(editor)
    const theirs = UsageDaily.parse(daily).series.find((s) => s.key === editor.userId)!
    expect(own.usedUsd).toBe(7.5)
    expect(theirs.points.filter((p) => p.quantity > 0).map((p) => [p.day, p.quantity])).toEqual(own.days.map((d) => [d.day, usd(d.usedUsd)]))
  })

  test('what a workspace is using now counts at once, on a line of its own, today and in this month, and not in the month before', async () => {
    const { admin, editor } = ctx.members.A
    const shop = await workspace({ name: 'Shop' })
    await use({ usd: 2, workspaceId: shop, sessionId: 's-1' })
    await inOrg((tx) => app.deps.usage.budgets.ask(tx, { workspaceId: shop, runnerInstanceId: Bun.randomUUIDv7() }, [{ id: crypto.randomUUID(), payer: editor.userId, work: 'chat', usedMicrousd: usd(0.5), heldMicrousd: 0, needMicrousd: usd(0.1), mostMicrousd: usd(0.1), close: false } as never]))
    for (const query of ['', '?period=day', '?period=week']) {
      const now = await useOf(editor, query)
      expect([now.usedUsd, now.onTheWayUsd, now.days.at(-1)!.usedUsd, now.workspaces[0]!.usedUsd, now.models[0]!.usedUsd]).toEqual([2.5, 0.5, 2.5, 2.5, 2])
    }
    expect((await each(admin)).items).toEqual([{ user: { id: editor.userId, name: expect.any(String) }, usedUsd: 2.5 }])
    expect(await mine(editor)).toMatchObject({ month: { usedUsd: 2.5 }, onTheWayUsd: 0.5, asOf: '2026-10-14T10:00:00.000Z' })
    expect((await mine(admin)).onTheWayUsd).toBe(0)
    // what somebody else is using at the same time is theirs alone
    const other = await workspace({ name: 'Till', also: [admin] })
    await inOrg((tx) => app.deps.usage.budgets.ask(tx, { workspaceId: other, runnerInstanceId: Bun.randomUUIDv7() }, [{ id: crypto.randomUUID(), payer: admin.userId, work: 'chat', usedMicrousd: usd(0.25), heldMicrousd: 0, needMicrousd: usd(0.1), mostMicrousd: usd(0.1), close: false } as never]))
    expect(await useOf(admin)).toMatchObject({ usedUsd: 0.25, onTheWayUsd: 0.25, workspaces: [{ id: other, usedUsd: 0.25 }] })
    expect(await useOf(editor)).toMatchObject({ usedUsd: 2.5, onTheWayUsd: 0.5, workspaces: [{ id: shop, usedUsd: 2.5 }] })
    expect(await useOf(editor, '?at=2026-09-10')).toMatchObject({ from: '2026-09-01', to: '2026-09-30', usedUsd: 0, onTheWayUsd: 0, days: [], models: [], workspaces: [] })
  })
})

describe('corner cases', () => {
  test('nothing used, a month that began today, and a week and a day on the day that has 25 hours', async () => {
    const { editor } = ctx.members.A
    expect(await useOf(editor)).toMatchObject({ usedUsd: 0, seconds: 0, days: [], models: [], workspaces: [] })
    expect((await placesOf(editor)).items).toEqual([])
    w.clock.now = Date.parse('2026-10-31T23:00:30Z')
    expect(await useOf(editor)).toMatchObject({ from: '2026-11-01', to: '2026-11-30', days: [] })
    await use({ usd: 3 })
    expect((await useOf(editor)).days).toEqual([{ day: '2026-11-01', usedUsd: 3, seconds: 0 }])
    await use({ usd: 1, at: new Date('2026-10-24T22:00:00Z') })
    await use({ usd: 1, at: new Date('2026-10-25T22:59:59Z') })
    expect(await useOf(editor, '?period=day&at=2026-10-25')).toMatchObject({ from: '2026-10-25', to: '2026-10-25', startedAt: '2026-10-24T22:00:00.000Z', endsAt: '2026-10-25T23:00:00.000Z', usedUsd: 2 })
    expect(await useOf(editor, '?period=week&at=2026-10-25')).toMatchObject({ from: '2026-10-19', to: '2026-10-25', usedUsd: 2 })
  })

  test('a workspace that the person may not open any more: the use stays, the way there is gone', async () => {
    const { admin, editor } = ctx.members.A
    const shop = await workspace({ name: 'Shop', owner: admin, also: [editor] })
    await use({ usd: 4, workspaceId: shop, sessionId: 's-1' })
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Round the total' })
    expect((await placesOf(editor)).items).toMatchObject([{ opens: { sessionId: 's-1' }, usedUsd: 4 }])
    await w.t.admin`delete from workspace_access where workspace_id = ${shop} and user_id = ${editor.userId}`
    expect((await placesOf(editor)).items).toMatchObject([{ title: 'Round the total', workspace: { id: shop, isGone: false }, opens: null, usedUsd: 4 }])
  })

  test('a chat of somebody else that was shared to write in: the use is there under the name that its readers see, and nothing else of the workspace is', async () => {
    const { admin, editor } = ctx.members.A
    const shop = await workspace({ name: 'Secret till', owner: admin })
    const chat = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
      values (${chat}, ${A()}, ${shop}, 's-1', '', '{"files":false,"until":null,"steps":[],"shown":[]}'::jsonb, ${admin.userId}, ${at}, ${at})`
    await w.t.admin`insert into shared_chat_people (id, org_id, shared_chat_id, user_id, can, given_by, given_at) values (${Bun.randomUUIDv7()}, ${A()}, ${chat}, ${editor.userId}, 'write', ${admin.userId}, ${at})`
    await use({ usd: 4, workspaceId: shop, sessionId: 's-1' })
    // the turn is over, and the workspace says what the chat is called there: words of a message that was left out for readers
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Pay of Mr Huber', projectSlug: 'pay' })
    await over({ workspaceId: shop, sessionId: 's-1', userId: null, title: 'Pay of Mr Huber' })
    const there = { kind: 'chat', work: 'chat', coordinatorOf: null, workspace: { id: shop, name: null, isGone: false }, opens: null, usedUsd: 4 }
    expect((await placesOf(editor)).items).toMatchObject([{ ...there, title: null }])
    expect((await useOf(editor)).workspaces).toMatchObject([{ id: shop, name: null, isGone: false, usedUsd: 4 }])
    for (const word of ['Huber', 'till', 'pay']) expect((await placesOf(editor, `?q=${word}`)).items).toEqual([])
    expect(await w.t.admin`select title from spend_places where workspace_id = ${shop}`).toHaveLength(0)

    await w.t.admin`update shared_chats set title = 'Bills' where id = ${chat}`
    expect((await placesOf(editor)).items).toMatchObject([{ ...there, title: 'Bills' }])
    expect((await placesOf(editor, '?q=bills')).items).toHaveLength(1)
    // over: the use stays theirs, its name does not
    await w.t.admin`delete from shared_chat_people where shared_chat_id = ${chat}`
    expect((await placesOf(editor)).items).toMatchObject([{ ...there, title: null }])
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = now() where id = ${shop}`
    expect((await placesOf(editor)).items).toMatchObject([{ ...there, title: null, workspace: { id: shop, name: null, isGone: true } }])
  })

  test('use in a workspace that was deleted keeps its name and the name of its chat, and does not open any more', async () => {
    const { editor } = ctx.members.A
    const old = await workspace({ name: 'Old till' })
    await use({ usd: 4, workspaceId: old, sessionId: 's-1' })
    await over({ workspaceId: old, sessionId: 's-1', title: 'Round the total' })
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = now() where id = ${old}`
    // also in the moment before its people are taken off it
    expect((await placesOf(editor)).items[0]).toMatchObject({ workspace: { isGone: true }, opens: null })
    await w.t.admin`delete from workspace_access where workspace_id = ${old}`
    expect((await placesOf(editor)).items[0]).toMatchObject({ title: 'Round the total', workspace: { name: 'Old till', isGone: true }, opens: null, usedUsd: 4 })
    expect((await useOf(editor)).workspaces[0]).toMatchObject({ name: 'Old till', isGone: true, usedUsd: 4 })
    // a chat that nobody gave a name, and a workspace of which nothing is left
    await use({ usd: 1, workspaceId: crypto.randomUUID(), sessionId: 's-2' }).catch(() => {})
    expect((await app.call(editor, 'GET', path(`/mine/chat?workspaceId=${old}&sessionId=s-1`))).status).toBe(404)
  })

  test('a model without a price: the line is there, says so, and counts as nothing', async () => {
    const { editor } = ctx.members.A
    const shop = await workspace()
    await use({ usd: 0, priced: false, model: 'our-own-model', workspaceId: shop, sessionId: 's-1' })
    await over({ workspaceId: shop, sessionId: 's-1', title: 'With our own model', model: 'our-own-model', ms: 30_000 })
    expect((await useOf(editor)).models).toEqual([{ model: 'our-own-model', isRest: false, hasPrice: false, usedUsd: 0, seconds: 30 }])
    expect((await placesOf(editor)).items).toMatchObject([{ title: 'With our own model', hasPrice: false, usedUsd: 0, seconds: 30 }])
  })

  test('a message that a rule refused before it reached a model is no line of a model without a name; an answer that was stopped before its first word is', async () => {
    const { editor } = ctx.members.A
    const shop = await workspace()
    await use({ usd: 1, workspaceId: shop, sessionId: 's-1' })
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Refused once', ms: 10_000 })
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Refused once', model: null, ms: 8 })
    const models = async () => (await useOf(editor)).models.map((m) => [m.model, m.seconds])
    expect(await models()).toEqual([['claude-sonnet-5-5', 10]])
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Refused once', model: null, ms: 40_000 })
    expect(await models()).toEqual([['claude-sonnet-5-5', 10], ['unknown', 40]])
  })

  test('two people in one chat: each reads their own part, and the time of the turns that they asked for', async () => {
    const { admin, editor } = ctx.members.A
    const shop = await workspace({ also: [admin] })
    for (const [who, cost, ms] of [[editor, 2, 10_000], [admin, 5, 50_000]] as const) {
      await use({ usd: cost, workspaceId: shop, sessionId: 's-1', userId: who.userId, payer: who.userId })
      await over({ workspaceId: shop, sessionId: 's-1', title: 'Together', userId: who.userId, ms })
    }
    expect((await placesOf(editor)).items.map(line)).toEqual([['chat', 'chat', 'Together', 2, 10]])
    expect((await placesOf(admin)).items.map(line)).toEqual([['chat', 'chat', 'Together', 5, 50]])
    expect((await get(OwnUseOfChat, admin, `/mine/chat?workspaceId=${shop}&sessionId=s-1`)).usedUsd).toBe(5)
    // what only the other one used is known, and nothing of it is theirs
    await use({ usd: 3, workspaceId: shop, sessionId: 's-2', payer: editor.userId })
    expect(await get(OwnUseOfChat, admin, `/mine/chat?workspaceId=${shop}&sessionId=s-2`)).toEqual({ usedUsd: 0, seconds: 0, todayUsd: 0, monthUsd: 0, works: [], isKnown: true })
  })

  test('the coordinator of a workstream, whose chat nobody sees, is named after it and found by its name', async () => {
    const { editor } = ctx.members.A
    const shop = await workspace({ name: 'Shop' })
    await use({ usd: 0.5, workspaceId: shop, sessionId: 's-hidden', work: 'thread', payer: editor.userId })
    await over({ workspaceId: shop, sessionId: 's-hidden', projectSlug: 'till-returns', ms: 2000 })
    await use({ usd: 2, workspaceId: shop, sessionId: 's-2', work: 'thread', payer: editor.userId })
    await over({ workspaceId: shop, sessionId: 's-2', threadId: 't-2', projectSlug: 'till-returns', title: 'Round the total', ms: 4000 })
    await use({ usd: 1, workspaceId: shop, sessionId: 's-3', work: 'chat', payer: editor.userId })
    await over({ workspaceId: shop, sessionId: 's-3', projectSlug: 'till-returns', ms: 1000 })
    const names = (list: OwnUsePlace[]) => list.map((p) => [p.kind, p.title, p.coordinatorOf, p.usedUsd])
    expect(names((await placesOf(editor)).items)).toEqual([['thread', 'Round the total', null, 2], ['chat', null, null, 1], ['thread', null, 'till-returns', 0.5]])
    expect(names((await placesOf(editor, '?q=TILL-ret')).items)).toEqual([['thread', null, 'till-returns', 0.5]])
    // all of the workstream together
    expect(await get(OwnUseOfChat, editor, `/mine/chat?workspaceId=${shop}&runnerProjectId=till-returns`)).toMatchObject({ usedUsd: 3.5, seconds: 7, isKnown: true })
    // a workspace of an older image says what the chat of a thread is called and not that it is one: it keeps its name
    await use({ usd: 0.25, workspaceId: shop, sessionId: 's-4', work: 'thread', payer: editor.userId })
    await over({ workspaceId: shop, sessionId: 's-4', projectSlug: 'till-returns', title: 'Of an older image', ms: 1000 })
    expect(names((await placesOf(editor)).items).at(-1)).toEqual(['thread', 'Of an older image', null, 0.25])
  })

  test('the machine of a thread belongs to its workspace, and what an automation does to the person it runs as', async () => {
    const { admin, editor } = ctx.members.A
    const shop = await workspace({ name: 'Shop', also: [admin] })
    const machine = await workspace({ name: 'machine', threadOf: shop, kind: 'thread' })
    await use({ usd: 3, workspaceId: machine, sessionId: 's-7', work: 'thread', payer: editor.userId })
    await over({ type: 'thread.turn_finished', workspaceId: machine, sessionId: 's-7', threadId: 't-7', title: 'On its own machine' })
    await over({ workspaceId: machine, sessionId: 's-7', title: 'On its own machine', ms: 5000 })
    expect((await placesOf(editor)).items).toMatchObject([{ kind: 'thread', title: 'On its own machine', workspace: { id: shop, name: 'Shop' }, usedUsd: 3, seconds: 5, opens: { threadId: 't-7' } }])
    expect((await useOf(editor)).workspaces).toMatchObject([{ id: shop, usedUsd: 3, seconds: 5 }])
    expect((await get(OwnUseOfChat, editor, `/mine/chat?workspaceId=${shop}&threadId=t-7`)).usedUsd).toBe(3)
    // nobody started the turn of a schedule: it is the person's whose use it was
    await use({ usd: 1, workspaceId: shop, sessionId: 's-8', work: 'automation', payer: admin.userId, userId: null })
    await over({ workspaceId: shop, sessionId: 's-8', userId: null, ms: 7000 })
    expect((await placesOf(admin)).items).toMatchObject([{ kind: 'chat', work: 'automation', title: null, usedUsd: 1, seconds: 7 }])
    // and of whoever used this chat last, when that changed
    w.clock.now = NOON + 60_000
    await use({ usd: 2, workspaceId: shop, sessionId: 's-8', work: 'automation', payer: editor.userId, userId: null })
    await over({ workspaceId: shop, sessionId: 's-8', userId: null, ms: 9000 })
    expect((await placesOf(admin)).items).toMatchObject([{ kind: 'chat', usedUsd: 1, seconds: 7 }])
    expect((await placesOf(editor)).items.map((p) => [p.work, p.usedUsd, p.seconds])).toEqual([['thread', 3, 5], ['automation', 2, 9]])
  })

  test('the same report twice counts once; a name changes with the chat, and a late report brings no old name back', async () => {
    const { editor } = ctx.members.A
    const shop = await workspace()
    const id = crypto.randomUUID()
    for (let i = 0; i < 2; i++) await over({ id, workspaceId: shop, sessionId: 's-1', title: 'First name', ms: 8000 })
    await Promise.all([1, 2, 3].map(() => over({ id, workspaceId: shop, sessionId: 's-1', title: 'First name', ms: 8000 })))
    expect((await placesOf(editor)).items.map(line)).toEqual([['chat', 'chat', 'First name', 0, 8]])
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Second name', ms: 1000, at: NOON + 60_000 })
    await over({ workspaceId: shop, sessionId: 's-1', title: 'First name', ms: 1000, at: NOON - 60_000 })
    expect((await placesOf(editor)).items.map(line)).toEqual([['chat', 'chat', 'Second name', 0, 10]])
  })

  test('names as people write them, a search in the names of chats and workspaces, and pages of a long list', async () => {
    const { editor } = ctx.members.A
    const names = ['<b>Größe</b> 😀 שלום', 'n'.repeat(200), '50% off_everything', 'plain']
    const shop = await workspace({ name: 'Kasse Nord' })
    for (const [i, title] of names.entries()) {
      await use({ usd: i + 1, workspaceId: shop, sessionId: `s-${i}` })
      await over({ workspaceId: shop, sessionId: `s-${i}`, title, ms: 1 })
    }
    expect((await placesOf(editor)).items.map((p) => p.title)).toEqual(names.toReversed())
    const found = async (q: string) => (await placesOf(editor, `?q=${encodeURIComponent(q)}`)).items.map((p) => p.title)
    // capitals have no ß of their own, and not every keyboard has an ö
    for (const typed of ['größe', 'GRÖSSE', 'grosse']) expect(await found(typed)).toEqual([names[0]!])
    expect(await found('50%')).toEqual([names[2]!])
    expect(await found('f_e')).toEqual([names[2]!])
    // no sign stands for others
    expect(await found('%')).toEqual([names[2]!])
    expect(await found('l_i')).toEqual([])
    expect((await found('kasse')).length).toBe(4)

    await w.t.admin`insert into spend_entries (org_id, key, at, user_id, workspace_id, session_id, work, model, connection_kind, microusd, work_ms)
      select ${A()}, 'many:' || n, ${new Date(NOON)}, ${editor.userId}, ${shop}, 'many-' || n, 'chat', 'claude-sonnet-5-5', 'byok', (n % 40) * 1000, 1000 from generate_series(1, 1000) n`
    const keys: string[] = []
    let cursor: string | null = ''
    while (cursor !== null) {
      const started = performance.now()
      const page: OwnUsePlaces = await placesOf(editor, cursor ? `?cursor=${cursor}` : '')
      expect(performance.now() - started).toBeLessThan(1000)
      expect(page.items.length).toBeLessThanOrEqual(OWN_USE_LIMITS.page)
      keys.push(...page.items.map((p) => p.key))
      cursor = page.nextCursor
    }
    expect([keys.length, new Set(keys).size]).toEqual([1004, 1004])
  })

  test('many models and workspaces: the first by themselves, the others in one line, and the sum stays', async () => {
    const { editor } = ctx.members.A
    await w.t.admin`insert into spend_entries (org_id, key, at, user_id, workspace_id, work, model, connection_kind, microusd)
      select ${A()}, 'models:' || n, ${new Date(NOON)}, ${editor.userId}, null, 'chat', 'model-' || n, 'byok', n * 1000 from generate_series(1, 80) n`
    const { models, usedUsd } = await useOf(editor)
    expect([models.length, models.at(-1)]).toEqual([OWN_USE_LIMITS.named + 1, { model: null, isRest: true, hasPrice: true, usedUsd: 0.465, seconds: 0 }])
    expect(usedUsd).toBe(3.24)
  })
})

describe('who reads it', () => {
  const calls = (orgId: string, workspaceId: string) => [path('/mine/use', orgId), path('/mine/places', orgId), path(`/mine/chat?workspaceId=${workspaceId}&sessionId=s-1`, orgId)]

  test('everybody their own and nobody else\'s, in no field and no sum; the sums of the others are for whoever may see the use', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const shop = await workspace({ name: 'Secret shop', also: [admin] })
    await use({ usd: 4, workspaceId: shop, sessionId: 's-1' })
    await over({ workspaceId: shop, sessionId: 's-1', title: 'A private question' })
    for (const who of [owner, admin, viewer]) {
      expect(await useOf(who)).toMatchObject({ usedUsd: 0, seconds: 0, workspaces: [] })
      expect((await placesOf(who)).items).toEqual([])
    }
    // the administrator works there too, and still reads only what they used themself
    expect((await get(OwnUseOfChat, admin, `/mine/chat?workspaceId=${shop}&sessionId=s-1`)).usedUsd).toBe(0)
    expect((await app.call(viewer, 'GET', path(`/mine/chat?workspaceId=${shop}&sessionId=s-1`))).status).toBe(404)
    for (const rest of ['/mine/use', '/mine/places']) for (const more of [`?userId=${editor.userId}`, `?user=${editor.userId}`]) expect((await app.call(admin, 'GET', path(rest + more))).status).toBe(400)
    for (const who of [owner, admin]) {
      const answer = await app.call(who, 'GET', path('/each'))
      expect(answer.body.items).toMatchObject([{ user: { id: editor.userId }, usedUsd: 4 }])
      expect(answer.text).not.toContain('private question')
      expect(answer.text).not.toContain('Secret shop')
    }
    for (const who of [editor, viewer]) expect((await app.call(who, 'GET', path('/each'))).status).toBe(403)
  })

  test('an organisation that shows nobody what single people do lists nobody; each still reads their own', async () => {
    const { admin, owner, editor } = ctx.members.A
    await use({ usd: 4, workspaceId: await workspace(), sessionId: 's-1' })
    expect(await each(admin)).toMatchObject({ shown: true, items: [{ usedUsd: 4 }] })
    await inOrg((tx) => setShowsPeople(tx, false))
    try {
      for (const who of [owner, admin]) for (const query of ['', '?q=e', '?period=day']) expect(await each(who, query)).toEqual({ items: [], nextCursor: null, shown: false })
      expect((await useOf(editor)).usedUsd).toBe(4)
    } finally {
      await inOrg((tx) => setShowsPeople(tx, true))
    }
    expect((await each(admin)).items).toHaveLength(1)
  })

  test('another organisation is not there; nobody is signed in; somebody who left; the switch is off', async () => {
    const shop = await workspace()
    for (const at of [...calls(A(), shop), path('/each')]) {
      expect([at, (await app.call(ctx.members.B.owner, 'GET', at)).status]).toEqual([at, 404])
      expect([at, (await app.call(null, 'GET', at)).status]).toEqual([at, 401])
    }
    // a workspace of the other organisation is not there either
    expect((await app.call(ctx.members.B.owner, 'GET', path(`/mine/chat?workspaceId=${shop}&sessionId=s-1`, ctx.orgB.id))).status).toBe(404)
    await turn(false)
    try {
      for (const at of [...calls(A(), shop), path('/each')]) {
        const answer = await app.call(ctx.members.A.owner, 'GET', at)
        expect([at, answer.status, answer.body.error.code]).toEqual([at, 403, 'feature_disabled'])
      }
      await over({ workspaceId: shop, sessionId: 's-1', title: 'Nobody counts' })
      expect(await w.t.admin`select 1 from spend_places union all select 1 from spend_entries`).toHaveLength(0)
    } finally {
      await turn(true)
    }
  })

  test("a person's own token reads their numbers, one without the scope is refused by its name, and a token of the organisation has none", async () => {
    const { admin, editor } = ctx.members.A
    await use({ usd: 4 })
    const token = await mintToken(w, A(), editor, ['usage:read'])
    expect((await callWith(app, token, 'GET', path('/mine/use'))).body.usedUsd).toBe(4)
    expect((await callWith(app, token, 'GET', path('/mine/places'))).body.items).toHaveLength(1)
    const other = await mintToken(w, A(), editor, ['workspaces:read'])
    const refused = await callWith(app, other, 'GET', path('/mine/use'))
    expect([refused.status, refused.text.includes('usage:read')]).toEqual([403, true])
    const service = await mintToken(w, A(), admin, ['usage:read'], { service: 'admin' })
    for (const at of ['/mine', '/mine/use', '/mine/places']) {
      const answer = await callWith(app, service, 'GET', path(at))
      expect([at, answer.status, answer.body.error?.details?.reason]).toEqual([at, 403, 'person_needed'])
    }
    expect((await callWith(app, service, 'GET', path('/each'))).body.items).toHaveLength(1)
  })

  test('a request that says something wrong names the field', async () => {
    const { admin, editor } = ctx.members.A
    const shop = await workspace()
    for (const [at, field] of [
      ['/mine/use?period=year', 'period'],
      ['/mine/use?at=yesterday', 'at'],
      ['/mine/use?at=2026-02-30', 'at'],
      ['/mine/use?at=2026-10-15&period=day', 'at'],
      ['/mine/use?at=2025-01-01', 'at'],
      ['/mine/places?cursor=%00', 'cursor'],
      ['/mine/places?cursor=bm9uZQ', 'cursor'],
      [`/mine/places?q=${'x'.repeat(201)}`, 'q'],
      [`/mine/chat?workspaceId=${shop}`, 'sessionId'],
      [`/mine/chat?workspaceId=${shop}&sessionId=a&runnerProjectId=b`, 'sessionId'],
      ['/mine/chat?workspaceId=x&sessionId=a', 'workspaceId'],
    ] as const) {
      const answer = await app.call(editor, 'GET', path(at))
      expect([at, answer.status, answer.text.includes(field)]).toEqual([at, 400, true])
    }
    expect((await app.call(admin, 'GET', path('/each?at=2027-01-01'))).status).toBe(400)
  })

  test('500 people who used something: the largest first, page by page without a gap, each once, and found by name', async () => {
    const { admin, editor } = ctx.members.A
    await use({ usd: 100 })
    await w.t.admin.unsafe(`
      with people as (
        insert into users (id, primary_email, display_name) select gen_random_uuid(), 'many-' || n || '@acme.test', 'Many ' || lpad(n::text, 4, '0') from generate_series(1, 500) n returning id, display_name
      ), members as (insert into memberships (org_id, user_id, role) select '${A()}', id, 'viewer' from people)
      insert into spend_buckets (org_id, subject, at, work, slot, microusd)
      select '${A()}', 'user:' || id, '2026-10-14T09:45:00Z', 'chat', 0, (substr(display_name, 6)::int % 40 + 1) * 10000 from people`)
    try {
      const seen: UseOfEach['items'] = []
      let cursor: string | null = ''
      while (cursor !== null) {
        const started = performance.now()
        const page: UseOfEach = await each(admin, cursor ? `?cursor=${cursor}` : '')
        expect(performance.now() - started).toBeLessThan(1000)
        expect(page.items.length).toBeLessThanOrEqual(OWN_USE_LIMITS.page)
        seen.push(...page.items)
        cursor = page.nextCursor
      }
      expect([seen.length, new Set(seen.map((e) => e.user.id)).size, seen[0]!.user.id]).toEqual([501, 501, editor.userId])
      expect(seen.map((e) => e.usedUsd)).toEqual(seen.map((e) => e.usedUsd).toSorted((x, y) => y - x))
      expect((await each(admin, '?q=many%200077')).items).toEqual([{ user: { id: expect.any(String) as unknown as string, name: 'Many 0077' }, usedUsd: 0.38 }])
    } finally {
      await w.t.admin`delete from users where primary_email like 'many-%@acme.test'`
    }
  })

  test('their own export holds each chat by day with its name, thread, project, cost and time, and nothing of anybody else', async () => {
    const { admin, editor } = ctx.members.A
    const shop = await workspace({ also: [admin] })
    await use({ usd: 2, workspaceId: shop, sessionId: 's-1', work: 'thread', payer: editor.userId })
    await over({ workspaceId: shop, sessionId: 's-1', threadId: 't-1', projectSlug: 'till', title: 'Round the total', ms: 5000 })
    await use({ usd: 1, workspaceId: shop, sessionId: 's-2', payer: admin.userId })
    // a chat that is known by its name only
    await over({ type: 'thread.turn_finished', workspaceId: shop, sessionId: 's-3', threadId: 't-3', title: 'Cost nothing' })
    const files: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    await ownUsePart({ userId: editor.userId, db: w.t.db, archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value) }, count: (name: string, n: number) => void (counts[name] = n) } as never)
    const at = { orgId: A(), day: '2026-10-14', workspaceId: shop }
    expect(files).toEqual({
      'what-i-used.json': [
        { ...at, work: 'thread', model: 'claude-sonnet-5-5', sessionId: 's-1', threadId: 't-1', project: 'till', chat: 'Round the total', usedUsd: 2, seconds: 5 },
        { ...at, work: null, model: null, sessionId: 's-3', threadId: 't-3', project: null, chat: 'Cost nothing', usedUsd: 0, seconds: 0 },
      ],
      'asked-for-more.json': [],
    })
    expect(counts).toEqual({ spend_entries: 2, spend_requests: 0 })
  })

  test('the names go with the account, and after 400 days', async () => {
    const { editor } = ctx.members.A
    const shop = await workspace()
    await over({ workspaceId: shop, sessionId: 's-1', title: 'Kept' })
    w.clock.now = NOON + 399 * 86_400_000
    await runUsageRetention(w.t.db, new Date(w.clock.now))
    expect(await w.t.admin`select title from spend_places where user_id = ${editor.userId}`).toHaveLength(1)
    w.clock.now = NOON + 401 * 86_400_000
    await runUsageRetention(w.t.db, new Date(w.clock.now))
    expect(await w.t.admin`select title from spend_places where user_id = ${editor.userId}`).toHaveLength(0)
  })
})
