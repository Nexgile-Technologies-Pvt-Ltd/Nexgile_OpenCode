/**
 * MCH-10 (#2335): pools of the organisation's machines: who may change them, where a workspace goes, what waits, and that no way to start a workspace gets around the
 * rule "only on these machines". The machines are the program's own code with made-up runners (./machines-world.ts). What the rules say: ./rules.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MACHINE_LIMITS, type MachinePool } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { createBuildMachine } from '../../runners/build-machine.ts'
import { createWorkspace } from '../../runners/create.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { getWorkspace } from '../../runners/store.ts'
import { emptyDue } from '../watch.ts'
import { PoolAdmin, troubleOf } from '../pool-admin.ts'
import { insertPool, placedWorkspaces, removePool, rulesOf } from '../pools.ts'
import { machinesWorld, SELF, until, type Copy, type MachinesWorld, type TestProgram } from './machines-world.ts'

setDefaultTimeout(30_000)

let m: MachinesWorld
let first: Copy
let cloud: FakeRunnerProvider
let there: FakeRunnerProvider
/** Each has room for one small workspace. */
let one: TestProgram
let two: TestProgram
/** In no pool, with room for many. */
let loose: TestProgram
/** A repository that no rule names. */
let plain = ''
let n = 0

const A = () => m.ctx.orgA.id
const members = () => m.ctx.members.A
const at = (path: string, orgId = A()) => `/api/v1/orgs/${orgId}${path}`
const call = (who: Person, method: string, to: string, body?: unknown, headers?: Record<string, string>) => first.app.call(who, method, to, body, headers)
const ONE_SMALL = { facts: { ...SELF.facts, processors: 4, memoryMiB: 4_096 } }

beforeAll(async () => {
  cloud = new FakeRunnerProvider()
  there = new FakeRunnerProvider()
  m = await machinesWorld('pools', { cloud, runners: { startTimeoutSeconds: 20, stopGraceSeconds: 1, orphanGraceSeconds: 300, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } })
  first = m.copies[0]!
  one = await m.program({ name: 'one', runners: there, self: ONE_SMALL })
  two = await m.program({ name: 'two', runners: there, self: ONE_SMALL })
  loose = await m.program({ name: 'loose', runners: there })
  await until(async () => (await m.list()).items.every((x) => x.state === 'works'))
  plain = await repository()
})
afterAll(async () => {
  await m?.close()
  cloud?.close()
  there?.close()
})

const row = async (id: string) => ((await m.w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>)[0]!
const audited = async (action: string, targetId: string) => ((await m.w.t.admin`select details from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((e) => e.details)

/** A repository of the organisation; its id. `like`: the same one, connected a second time in another way. */
async function repository(like?: { cloneUrl: string }): Promise<string> {
  const [id, installation, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(m.w.clock.now)]
  const name = `pools-${Bun.randomUUIDv7().slice(-10)}`
  const provider = like ? 'generic' : 'github'
  await m.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${A()}, ${provider}, ${String(Math.floor(Math.random() * 1e12))}, ${name}, 'organization', 'selected', ${now}, ${now})`
  await m.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A()}, ${installation}, ${provider}, ${String(Math.floor(Math.random() * 1e12))}, ${`${name}/app`}, 'main', true, ${`https://github.com/${name}/app`}, ${like?.cloneUrl ?? `https://github.com/${name}/app.git`}, ${now})`
  return id
}
const cloneUrl = async (id: string) => ((await m.w.t.admin`select clone_url from repositories where id = ${id}`) as Array<{ clone_url: string }>)[0]!.clone_url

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
/** Without a repository named: with one that no rule knows. */
const create = async (who: Person, body: Record<string, unknown> = {}) => patiently(() => call(who, 'POST', at('/workspaces'), { name: `p-${++n}`, repositoryIds: body.personal ? [] : [plain], ...body }))
async function made(who: Person, body: Record<string, unknown> = {}): Promise<{ id: string; runsOn: any; line: any; state: string }> {
  const res = await create(who, body)
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.workspace
}
/** Until the workspace settles; its runner says hello when it runs, as the real one does. A second goes by between two rounds. */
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
      const machineId = (await row(id)).own_machine_id
      const by = [one, two, loose].find((x) => x.identity.machineId === machineId)
      if (by) await by.ask(id, 'POST', '/internal/v1/runner/register', { headers, body: hello })
      else await first.app.internalApp.app.request('/internal/v1/runner/register', { method: 'POST', headers, body: JSON.stringify(hello) })
    }
    m.w.clock.now += 1_000
  }
  return (await row(id)).state
}
const drop = async (id: string) => {
  const { name, state, kind } = await row(id)
  if (state === 'deleted') return
  if (kind !== 'interactive') await m.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${id}`
  else {
    const res = await call(members().owner, 'DELETE', at(`/workspaces/${id}`), { confirmName: name })
    if (res.status !== 202) throw new Error(`delete answered ${res.status} ${res.text}`)
  }
  await settle(id)
}
const moveOn = () => first.runners.line.advance(A())
const why = (res: Answer) => [res.status, res.body?.error?.details?.reason ?? res.body?.error?.code]

async function pool(rule: Record<string, unknown> = {}, machines: TestProgram[] = []): Promise<MachinePool> {
  const res = await patiently(() => call(members().admin, 'POST', at('/machine-pools'), { name: `Pool ${++n}`, usedBy: 'asked', ...rule }))
  if (res.status !== 201) throw new Error(`the pool answered ${res.status} ${res.text}`)
  for (const machine of machines) await into(machine, res.body.pool.id)
  return { ...res.body.pool, machines: machines.length }
}
const patch = (machine: TestProgram, body: Record<string, unknown>) => patiently(() => call(members().admin, 'PATCH', at(`/machines/${machine.identity.machineId}`), body))
async function into(machine: TestProgram, poolId: string | null): Promise<void> {
  const res = await patch(machine, { poolId, accepted: true })
  if (res.status !== 200) throw new Error(`the machine answered ${res.status} ${res.text}`)
}
/** What a failed test left is not in the way of the next one. */
async function nothingLeft(): Promise<void> {
  for (const p of (await m.list()).pools) await without(p)
}
/** Nothing of it is left for the next test. */
async function without(p: MachinePool): Promise<void> {
  const left = (await m.w.t.admin`select id from workspaces where org_id = ${A()} and state <> 'deleted' order by created_at`) as Array<{ id: string }>
  for (const { id } of left) await drop(id)
  const res = await patiently(() => call(members().admin, 'DELETE', at(`/machine-pools/${p.id}`), { accepted: true }))
  if (res.status !== 204) throw new Error(`the pool answered ${res.status} ${res.text}`)
}

