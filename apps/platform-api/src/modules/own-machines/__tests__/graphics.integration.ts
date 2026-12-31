/**
 * MCH-10 (#2335): the size with a graphics card. On machines of the organisation it is there with the first card that works, needs no plan, and each card has one
 * workspace; in our cloud it takes the switch `cloud.gpu_size`, a plan that names it and a provider with cards. The machines are the program's own code with made-up
 * runners (./machines-world.ts); how a card gets into a container: apps/own-machine/test/graphics.test.ts and ./program.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { MachineGraphicsCard, WorkspacePlaces } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { GPU_SIZE_FLAG } from '../../runners/index.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { machinesWorld, SELF, until, type Copy, type MachinesWorld, type TestProgram } from './machines-world.ts'

setDefaultTimeout(30_000)

const OURS = { name: 'NVIDIA L4', memoryMiB: 24_576 }
const BIG = { name: 'NVIDIA RTX PRO 6000', memoryMiB: 98_304 }
const SMALL = { name: 'NVIDIA T4', memoryMiB: 16_384 }
const ready = (card: typeof BIG): MachineGraphicsCard => ({ ...card, problem: null })

let m: MachinesWorld
let first: Copy
let cloud: FakeRunnerProvider
let there: FakeRunnerProvider
/** One card. */
let one: TestProgram
/** Two cards of two kinds, and one that does not work. */
let two: TestProgram
/** No card, and room for much. */
let plain: TestProgram
let repositoryId = ''
let n = 0

const A = () => m.ctx.orgA.id
const members = () => m.ctx.members.A
const at = (path: string, orgId = A()) => `/api/v1/orgs/${orgId}${path}`
const call = (who: Person, method: string, to: string, body?: unknown) => first.app.call(who, method, to, body)
const self = (graphicsCards: MachineGraphicsCard[]) => ({ facts: { ...SELF.facts, processors: 32, memoryMiB: 131_072, graphicsCards } })

beforeAll(async () => {
  cloud = new FakeRunnerProvider({ card: OURS })
  there = new FakeRunnerProvider()
  m = await machinesWorld('cards', { cloud, hasPlans: true, runners: { startTimeoutSeconds: 20, stopGraceSeconds: 1, orphanGraceSeconds: 300, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } })
  first = m.copies[0]!
  one = await m.program({ name: 'one', runners: there, self: self([ready(SMALL)]) })
  two = await m.program({ name: 'two', runners: there, self: self([ready(BIG), ready(SMALL), { name: 'Card that broke', memoryMiB: 1_024, problem: 'A container with it does not start: no driver' }]) })
  plain = await m.program({ name: 'plain', runners: there, self: self([]) })
  await until(async () => (await m.list()).items.every((x) => x.state === 'works'))
  const [installation, now] = [Bun.randomUUIDv7(), new Date(m.w.clock.now)]
  repositoryId = Bun.randomUUIDv7()
  await m.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${A()}, 'github', '4711', 'cards', 'organization', 'selected', ${now}, ${now})`
  await m.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${A()}, ${installation}, 'github', '4712', 'cards/app', 'main', true, 'https://github.com/cards/app', 'https://github.com/cards/app.git', ${now})`
})
afterAll(async () => {
  await m?.close()
  cloud?.close()
  there?.close()
})

/** Every machine that has a connection was heard of at the clock's time. */
const heard = () =>
  until(async () => ((await m.w.t.admin`select 1 from own_machines where line_id is not null and removed_at is null and line_seen_at < ${new Date(m.w.clock.now - 1_000)}`) as unknown[]).length === 0)
