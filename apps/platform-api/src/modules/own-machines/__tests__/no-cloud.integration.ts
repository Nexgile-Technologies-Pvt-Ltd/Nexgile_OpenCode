/**
 * CTL-10 (#2390): an installation that has no cloud for workspaces, such as a company's own on one machine. Every workspace runs on the organisation's machines then: what somebody makes, a person's own
 * one, and those of agents (a review, a search, a project, Studio). Where there is a cloud these run in it: ./workspaces.integration.ts and ./pools.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { WorkspaceUnavailableError } from '../../runners/errors.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { searchEnv } from '../../../security/search/env.ts'
import { FULL_DEPTH_FLAG } from '../../../specs/full-depth.ts'
import { machinesWorld, SELF, until, type Copy, type MachinesWorld, type TestProgram } from './machines-world.ts'

setDefaultTimeout(30_000)

let m: MachinesWorld
let first: Copy
let there: FakeRunnerProvider
/** In no pool, with room for many. */
let large: TestProgram
/** Room for one small workspace. */
let small: TestProgram
let n = 0

const A = () => m.ctx.orgA.id
const members = () => m.ctx.members.A
const at = (path: string) => `/api/v1/orgs/${A()}${path}`
const call = (who: Person, method: string, path: string, body?: unknown) => first.app.call(who, method, at(path), body)
const row = async (id: string) => ((await m.w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>)[0]!
const idOf = (machine: TestProgram) => machine.identity.machineId

beforeAll(async () => {
  there = new FakeRunnerProvider()
  m = await machinesWorld('no-cloud', { runners: { startTimeoutSeconds: 20, stopGraceSeconds: 1, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } })
  first = m.copies[0]!
  large = await m.program({ name: 'large', runners: there })
  small = await m.program({ name: 'small', runners: there, self: { facts: { ...SELF.facts, processors: 4, memoryMiB: 4_096 } } })
  await until(async () => (await m.list()).items.every((x) => x.state === 'works'))
})
afterAll(async () => {
  await m?.close()
  there?.close()
})
/** What the test before left. */
beforeEach(async () => {
  for (const flag of [undefined, FULL_DEPTH_FLAG]) await m.flip(true, flag)
  const left = (await m.w.t.admin`select id from workspaces where org_id = ${A()} and state <> 'deleted'`) as Array<{ id: string }>
  for (const { id } of left) {
    await m.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${id}`
    await settle(id)
  }
  for (const p of (await m.list()).pools) expect((await call(members().admin, 'DELETE', `/machine-pools/${p.id}`, { accepted: true })).status).toBe(204)
  for (const machine of [large, small]) await change(machine, { paused: false, poolId: null })
})

async function change(machine: TestProgram, body: Record<string, unknown>): Promise<void> {
  const res = await call(members().admin, 'PATCH', `/machines/${idOf(machine)}`, { ...body, accepted: true })
  if (res.status !== 200) throw new Error(`the machine answered ${res.status} ${res.text}`)
}
async function pool(rule: Record<string, unknown>, ...machines: TestProgram[]): Promise<string> {
  const res = await call(members().admin, 'POST', '/machine-pools', { name: `Pool ${++n}`, usedBy: 'asked', ...rule })
  if (res.status !== 201) throw new Error(`the pool answered ${res.status} ${res.text}`)
  for (const machine of machines) await change(machine, { poolId: res.body.pool.id })
  return res.body.pool.id
}
async function repository(): Promise<string> {
  const [id, installation, now, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(m.w.clock.now), `alone-${Bun.randomUUIDv7().slice(-10)}`]
  await m.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${A()}, 'github', ${String(Math.floor(Math.random() * 1e12))}, ${name}, 'organization', 'selected', ${now}, ${now})`
  await m.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A()}, ${installation}, 'github', ${String(Math.floor(Math.random() * 1e12))}, ${`${name}/app`}, 'main', true, ${`https://github.com/${name}/app`}, ${`https://github.com/${name}/app.git`}, ${now})`
  return id
}
/** Until the workspace settles; its runner says hello when it runs, as the real one does. */
async function settle(id: string): Promise<string> {
  let isKnown = false
  for (let i = 0; i < 20; i++) {
    const result = await first.runners.reconciler!.reconcileOne(A(), id)
    if (result === 'settled' || result === 'gone') break
    if (!isKnown && there.activeRunnerOf(id)?.phase === 'running') {
      isKnown = true
      const { own_machine_id: machineId } = await row(id)
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${there.bootstrapTokenOf(id)}` }
      await [large, small].find((x) => idOf(x) === machineId)!.ask(id, 'POST', '/internal/v1/runner/register', { headers, body: { protocolVersion: 1, runnerVersion: '1.0.0' } })
    }
    m.w.clock.now += 1_000
  }
  return (await row(id)).state
}
const wake = (id: string) => first.runners.wake(A(), id, 'platform_call')
/** Why a start was refused. */
const refusal = async (id: string) => {
  const err = await wake(id).then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(WorkspaceUnavailableError)
  expect((await row(id)).desired_state).toBe('stopped')
  return { reason: (err as WorkspaceUnavailableError).reason, problem: ((err as Error).cause as { details?: { problem?: string } }).details?.problem, text: (err as Error).message }
}
const review = async (repositoryId?: string) => (await first.runners.createReviewWorkspace(A(), repositoryId ?? (await repository()))).id