describe('the pools', () => {
  test('made, changed and removed by an admin, each with a row in the audit log; its machines stay, in no pool', async () => {
    const { admin, editor } = members()
    const repositoryId = await repository()
    const p = await pool({ name: 'Rechenzentrum <b>3</b> 🏭', usedBy: 'listed', repositoryIds: [repositoryId], userIds: [editor.userId], onlyHere: true }, [one])
    expect(p).toMatchObject({ name: 'Rechenzentrum <b>3</b> 🏭', usedBy: 'listed', onlyHere: true, whenFull: 'wait', repositories: [{ id: repositoryId }], people: [{ userId: editor.userId }], waiting: 0, version: 1 })
    expect(await audited('machine_pool.created', p.id)).toEqual([{ used_by: 'listed', only_here: true, when_full: 'wait', repositories: 1, people: 1 }])
    const shown = await m.list()
    expect([shown.pools.map((x) => [x.id, x.machines]), shown.items.find((x) => x.name === 'one')!.poolId]).toEqual([[[p.id, 1]], p.id])
    expect((await audited('machine.updated', one.identity.machineId)).at(-1)).toEqual({ fields: ['pool'], pool_id: p.id })

    const next = { name: p.name, usedBy: 'all', whenFull: 'cloud', version: 1 }
    const changed = await call(admin, 'PUT', at(`/machine-pools/${p.id}`), next)
    expect([changed.status, changed.body.pool]).toMatchObject([200, { usedBy: 'all', onlyHere: false, whenFull: 'cloud', repositories: [], people: [], version: 2 }])
    expect(await audited('machine_pool.updated', p.id)).toEqual([{ fields: ['used_by', 'repositories', 'people', 'only_here', 'when_full'], used_by: 'all', only_here: false, when_full: 'cloud', repositories: 0, people: 0 }])
    // the second of two who changed it at once is told
    expect(why(await call(admin, 'PUT', at(`/machine-pools/${p.id}`), { ...next, name: 'Mine' }))).toEqual([409, 'changed_meanwhile'])
    // the same again changes nothing and writes nothing
    expect((await call(admin, 'PUT', at(`/machine-pools/${p.id}`), { ...next, version: 2 })).body.pool.version).toBe(2)
    expect(await audited('machine_pool.updated', p.id)).toHaveLength(1)

    expect((await call(admin, 'DELETE', at(`/machine-pools/${p.id}`), {})).status).toBe(204)
    expect((await call(admin, 'DELETE', at(`/machine-pools/${p.id}`), {})).status).toBe(404)
    expect(await audited('machine_pool.removed', p.id)).toEqual([{ machines: 1, waiting: 0 }])
    expect([(await m.list()).pools, (await m.shown(one.identity.machineId)).poolId]).toEqual([[], null])
    // its name is free again
    await without(await pool({ name: p.name }))
  })

  test('who may: owners and admins, also with a token that has the right; nobody else, and nobody of another organisation', async () => {
    const p = await pool()
    const { owner, editor, viewer } = members()
    const other = m.ctx.members.B.owner
    const machine = at(`/machines/${one.identity.machineId}`)
    const asks: Array<[string, string, unknown]> = [
      ['POST', at('/machine-pools'), { name: 'Theirs', usedBy: 'asked' }],
      ['PUT', at(`/machine-pools/${p.id}`), { name: 'Theirs', usedBy: 'asked', version: 1 }],
      ['PATCH', machine, { poolId: p.id }],
      ['POST', `${machine}/empty`, undefined],
      ['DELETE', at(`/machine-pools/${p.id}`), {}],
    ]
    for (const [method, to, body] of asks) {
      expect([method, to, (await call(editor, method, to, body)).status, (await call(viewer, method, to, body)).status, (await call(other, method, to, body)).status]).toEqual([method, to, 403, 403, 404])
      // the pool of A in an organisation of B's own
      if (to !== asks[0]![1]) expect((await call(other, method, to.replace(A(), m.ctx.orgB.id), body)).status).toBe(404)
      const nobody = await first.app.publicApp.app.request(to, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
      expect(nobody.status).toBe(401)
    }
    const names = (await m.list()).pools.map((x) => x.name)
    expect(names).toEqual([p.name])
    const token = async (scopes: string[]) => (await call(owner, 'POST', '/api/v1/me/api-tokens', { name: `t-${++n}`, scopes, expiresInDays: 30 })).body?.token as string | undefined
    const [good, bad] = [await token(['machines:write']), await token(['machines:read'])]
    if (good && bad) {
      const ask = (t: string, name: string) => first.app.publicApp.app.request(asks[0]![1], { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify({ name, usedBy: 'asked' }) })
      const refused = await ask(bad, 'By token')
      expect([refused.status, JSON.stringify(await refused.json()).includes('machines:write')]).toEqual([403, true])
      const res = await ask(good, 'By token')
      expect(res.status).toBe(201)
      await without(((await res.json()) as { pool: MachinePool }).pool)
    }
    await without(p)
  })

  test('a wrong body names its field, and what is not of the organisation is not found', async () => {
    const { admin } = members()
    const p = await pool({ name: 'Taken' })
    const field = async (body: unknown) => {
      const res = await patiently(() => call(admin, 'POST', at('/machine-pools'), body))
      return [res.status, (res.body?.error?.details as Array<{ path: string }> | undefined)?.map?.((d) => d.path.replace(/^body\./, '')) ?? res.body?.error?.details?.reason ?? res.body?.error?.code]
    }
    const [repositoryId, foreign] = [await repository(), Bun.randomUUIDv7()]
    expect(await field({})).toEqual([400, ['name', 'usedBy']])
    expect(await field({ name: ' ', usedBy: 'asked' })).toEqual([400, ['name']])
    expect(await field({ name: 'x'.repeat(101), usedBy: 'asked' })).toEqual([400, ['name']])
    expect(await field({ name: 'a\u202eb', usedBy: 'asked' })).toEqual([400, ['name']])
    expect(await field({ name: 'X', usedBy: 'some' })).toEqual([400, ['usedBy']])
    expect(await field({ name: 'X', usedBy: 'listed' })).toEqual([400, ['usedBy']])
    expect(await field({ name: 'X', usedBy: 'all', repositoryIds: [repositoryId] })).toEqual([400, ['usedBy']])
    expect(await field({ name: 'X', usedBy: 'asked', onlyHere: true })).toEqual([400, ['onlyHere']])
    expect(await field({ name: 'X', usedBy: 'all', onlyHere: true, whenFull: 'cloud' })).toEqual([400, ['whenFull']])
    expect(await field({ name: 'X', usedBy: 'listed', repositoryIds: [repositoryId, repositoryId.toUpperCase()] })).toEqual([400, ['repositoryIds']])
    expect((await field({ name: 'X', usedBy: 'asked', colour: 'red' }))[0]).toBe(400)
    expect(await field({ name: 'taken', usedBy: 'asked' })).toEqual([409, 'name_taken'])
    expect(await field({ name: 'X', usedBy: 'listed', repositoryIds: [foreign] })).toEqual([404, 'not_found'])
    expect(await field({ name: 'X', usedBy: 'listed', userIds: [m.ctx.members.B.owner.userId] })).toEqual([404, 'not_found'])
    expect((await patch(one, { poolId: foreign })).status).toBe(404)
    expect((await patch(one, { accepted: true })).status).toBe(400)
    expect((await m.list()).pools).toHaveLength(1)
    await without(p)
  })

  test('ten at once with the same name make one', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => call(members().admin, 'POST', at('/machine-pools'), { name: 'Once', usedBy: 'asked' })))
    expect(all.map((r) => r.status).sort()).toEqual([201, ...Array.from({ length: 9 }, () => 409)])
    await without(all.find((r) => r.status === 201)!.body.pool)
  })

  test('with the switch off nobody makes one, and a rule that keeps code out of our cloud holds on', async () => {
    const repositoryId = await repository()
    const p = await pool({ usedBy: 'listed', repositoryIds: [repositoryId], onlyHere: true }, [one])
    await m.flip(false)
    try {
      expect(why(await call(members().admin, 'POST', at('/machine-pools'), { name: 'Off', usedBy: 'asked' }))).toEqual([403, 'feature_disabled'])
      const before = cloud.calls.create
      for (const body of [{}, { runsOn: 'cloud' }]) expect((await create(members().editor, { repositoryIds: [repositoryId], ...body })).status).toBeOneOf([403, 409])
      const plain = await made(members().editor, { repositoryIds: [await repository()] })
      await settle(plain.id)
      expect(cloud.calls.create).toBe(before + 1)
    } finally {
      await m.flip(true)
    }
    await until(() => one.line.isConnected && two.line.isConnected && loose.line.isConnected, 15_000)
    await heard()
    await without(p)
  })
})

