/**
 * MCH-9 (#2334): workspaces on a machine that an organisation connected: made, started, stopped, reached and deleted there, and what happens when the machine is
 * away, comes back, or was removed. The machine is the program's own code (apps/own-machine) with made-up runners in the place of Docker's; every request between
 * the two goes over its one connection. With real containers: own-machine/test.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TunnelFailed } from '@nexgile/tunnel'
import { openSystemTunnel } from '../../../../../cloud-runner/src/inner-systems/tunnel.ts'
import { startTestRunner, claimsOf, type TestRunner } from '../../../../test/helpers/test-runner.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { runDueDeletions, type DeletionDeps } from '../../../privacy/deletion-job.ts'
import { privacyMetricsFor } from '../../../privacy/metrics.ts'
import { deleteWorkspaceVolume } from '../../runners/jobs.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { OWN_MACHINES_PROVIDER } from '../../runners/providers/own-machines.ts'
import { MACHINE_PLATFORM_URL } from '../wire/messages.ts'
import { IMAGE, machinesWorld, SELF, until, type Copy, type MachinesWorld, type TestProgram } from './machines-world.ts'

setDefaultTimeout(30_000)

let m: MachinesWorld
let first: Copy
let cloud: FakeRunnerProvider
let there: FakeRunnerProvider
let runner: TestRunner
let program: TestProgram
/** Its container runs, and nobody listens in it yet. */
let isDeaf = false
let n = 0

const A = () => m.ctx.orgA.id
const members = () => m.ctx.members.A
const path = (id = '', tail = '', orgId = A()) => `/api/v1/orgs/${orgId}/workspaces${id && `/${id}`}${tail}`
const call = (who: Person, method: string, to: string, body?: unknown, headers?: Record<string, string>) => first.app.call(who, method, to, body, headers)

beforeAll(async () => {
  cloud = new FakeRunnerProvider()
  runner = await startTestRunner()
  there = new FakeRunnerProvider({ endpoint: () => (isDeaf ? { rpcUrl: 'ws://127.0.0.1:9/rpc', healthUrl: 'http://127.0.0.1:9/health' } : runner.endpoint()) })
  m = await machinesWorld('mws', { cloud, runners: { startTimeoutSeconds: 20, stopGraceSeconds: 1, orphanGraceSeconds: 300, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } })
  first = m.copies[0]!
  program = await m.program({ name: 'press-shop', runners: there })
  await until(async () => (await m.shown(program.identity.machineId)).state === 'works')
})
afterAll(async () => {
  await m?.close()
  cloud?.close()
  there?.close()
  runner?.close()
})
afterEach(() => m?.network.mend())