describe('an installation without a cloud', () => {
  test("the organisation's agents work on its machines: each is made without one, and gets the machine with the most room when its work begins", async () => {
    const { owner } = members()
    const specProjectId = Bun.randomUUIDv7()
    await m.w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${specProjectId}, ${A()}, ${`N${++n}`}, 'A project', 'organisation', ${owner.userId})`
      await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${specProjectId}, ${A()}, ${owner.userId}, 'owner')`
    })
    const ids = [
      await review(),
      (await first.runners.createSearchWorkspace(A(), await repository())).id,
      (await first.runners.createAgentWorkspace({ orgId: A(), ownerUserId: owner.userId, specProjectId, repositoryIds: [await repository()] })).id,
      (await first.runners.createStudioWorkspace(A())).id,
    ]
    for (const id of ids) {
      expect(await row(id)).toMatchObject({ desired_state: 'stopped', own_machine_id: null, own_machine_pool_id: null })
      expect(await wake(id)).toBe('woken')
      expect([await settle(id), (await row(id)).own_machine_id, (await row(id)).provider]).toEqual(['running', idOf(large), 'own-machines'])
    }
    // the second review of a repository finds the workspace of the first
    const [{ repository_id: same }] = (await m.w.t.admin`select repository_id from workspace_repositories where workspace_id = ${ids[0]!}`) as [{ repository_id: string }]
    expect(await review(same)).toBe(ids[0]!)
    expect(await wake(ids[0]!)).toBe('already')
  })

  test("a person's own workspace can run, starts on a machine with its first work, and goes without a trace when it never started", async () => {
    const { editor, admin } = members()
    const own = async (who: Person) => {
      const res = await call(who, 'POST', '/workspaces', { name: 'Mine', repositoryIds: [], personal: true })
      expect(res.status).toBe(201)
      return res.body.workspace
    }
    const mine = await own(editor)
    expect(mine).toMatchObject({ cowork: { canRun: true }, state: 'stopped' })
    expect((await call(editor, 'POST', `/workspaces/${mine.id}/start`)).status).toBe(200)
    expect([await settle(mine.id), (await row(mine.id)).own_machine_id]).toEqual(['running', idOf(large)])
    const other = await own(admin)
    await m.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${other.id}`
    expect(await settle(other.id)).toBe('deleted')
  })

  test('the pools say where: one for all goes before the machines in none, one that wants the repository for itself before every other, and one that is asked for is taken where there is nothing else', async () => {
    const mine = await repository()
    const all = await pool({ usedBy: 'all' }, small)
    const placeOf = async (id: string) => {
      expect(await wake(id)).toBe('woken')
      await settle(id)
      const { own_machine_id, own_machine_pool_id } = await row(id)
      return [own_machine_id, own_machine_pool_id]
    }
    expect(await placeOf(await review())).toEqual([idOf(small), all])
    const only = await pool({ usedBy: 'listed', repositoryIds: [mine], onlyHere: true }, large)
    expect(await placeOf(await review(mine))).toEqual([idOf(large), only])
    await change(small, { poolId: null, paused: true })
    const asked = await pool({}, large)
    await change(small, { poolId: asked })
    await call(members().admin, 'DELETE', `/machine-pools/${all}`, { accepted: true })
    expect(await placeOf(await review())).toEqual([idOf(large), asked])
  })

  test('in a pool that is full an agent waits for its turn; on a machine in no pool its start says what is in the way, and names no cloud', async () => {
    const all = await pool({ usedBy: 'all' }, small)
    const [held, waiting] = [await review(), await review()]
    expect(await wake(held)).toBe('woken')
    await settle(held)
    expect(await wake(waiting)).toBe('waiting')
    await m.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${held}`
    await settle(held)
    await first.runners.line.advance(A())
    expect([await settle(waiting), (await row(waiting)).own_machine_pool_id]).toEqual(['running', all])

    await m.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${waiting}`
    await settle(waiting)
    await call(members().admin, 'DELETE', `/machine-pools/${all}`, { accepted: true })
    await change(large, { paused: true })
    const [one, late] = [await review(), await review()]
    expect(await wake(one)).toBe('woken')
    await settle(one)
    const full = await refusal(late)
    expect(full).toMatchObject({ reason: 'machine', problem: 'full' })
    await change(small, { paused: true })
    const paused = await refusal(late)
    expect(paused).toMatchObject({ reason: 'machine', problem: 'paused' })
    for (const { text } of [full, paused]) expect(text).not.toContain('cloud')
    await change(large, { paused: false })
    expect(await wake(late)).toBe('woken')
    expect([await settle(late), (await row(late)).own_machine_id]).toEqual(['running', idOf(large)])
  })

  test("a person's own workspace waits for the pool that is for all, and runs there", async () => {
    // also where the line of starts is switched off: a pool lets wait of itself
    await m.flip(false, FULL_DEPTH_FLAG)
    const all = await pool({ usedBy: 'all' }, small)
    const held = await review()
    await wake(held)
    await settle(held)
    const { id } = (await call(members().owner, 'POST', '/workspaces', { name: 'Mine', repositoryIds: [], personal: true })).body.workspace
    expect((await call(members().owner, 'POST', `/workspaces/${id}/start`)).body.workspace).toMatchObject({ state: 'stopped', line: { place: 1, waiting: 1 } })
    await m.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${held}`
    await settle(held)
    await first.runners.line.advance(A())
    expect([await settle(id), (await row(id)).own_machine_id, (await row(id)).own_machine_pool_id]).toEqual(['running', idOf(small), all])
  })

  test('with the switch of the machines off nothing runs: an agent gets no workspace, a person reads that theirs cannot run, and no search begins', async () => {
    const mine = await call(members().editor, 'POST', '/workspaces', { name: 'Mine', repositoryIds: [], personal: true })
    const env = searchEnv({ ...first.app.deps, runners: first.runners })
    expect([first.runners.runsFor(A()), env.hasRunners(A())]).toEqual([true, true])
    await m.flip(false)
    expect([first.runners.runsFor(A()), env.hasRunners(A())]).toEqual([false, false])
    for (const make of [() => first.runners.createReviewWorkspace(A(), Bun.randomUUIDv7()), () => first.runners.createStudioWorkspace(A())]) await expect(make()).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'runner_provider_not_configured' } })
    expect((await call(members().editor, 'GET', `/workspaces/${mine.body.workspace.id}`)).body.workspace.cowork).toEqual({ canRun: false })
    expect((await call(members().editor, 'POST', `/workspaces/${mine.body.workspace.id}/start`)).status).toBe(503)
  })

  test('one whose disk lies in a cloud that the installation had before does not start', async () => {
    const id = await review()
    await m.w.t.admin`update workspaces set provider = 'fake', volume_ref = 'vol-of-before' where id = ${id}`
    await expect(wake(id)).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'runner_provider_not_configured' } })
    expect(await row(id)).toMatchObject({ desired_state: 'stopped', own_machine_id: null })
    await m.w.t.admin`update workspaces set volume_ref = null where id = ${id}`
  })
})