describe('where a new workspace goes', () => {
  beforeEach(nothingLeft)
  test('a pool that somebody asks for: only then, and everybody sees its name and nothing of its machines', async () => {
    const p = await pool({ name: 'Windows' }, [one])
    const { editor, admin } = members()
    const places = (await call(editor, 'GET', at('/workspace-places'))).body
    expect(places).toEqual({
      items: [
        { kind: 'cloud', problem: null, isUsual: true, cards: [] },
        { kind: 'own_machines', problem: null, isUsual: false, cards: [] },
        { kind: 'pool', problem: null, pool: { id: p.id, name: 'Windows', whenFull: 'wait' }, isUsual: false, cards: [] },
      ],
      rule: null,
      conflict: null,
    })
    const plain = await made(editor)
    expect([plain.runsOn, (await row(plain.id)).own_machine_pool_id]).toEqual([undefined, null])
    const asked = await made(editor, { poolId: p.id })
    expect(asked.runsOn).toEqual({ kind: 'own_machines', state: 'works', since: null, pool: 'Windows' })
    expect((await call(admin, 'GET', at(`/workspaces/${asked.id}`))).body.workspace.runsOn).toMatchObject({ pool: 'Windows', machine: { name: 'one' } })
    expect((await audited('workspace.created', asked.id))[0]).toMatchObject({ machine_id: one.identity.machineId, pool_id: p.id })
    expect(await settle(asked.id)).toBe('running')
    expect((await create(editor, { poolId: p.id, runsOn: 'cloud' })).status).toBe(400)
    expect((await create(editor, { poolId: p.id, personal: true })).status).toBe(400)
    expect((await create(editor, { poolId: Bun.randomUUIDv7() })).status).toBe(404)
    // the machines that are in no pool stay a choice of their own
    expect((await row((await made(editor, { runsOn: 'own_machines' })).id)).own_machine_id).toBe(loose.identity.machineId)
    await without(p)
  })

  test('a pool for a repository, a person or all is the usual place; our cloud stays a choice, as long as the rule allows it', async () => {
    const { editor, owner } = members()
    const mine = await repository()
    const p = await pool({ usedBy: 'listed', repositoryIds: [mine], userIds: [owner.userId] }, [one, two])
    const usual = async (who: Person, repositoryIds: string[]) => {
      const { items } = (await call(who, 'GET', at(`/workspace-places?repositoryIds=${repositoryIds.join(',')}`))).body as { items: Array<{ kind: string; isUsual: boolean }> }
      return items.map((i) => `${i.kind}${i.isUsual ? '*' : ''}`)
    }
    expect(await usual(editor, [])).toEqual(['cloud*', 'own_machines'])
    expect(await usual(editor, [mine])).toEqual(['cloud', 'own_machines', 'pool*'])
    expect(await usual(owner, [])).toEqual(['cloud', 'own_machines', 'pool*'])
    const id = (await made(editor, { repositoryIds: [mine] })).id
    expect((await row(id)).own_machine_pool_id).toBe(p.id)
    expect((await made(editor, { repositoryIds: [mine], runsOn: 'cloud' })).runsOn).toBeUndefined()
    expect(why(await create(editor, { poolId: p.id }))).toEqual([409, 'pool_not_offered'])
    await without(p)

    const all = await pool({ usedBy: 'all' }, [one])
    expect(await usual(editor, [])).toEqual(['cloud', 'own_machines', 'pool*'])
    expect((await row((await made(editor)).id)).own_machine_pool_id).toBe(all.id)
    await without(all)
  })

  test('two pools that each want it for themselves: no place, and it says which', async () => {
    const [x, y] = [await repository(), await repository()]
    const [p, q] = [await pool({ name: 'Bank', usedBy: 'listed', repositoryIds: [x], onlyHere: true }, [one]), await pool({ name: 'Archive', usedBy: 'listed', repositoryIds: [y], onlyHere: true }, [two])]
    const { editor } = members()
    expect((await call(editor, 'GET', at(`/workspace-places?repositoryIds=${x},${y}`))).body).toEqual({ items: [], rule: 'repository', conflict: ['Archive', 'Bank'] })
    const res = await create(editor, { repositoryIds: [x, y] })
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'pools_conflict', pools: ['Archive', 'Bank'] }])
    await without(p)
    await without(q)
  })

  test('what is larger than each machine of the pool is refused at once: nobody waits for what cannot come', async () => {
    const p = await pool({}, [one])
    const { editor } = members()
    const { items } = (await call(editor, 'GET', at('/workspace-places?size=large'))).body as { items: Array<{ kind: string; problem: string | null }> }
    expect(items.find((i) => i.kind === 'pool')!.problem).toBe('too_small')
    const res = await create(editor, { poolId: p.id, resourceClass: 'large' })
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'no_machine', problem: 'too_small', pool: p.name }])
    await without(p)
  })
})

