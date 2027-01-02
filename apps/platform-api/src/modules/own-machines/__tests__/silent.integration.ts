/**
 * LST-7 (#2305): a machine of a customer whose line to us stands, and that says nothing to what it is asked: its Docker hangs, or its program was changed. What is asked
 * of a machine waits in a transaction, so a few workspaces there would take the places and the connections that the workspaces of everybody wait for. The workspaces
 * in our cloud and those on the machines of others must go on as if it were not there, and its own go on when it speaks again.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { startTestRunner, type TestRunner } from '../../../../test/helpers/test-runner.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { machinesWorld, SELF, until, type MachinesWorld, type TestProgram } from './machines-world.ts'

setDefaultTimeout(60_000)

const PATIENCE = { heardMs: 400, answerMs: 300, doubtMs: 60_000 }

let m: MachinesWorld
let cloud: FakeRunnerProvider
let there: FakeRunnerProvider
let runner: TestRunner
let program: TestProgram
let n = 0

beforeAll(async () => {
  cloud = new FakeRunnerProvider()
  runner = await startTestRunner()
  there = new FakeRunnerProvider({ endpoint: () => runner.endpoint() })
  m = await machinesWorld('silent', { cloud, patience: PATIENCE, runners: { startTimeoutSeconds: 3_600, stopGraceSeconds: 1, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } })
  program = await m.program({ name: 'press-shop', runners: there, self: { facts: { ...SELF.facts, processors: 512, memoryMiB: 4_194_304, diskGiB: 90_000 } } })
  await until(async () => (await m.shown(program.identity.machineId)).state === 'works')
})
afterAll(async () => {
  for (const method of ['status', 'listManaged', 'create', 'delete'] as const) there?.release(method)
  await m?.close()
  cloud?.close()
  there?.close()
  runner?.close()
})

const reconciler = () => m.copies[0]!.runners.reconciler!
const states = async (ids: string[]) => Object.fromEntries(((await m.w.t.admin`select id, state from workspaces where id = any(${ids}::uuid[])`) as Array<{ id: string; state: string }>).map((r) => [r.id, r.state]))

async function create(who: Person, orgId: string, runsOn: 'cloud' | 'own_machines'): Promise<string> {
  const [repository, installation, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(m.w.clock.now)]
  const name = `silent-${++n}`
  await m.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${orgId}, 'github', ${String(7_000 + n)}, ${name}, 'organization', 'selected', ${at}, ${at})`
  await m.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${orgId}, ${installation}, 'github', ${String(8_000 + n)}, ${`${name}/app`}, 'main', true, ${`https://github.com/${name}/app`}, ${`https://github.com/${name}/app.git`}, ${at})`
  const make = () => m.copies[0]!.app.call(who, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name, repositoryIds: [repository], runsOn })
  let res = await make()
  if (res.status === 429) {
    m.w.clock.now += 3_600_000
    await until(async () => (await m.shown(program.identity.machineId)).state === 'works')
    res = await make()
  }
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.workspace.id
}

const hello = (id: string, by = program, provider = there) =>
  by.ask(id, 'POST', '/internal/v1/runner/register', { headers: { authorization: `Bearer ${provider.bootstrapTokenOf(id)}` }, body: { protocolVersion: 1, runnerVersion: '1.0.0' } })

/** How many transactions wait for somebody outside now. */
const open = async () => Number(((await m.w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and state = 'idle in transaction'`) as Array<{ n: number }>)[0]!.n)
/** What was open at the most until `done`. */
async function openUntil(done: () => Promise<boolean>, withinMs: number, what: string): Promise<number> {
  let most = 0
  await until(async () => {
    most = Math.max(most, await open())
    return done()
  }, withinMs, what)
  return most
}
/** Passes until all of these run on their machine, each of whose runners says hello. */
async function run(ids: string[], by = program, provider = there): Promise<void> {
  const known = new Set<string>()
  await until(async () => {
    await reconciler().pass()
    for (const id of ids) {
      const active = provider.activeRunnerOf(id)
      if (active?.phase !== 'running' || known.has(active.providerRef)) continue
      known.add(active.providerRef)
      await hello(id, by, provider)
    }
    m.w.clock.now += 1_000
    return Object.values(await states(ids)).every((s) => s === 'running')
  }, 30_000, 'all of them run')
}
const inCloud = () => create(m.ctx.members.B.editor, m.ctx.orgB.id, 'cloud')
const haveBegun = async (ids: string[]) => Object.values(await states(ids)).every((s) => s === 'starting' || s === 'running')
const leftThere = async () => ((await m.w.t.admin`select kind from own_machine_leftovers where machine_id = ${program.identity.machineId} order by kind`) as Array<{ kind: string }>).map((r) => r.kind)

test('it answers, and never ends what it began: it has four places and no more, and two other companies go on', async () => {
  const [a, b] = [m.ctx.orgA.id, m.ctx.orgB.id]
  const its = new FakeRunnerProvider({ endpoint: () => runner.endpoint() })
  const other = await m.program({ key: (await m.key(m.ctx.members.B.admin, {}, b)).key, name: 'paint-shop', runners: its })
  try {
    there.hang('create')
    const began: string[] = []
    for (let i = 0; i < 10; i++) began.push(await create(m.ctx.members.A.editor, a, 'own_machines'))
    const others = [await inCloud(), await inCloud(), await create(m.ctx.members.B.editor, b, 'own_machines')]
    // the jobs of the starts, and the round over all
    let over = 0
    const jobs = began.map((id) => reconciler().reconcileOne(a, id).finally(() => over++))
    const pass = reconciler().pass()
    await openUntil(() => haveBegun(others), 5_000, 'the others begin')
    await until(async () => (await open()) === 4, 5_000, 'its places are taken')
    await run([others[2]!], other, its)
    expect([await open(), there.calls.create]).toEqual([4, 4])
    // the jobs that got no place are over: the next round goes on with what they were for
    await until(() => over >= 6, 8_000, 'the other jobs end')
    expect(await open()).toBe(4)

    there.release('create')
    await Promise.all([pass, ...jobs])
    await run(began)
  } finally {
    there.release('create')
    its.close()
  }
})

test('its Docker hangs: the workspaces of everybody else go on at once, and its own as soon as it speaks again', async () => {
  const [a, editor] = [m.ctx.orgA.id, m.ctx.members.A.editor]
  const own: string[] = []
  for (let i = 0; i < 12; i++) own.push(await create(editor, a, 'own_machines'))
  await run(own)
  there.hang('status').hang('listManaged')
  await Bun.sleep(PATIENCE.heardMs)

  const others = [await inCloud(), await inCloud(), await inCloud()]
  const from = performance.now()
  const pass = reconciler().pass()
  const most = await openUntil(() => haveBegun(others), 5_000, 'the others begin')
  const { results } = await pass
  // before, each of twelve waited twenty seconds for its answer, eight at a time
  expect(performance.now() - from).toBeLessThan(5_000)
  expect(most).toBeLessThan(4)
  expect(results.backoff).toBe(12 + 10) // with those of the test before
  expect(new Set(Object.values(await states(own)))).toEqual(new Set(['running']))
  expect(m.copies[0]!.log.entries().filter((l) => l.event === 'machines.silent')).toMatchObject([{ machine_id: program.identity.machineId, org_id: a }])

  // somebody stops one, and somebody deletes one: neither waits, and nothing of them is forgotten
  const [stops, goes] = own.splice(0, 2) as [string, string]
  expect((await m.copies[0]!.app.call(editor, 'POST', `/api/v1/orgs/${a}/workspaces/${stops}/stop`)).status).toBe(200)
  const [{ name }] = (await m.w.t.admin`select name from workspaces where id = ${goes}`) as [{ name: string }]
  expect((await m.copies[0]!.app.call(editor, 'DELETE', `/api/v1/orgs/${a}/workspaces/${goes}`, { confirmName: name })).status).toBe(202)
  const asked = performance.now()
  expect([await reconciler().reconcileOne(a, stops), await reconciler().reconcileOne(a, goes)]).toEqual(['backoff', 'settled'])
  await reconciler().sweepOrphans()
  expect(performance.now() - asked).toBeLessThan(3_000)
  expect(await states([stops, goes])).toEqual({ [stops]: 'stopping', [goes]: 'deleted' })
  expect(await leftThere()).toEqual(['resources', 'runner'])

  there.release('status')
  there.release('listManaged')
  await until(async () => {
    await reconciler().pass()
    return (await states([stops]))[stops] === 'stopped'
  }, 10_000, 'the one that was to stop has stopped')
  await reconciler().sweepOrphans()
  expect([await leftThere(), there.runnersOf(goes).length]).toEqual([[], 0])
  expect(new Set(Object.values(await states(own)))).toEqual(new Set(['running']))

  // it kept somebody waiting: for a while it has one place instead of four
  there.hang('create')
  const late = [await create(editor, a, 'own_machines'), await create(editor, a, 'own_machines'), await create(editor, a, 'own_machines')]
  const jobs = late.map((id) => reconciler().reconcileOne(a, id))
  await until(async () => (await open()) === 1, 5_000, 'its place is taken')
  await Bun.sleep(500)
  expect(await open()).toBe(1)
  there.release('create')
  await Promise.all(jobs)
  await run(late)
})