const row = async (id: string) => ((await m.w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>)[0]!
const events = async (id: string) => ((await m.w.t.admin`select to_state, reason from workspace_events where workspace_id = ${id} and to_state is not null order by at, id`) as Array<{ to_state: string; reason: string }>).map((e) => `${e.to_state}:${e.reason}`)
const leftovers = async () => (await m.w.t.admin`select kind, ref from own_machine_leftovers where machine_id = ${program.identity.machineId} order by created_at, id`) as Array<{ kind: string; ref: string }>
const audited = async (action: string, targetId: string) => ((await m.w.t.admin`select details from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((e) => e.details)

/** A repository of the organisation; its id. */
async function repository(orgId = A()): Promise<string> {
  const [id, installation, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(m.w.clock.now)]
  const name = `mws-${Bun.randomUUIDv7().slice(-10)}`
  await m.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${orgId}, 'github', ${String(Math.floor(Math.random() * 1e12))}, ${name}, 'organization', 'selected', ${at}, ${at})`
  await m.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${installation}, 'github', ${String(Math.floor(Math.random() * 1e12))}, ${`${name}/app`}, 'main', true, ${`https://github.com/${name}/app`}, ${`https://github.com/${name}/app.git`}, ${at})`
  return id
}

const drop = async (who: Person, id: string) => call(who, 'DELETE', path(id), { confirmName: (await row(id)).name })

/** Every machine that has a connection was heard of at the clock's time. */
const heard = () =>
  until(async () => {
    const old = (await m.w.t.admin`select 1 from own_machines where line_id is not null and removed_at is null and line_seen_at < ${new Date(m.w.clock.now - 1_000)}`) as unknown[]
    return old.length === 0
  })

/** Everybody may create workspaces again: there are so many an hour. */
async function nextHour(): Promise<void> {
  m.w.clock.now += 3_600_000
  await heard()
}

async function create(who: Person, body: Record<string, unknown> = {}, orgId = A()): Promise<Answer> {
  const asked = { name: `there-${++n}`, repositoryIds: [await repository(orgId)], runsOn: 'own_machines', ...body }
  const res = await call(who, 'POST', path('', '', orgId), asked)
  if (res.status !== 429) return res
  await nextHour()
  return call(who, 'POST', path('', '', orgId), asked)
}

/** The runner of the workspace says hello, as the real one does when it starts. */
async function register(id: string, provider = there, by = program): Promise<{ status: number; body: any }> {
  const hello = await by.ask(id, 'POST', '/internal/v1/runner/register', { headers: { authorization: `Bearer ${provider.bootstrapTokenOf(id)}` }, body: { protocolVersion: 1, runnerVersion: '1.0.0' } })
  if (hello.status === 200) sessions.set(id, hello.body.sessionToken)
  return hello
}
/** With what each runner speaks since it said hello. */
const sessions = new Map<string, string>()

/** Until the workspace settles, or `rounds` are over. A second goes by between two. */
async function settle(id: string, { rounds = 20, registers = true, orgId = A() } = {}): Promise<string> {
  let result = 'gone'
  const known = new Set<string>()
  for (let i = 0; i < rounds; i++) {
    result = await first.runners.reconciler!.reconcileOne(orgId, id)
    if (result === 'settled' || result === 'gone') return result
    const active = registers ? there.activeRunnerOf(id) : undefined
    if (active?.phase === 'running' && !known.has(active.providerRef)) {
      known.add(active.providerRef)
      await register(id)
    }
    m.w.clock.now += 1_000
  }
  return result
}

async function running(who: Person = members().editor, body: Record<string, unknown> = {}): Promise<string> {
  const res = await create(who, body)
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const { id } = res.body.workspace
  await settle(id)
  if ((await row(id)).state !== 'running') throw new Error(`${id} is ${(await row(id)).state}: ${(await events(id)).join(' ')} ${JSON.stringify(program.logs.filter((l) => l.level === 'warn').at(-1))}`)
  return id
}

const echo = (id: string, ...args: unknown[]) => first.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: id }, 'test:echo', args, { service: 'test', timeoutMs: 5_000, actingFor: { userId: members().owner.userId } })

/** The cable is out until `then` is done, and the page says away. */
async function away<T>(then: () => Promise<T>, one = program): Promise<T> {
  m.network.cut()
  await until(() => first.machines.hub.heldLine(one.identity.machineId) === null && !one.line.isConnected)
  try {
    return await then()
  } finally {
    m.network.mend()
    if (!(await one.line.connected(8_000))) throw new Error('the machine did not come back')
    await heard()
  }
}

/** While the first machine takes nothing new. */
async function alone<T>(then: () => Promise<T>): Promise<T> {
  const pause = (paused: boolean) => call(members().admin, 'PATCH', `/api/v1/orgs/${A()}/machines/${program.identity.machineId}`, { paused })
  expect((await pause(true)).status).toBe(200)
  try {
    return await then()
  } finally {
    await pause(false)
  }
}
const leave = async (other: TestProgram, name: string) => {
  expect((await call(members().admin, 'DELETE', `/api/v1/orgs/${A()}/machines/${other.identity.machineId}`, { confirmName: name })).status).toBe(204)
  await other.stop()
}

describe('a workspace on a machine', () => {
  test('is made, starts, is reached, stops, starts again and is deleted there, and nothing of it is in our cloud', async () => {
    const { editor, admin } = members()
    const before = cloud.calls.create
    const made = await create(editor, { resourceClass: 'medium' })
    expect([made.status, made.body.workspace.state, made.body.workspace.runsOn]).toEqual([201, 'pending', { kind: 'own_machines', state: 'works', since: null }])
    const { id } = made.body.workspace
    expect((await audited('workspace.created', id))[0]).toMatchObject({ machine_id: program.identity.machineId })
    // who the machine is, is for owners and admins
    expect((await call(admin, 'GET', path(id))).body.workspace.runsOn).toEqual({ kind: 'own_machines', state: 'works', since: null, machine: { id: program.identity.machineId, name: 'press-shop' } })

    // it runs only once its runner said hello through the machine's connection
    await settle(id, { registers: false, rounds: 6 })
    expect((await row(id)).state).toBe('starting')
    const hello = await register(id)
    expect([hello.status, hello.body.platform.jwksUrl]).toEqual([200, `${MACHINE_PLATFORM_URL}/internal/v1/jwks.json`])
    await settle(id, { registers: false })
    expect(await row(id)).toMatchObject({ state: 'running', provider: OWN_MACHINES_PROVIDER, own_machine_id: program.identity.machineId })
    // where it pushes in a person's name: its own way to this service
    const pushes = await program.ask(id, 'POST', '/internal/v1/runner/person-git', { headers: { authorization: `Bearer ${hello.body.sessionToken}` }, body: { userId: null } })
    expect([pushes.status, pushes.body.pushBase]).toEqual([200, `${MACHINE_PLATFORM_URL}/api/v1/git-person`])
    const { spec } = there.activeRunnerOf(id)!
    expect(spec).toMatchObject({ orgId: A(), workspaceId: id, image: IMAGE, resourceClass: 'medium', env: { NEXGILE_PLATFORM_URL: MACHINE_PLATFORM_URL } })
    expect(Object.keys(spec.env).filter((k) => k.startsWith('OTEL_') || k === 'NEXGILE_EGRESS_PRIVATE_ALLOW')).toEqual([])

    // a call and its answer, with the token of this workspace
    const seen = runner.tokens.length
    expect(await echo(id, 'ä', { n: 1 })).toEqual(['ä', { n: 1 }])
    expect(claimsOf(runner.tokens[seen]!)).toMatchObject({ aud: `nexgile-runner:${id}` })

    expect((await call(editor, 'POST', path(id, '/stop'))).status).toBe(200)
    await settle(id)
    expect([(await row(id)).state, there.activeRunnerOf(id)]).toEqual(['stopped', undefined])
    const old = there.runnersOf(id)[0]!.spec.runnerInstanceId
    there.writeFile(id, 'notes.md', 'kept')
    expect((await call(editor, 'POST', path(id, '/start'))).status).toBe(200)
    await settle(id)
    expect((await row(id)).state).toBe('running')
    expect([there.activeRunnerOf(id)!.spec.runnerInstanceId === old, there.readFile(id, 'notes.md')]).toEqual([false, 'kept'])

    expect((await drop(editor, id)).status).toBe(202)
    await settle(id)
    expect([(await row(id)).state, there.runnersOf(id).length, there.volumes.has(there.volumeRefOf(id))]).toEqual(['deleted', 0, true])
    expect(await deleteWorkspaceVolume({ runners: first.runners, keys: m.w.deps.keys, auditSink: m.w.deps.auditSink }, A(), id, { db: m.w.t.db, log: first.log.logger })).toBe('deleted')
    expect(there.volumes.has(there.volumeRefOf(id))).toBe(false)
    expect(cloud.calls.create).toBe(before)
  })

  test('two machines: a workspace says on which one it is, and goes back to its own disk, however much room the other one has', async () => {
    const { editor, admin } = members()
    const id = await running()
    there.writeFile(id, 'notes.md', 'here')
    expect((await call(editor, 'POST', path(id, '/stop'))).status).toBe(200)
    await settle(id)
    const its = new FakeRunnerProvider()
    const roomy = await m.program({ name: 'roomy', runners: its, self: { facts: { ...SELF.facts, processors: 128, memoryMiB: 1_048_576 } } })
    const next = (await create(editor)).body.workspace.id as string
    try {
      const nameOf = async (one: string) => (await call(admin, 'GET', path(one))).body.workspace.runsOn.machine.name
      expect([await nameOf(id), await nameOf(next)]).toEqual(['press-shop', 'roomy'])
      expect((await call(editor, 'POST', path(id, '/start'))).status).toBe(200)
      await settle(id)
      expect([(await row(id)).state, await nameOf(id), there.readFile(id, 'notes.md'), its.runnersOf(id)]).toEqual(['running', 'press-shop', 'here', []])
      await settle(next, { registers: false, rounds: 4 })
      expect([its.runnersOf(next).length, there.runnersOf(next)]).toEqual([1, []])
    } finally {
      for (const one of [id, next]) {
        await drop(editor, one)
        await settle(one)
      }
      await leave(roomy, 'roomy')
    }
  })

  test('a runner that does not listen yet is tried again until it does, and what it says first arrives', async () => {
    const { editor } = members()
    const { id } = (await create(editor)).body.workspace
    await settle(id)
    isDeaf = true
    try {
      const inst = first.runners.providerOf({ orgId: A(), ownMachineId: program.identity.machineId })!
      const { endpoint } = await inst.status(there.activeRunnerOf(id)!.providerRef)
      const refused = await fetch(endpoint!.rpcUrl.replace('ws:', 'http:'), { headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': Buffer.from('0123456789abcdef').toString('base64') } })
      expect(refused.status).toBe(502)
      const answer = echo(id, 'at last')
      await Bun.sleep(400)
      isDeaf = false
      expect(await answer).toEqual(['at last'])
    } finally {
      isDeaf = false
      await drop(editor, id)
      await settle(id)
    }
  })
})

describe('where a new workspace runs', () => {
  test('our cloud, unless somebody chose the machines; a personal one always there', async () => {
    const { editor } = members()
    const before = cloud.calls.create
    const plain = await create(editor, { runsOn: undefined })
    expect([plain.status, plain.body.workspace.runsOn]).toEqual([201, undefined])
    await settle(plain.body.workspace.id)
    expect([cloud.calls.create, (await row(plain.body.workspace.id)).own_machine_id]).toEqual([before + 1, null])
    expect((await create(editor, { runsOn: 'cloud' })).body.workspace.runsOn).toBeUndefined()
    expect((await create(editor, { runsOn: 'own_machines', personal: true, repositoryIds: [] })).status).toBe(400)
    expect((await create(editor, { runsOn: 'moon' })).status).toBe(400)
    // the machine is chosen by the organisation's rules, never named by a person
    expect((await create(editor, { runsOn: 'own_machines', machineId: program.identity.machineId })).status).toBe(400)
  })

  test('where the installation has no cloud of ours, the machines, without a choice', async () => {
    const own = await m.copy({ cloud: null })
    try {
      const { owner } = members()
      const at = (method: string, to: string, body?: unknown) => own.app.call(owner, method, to, body)
      expect((await at('GET', `/api/v1/orgs/${A()}/workspace-places`)).body.items).toEqual([{ kind: 'own_machines', problem: null, isUsual: true, cards: [] }])
      const made = await at('POST', path(), { name: 'nowhere-else', repositoryIds: [await repository()] })
      expect([made.status, made.body.workspace.runsOn]).toEqual([201, { kind: 'own_machines', state: 'works', since: null, machine: { id: program.identity.machineId, name: 'press-shop' } }])
      const asked = await at('POST', path(), { name: 'cloud-please', repositoryIds: [await repository()], runsOn: 'cloud' })
      expect([asked.status, asked.body.error.details]).toEqual([503, { reason: 'runner_provider_not_configured' }])
      // its reconciler works without a provider of ours
      const { id } = made.body.workspace
      for (let i = 0; i < 6; i++) {
        await own.runners.reconciler!.reconcileOne(A(), id)
        if (there.activeRunnerOf(id)?.phase === 'running') await register(id)
        m.w.clock.now += 1_000
      }
      expect((await row(id)).state).toBe('running')
      expect((await at('DELETE', path(id), { confirmName: 'nowhere-else' })).status).toBe(202)
      await settle(id)
    } finally {
      own.stop()
    }
  })

  test('a viewer makes none, and an organisation without a machine hears that it has none', async () => {
    expect((await create(members().viewer)).status).toBe(403)
    const none = await create(m.ctx.members.B.owner, {}, m.ctx.orgB.id)
    expect([none.status, none.body.error.details]).toEqual([409, { reason: 'no_machine', problem: 'none' }])
    expect((await create(members().owner, {}, m.ctx.orgB.id)).status).toBe(404)
  })

  test('with the switch off nobody can choose a machine, and a workspace there can still be stopped and deleted', async () => {
    const id = await running()
    await m.flip(false)
    try {
      const res = await create(members().editor)
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      await until(() => !program.line.isConnected, 15_000, 'the end of the connection')
      expect((await drop(members().editor, id)).status).toBe(202)
      m.w.clock.now += 60_000
      await settle(id)
      expect((await row(id)).state).toBe('deleted')
    } finally {
      await m.flip(true)
    }
    await until(() => program.line.isConnected, 15_000)
    await heard()
    await until(async () => (await leftovers()).length === 0)
    expect(there.runnersOf(id)).toEqual([])
  })

  test('two at once do not both get the last place', async () => {
    const small = await m.program({ name: 'small', runners: new FakeRunnerProvider(), self: { facts: { ...SELF.facts, memoryMiB: 4_096 } } })
    await nextHour() // not in the middle of one of the two, for which the machine would be away
    await alone(async () => {
      const both = await Promise.all([create(members().editor), create(members().owner)])
      expect(both.map((r) => r.status).sort()).toEqual([201, 409])
      expect(both.find((r) => r.status === 409)!.body.error.details).toEqual({ reason: 'no_machine', problem: 'full' })
    })
    await leave(small, 'small')
  })

  test('a disk with too little room is no machine that is full: a person reads which of the two it is, and a smaller size fits', async () => {
    const { editor } = members()
    let free = 14
    const report = () => ({ load: { processors: 1, memory: 1, disk: 80, diskFreeGiB: free } })
    const narrow = await m.program({ name: 'narrow', runners: new FakeRunnerProvider(), self: { facts: { ...SELF.facts, memoryMiB: 10_240 } }, report })
    await nextHour()
    await alone(async () => {
      const why = async (resourceClass: string) => {
        const { items } = (await call(editor, 'GET', `/api/v1/orgs/${A()}/workspace-places?size=${resourceClass}`)).body
        return items.find((i: { kind: string }) => i.kind === 'own_machines').problem
      }
      expect([await why('small'), await why('medium')]).toEqual([null, 'disk'])
      const refused = await create(editor, { resourceClass: 'medium' })
      expect([refused.status, refused.body.error.details, refused.body.error.message]).toEqual([
        409,
        { reason: 'no_machine', problem: 'disk' },
        "The organisation's machines have too little free disk for a workspace of this size. Choose a smaller size, or choose our cloud.",
      ])
      expect((await create(editor, { resourceClass: 'small' })).status).toBe(201)
      free = 20
      await until(async () => (await why('medium')) === null, 15_000, 'the room on the disk')
      expect((await create(editor, { resourceClass: 'medium' })).status).toBe(201)
      // its memory is given out now, which more room on the disk does not change: it is full
      expect([await why('small'), await why('medium')]).toEqual([null, 'full'])
      free = 3
      await until(async () => (await why('small')) === 'disk', 15_000, 'the disk without room')
      expect(await why('medium')).toBe('full')
    })
    await leave(narrow, 'narrow')
  })
})

describe('the machine is away', () => {
  test('a running workspace goes on there, is said to be away, and is reached again when it is back', async () => {
    const { editor } = members()
    const id = await running()
    const { providerRef } = there.activeRunnerOf(id)!
    await away(async () => {
      m.w.clock.now += 45_000
      expect((await call(editor, 'GET', path(id))).body.workspace).toMatchObject({ state: 'running', runsOn: { kind: 'own_machines', state: 'away' } })
      expect((await call(editor, 'GET', path(id))).body.workspace.runsOn.machine).toBeUndefined()
      expect(await first.runners.reconciler!.reconcileOne(A(), id)).not.toBe('gone')
      const refused = await echo(id).then(() => null, (err: { reason?: string; detail?: string }) => [err.reason, err.detail])
      expect(refused).toEqual(['workspace_unavailable', 'machine_away'])
      const start = await call(editor, 'POST', path(id, '/start'))
      expect([start.status, start.body.error.details]).toEqual([409, { reason: 'machine_away' }])
      // an hour: nothing of it is given up
      for (let i = 0; i < 12; i++) {
        m.w.clock.now += 5 * 60_000
        await first.runners.reconciler!.reconcileOne(A(), id)
      }
      expect((await row(id)).state).toBe('running')
    })
    expect(there.activeRunnerOf(id)!.providerRef).toBe(providerRef)
    expect((await row(id)).state).toBe('running')
    expect(await echo(id, 1)).toEqual([1])
  })

  test('one that is starting waits for it, and fails with words when it stays away; a press on Start brings it back', async () => {
    const { editor } = members()
    const { id } = (await create(editor)).body.workspace
    await away(async () => {
      m.w.clock.now += 45_000
      await settle(id, { rounds: 4 })
      expect((await row(id)).state).not.toBe('failed')
      m.w.clock.now += 60_000
      await settle(id, { rounds: 4 })
      expect(await row(id)).toMatchObject({ state: 'failed', state_reason: 'machine_away' })
      const start = await call(editor, 'POST', path(id, '/start'))
      expect([start.status, start.body.error.details]).toEqual([409, { reason: 'machine_away' }])
    })
    expect((await call(editor, 'POST', path(id, '/start'))).status).toBe(200)
    await settle(id)
    expect((await row(id)).state).toBe('running')
  })

  test('a new one is refused, with what can be done; nothing is made', async () => {
    const before = (await m.w.t.admin`select count(*)::int as n from workspaces`)[0].n
    await away(async () => {
      m.w.clock.now += 45_000
      const res = await create(members().editor)
      expect([res.status, res.body.error.details]).toEqual([409, { reason: 'no_machine', problem: 'away' }])
    })
    expect((await m.w.t.admin`select count(*)::int as n from workspaces`)[0].n).toBe(before)
  })

  test('stopped and deleted meanwhile: nobody waits, and what is left there goes when it is back', async () => {
    const { editor } = members()
    const [gone, stopped] = [await running(), await running()]
    await away(async () => {
      m.w.clock.now += 45_000
      expect((await drop(editor, gone)).status).toBe(202)
      await settle(gone, { rounds: 6 })
      expect((await row(gone)).state).toBe('deleted')
      expect(await deleteWorkspaceVolume({ runners: first.runners, keys: m.w.deps.keys, auditSink: m.w.deps.auditSink }, A(), gone, { db: m.w.t.db, log: first.log.logger })).toBe('deleted')
      expect((await leftovers()).map((l) => l.kind).sort()).toEqual(['resources', 'runner', 'volume'])
      expect(there.runnersOf(gone)).toHaveLength(1)
      expect((await call(editor, 'POST', path(stopped, '/stop'))).status).toBe(200)
      await settle(stopped, { rounds: 6 })
    })
    await until(async () => (await leftovers()).length === 0)
    expect([there.runnersOf(gone).length, there.volumes.has(there.volumeRefOf(gone))]).toEqual([0, false])
    await settle(stopped)
    expect([(await row(stopped)).state, there.activeRunnerOf(stopped)]).toEqual(['stopped', undefined])
  })

  test('a runner that died meanwhile is started again when the machine is back', async () => {
    const id = await running()
    const old = there.activeRunnerOf(id)!
    await away(async () => {
      m.w.clock.now += 45_000
      there.kill(old.providerRef)
      await first.runners.reconciler!.reconcileOne(A(), id)
    })
    await settle(id)
    expect([(await row(id)).state, there.activeRunnerOf(id)!.providerRef === old.providerRef]).toEqual(['running', false])
  })

  test('a delete that comes while the machine still wakes the workspace leaves nothing behind', async () => {
    const id = await running()
    await call(members().editor, 'POST', path(id, '/stop'))
    await settle(id)
    await call(members().editor, 'POST', path(id, '/start'))
    there.hang('wake')
    const wakes = there.calls.wake
    const waking = (async () => {
      while (there.calls.wake === wakes) await first.runners.reconciler!.reconcileOne(A(), id)
    })()
    await until(() => there.calls.wake > wakes)
    const dropped = drop(members().editor, id)
    await Bun.sleep(100)
    there.release('wake')
    await waking
    expect((await dropped).status).toBe(202)
    await settle(id, { registers: false })
    expect([(await row(id)).state, there.runnersOf(id).length]).toEqual(['deleted', 0])
  })
})

describe('what a machine may not', () => {
  test('what its administrator does not list is not reached through us either: the way to the systems of a relay is closed there, also for a runner with a good token', async () => {
    const id = await running()
    let token = sessions.get(id)!
    const asked = async (base: string) => {
      try {
        const line = await openSystemTunnel({ baseUrl: base, token: () => token, retryMs: [] }, { host: 'packages.acme.internal', port: 8081, person: null })
        line.destroy()
        return 'open'
      } catch (err) {
        return err instanceof TunnelFailed ? err.code : String(err)
      }
    }
    const inside = await program.gatewayOf(id)
    // the token is good on this way, and the address is there for the runners of our cloud: a platform that let the request in would answer in words (`turned_off`)
    const fresh = await program.ask(id, 'POST', '/internal/v1/runner/refresh', { headers: { authorization: `Bearer ${token}` }, body: {} })
    expect(fresh.status).toBe(200)
    token = fresh.body.sessionToken
    expect(await asked(inside)).toBe('cut')
    // and from outside that token opens nothing
    expect(await asked(`http://127.0.0.1:${first.servers.internal!.port}`)).toBe('cut')
  })

  test('a token of a runner opens nothing from another machine, nor from outside, and one of the cloud nothing from a machine', async () => {
    const id = await running()
    const other = await m.program({ name: 'office', runners: new FakeRunnerProvider() })
    await call(members().editor, 'POST', path(id, '/stop'))
    await settle(id)
    await call(members().editor, 'POST', path(id, '/start'))
    await settle(id, { registers: false, rounds: 6 })
    // the token of a runner that has not said hello yet
    expect([(await register(id, there, other)).status, (await register(id, there, other)).body.error.details]).toEqual([401, { reason: 'token_invalid' }])
    const headers = { authorization: `Bearer ${there.bootstrapTokenOf(id)}`, 'content-type': 'application/json' }
    const outside = await first.app.internalApp.app.request('/internal/v1/runner/register', { method: 'POST', headers, body: JSON.stringify({ protocolVersion: 1, runnerVersion: '1.0.0' }) })
    expect(outside.status).toBe(401)
    expect((await register(id)).status).toBe(200)
    await settle(id, { registers: false })
    expect((await row(id)).state).toBe('running')

    const inCloud = (await create(members().editor, { runsOn: 'cloud' })).body.workspace.id
    await settle(inCloud, { registers: false, rounds: 4 })
    expect((await register(inCloud, cloud)).status).toBe(401)
    await leave(other, 'office')
  })

  test('a runner that a machine says it has, of another organisation or of nobody, is not touched by us; one of ours that nobody knows is removed there', async () => {
    const foreign = { workspaceId: Bun.randomUUIDv7(), runnerInstanceId: Bun.randomUUIDv7() }
    const id = await running()
    const inCloud = (await create(members().editor, { runsOn: 'cloud' })).body.workspace.id
    await settle(inCloud)
    const cloudRunner = cloud.runnersOf(inCloud)[0]!
    // the machine names a runner of our cloud as its own
    there.strays.set('stray-cloud', { providerRef: 'stray-cloud', workspaceId: inCloud, runnerInstanceId: cloudRunner.spec.runnerInstanceId })
    there.strays.set('stray-nobody', { providerRef: 'stray-nobody', ...foreign })
    const deleted = cloud.calls.delete
    for (let i = 0; i < 3; i++) {
      await first.runners.reconciler!.sweepOrphans()
      m.w.clock.now += 6 * 60_000
      await heard()
    }
    expect([cloud.calls.delete, cloud.runnersOf(inCloud).length, there.activeRunnerOf(id) !== undefined]).toEqual([deleted, 1, true])
    expect([...there.strays.keys()]).toEqual([])
    expect((await row(inCloud)).state).toBe('running')
  })
})