describe('a pool without room', () => {
  beforeEach(nothingLeft)
  test('the next workspace waits, says so, and starts by itself on the machine that becomes free, with its disk there', async () => {
    const { editor, admin } = members()
    const p = await pool({ name: 'Two places' }, [one, two])
    const [a, b] = [await made(editor, { poolId: p.id }), await made(editor, { poolId: p.id })]
    expect(new Set([(await row(a.id)).own_machine_id, (await row(b.id)).own_machine_id]).size).toBe(2)
    for (const w of [a, b]) expect(await settle(w.id)).toBe('running')
    const [c, d] = [await made(editor, { poolId: p.id }), await made(editor, { poolId: p.id })]
    expect([c.state, c.runsOn, c.line]).toMatchObject(['stopped', { kind: 'own_machines', state: 'waits', pool: 'Two places' }, { place: 1, waiting: 1, aboutSeconds: null }])
    expect(d.line).toMatchObject({ place: 2, waiting: 2 })
    expect((await row(c.id)).own_machine_id).toBeNull()
    expect((await m.list()).pools[0]!.waiting).toBe(2)
    // nothing starts as long as nothing is free, however often somebody asks
    await moveOn()
    expect((await call(editor, 'POST', at(`/workspaces/${c.id}/start`))).status).toBeOneOf([200, 202])
    expect([await settle(c.id), (await row(c.id)).desired_state]).toEqual(['stopped', 'stopped'])
    // one of its machines is paused: what became free there takes nothing new
    expect((await patch(one, { paused: true })).status).toBe(200)
    const onOne = (await row(a.id)).own_machine_id === one.identity.machineId ? a.id : b.id
    const onTwo = onOne === a.id ? b.id : a.id
    await call(editor, 'POST', at(`/workspaces/${onOne}/stop`))
    await settle(onOne)
    await moveOn()
    expect((await row(c.id)).desired_state).toBe('stopped')
    // the other one is free: the first in line gets it
    await call(editor, 'POST', at(`/workspaces/${onTwo}/stop`))
    await settle(onTwo)
    await moveOn()
    expect(await row(c.id)).toMatchObject({ desired_state: 'running', own_machine_id: two.identity.machineId })
    expect([await settle(c.id), (await row(d.id)).desired_state]).toEqual(['running', 'stopped'])
    // the pause ends
    expect((await patch(one, { paused: false })).status).toBe(200)
    await moveOn()
    expect(await row(d.id)).toMatchObject({ desired_state: 'running', own_machine_id: one.identity.machineId })
    // the one that stopped has its disk on a machine that is full now, and waits for that one
    const back = await call(editor, 'POST', at(`/workspaces/${onTwo}/start`))
    expect([back.status, back.body.workspace?.line?.place]).toEqual([200, 1])
    await drop(c.id)
    await moveOn()
    expect([await settle(onTwo), (await row(onTwo)).own_machine_id]).toEqual(['running', two.identity.machineId])
    expect((await call(admin, 'GET', at(`/workspaces/${onTwo}`))).body.workspace.line).toBeUndefined()
    await without(p)
  })

  test('a disk with too little room: what wants a workspace waits for it, says so, and starts by itself when there is room', async () => {
    const { editor } = members()
    let free = 14
    const narrow = await m.program({ name: 'narrow', runners: there, report: () => ({ load: { processors: 1, memory: 1, disk: 80, diskFreeGiB: free } }) })
    const p = await pool({ name: 'Narrow' }, [narrow])
    const place = async (size: string) => (await call(editor, 'GET', at(`/workspace-places?size=${size}`))).body.items.find((i: { pool?: { id: string } }) => i.pool?.id === p.id)
    expect([(await place('small')).problem, (await place('medium')).problem]).toEqual([null, 'disk'])
    const waits = await made(editor, { poolId: p.id, resourceClass: 'medium' })
    expect([waits.state, waits.runsOn.state, waits.line.place]).toEqual(['stopped', 'waits', 1])
    await moveOn()
    expect((await row(waits.id)).desired_state).toBe('stopped')
    free = 25
    await until(async () => (await place('medium')).problem === null, 15_000, 'the room on the disk')
    await moveOn()
    expect(await row(waits.id)).toMatchObject({ desired_state: 'running', own_machine_id: narrow.identity.machineId })
    await without(p)
    expect((await patiently(() => call(members().admin, 'DELETE', at(`/machines/${narrow.identity.machineId}`), { confirmName: 'narrow' }))).status).toBe(204)
    await narrow.stop()
  })

  test('two copies of the service, and many at once: as many start as there are places, each once', async () => {
    const p = await pool({}, [one, two])
    const other = await m.copy()
    // a new hour, so that nobody made too many in this one
    m.w.clock.now += 2 * 3_600_000
    await heard()
    try {
      const ask = (copy: Copy, i: number) => copy.app.call(members()[i % 2 ? 'editor' : 'owner'], 'POST', at('/workspaces'), { name: `many-${++n}`, repositoryIds: [plain], poolId: p.id })
      const all = await Promise.all(Array.from({ length: 8 }, (_, i) => ask(i % 2 ? first : other, i)))
      expect(all.map((r) => r.status)).toEqual(Array.from({ length: 8 }, () => 201))
      await Promise.all([first.runners.line.advance(A()), other.runners.line.advance(A())])
      const rows = (await m.w.t.admin`select own_machine_id, desired_state from workspaces where own_machine_pool_id = ${p.id}`) as Array<{ own_machine_id: string | null; desired_state: string }>
      expect(rows.filter((r) => r.desired_state === 'running').map((r) => r.own_machine_id).sort()).toEqual([one.identity.machineId, two.identity.machineId].sort())
      expect(rows.filter((r) => r.own_machine_id === null)).toHaveLength(6)
    } finally {
      other.stop()
    }
    await without(p)
  })

  test('our cloud, when the pool says so and nothing forbids it', async () => {
    const p = await pool({ whenFull: 'cloud' }, [one])
    const { editor } = members()
    await made(editor, { poolId: p.id })
    const next = await made(editor, { poolId: p.id })
    expect([next.runsOn, (await row(next.id)).own_machine_pool_id]).toEqual([undefined, null])
    expect(await settle(next.id)).toBe('running')
    await without(p)
  })

  test('all machines away for an hour: what may goes to our cloud, what must not waits, and starts when they are back', async () => {
    const { editor } = members()
    const [strict, free] = [await repository(), await repository()]
    const p = await pool({ usedBy: 'listed', repositoryIds: [strict], onlyHere: true }, [one])
    const q = await pool({ usedBy: 'listed', repositoryIds: [free], whenFull: 'cloud' }, [two])
    const before = cloud.calls.create
    let waits = ''
    m.network.cut()
    try {
      await until(() => [one, two, loose].every((x) => first.machines.hub.heldLine(x.identity.machineId) === null))
      m.w.clock.now += 45_000
      const kept = await made(editor, { repositoryIds: [strict] })
      waits = kept.id
      expect([kept.runsOn.state, kept.line?.place]).toEqual(['waits', 1])
      const gone = await made(editor, { repositoryIds: [free] })
      expect(gone.runsOn).toBeUndefined()
      expect(await settle(gone.id)).toBe('running')
      for (let i = 0; i < 12; i++) {
        m.w.clock.now += 5 * 60_000
        await first.runners.line.pass()
        await first.runners.reconciler!.pass()
      }
      expect(await row(waits)).toMatchObject({ state: 'stopped', desired_state: 'stopped', own_machine_id: null, volume_ref: null })
      expect([cloud.calls.create, cloud.runnersOf(waits)]).toEqual([before + 1, []])
    } finally {
      m.network.mend()
    }
    await until(() => [one, two, loose].every((x) => x.line.isConnected), 15_000)
    await heard()
    await first.runners.line.pass()
    expect([await settle(waits), (await row(waits)).own_machine_id]).toEqual(['running', one.identity.machineId])
    expect(cloud.runnersOf(waits)).toEqual([])
    await without(p)
    await without(q)
  })

  test('a pool without a machine: what waits for it is told so, and starts with the first machine; a removed pool ends it with words', async () => {
    const { editor, admin } = members()
    const p = await pool({ name: 'Empty one' })
    const { items } = (await call(editor, 'GET', at('/workspace-places'))).body as { items: Array<{ kind: string; problem: string | null }> }
    expect(items.find((i) => i.kind === 'pool')!.problem).toBe('none')
    const [a, b] = [await made(editor, { poolId: p.id }), await made(editor, { poolId: p.id })]
    expect([a.runsOn.state, b.runsOn.state]).toEqual(['waits', 'waits'])
    await into(one, p.id)
    await moveOn()
    expect([await settle(a.id), (await row(b.id)).desired_state]).toEqual(['running', 'stopped'])

    const refused = await call(admin, 'DELETE', at(`/machine-pools/${p.id}`), {})
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'affects_workspaces', count: 1, workspaces: [{ id: b.id, name: (await row(b.id)).name, owner: { userId: editor.userId, displayName: expect.any(String) }, isRunning: false, what: 'ends' }] }])
    expect((await m.list()).pools).toHaveLength(1)
    expect((await call(admin, 'DELETE', at(`/machine-pools/${p.id}`), { accepted: true })).status).toBe(204)
    expect((await call(editor, 'GET', at(`/workspaces/${b.id}`))).body.workspace.runsOn).toMatchObject({ state: 'no_pool', pool: 'Empty one' })
    expect(why(await call(editor, 'POST', at(`/workspaces/${b.id}/start`)))).toEqual([409, 'pool_removed'])
    await moveOn()
    expect((await row(b.id)).desired_state).toBe('stopped')
    for (const w of [a, b]) await drop(w.id)
    expect((await row(b.id)).state).toBe('deleted')
  })
})