/** Asked again an hour later, when so many an hour were asked for. */
async function patiently(ask: () => Promise<Answer>): Promise<Answer> {
  for (;;) {
    const res = await ask()
    if (res.status !== 429) return res
    m.w.clock.now += (res.body.error.details.retryAfterSeconds + 1) * 1_000
    await heard()
  }
}
const why = (res: Answer) => [res.status, res.body?.error?.details?.reason ?? res.body?.error?.details?.limitKey ?? res.body?.error?.code, ...(res.body?.error?.details?.problem ? [res.body.error.details.problem] : [])]
const create = (body: Record<string, unknown> = {}) => patiently(() => call(members().editor, 'POST', at('/workspaces'), { name: `g-${++n}`, repositoryIds: [repositoryId], resourceClass: 'gpu', ...body }))
async function made(body: Record<string, unknown> = {}): Promise<any> {
  const res = await create(body)
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.workspace
}
const row = async (id: string) => ((await m.w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>)[0]!
const machineOf = async (id: string) => (await row(id)).own_machine_id as string | null
/** Until the workspace settles; its runner says hello when it runs, as the real one does. */
async function settle(id: string): Promise<string> {
  const known = new Set<string>()
  for (let i = 0; i < 20; i++) {
    const result = await first.runners.reconciler!.reconcileOne(A(), id)
    if (result === 'settled' || result === 'gone') break
    for (const where of [there, cloud]) {
      const active = where.activeRunnerOf(id)
      if (active?.phase !== 'running' || known.has(active.providerRef)) continue
      known.add(active.providerRef)
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${where.bootstrapTokenOf(id)}` }
      const hello = { protocolVersion: 1, runnerVersion: '1.0.0' }
      const machineId = await machineOf(id)
      const on = [one, two, plain].find((x) => x.identity.machineId === machineId)
      if (on) await on.ask(id, 'POST', '/internal/v1/runner/register', { headers, body: hello })
      else await first.app.internalApp.app.request('/internal/v1/runner/register', { method: 'POST', headers, body: JSON.stringify(hello) })
    }
    m.w.clock.now += 1_000
  }
  return (await row(id)).state
}
const running = async (body?: Record<string, unknown>) => {
  const { id } = await made(body)
  expect(await settle(id)).toBe('running')
  return id as string
}
const act = (id: string, what: 'start' | 'stop') => patiently(() => call(members().editor, 'POST', at(`/workspaces/${id}/${what}`)))
const resize = (id: string, resourceClass: string) => patiently(() => call(members().editor, 'PATCH', at(`/workspaces/${id}`), { resourceClass }))
const patch = (p: TestProgram, body: Record<string, unknown>) => patiently(() => call(members().admin, 'PATCH', at(`/machines/${p.identity.machineId}`), body))
const placesFor = async (who: Person, query = 'size=gpu'): Promise<WorkspacePlaces> => {
  const res = await patiently(() => call(who, 'GET', at(`/workspace-places?${query}`)))
  if (res.status !== 200) throw new Error(`the places answered ${res.status} ${res.text}`)
  return res.body
}
const plan = (sizes: string[] | null) =>
  m.w.t.admin`insert into org_plans (org_id, plan_id, assigned_by, overrides) values (${A()}, 'default', 'test', ${sizes ? { 'runner.resource_classes': sizes } : {}}) on conflict (org_id) do update set overrides = excluded.overrides`

beforeEach(async () => {
  await m.flip(true)
  await m.flip(false, GPU_SIZE_FLAG)
  await plan(null)
  for (const { id, name } of (await m.w.t.admin`select id, name from workspaces where org_id = ${A()} and state <> 'deleted'`) as Array<{ id: string; name: string }>) {
    const res = await patiently(() => call(members().owner, 'DELETE', at(`/workspaces/${id}`), { confirmName: name }))
    if (![202, 409].includes(res.status)) throw new Error(`delete answered ${res.status} ${res.text}`)
    await settle(id)
  }
  for (const p of (await m.list()).pools) await patiently(() => call(members().admin, 'DELETE', at(`/machine-pools/${p.id}`), { accepted: true }))
  // the switch may have closed their connections in the test before
  await until(async () => (await m.list()).items.every((x) => x.state === 'works'), 10_000, 'the machines are connected', 250)
})

describe('on machines of the organisation', () => {
  test('whoever makes a workspace learns the kinds of cards, not how many there are, on which machine, or why one does not work', async () => {
    const seen = await placesFor(members().viewer).catch((err: Error) => err.message)
    // a viewer makes no workspace
    expect(seen).toContain('403')
    const { items } = await placesFor(members().editor)
    expect(items).toEqual([
      { kind: 'cloud', problem: 'no_card', isUsual: false, cards: [] },
      { kind: 'own_machines', problem: null, isUsual: true, cards: [BIG, SMALL] },
    ])
    expect((await placesFor(members().editor, 'size=small')).items.map((p) => [p.kind, p.problem, p.isUsual, p.cards.length])).toEqual([['cloud', null, true, 0], ['own_machines', null, false, 2]])
    // an administrator reads on the machine's own page what is in the way of the third one
    expect((await m.shown(two.identity.machineId)).facts!.graphicsCards.map((c) => c.problem)).toEqual([null, null, 'A container with it does not start: no driver'])
  })

  test('without a place chosen it goes to a machine with a card, and its runner knows of it; each card has one workspace, for as long as that runs', async () => {
    const ids = [await running(), await running(), await running()]
    expect((await Promise.all(ids.map(machineOf))).sort()).toEqual([one, two, two].map((p) => p.identity.machineId).sort())
    expect(there.activeRunnerOf(ids[0]!)!.spec).toMatchObject({ resourceClass: 'gpu', env: { NEXGILE_GRAPHICS_CARD: '1' } })
    // the machine without a card has room for many, and none of this size
    expect((await placesFor(members().editor)).items[1]).toMatchObject({ problem: 'full', cards: [BIG, SMALL] })
    expect(why(await create())).toEqual([409, 'no_machine', 'full'])
    const other = await running({ resourceClass: 'small', runsOn: 'own_machines' })
    expect(there.activeRunnerOf(other)!.spec.env.NEXGILE_GRAPHICS_CARD).toBeUndefined()

    // one stops: its card is free for the next, and gone when it wants to start again
    const [stopped] = ids
    expect((await act(stopped!, 'stop')).status).toBeOneOf([200, 202])
    expect(await settle(stopped!)).toBe('stopped')
    const next = await running()
    expect(await machineOf(next)).toBe(await machineOf(stopped!))
    expect(why(await act(stopped!, 'start'))).toEqual([409, 'machine_full'])
    // smaller, it needs none
    expect((await resize(stopped!, 'small')).status).toBe(200)
    expect((await act(stopped!, 'start')).status).toBeOneOf([200, 202])
    expect(await settle(stopped!)).toBe('running')
    expect(there.activeRunnerOf(stopped!)!.spec.env.NEXGILE_GRAPHICS_CARD).toBeUndefined()
  })

  test('ten people at once for three cards: three get one', async () => {
    m.w.clock.now += 3_601_000
    await heard()
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => call([members().editor, members().admin, members().owner][i % 3]!, 'POST', at('/workspaces'), { name: `r-${++n}`, repositoryIds: [repositoryId], resourceClass: 'gpu' })))
    expect(answers.map((a) => a.status).sort()).toEqual([201, 201, 201, ...Array.from({ length: 7 }, () => 409)])
    expect(new Set(answers.filter((a) => a.status === 409).map((a) => why(a).join(' ')))).toEqual(new Set(['409 no_machine full']))
  })

  test('in a pool: one whose card is taken waits and starts by itself; a pool without a card refuses at once; without a choice it goes where a card is', async () => {
    const poolOf = async (machine: TestProgram) => {
      const res = await patiently(() => call(members().admin, 'POST', at('/machine-pools'), { name: `Pool ${++n}`, usedBy: 'asked' }))
      expect((await patiently(() => call(members().admin, 'PATCH', at(`/machines/${machine.identity.machineId}`), { poolId: res.body.pool.id, accepted: true }))).status).toBe(200)
      return res.body.pool.id as string
    }
    const [empty, cards] = [await poolOf(plain), await poolOf(one)]
    expect((await placesFor(members().editor)).items.map((p) => [p.kind, p.problem, p.isUsual, p.cards])).toEqual([['cloud', 'no_card', false, []], ['own_machines', null, true, [BIG, SMALL]], ['pool', 'no_card', false, []], ['pool', null, false, [SMALL]]])
    expect(why(await create({ poolId: empty }))).toEqual([409, 'no_machine', 'no_card'])
    const has = await running({ poolId: cards })
    const waits = await made({ poolId: cards })
    expect([waits.state, waits.runsOn.state]).toEqual(['stopped', 'waits'])
    await first.runners.line.advance(A())
    expect((await row(waits.id)).desired_state).toBe('stopped')
    // one behind it that needs no card does not wait for one
    await patch(one, { paused: true })
    const behind = await made({ poolId: cards, resourceClass: 'small' })
    const third = await made({ poolId: cards })
    expect(behind.runsOn.state).toBe('waits')
    await patch(one, { paused: false })
    await first.runners.line.advance(A())
    expect(await Promise.all([waits.id, behind.id, third.id].map(async (id) => (await row(id)).desired_state))).toEqual(['stopped', 'running', 'stopped'])
    await act(has, 'stop')
    await settle(has)
    await first.runners.line.advance(A())
    expect([await settle(waits.id), await machineOf(waits.id), (await row(third.id)).desired_state]).toEqual(['running', one.identity.machineId, 'stopped'])

    // all are in pools: the usual place is the first pool with a card, not the first one
    await poolOf(two)
    expect((await placesFor(members().editor)).items.find((p) => p.isUsual)!.pool!.id).toBe(cards)
    expect((await made()).runsOn).toMatchObject({ state: 'waits', pool: expect.any(String) })
  })

  test('another size for one that is there: only where its machine has a card, and its settings know which', async () => {
    const small = await running({ resourceClass: 'small', runsOn: 'own_machines' })
    expect(await machineOf(small)).toBe(plain.identity.machineId)
    const where = (id: string) => placesFor(members().editor, `size=gpu&workspaceId=${id}`)
    expect((await where(small)).items).toEqual([{ kind: 'own_machines', problem: 'no_card', isUsual: true, cards: [] }])
    expect(why(await resize(small, 'gpu'))).toEqual([409, 'no_machine', 'no_card'])
    // on a machine with a card
    await patch(plain, { paused: true })
    const other = await running({ resourceClass: 'small', runsOn: 'own_machines' })
    await patch(plain, { paused: false })
    const cards = (await machineOf(other)) === two.identity.machineId ? [BIG, SMALL] : [SMALL]
    expect((await where(other)).items).toEqual([{ kind: 'own_machines', problem: null, isUsual: true, cards }])
    expect((await resize(other, 'gpu')).body.workspace.resourceClass).toBe('gpu')
    await act(other, 'stop')
    await settle(other)
    expect((await act(other, 'start')).status).toBeOneOf([200, 202])
    expect(await settle(other)).toBe('running')
    expect(there.activeRunnerOf(other)!.spec.resourceClass).toBe('gpu')
    // nobody of another organisation learns of either
    expect((await call(m.ctx.members.B.owner, 'GET', at(`/workspace-places?size=gpu&workspaceId=${other}`))).status).toBe(404)
    expect((await call(m.ctx.members.B.owner, 'GET', at(`/workspace-places?size=gpu&workspaceId=${other}`, m.ctx.orgB.id))).status).toBeOneOf([403, 404])
  })

  test('a card that breaks: the workspace that had it does not start any more and says why, and the size is gone with the last one', async () => {
    const id = await running()
    const lies = await machineOf(id)
    const on = [one, two].find((p) => p.identity.machineId === lies)!
    const before = [one.self, two.self]
    try {
      for (const p of [one, two]) p.self = { ...p.self, facts: { ...p.self.facts, graphicsCards: p.self.facts.graphicsCards.map((c) => ({ ...c, problem: 'it broke' })) } }
      await until(async () => (await placesFor(members().editor)).items[1]!.problem === 'no_card', 5_000, 'the machines say so', 250)
      expect((await placesFor(members().editor)).items[1]).toEqual({ kind: 'own_machines', problem: 'no_card', isUsual: true, cards: [] })
      // what runs goes on
      expect((await row(id)).state).toBe('running')
      await act(id, 'stop')
      await settle(id)
      expect(why(await act(id, 'start'))).toEqual([409, 'machine_no_card'])
      expect(why(await create({ runsOn: 'own_machines' }))).toEqual([409, 'no_machine', 'no_card'])
      // a program from before this size says nothing about its cards
      on.self = { ...on.self, facts: { ...on.self.facts, graphicsCards: [SMALL] } }
      await until(async () => (await m.shown(on.identity.machineId)).facts!.graphicsCards[0]!.problem === undefined, 5_000, 'the older program', 250)
      expect(why(await create())).toEqual([409, 'no_machine', 'no_card'])
    } finally {
      ;[one.self, two.self] = before as [typeof one.self, typeof two.self]
    }
    await until(async () => (await placesFor(members().editor)).items[1]!.problem === null, 5_000, 'the cards are back', 250)
    expect((await act(id, 'start')).status).toBeOneOf([200, 202])
    expect(await settle(id)).toBe('running')
  })

  test('a card on a machine for trusted people is not told to others', async () => {
    for (const p of [one, two]) await patch(p, { trustedOnly: true })
    expect((await placesFor(members().editor)).items[1]!.cards).toEqual([])
    expect((await placesFor(members().admin)).items[1]!.cards).toEqual([BIG, SMALL])
    expect(why(await create())).toEqual([409, 'no_machine', 'no_card'])
    for (const p of [one, two]) await patch(p, { trustedOnly: false })
  })
})

describe('in our cloud', () => {
  const offered = async () => (await placesFor(members().editor)).items[0]!

  test('it takes the switch and the plan; one without the other offers nothing, and nothing gets around it', async () => {
    const inCloud = () => create({ runsOn: 'cloud' })
    expect([(await offered()).cards, why(await inCloud())]).toEqual([[], [409, 'no_machine', 'no_card']])
    await plan(['small', 'medium', 'large', 'gpu'])
    expect([(await offered()).cards, why(await inCloud())]).toEqual([[], [409, 'no_machine', 'no_card']])
    expect(why(await resize((await made({ resourceClass: 'small', runsOn: 'cloud' })).id, 'gpu'))).toEqual([409, 'no_machine', 'no_card'])
    await m.flip(true, GPU_SIZE_FLAG)
    for (const sizes of [null, ['small', 'medium', 'large'], ['small']]) {
      await plan(sizes)
      expect([(await offered()).cards, why(await inCloud())]).toEqual([[], [402, 'runner.resource_classes']])
      const small = (await made({ resourceClass: 'small', runsOn: 'cloud' })).id
      expect(why(await resize(small, 'gpu'))).toEqual([402, 'runner.resource_classes'])
    }
    expect(cloud.calls.create).toBe(0)
  })

  test('with both it is there, also for an organisation without machines of its own; it ends with either, and what runs goes on', async () => {
    await plan(['small', 'gpu'])
    await m.flip(true, GPU_SIZE_FLAG)
    expect(await offered()).toEqual({ kind: 'cloud', problem: null, isUsual: true, cards: [OURS] })
    await m.flip(false)
    expect((await placesFor(members().editor)).items).toEqual([{ kind: 'cloud', problem: null, isUsual: true, cards: [OURS] }])
    const id = await running()
    expect([await machineOf(id), cloud.activeRunnerOf(id)!.spec.resourceClass, cloud.activeRunnerOf(id)!.spec.env.NEXGILE_GRAPHICS_CARD]).toEqual([null, 'gpu', '1'])
    expect((await placesFor(members().editor, `size=gpu&workspaceId=${id}`)).items).toEqual([{ kind: 'cloud', problem: null, isUsual: true, cards: [OURS] }])

    await m.flip(false, GPU_SIZE_FLAG)
    // neither switch is on: the question itself is not there
    expect(why(await call(members().editor, 'GET', at('/workspace-places?size=gpu')))).toEqual([403, 'feature_disabled'])
    expect((await row(id)).state).toBe('running')
    await act(id, 'stop')
    await settle(id)
    expect(why(await act(id, 'start'))).toEqual([409, 'no_machine', 'no_card'])
    await m.flip(true, GPU_SIZE_FLAG)
    await plan(['small'])
    expect(why(await act(id, 'start'))).toEqual([402, 'runner.resource_classes'])
    expect((await resize(id, 'small')).status).toBe(200)
    expect((await act(id, 'start')).status).toBeOneOf([200, 202])
    expect(await settle(id)).toBe('running')
  })

  test('the plan is not asked for a card of the organisation itself', async () => {
    await plan(['small'])
    expect(await machineOf(await running())).not.toBeNull()
    // but for the sizes that it always named
    expect(why(await create({ resourceClass: 'large', runsOn: 'own_machines' }))).toEqual([402, 'runner.resource_classes'])
  })

  test('what works alone has no such size: an environment and the machine of a thread', async () => {
    const res = await call(members().admin, 'POST', at('/environments'), { name: 'x', resourceClass: 'gpu', timeZone: 'UTC' })
    expect(res.status).toBeOneOf([400, 403])
  })
})