describe('the machine was removed', () => {
  test('its workspaces say so, cannot start and can be deleted; nobody asks the machine for anything', async () => {
    const { editor, admin } = members()
    const its = new FakeRunnerProvider({ endpoint: () => runner.endpoint() })
    const second = await m.program({ name: 'old-laptop', runners: its })
    const [on, off] = await alone(async () => [(await create(editor)).body.workspace.id as string, (await create(editor)).body.workspace.id as string] as const)
    for (const id of [on, off]) {
      expect((await row(id)).own_machine_id).toBe(second.identity.machineId)
      await settle(id, { registers: false, rounds: 6 })
      expect((await register(id, its, second)).status).toBe(200)
      await settle(id, { registers: false })
      expect((await row(id)).state).toBe('running')
    }
    await call(editor, 'POST', path(off, '/stop'))
    await settle(off)
    expect((await call(admin, 'DELETE', `/api/v1/orgs/${A()}/machines/${second.identity.machineId}`, { confirmName: 'old-laptop' })).status).toBe(204)
    const asked = { ...its.calls }
    await settle(on)
    expect(await row(on)).toMatchObject({ state: 'failed', state_reason: 'machine_removed' })
    for (const id of [on, off]) {
      const start = await call(editor, 'POST', path(id, '/start'))
      expect([start.status, start.body.error.details]).toEqual([409, { reason: 'machine_removed' }])
      expect((await call(editor, 'GET', path(id))).body.workspace.runsOn).toMatchObject({ kind: 'own_machines', state: 'removed' })
      expect((await drop(editor, id)).status).toBe(202)
      await settle(id)
      expect((await row(id)).state).toBe('deleted')
      expect(await deleteWorkspaceVolume({ runners: first.runners, keys: m.w.deps.keys, auditSink: m.w.deps.auditSink }, A(), id, { db: m.w.t.db, log: first.log.logger })).toBe('deleted')
    }
    expect(its.calls).toEqual(asked)
    its.close()
  })
})