describe('a change that concerns workspaces', () => {
  beforeEach(nothingLeft)
  test('is refused with their names until somebody accepts it; what runs goes on, and does not start there again', async () => {
    const { editor, admin } = members()
    const repositoryId = await repository()
    const inCloud = await made(editor, { repositoryIds: [repositoryId] })
    const onLoose = await made(editor, { repositoryIds: [repositoryId], runsOn: 'own_machines' })
    for (const w of [inCloud, onLoose]) expect(await settle(w.id)).toBe('running')
    const body = { name: 'Strict', usedBy: 'listed', repositoryIds: [repositoryId], onlyHere: true }
    const refused = await call(admin, 'POST', at('/machine-pools'), body)
    expect([refused.status, refused.body.error.details.count, refused.body.error.details.workspaces.map((w: { id: string; what: string; isRunning: boolean }) => [w.id, w.what, w.isRunning])]).toEqual([
      409, 2, [[inCloud.id, 'cannot_start', true], [onLoose.id, 'cannot_start', true]],
    ])
    expect((await m.list()).pools).toEqual([])
    const res = await call(admin, 'POST', at('/machine-pools'), { ...body, accepted: true })
    expect(res.status).toBe(201)
    const p = res.body.pool as MachinePool
    // the one in the pool's future machine is right as soon as that machine is in the pool
    await into(loose, p.id)
    expect((await row(inCloud.id)).state).toBe('running')
    await call(editor, 'POST', at(`/workspaces/${inCloud.id}/stop`))
    await settle(inCloud.id)
    const start = await call(editor, 'POST', at(`/workspaces/${inCloud.id}/start`))
    expect([start.status, start.body.error.details]).toEqual([409, { reason: 'only_on_machines', rule: 'repository', pools: ['Strict'] }])
    await call(editor, 'POST', at(`/workspaces/${onLoose.id}/stop`))
    await settle(onLoose.id)
    expect((await call(editor, 'POST', at(`/workspaces/${onLoose.id}/start`))).status).toBe(200)

    // the machine leaves the pool: said before
    const moved = await patch(loose, { poolId: null })
    expect([moved.status, moved.body.error.details.workspaces.map((w: { id: string }) => w.id)]).toEqual([409, [onLoose.id]])
    expect((await m.shown(loose.identity.machineId)).poolId).toBe(p.id)
    await without(p)
  })

  test('the last machine of a pool goes: who waits is named', async () => {
    const { editor } = members()
    const p = await pool({}, [one])
    await made(editor, { poolId: p.id })
    const waits = await made(editor, { poolId: p.id })
    const res = await patch(one, { poolId: null })
    expect([res.status, res.body.error.details.workspaces.map((w: { id: string; what: string }) => [w.id, w.what])]).toEqual([409, [[waits.id, 'waits_on']]])
    await without(p)
  })
})

describe('a machine is emptied', () => {
  beforeEach(nothingLeft)
  test('what runs there stops and keeps its disk, nothing starts until the pause ends, and what waits goes elsewhere in the pool', async () => {
    const { editor, admin } = members()
    const p = await pool({}, [one])
    const a = await made(editor, { poolId: p.id })
    const waits = await made(editor, { poolId: p.id })
    expect(await settle(a.id)).toBe('running')
    const res = await call(admin, 'POST', at(`/machines/${one.identity.machineId}/empty`))
    expect([res.status, res.body.stopped, res.body.machine.state, res.body.machine.emptiedAt !== null, res.body.machine.pausedAt !== null]).toEqual([200, 1, 'paused', true, true])
    expect(await audited('machine.emptied', one.identity.machineId)).toEqual([{ workspaces: 1 }])
    expect((await audited('workspace.stopped', a.id)).at(-1)).toMatchObject({ reason: 'machine_emptied' })
    expect([await settle(a.id), (await row(a.id)).volume_ref !== null]).toEqual(['stopped', true])
    const start = await call(editor, 'POST', at(`/workspaces/${a.id}/start`))
    expect([start.status, start.body.error.details]).toEqual([409, { reason: 'machine_emptied' }])
    await moveOn()
    expect((await row(waits.id)).desired_state).toBe('stopped')
    // twice is once
    expect((await call(admin, 'POST', at(`/machines/${one.identity.machineId}/empty`))).body.stopped).toBe(0)
    expect(await audited('machine.emptied', one.identity.machineId)).toHaveLength(1)
    expect((await call(admin, 'POST', at(`/machines/${Bun.randomUUIDv7()}/empty`))).status).toBe(404)
    await into(two, p.id)
    await moveOn()
    expect(await row(waits.id)).toMatchObject({ desired_state: 'running', own_machine_id: two.identity.machineId })
    const back = await patch(one, { paused: false })
    expect([back.body.machine.emptiedAt, back.body.machine.state]).toEqual([null, 'works'])
    expect((await call(editor, 'POST', at(`/workspaces/${a.id}/start`))).status).toBe(200)
    expect(await settle(a.id)).toBe('running')
    await without(p)
  })
})

