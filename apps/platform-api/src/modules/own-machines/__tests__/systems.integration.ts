/**
 * MCH-11 (#2336): a workspace for Windows or macOS. It goes to a machine of the organisation with that system and nowhere else, whoever makes it and whenever it starts,
 * and a machine without containers is for trusted people only. The machines are the program's own code with made-up runners (./machines-world.ts); the real programs on
 * Windows and macOS: apps/own-machine/scripts/machine-walk.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { MachineSystem, WorkspacePlaces } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { machinesWorld, SELF, until, type Copy, type MachinesWorld, type TestProgram } from './machines-world.ts'

setDefaultTimeout(30_000)

let m: MachinesWorld
let first: Copy
let cloud: FakeRunnerProvider
let there: FakeRunnerProvider
let linux: TestProgram
let windows: TestProgram
let mac: TestProgram
let repositoryId = ''
let n = 0

const A = () => m.ctx.orgA.id
const members = () => m.ctx.members.A
const at = (path: string, orgId = A()) => `/api/v1/orgs/${orgId}${path}`
const call = (who: Person, method: string, to: string, body?: unknown) => first.app.call(who, method, to, body)
const self = (system: MachineSystem, systemVersion: string) => ({ system, systemVersion, isolation: 'none' as const, labels: [], facts: { ...SELF.facts, graphicsCards: [] } })

beforeAll(async () => {
  cloud = new FakeRunnerProvider()
  there = new FakeRunnerProvider()
  m = await machinesWorld('systems', { cloud, runners: { startTimeoutSeconds: 20, stopGraceSeconds: 1, orphanGraceSeconds: 300, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } })
  first = m.copies[0]!
  const [installation, now] = [Bun.randomUUIDv7(), new Date(m.w.clock.now)]
  repositoryId = Bun.randomUUIDv7()
  await m.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${A()}, 'github', '4711', 'systems', 'organization', 'selected', ${now}, ${now})`
  await m.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${A()}, ${installation}, 'github', '4712', 'systems/app', 'main', true, 'https://github.com/systems/app', 'https://github.com/systems/app.git', ${now})`
})
afterAll(async () => {
  await m?.close()
  cloud?.close()
  there?.close()
})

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
const why = (res: Answer) => [res.status, res.body?.error?.details?.reason ?? res.body?.error?.code, ...(res.body?.error?.details?.problem ? [res.body.error.details.problem] : [])]
const create = (body: Record<string, unknown> = {}, who: Person = members().admin) => patiently(() => call(who, 'POST', at('/workspaces'), { name: `s-${++n}`, repositoryIds: [repositoryId], resourceClass: 'small', ...body }))
async function made(body: Record<string, unknown> = {}, who?: Person): Promise<any> {
  const res = await create(body, who)
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.workspace
}
const row = async (id: string) => ((await m.w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>)[0]!
async function settle(id: string): Promise<string> {
  const known = new Set<string>()
  for (let i = 0; i < 20; i++) {
    const result = await first.runners.reconciler!.reconcileOne(A(), id)
    if (result === 'settled' || result === 'gone') break
    const active = there.activeRunnerOf(id)
    if (active?.phase === 'running' && !known.has(active.providerRef)) {
      known.add(active.providerRef)
      const on = [linux, windows, mac].find((x) => x.identity.machineId === active.spec.env.X_MACHINE) ?? (await machineWith(id))
      await on.ask(id, 'POST', '/internal/v1/runner/register', { headers: { 'content-type': 'application/json', authorization: `Bearer ${there.bootstrapTokenOf(id)}` }, body: { protocolVersion: 1, runnerVersion: '1.0.0' } })
    }
    m.w.clock.now += 1_000
  }
  return (await row(id)).state
}
const machineWith = async (id: string) => {
  const machineId = (await row(id)).own_machine_id as string
  return [linux, windows, mac].find((x) => x.identity.machineId === machineId)!
}
const act = (id: string, what: 'start' | 'stop') => patiently(() => call(members().admin, 'POST', at(`/workspaces/${id}/${what}`)))
const patch = (p: TestProgram, body: Record<string, unknown>) => patiently(() => call(members().admin, 'PATCH', at(`/machines/${p.identity.machineId}`), body))
const placesFor = async (query: string, who: Person = members().admin): Promise<WorkspacePlaces> => {
  const res = await patiently(() => call(who, 'GET', at(`/workspace-places?${query}`)))
  if (res.status !== 200) throw new Error(`the places answered ${res.status} ${res.text}`)
  return res.body
}
const short = (places: WorkspacePlaces) => places.items.map((p) => [p.kind, p.problem, p.isUsual])

describe('before there is a machine with another system', () => {
  test('nobody is asked which one, and a workspace for it has no place', async () => {
    expect((await placesFor('size=small')).systems).toBeUndefined()
    expect(why(await create({ system: 'windows' }))).toEqual([409, 'no_machine', 'none'])
    linux = await m.program({ name: 'linux', runners: there, self: { facts: { ...SELF.facts, processors: 64, memoryMiB: 262_144 } } })
    await until(async () => (await m.list()).items.every((x) => x.state === 'works'))
    expect((await placesFor('size=small')).systems).toBeUndefined()
    expect(why(await create({ system: 'windows' }))).toEqual([409, 'no_machine', 'other_system'])
    expect(why(await create({ system: 'macos', runsOn: 'own_machines' }))).toEqual([409, 'no_machine', 'other_system'])
    for (const system of ['dos', 7, null]) expect((await create({ system })).status).toBe(400)
  })
})

describe('with a Windows machine and a Mac', () => {
  beforeAll(async () => {
    windows = await m.program({ name: 'windows', runners: there, self: self('windows', 'Windows Server 2025') })
    mac = await m.program({ name: 'mac', runners: there, self: { ...self('macos', 'macOS 26.1'), facts: { ...SELF.facts, architecture: 'arm64', graphicsCards: [], tools: ['Xcode 26.1'], missingConsents: ['screen'] } } })
    await until(async () => (await m.list()).items.every((x) => x.state === 'works'))
  })
  beforeEach(async () => {
    await m.flip(true)
    await until(async () => (await m.list()).items.every((x) => x.state === 'works'), 10_000, 'the machines are connected', 250)
  })

  test('the machine says what it is, what it has installed and what its person did not allow yet', async () => {
    const shown = await m.shown(mac.identity.machineId)
    expect(shown).toMatchObject({ system: 'macos', systemVersion: 'macOS 26.1', isolation: 'none', facts: { architecture: 'arm64', tools: ['Xcode 26.1'], missingConsents: ['screen'] } })
  })

  test('without a place chosen it goes to the machine with its system, however much room others have; there it runs, stops and starts again', async () => {
    for (const [system, on] of [['windows', windows], ['macos', mac], ['linux', null]] as const) {
      const w = await made({ system })
      expect(w.system ?? 'linux').toBe(system)
      expect((await row(w.id)).own_machine_id).toBe(on?.identity.machineId ?? null)
      if (!on) continue
      expect(await settle(w.id)).toBe('running')
      expect(there.activeRunnerOf(w.id)).toBeDefined()
      expect(cloud.activeRunnerOf(w.id)).toBeUndefined()
      await act(w.id, 'stop')
      expect(await settle(w.id)).toBe('stopped')
      expect((await act(w.id, 'start')).status).toBeOneOf([200, 202])
      expect([await settle(w.id), (await row(w.id)).own_machine_id]).toEqual(['running', on.identity.machineId])
    }
    const audit = (await m.w.t.admin`select details from audit_events where org_id = ${A()} and action = 'workspace.created' order by occurred_at desc limit 3`) as Array<{ details: { system?: string } }>
    expect(audit.map((a) => a.details.system).filter(Boolean).sort()).toEqual(['macos', 'windows'])
  })

  test('the page learns which systems there are, and for each where it can run', async () => {
    expect((await placesFor('size=small')).systems).toEqual(['linux', 'windows', 'macos'])
    expect(short(await placesFor('size=small&system=windows'))).toEqual([['own_machines', null, true]])
    expect(short(await placesFor('size=small'))[0]).toEqual(['cloud', null, true])
    await patch(windows, { paused: true })
    expect(short(await placesFor('size=small&system=windows'))).toEqual([['own_machines', 'paused', true]])
    expect(why(await create({ system: 'windows' }))).toEqual([409, 'no_machine', 'paused'])
    await patch(windows, { paused: false })
  })

  test('never in our cloud, whoever asks and however', async () => {
    expect(why(await create({ system: 'windows', runsOn: 'cloud' }))).toEqual([400, 'validation_failed'])
    expect(why(await create({ system: 'macos', personal: true, repositoryIds: [] }))).toEqual([400, 'validation_failed'])
    await m.flip(false)
    expect(why(await create({ system: 'windows' }))[0]).toBe(403)
    expect(cloud.calls.create).toBe(0)
  })

  test('no container: it is for trusted people, an administrator cannot open it for all, and who is not trusted hears that', async () => {
    const { editor, viewer } = members()
    expect((await m.shown(windows.identity.machineId)).trustedOnly).toBe(true)
    expect((await m.shown(linux.identity.machineId)).trustedOnly).toBe(false)
    expect(why(await patch(windows, { trustedOnly: false }))).toEqual([409, 'no_container'])
    expect(why(await create({ system: 'windows' }, editor))).toEqual([409, 'no_machine', 'not_trusted'])
    expect(short(await placesFor('size=small&system=windows', editor))).toEqual([['own_machines', 'not_trusted', true]])
    expect((await call(members().admin, 'PUT', at(`/machines/${windows.identity.machineId}/people/${editor.userId}`))).status).toBe(204)
    const w = await made({ system: 'windows' }, editor)
    expect((await row(w.id)).own_machine_id).toBe(windows.identity.machineId)
    // for one machine only
    expect(why(await create({ system: 'macos' }, editor))).toEqual([409, 'no_machine', 'not_trusted'])
    expect((await create({ system: 'windows' }, viewer)).status).toBe(403)
    // and nobody of another organisation has any of it
    const theirs = (await patiently(() => call(m.ctx.members.B.owner, 'GET', at('/workspace-places?size=small&system=windows', m.ctx.orgB.id)))).body as WorkspacePlaces
    expect([short(theirs), theirs.systems]).toEqual([[], undefined])
  })

  test('a pool for this repository: a workspace goes there when it has that system, and is told when it has not', async () => {
    const pool = (await patiently(() => call(members().admin, 'POST', at('/machine-pools'), { name: 'Builds', usedBy: 'listed', repositoryIds: [repositoryId] }))).body.pool.id as string
    expect((await patch(linux, { poolId: pool, accepted: true })).status).toBe(200)
    // the pool has Linux only: the Windows one goes to the machine that has it
    expect((await row((await made({ system: 'windows' })).id)).own_machine_id).toBe(windows.identity.machineId)
    expect(why(await create({ system: 'windows', poolId: pool }))).toEqual([409, 'no_machine', 'other_system'])
    expect((await patch(windows, { poolId: pool, accepted: true })).status).toBe(200)
    expect(await row((await made({ system: 'windows' })).id)).toMatchObject({ own_machine_pool_id: pool, own_machine_id: windows.identity.machineId })
    expect(await row((await made({ system: 'linux' })).id)).toMatchObject({ own_machine_pool_id: pool, own_machine_id: linux.identity.machineId })
    // for itself: then it runs there or nowhere, also for a Mac
    expect((await patiently(() => call(members().admin, 'PUT', at(`/machine-pools/${pool}`), { name: 'Builds', usedBy: 'listed', repositoryIds: [repositoryId], onlyHere: true, version: 1, accepted: true }))).status).toBe(200)
    expect(why(await create({ system: 'macos' }))).toEqual([409, 'no_machine', 'other_system'])
    await patiently(() => call(members().admin, 'DELETE', at(`/machine-pools/${pool}`), { accepted: true }))
  })

  test.each(['asked', 'all'] as const)('nobody chose a place, and the only machine with its system is in a pool (%s): it goes there, past the machines of other systems that are in none', async (usedBy) => {
    const pool = (await patiently(() => call(members().admin, 'POST', at('/machine-pools'), { name: 'Windows', usedBy }))).body.pool.id as string
    expect((await patch(windows, { poolId: pool, accepted: true })).status).toBe(200)
    expect(await row((await made({ system: 'windows' })).id)).toMatchObject({ own_machine_pool_id: pool, own_machine_id: windows.identity.machineId })
    expect(await row((await made({ system: 'macos' })).id)).toMatchObject({ own_machine_pool_id: null, own_machine_id: mac.identity.machineId })
    await patiently(() => call(members().admin, 'DELETE', at(`/machine-pools/${pool}`), { accepted: true }))
  })

  test('what works alone is for Linux: a thread of it, an environment, an agent', async () => {
    const res = await call(members().admin, 'POST', at('/environments'), { name: 'x', resourceClass: 'small', timeZone: 'UTC', system: 'windows' })
    expect([res.status, res.status === 201 ? (await row(res.body.environment.workspaceId)).system : null]).toBeOneOf([[400, null], [403, null], [201, 'linux']])
  })

  test('the one machine with its system goes: the workspace does not start anywhere else', async () => {
    const w = await made({ system: 'macos' })
    await settle(w.id)
    await act(w.id, 'stop')
    await settle(w.id)
    const { name } = await m.shown(mac.identity.machineId)
    expect((await patiently(() => call(members().admin, 'DELETE', at(`/machines/${mac.identity.machineId}`), { confirmName: name }))).status).toBeLessThan(300)
    expect((await act(w.id, 'start')).status).toBe(409)
    expect(cloud.activeRunnerOf(w.id)).toBeUndefined()
    expect((await placesFor('size=small')).systems).toEqual(['linux', 'windows'])
  })
})