test('an organisation that is deleted: what it has on its machines goes too, and then the machine is nobody\'s', async () => {
  const { ctx } = m
  const owner = ctx.members.B.owner
  const its = new FakeRunnerProvider({ endpoint: () => runner.endpoint() })
  const program = await m.program({ name: 'cellar', runners: its, key: (await m.key(owner, {}, ctx.orgB.id)).key })
  const made = await create(owner, {}, ctx.orgB.id)
  expect(made.status).toBe(201)
  const { id } = made.body.workspace
  await settle(id, { registers: false, rounds: 6, orgId: ctx.orgB.id })
  expect((await register(id, its, program)).status).toBe(200)
  await settle(id, { registers: false, orgId: ctx.orgB.id })
  expect((await row(id)).state).toBe('running')
  const snapshot = await first.machines.runners.providerFor({ orgId: ctx.orgB.id, machineId: program.identity.machineId }).snapshotVolume(its.volumeRefOf(id), 'manual', { 'nexgile:org-id': ctx.orgB.id, 'nexgile:workspace-id': id, 'nexgile:reason': 'manual' })
  expect([...program.snapshots.keys()]).toEqual([snapshot.id])

  // only somebody who signed in a moment ago may
  await m.later(0)
  const asked = await call(ctx.members.B.owner, 'DELETE', `/api/v1/orgs/${ctx.orgB.id}`, { confirmSlug: ctx.orgB.slug })
  expect(asked.status).toBe(202)
  const { deps } = first.app
  const deletion: DeletionDeps = {
    db: deps.db, config: deps.config, logger: deps.logger, auditSink: deps.auditSink, now: () => m.w.clock.now, runners: first.runners, snapshots: null, storageDeletion: deps.storageDeletion,
    keys: deps.keys, git: { client: { request: async () => ({}) }, signer: { jwt: async () => 'made-up', auth: async () => ({ kind: 'jwt', jwt: 'made-up', again: async () => null }) } } as never, metrics: privacyMetricsFor(new MetricsRegistry()),
  }
  const sweep = (days: number) => runDueDeletions(deletion, new Date(m.w.clock.now + days * 86_400_000), deps.logger, { only: asked.body.requestId })
  // the connection breaks meanwhile: the end waits a week for the machine, and the machine is let in, or nothing on it could be deleted
  await away(async () => {
    m.w.clock.now += 45_000
    expect(await sweep(8)).toEqual({ done: 0, failed: 0, waiting: 1, cancelled: 0 })
  }, program)
  expect(await sweep(8.1)).toEqual({ done: 1, failed: 0, waiting: 0, cancelled: 0 })
  expect([its.runners.size, its.volumes.size, program.snapshots.size]).toEqual([0, 0, 0])
  for (const table of ['own_machines', 'own_machine_keys', 'own_machine_certificates', 'own_machine_people', 'own_machine_leftovers', 'workspaces']) {
    expect([table, (await m.w.t.admin.unsafe(`select count(*)::int as n from ${table} where org_id = '${ctx.orgB.id}'`))[0].n]).toEqual([table, 0])
  }
  await until(() => program.refusals.includes('certificate_unknown'), 15_000)
  its.close()
})