/** MCH-11 (#2336): whoever works there is warned, can push, and then it ends. */
describe('a machine is emptied in some minutes', () => {
  const MINUTE = 60_000
  const empty = (inMinutes?: unknown) => call(members().admin, 'POST', at(`/machines/${one.identity.machineId}/empty`), inMinutes === undefined ? {} : { inMinutes })
  const due = () => emptyDue({ service: first.machines.service, logger: first.log.logger, now: () => m.w.clock.now }, m.w.t.db)
  const toldOf = async (workspaceId: string) =>
    [...(await m.w.t.admin`select user_id::text as "userId", payload->>'endsAt' as "endsAt" from notifications where type = 'workspace.machine_ending' and payload->>'workspaceId' = ${workspaceId} and archived_at is null order by created_at, user_id`)] as Array<{ userId: string; endsAt: string }>
  const runsOn = async (who: Person, id: string) => (await call(who, 'GET', at(`/workspaces/${id}`))).body.workspace.runsOn
  beforeEach(nothingLeft)

  test('who works there is told when, it goes on until then and takes nothing new, and then it stops once', async () => {
    const { editor, admin } = members()
    const p = await pool({}, [one])
    const before = (await audited('machine.emptied', one.identity.machineId)).length
    const a = await made(editor, { poolId: p.id })
    expect(await settle(a.id)).toBe('running')
    const endsAt = new Date(m.w.clock.now + 10 * MINUTE).toISOString()
    const res = await empty(10)
    expect([res.status, res.body.stopped, res.body.machine.state, res.body.machine.emptiedAt, res.body.machine.emptiesAt]).toEqual([200, 0, 'paused', null, endsAt])
    expect(await audited('machine.empty_planned', one.identity.machineId)).toEqual([{ workspaces: 1, minutes: 10 }])
    // its owner, and nobody who cannot push there
    expect(await toldOf(a.id)).toEqual([{ userId: editor.userId, endsAt }])
    expect(await runsOn(editor, a.id)).toMatchObject({ state: 'works', endsAt })
    const waits = await made(editor, { poolId: p.id })
    await moveOn()
    expect([(await row(a.id)).desired_state, (await row(waits.id)).desired_state]).toEqual(['running', 'stopped'])
    // not a moment too early
    m.w.clock.now = Date.parse(endsAt) - 1
    expect(await due()).toEqual({ machines: 0, stopped: 0 })
    m.w.clock.now = Date.parse(endsAt)
    await heard()
    // two copies at the same moment are one
    const both = await Promise.all([due(), due()])
    expect([both.reduce((n, d) => n + d.machines, 0), both.reduce((n, d) => n + d.stopped, 0)]).toEqual([1, 1])
    expect([await settle(a.id), (await row(a.id)).volume_ref !== null]).toEqual(['stopped', true])
    expect((await audited('machine.emptied', one.identity.machineId)).slice(before)).toEqual([{ workspaces: 1 }])
    const [by] = await m.w.t.admin`select actor_type, actor_id from audit_events where action = 'machine.emptied' and target_id = ${one.identity.machineId} order by occurred_at desc, id desc limit 1`
    expect(by).toEqual({ actor_type: 'system', actor_id: 'machines.empty_due' })
    const after = (await call(admin, 'GET', at(`/machines/${one.identity.machineId}`))).body.machine
    expect([after.emptiesAt, after.emptiedAt !== null]).toEqual([null, true])
    expect((await runsOn(editor, a.id)).endsAt).toBeUndefined()
    expect(await due()).toEqual({ machines: 0, stopped: 0 })
    await patch(one, { paused: false })
    await without(p)
  })

  test('Resume calls it off, also for a pause that follows; another time takes the place of the first; and now is now', async () => {
    const { editor } = members()
    const p = await pool({}, [one])
    const a = await made(editor, { poolId: p.id })
    expect(await settle(a.id)).toBe('running')
    await empty(10)
    const called = await patch(one, { paused: false })
    expect([called.body.machine.emptiesAt, called.body.machine.state]).toEqual([null, 'works'])
    await patch(one, { paused: true })
    m.w.clock.now += 11 * MINUTE
    await heard()
    expect(await due()).toEqual({ machines: 0, stopped: 0 })
    // what a release that does not know the time leaves behind counts for nothing either
    await m.w.t.admin`update own_machines set paused_at = null, paused_by = null, empties_at = ${new Date(m.w.clock.now - 1)} where id = ${one.identity.machineId}`
    expect(await due()).toEqual({ machines: 0, stopped: 0 })
    expect((await patch(one, { paused: true })).body.machine.emptiesAt).toBeNull()
    expect(await due()).toEqual({ machines: 0, stopped: 0 })

    await empty(60)
    const sooner = new Date(m.w.clock.now + 5 * MINUTE).toISOString()
    // a change of the name in between keeps the time
    expect((await empty(5)).body.machine.emptiesAt).toBe(sooner)
    expect((await patch(one, { trustedOnly: false })).body.machine.emptiesAt).toBe(sooner)
    expect((await toldOf(a.id)).at(-1)).toEqual({ userId: editor.userId, endsAt: sooner })
    expect((await toldOf(a.id)).filter((t) => t.endsAt !== sooner).length).toBeLessThanOrEqual(1)
    const now = await empty(0)
    expect([now.body.stopped, now.body.machine.emptiesAt, now.body.machine.emptiedAt !== null]).toEqual([1, null, true])
    expect(await settle(a.id)).toBe('stopped')
    await patch(one, { paused: false })
    await without(p)
  })

  test('with nothing running nobody is waited for, what is no time is refused, and only owners and admins do it', async () => {
    const planned = (await audited('machine.empty_planned', one.identity.machineId)).length
    const res = await empty(30)
    expect([res.status, res.body.machine.emptiesAt, res.body.machine.emptiedAt !== null]).toEqual([200, null, true])
    await patch(one, { paused: false })
    for (const wrong of [-1, 1.5, 24 * 60 + 1, '10', null]) expect([(await empty(wrong)).status, wrong]).toEqual([400, wrong])
    const { editor, viewer } = members()
    for (const who of [editor, viewer]) expect((await call(who, 'POST', at(`/machines/${one.identity.machineId}/empty`), { inMinutes: 10 })).status).toBe(403)
    expect(await audited('machine.empty_planned', one.identity.machineId)).toHaveLength(planned)
  })
})

/** The rule "this repository only on our machines", and each way in which a workspace comes to be or to run. */
describe('no way around a rule', () => {
  let p: MachinePool
  let strict: string
  let started = 0
  beforeAll(async () => {
    await nothingLeft()
    strict = await repository()
    p = await pool({ name: 'Vault', usedBy: 'listed', repositoryIds: [strict], onlyHere: true }, [one, two])
    started = cloud.calls.create
  })
  afterAll(async () => {
    await without(p)
    // not one of all of them made a runner or a disk in our cloud
    expect(cloud.calls.create).toBe(started)
  })
  const isInPool = async (id: string) => {
    expect((await row(id)).own_machine_pool_id).toBe(p.id)
    await drop(id)
  }

  test('the page and the API: without a choice it goes there, and with another choice it is refused', async () => {
    const { editor, owner } = members()
    expect((await call(editor, 'GET', at(`/workspace-places?repositoryIds=${strict}`))).body).toMatchObject({ items: [{ kind: 'pool', pool: { id: p.id }, isUsual: true }], rule: 'repository' })
    await isInPool((await made(editor, { repositoryIds: [strict] })).id)
    const words = 'A repository of this workspace is worked on only on machines of the organisation, in the pool "Vault".'
    for (const body of [{ runsOn: 'cloud' }]) {
      const res = await create(owner, { repositoryIds: [await repository(), strict], ...body })
      expect([res.status, res.body.error.message, res.body.error.details]).toEqual([409, words, { reason: 'only_on_machines', rule: 'repository', pools: ['Vault'] }])
    }
    // the machines without a pool are not the pool
    const own = await made(owner, { repositoryIds: [strict], runsOn: 'own_machines' })
    await isInPool(own.id)
    const [q] = [await pool({ name: 'Windows' }, [])]
    expect(why(await create(owner, { repositoryIds: [strict], poolId: q!.id }))).toEqual([409, 'only_on_machines'])
    expect((await call(members().admin, 'DELETE', at(`/machine-pools/${q!.id}`), {})).status).toBe(204)
  })

  test('the same repository connected a second time, with a token', async () => {
    const again = await repository({ cloneUrl: (await cloneUrl(strict)).replace(/\.git$/, '').toUpperCase().replace('HTTPS://GITHUB.COM', 'https://github.com') + '/' })
    expect(why(await create(members().editor, { repositoryIds: [again], runsOn: 'cloud' }))).toEqual([409, 'only_on_machines'])
    await isInPool((await made(members().editor, { repositoryIds: [again] })).id)
  })

  test('a chat program, a door and an automation: the workspace that they make for a repository', async () => {
    const { editor } = members()
    const asker = { userId: editor.userId, audit: { type: 'user' as const, id: editor.userId }, isServiceToken: false, requestId: null, ip: null, userAgent: null }
    const { id } = await m.w.t.db.withOrg(A(), (tx) => createWorkspace(first.app.deps, tx, asker, { personal: false, name: 'from a chat', repositoryIds: [strict], resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC' }), { userId: editor.userId, name: 'test.door' })
    await isInPool(id)
  })

  test("the organisation's agents: of a project, of a review and of a search, with this repository or one that comes later", async () => {
    const { owner } = members()
    const project = async (repositoryIds: string[]) => {
      const specProjectId = Bun.randomUUIDv7()
      await m.w.t.admin.begin(async (tx) => {
        await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${specProjectId}, ${A()}, ${`P${++n}`}, 'A project', 'organisation', ${owner.userId})`
        await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${specProjectId}, ${A()}, ${owner.userId}, 'owner')`
      })
      const ws = await first.runners.createAgentWorkspace({ orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds })
      await m.w.t.admin`update spec_projects set agent_workspace_id = ${ws.id} where id = ${specProjectId}`
      return { specProjectId, id: ws.id }
    }
    await isInPool((await project([strict])).id)
    await isInPool((await first.runners.createReviewWorkspace(A(), strict)).id)
    await isInPool((await first.runners.createSearchWorkspace(A(), strict)).id)
    // one that never started lies nowhere yet: its first start finds the pool
    const early = await project([plain])
    await m.w.t.admin`update workspaces set desired_state = 'stopped' where id = ${early.id}`
    expect(await first.runners.setAgentWorkspaceRepositories(A(), early.id, [plain, strict])).toEqual({ added: [strict], removed: [] })
    expect(await first.runners.wake(A(), early.id, 'platform_call')).toBe('woken')
    expect([await settle(early.id), (await row(early.id)).own_machine_id !== null]).toEqual(['running', true])
    await isInPool(early.id)
    // one that lies in our cloud gets the repository: it goes, and the project's next work makes another one
    const { id, specProjectId } = await project([plain])
    expect([await settle(id), (await row(id)).own_machine_pool_id]).toEqual(['running', null])
    expect(await first.runners.setAgentWorkspaceRepositories(A(), id, [plain, strict])).toEqual({ added: [], removed: [], isGone: true })
    expect((await row(id)).desired_state).toBe('deleted')
    expect(((await m.w.t.admin`select agent_workspace_id from spec_projects where id = ${specProjectId}`) as Array<{ agent_workspace_id: string | null }>)[0]!.agent_workspace_id).toBeNull()
    await isInPool((await first.runners.createAgentWorkspace({ orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds: [plain, strict] })).id)
    // Studio's assistant holds no repository
    const studio = await first.runners.createStudioWorkspace(A())
    expect((await row(studio.id)).own_machine_pool_id).toBeNull()
    await drop(studio.id)
    started = cloud.calls.create
  })

  test('an agent waits for a machine of the pool as a person does', async () => {
    const { editor } = members()
    const held = [await made(editor, { repositoryIds: [strict] }), await made(editor, { repositoryIds: [strict] })]
    const agent = await first.runners.createReviewWorkspace(A(), strict)
    expect(await first.runners.wake(A(), agent.id, 'platform_call')).toBe('waiting')
    expect((await row(agent.id)).desired_state).toBe('stopped')
    await drop(held[0]!.id)
    await moveOn()
    expect([await settle(agent.id), (await row(agent.id)).own_machine_id !== null]).toEqual(['running', true])
    await drop(held[1]!.id)
    await drop(agent.id)
  })

  test('an environment that is built ahead: its machine and its disk would lie in our cloud, so there is none', async () => {
    const { runners, deps } = { runners: first.runners, deps: first.app.deps }
    const build = { config: runners.config, quota: runners.quota, auditSink: deps.auditSink, now: deps.now, line: runners.line, machines: runners.machines, provider: 'fake' }
    const make = (repositoryIds: string[]) => m.w.t.db.withOrg(A(), (tx) => createBuildMachine(build, tx, { name: 'Environment build 1', resourceClass: 'small', timeZone: 'UTC', repositoryIds }), { name: 'test.build' })
    const refused = await make([await repository(), strict]).then(() => null, (err: { status?: number; details?: { reason?: string } }) => [err.status, err.details?.reason])
    expect(refused).toEqual([409, 'only_on_machines'])
    expect(await make([await repository()])).toBeString()
  })

  test('one that lies in our cloud since before the rule: no start of any kind brings it back there', async () => {
    const { editor } = members()
    // as the row of a workspace of long ago
    const id = (await made(editor, { repositoryIds: [strict] })).id
    await settle(id)
    await call(editor, 'POST', at(`/workspaces/${id}/stop`))
    await settle(id)
    await m.w.t.admin`update workspaces set own_machine_id = null, own_machine_pool_id = null, provider = 'fake', provider_ref = null, volume_ref = ${`fake-volume-${id}`} where id = ${id}`
    expect(why(await call(editor, 'POST', at(`/workspaces/${id}/start`)))).toEqual([409, 'only_on_machines'])
    const reasons = ['connect', 'api_start', 'scheduled', 'github_event', 'gitlab_event', 'azure_devops_event', 'bitbucket_event', 'platform_call'] as const
    for (const reason of reasons) {
      for (const how of ['wake', 'ensureRunning'] as const) {
        const refused = await first.runners[how](A(), id, reason).then(() => null, (err: { reason?: string; message?: string }) => err)
        expect([reason, how, refused?.reason, refused?.message?.includes('Vault')]).toEqual([reason, how, 'machine', true])
      }
    }
    // no thread gets a machine of its own with a copy of that disk
    const thread = await m.w.t.db
      .withOrg(A(), async (tx) => first.app.deps.threadMachines.start(tx, (await getWorkspace(tx, id))!, { threadId: 'thread-1' }, { userId: editor.userId, actor: { type: 'user', id: editor.userId } }), { name: 'test.thread' })
      .then(() => null, (err: { status?: number; details?: { reason?: string } }) => [err.status, err.details?.reason])
    expect(thread).toEqual([409, 'only_on_machines'])
    // a wake at its time is tried again later, and nothing more
    await m.w.t.admin`update workspaces set next_wake_at = ${new Date(m.w.clock.now - 1_000)} where id = ${id}`
    expect(await first.runners.reconciler!.wakeScheduled()).toBe(0)
    // and a way that nobody thought of, straight in the database: it does not get a runner there
    await m.w.t.admin`update workspaces set desired_state = 'running', desired_reason = 'api_start', next_wake_at = null where id = ${id}`
    await settle(id)
    expect(await row(id)).toMatchObject({ state: 'stopped', desired_state: 'stopped', desired_reason: 'only_on_machines', provider_ref: null })
    expect((await audited('workspace.stopped', id)).at(-1)).toEqual({ reason: 'only_on_machines', from_state: 'stopped' })
    // nor when it has no disk yet: it was made before the rule, and never started
    await m.w.t.admin`update workspaces set volume_ref = null, desired_state = 'running', desired_reason = 'api_start' where id = ${id}`
    await settle(id)
    expect(await row(id)).toMatchObject({ desired_state: 'stopped', desired_reason: 'only_on_machines', provider_ref: null })
    expect(cloud.runnersOf(id)).toEqual([])
    await drop(id)
  })

  test('all workspaces at once say the same as each by itself, a machine of a thread with the repositories of its workspace', async () => {
    const { editor } = members()
    const ws = await made(editor, { repositoryIds: [strict] })
    const bare = await made(editor)
    const thread = Bun.randomUUIDv7()
    const columns = (await m.w.t.admin`select quote_ident(column_name) as c from information_schema.columns where table_name = 'workspaces' and is_generated = 'NEVER' and column_name not in ('id', 'kind', 'thread_of')`) as Array<{ c: string }>
    const names = columns.map(({ c }) => c).join(', ')
    await m.w.t.admin.unsafe(`insert into workspaces (id, kind, thread_of, ${names}) select '${thread}', 'thread', id, ${names} from workspaces where id = $1`, [bare.id])
    await m.w.t.admin`update workspaces set thread_of = ${ws.id} where id = ${thread}`
    const all = await m.w.t.db.withOrg(A(), (tx) => placedWorkspaces(tx), { name: 'test.placed' })
    const each = await m.w.t.db.withOrg(A(), async (tx) => (await Promise.all(all.map(({ id }) => placedWorkspaces(tx, [id])))).flat(), { name: 'test.placed' })
    const sorted = (list: typeof all) => list.map((x) => ({ ...x, repositoryIds: [...x.repositoryIds].sort() }))
    expect(sorted(all)).toEqual(sorted(each))
    expect([ws.id, thread, bare.id].map((id) => all.find((x) => x.id === id)?.repositoryIds)).toEqual([[strict], [strict], [plain]])
    await m.w.t.admin`delete from workspaces where id = ${thread}`
    for (const one of [ws, bare]) await drop(one.id)
  })

  test('what a change concerns, asked of those alone that a rule can name, is what a look at every workspace says', async () => {
    const { admin, editor } = members()
    const other = await repository()
    const people = [admin.userId, editor.userId]
    // one of each: whose it is, where its disk lies, what it has, and what it is for
    const from = await made(editor)
    const columns = (await m.w.t.admin`select quote_ident(column_name) as c from information_schema.columns where table_name = 'workspaces' and is_generated = 'NEVER'`) as Array<{ c: string }>
    const copies: string[] = []
    const copy = async (set: Record<string, string>, repositoryIds: string[]) => {
      const id = Bun.randomUUIDv7()
      const all: Record<string, string> = { id: `'${id}'`, name: `'c-${String(copies.length).padStart(3, '0')}'`, state: `'stopped'`, desired_state: `'stopped'`, next_wake_at: 'null', provider_ref: 'null', volume_ref: 'null', own_machine_id: 'null', own_machine_pool_id: 'null', ...set }
      await m.w.t.admin.unsafe(`insert into workspaces (${columns.map(({ c }) => c).join(', ')}) select ${columns.map(({ c }) => all[c] ?? c).join(', ')} from workspaces where id = $1`, [from.id])
      for (const repositoryId of repositoryIds) await m.w.t.admin`insert into workspace_repositories (org_id, workspace_id, repository_id, position) values (${A()}, ${id}, ${repositoryId}, 0)`
      copies.push(id)
      return id
    }
    for (const owner of people)
      for (const repositoryIds of [[], [strict], [other], [plain]])
        for (const place of [{ volume_ref: `'v'` }, {}, { own_machine_id: `'${one.identity.machineId}'` }] as Array<Record<string, string>>) await copy({ owner_user_id: `'${owner}'`, ...place }, repositoryIds)
    const agents = [await copy({ kind: `'code_index'`, volume_ref: `'v'` }, [other]), await copy({ kind: `'code_index'` }, [])]
    const thread = await copy({ kind: `'thread'`, thread_of: `'${copies[9]}'`, volume_ref: `'v'` }, [])

    const pools = new PoolAdmin({ auditSink: null!, now: () => m.w.clock.now, reconcile: async () => {}, actorOf: null! })
    const fields = (usedBy: 'all' | 'listed', onlyHere: boolean, repositoryIds: string[] = [], userIds: string[] = []) => ({ name: `pool-${++n}`, usedBy, onlyHere, whenFull: 'wait' as const, repositoryIds, userIds })
    const kinds = [fields('all', true), fields('all', false), fields('listed', true, [other]), fields('listed', true, [], [editor.userId]), fields('listed', true, [strict, other], [admin.userId]), fields('listed', false, [plain])]
    const looked: string[] = []
    let concerned = 0
    // also beside a rule for everybody that stays, where the pool that goes has the only machine
    const changes = [false, true].flatMap((stays) => [null, ...kinds].flatMap((first) => [null, ...kinds].flatMap((second) => (first === second ? [] : [{ stays, first, second }]))))
    for (const { stays, first, second } of changes) {
      await m.w.t.db
        .withOrg(A(), async (tx) => {
          const ids = [Bun.randomUUIDv7(), Bun.randomUUIDv7()] as const
          if (stays) await insertPool(tx, Bun.randomUUIDv7(), fields('all', true), admin.userId, new Date(m.w.clock.now))
          if (first) await insertPool(tx, ids[0], { ...first, name: 'the one before' }, admin.userId, new Date(m.w.clock.now))
          if (first && stays) await tx.named('test.machine')`update own_machines set pool_id = ${ids[0]} where id = ${two.identity.machineId}`
          const everyOne = async () => {
            const rules = await rulesOf(tx)
            const machines = (await tx.named('test.machines')<{ id: string }>`select distinct pool_id::text as id from own_machines where pool_id is not null and removed_at is null`).map(({ id }) => id)
            return new Map((await placedWorkspaces(tx)).map((ws) => [ws.id, { ws, what: troubleOf(rules, new Set(machines), ws) }]))
          }
          const before = await everyOne()
          const change = async () => {
            if (first) await removePool(tx, ids[0], admin.userId, new Date(m.w.clock.now))
            if (second) await insertPool(tx, ids[1], { ...second, name: 'the one after' }, admin.userId, new Date(m.w.clock.now))
          }
          const said = await pools.concerning(tx, { userId: admin.userId } as never, false, change).then(() => [], (err: { details?: { workspaces?: Array<{ id: string; what: string }>; count?: number } }) => {
            if (!err.details?.workspaces) throw err
            expect(err.details.workspaces.length).toBe(Math.min(err.details.count!, MACHINE_LIMITS.affectedNamed))
            return err.details.workspaces.map(({ id, what }) => `${id} ${what}`).concat(`of ${err.details.count}`)
          })
          const worse = [...(await everyOne()).values()].filter(({ ws, what }) => ws.kind === 'interactive' && what !== null && before.get(ws.id)?.what !== what)
          concerned += worse.length
          if (worse.length > 0) {
            expect(said.at(-1)).toBe(`of ${worse.length}`)
            const all = new Set(worse.map(({ ws, what }) => `${ws.id} ${what}`))
            expect(said.slice(0, -1).filter((line) => !all.has(line))).toEqual([])
          } else expect(said).toEqual([])
          looked.push(`${first?.name} to ${second?.name}`)
          throw new Error('take it back')
        }, { name: 'test.concerning' })
        .catch((err: Error) => {
          if (err.message !== 'take it back') throw err
        })
    }
    expect([looked.length, concerned > 300]).toEqual([84, true])
    for (const id of [thread, ...agents, ...copies]) await m.w.t.admin`delete from workspaces where id = ${id}`
    await drop(from.id)
  }, 60_000)

  test('a waiting one cannot be told to run before it has a machine, not even by the release before', async () => {
    const { editor } = members()
    const all = [await made(editor, { repositoryIds: [strict] }), await made(editor, { repositoryIds: [strict] }), await made(editor, { repositoryIds: [strict] })]
    const waits = all[2]!.id
    expect((await row(waits)).own_machine_id).toBeNull()
    const refused = await m.w.t.admin`update workspaces set desired_state = 'running' where id = ${waits}`.then(() => '', (err: Error) => err.message)
    expect(refused).toContain('workspaces_own_machine_pool_check')
    for (const w of all) await drop(w.id)
  })

  test('every place in the code that makes a workspace, or makes one run, is one of those above', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__' && name !== 'node_modules') walk(path)
        } else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) files.push(path)
      }
    }
    const root = join(import.meta.dir, '../../..')
    walk(root)
    const holding = (pattern: RegExp) => files.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1)).sort()
    // A new one has to ask the rules of the pools (own-machines/placement.ts), or `mayLieInCloud`, and gets a test in this block
    expect(holding(/insert into workspaces\b/)).toEqual(['modules/runners/store.ts'])
    expect(holding(/insert into workspace_repositories\b/)).toEqual(['modules/runners/agent-workspace.ts', 'modules/runners/store.ts'])
    // The machine of the code index has its test in test/hosted-code-builds.integration.ts ("a rule of the organisation keeps it out of our cloud")
    expect(holding(/\binsertWorkspace\(/)).toEqual(['modules/runners/agent-workspace.ts', 'modules/runners/build-machine.ts', 'modules/runners/code-index-machine.ts', 'modules/runners/create.ts', 'modules/runners/store.ts', 'modules/runners/threads/machines.ts'])
    expect(holding(/setDesiredState\([^)]*'running'/)).toEqual(['modules/runners/index.ts'])
    expect(holding(/desired_state = 'running'\s*,|set desired_state = 'running'/)).toEqual([])
  })
})
