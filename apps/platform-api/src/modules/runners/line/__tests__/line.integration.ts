/** TIM-4: the line for a workspace against PostgreSQL. Run by `bun run test:platform runners/line` with TEST_DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { WorkspaceUnavailableError } from '../../errors.ts'
import type { LineRank } from '../order.ts'
import { MOVES_UP_AFTER_MS } from '../order.ts'
import { FORGOTTEN_MS, leaveLine, NOT_BEGUN_MS } from '../store.ts'
import { getWorkspace } from '../../store.ts'
import { lineWorld, WORK_JOB, type LineWorld } from './line-world.ts'

let l: LineWorld
let acme: { orgId: string; owner: Person }
const projects: string[] = []
const agents: string[] = []

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Acme')
  for (const name of ['Shop', 'Stock', 'Billing', 'Returns']) {
    projects.push(await l.project(acme, name))
    agents.push(await l.agentWorkspace(acme, projects.at(-1)!))
  }
}, 60_000)
afterAll(() => l?.close())

/** Every workspace stopped, nobody in line, no job left. */
beforeEach(async () => {
  l.w.clock.now = Date.now()
  await l.w.t.admin`delete from workspace_line`
  await l.w.t.admin`delete from jobs where kind like 'runner%' or kind = ${WORK_JOB}`
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', last_active_at = null, state_changed_at = ${new Date(l.w.clock.now - 3_600_000)}, provider_ref = null where desired_state <> 'deleted'`
  l.provider.runners.clear()
  l.provider.most = 0
  l.provider.mostOf.clear()
  l.began.length = l.ended.length = 0
  l.said.busy.clear()
  l.said.open.clear()
  l.limits.maxRunning = 1
  l.limits.maxRunners = 1_000
  l.flag.on = true
})

const ask = (server: { runners: { line: LineWorld['w'] extends never ? never : ReturnType<LineWorld['services']>['line'] } }, i: number, subject: string, o: { rank?: LineRank; userId?: string | null; kind?: 'chat' | 'run' } = {}) =>
  server.runners.line.take(acme.orgId, agents[i]!, l.request({ orgId: acme.orgId, workspaceId: agents[i]!, subject, ...o }))
const look = (server: { runners: ReturnType<LineWorld['services']> }) => l.w.t.db.withOrg(acme.orgId, (tx) => server.runners.line.look(tx), { name: 'test' })
const states = async () => Object.fromEntries(((await l.w.t.admin`select subject, state from workspace_line where org_id = ${acme.orgId} order by asked_at, id`) as Array<{ subject: string; state: string }>).map((r) => [r.subject, r.state]))
const resumed = async () => ((await l.w.t.admin`select payload from jobs where kind = ${WORK_JOB} order by created_at, id`) as Array<{ payload: { subject: string } }>).map((r) => r.payload.subject)
const settle = async (server: { runners: ReturnType<LineWorld['services']> }) => {
  for (let i = 0; i < 6; i++) await server.runners.reconciler!.pass()
}
const end = (server: { runners: ReturnType<LineWorld['services']> }, subject: string) => l.w.t.db.withOrg(acme.orgId, (tx) => server.runners.line.leave(tx, subject), { name: 'test' })

describe('a workspace that is started and stopped within a moment', () => {
  test('is looked at again after its last change, and many calls at once make one job', async () => {
    const { kick } = l.services()
    const jobs = async () => ((await l.w.t.admin`select status from jobs where kind = 'runner.reconcile' order by status`) as Array<{ status: string }>).map((r) => r.status)
    // the beginning of a tenth of a second, for which calls are taken together
    await Bun.sleep(101 - (Date.now() % 100))
    for (let i = 0; i < 5; i++) await kick(acme.orgId, agents[0]!)
    expect((await jobs()).length).toBeLessThanOrEqual(3)
    await l.w.t.admin`delete from jobs where kind = 'runner.reconcile'`
    for (const status of ['done', 'running'] as const) {
      await Bun.sleep(101 - (Date.now() % 100))
      await kick(acme.orgId, agents[0]!)
      await l.w.t.admin`update jobs set status = ${status}, finished_at = ${status === 'done' ? new Date() : null}, locked_by = ${status === 'done' ? null : 'test'}, locked_until = ${status === 'done' ? null : new Date(Date.now() + 60_000)} where kind = 'runner.reconcile'`
      await kick(acme.orgId, agents[0]!)
      expect(await jobs()).toEqual([status, 'queued'].sort())
      await l.w.t.admin`delete from jobs where kind = 'runner.reconcile'`
    }
  })
})

describe('a workspace that is asked for with every message', () => {
  test('is looked after when it has to start, and not any more once it runs', async () => {
    const server = { runners: l.services() }
    const looks = async () => (await l.w.t.admin`delete from jobs where kind = 'runner.reconcile' returning id`).length
    expect(await ask(server, 0, 'first')).toMatchObject({ state: 'started', isNew: true })
    expect(await looks()).toBeGreaterThan(0)
    // it does not run yet: whoever comes now gets it its step
    expect(await ask(server, 0, 'while it starts')).toMatchObject({ state: 'started', isNew: false })
    expect(await looks()).toBeGreaterThan(0)
    await l.w.t.admin`update workspaces set state = 'running' where id = ${agents[0]!}`
    for (const subject of ['first', 'while it starts', 'another']) expect(await ask(server, 0, subject)).toEqual({ state: 'started', isNew: false })
    expect(await looks()).toBe(0)
  })
})

describe('a workspace that somebody stops and something wakes before it has stopped', () => {
  test('the audit log names who woke it, and not who had started it before', async () => {
    const { runners } = { runners: l.services() }
    const [id, orgId] = [agents[0]!, acme.orgId]
    expect(await runners.wake(orgId, id, 'scheduled', { actor: { type: 'system', id: 'first' } })).toBe('woken')
    await l.w.t.admin`update workspaces set state = 'running' where id = ${id}`
    await l.w.t.db.withOrg(orgId, async (tx) => runners.requestStop(tx, (await getWorkspace(tx, id))!, 'api_stop'), { name: 'test' })
    await runners.wake(orgId, id, 'github_event', { actor: { type: 'webhook', id: 'second' } })
    const started = (await l.w.t.admin`select actor_type, actor_id, details from audit_events where action = 'workspace.started' and target_id = ${id} order by occurred_at, id`) as Array<{ actor_type: string; actor_id: string; details: unknown }>
    expect(started.slice(-2)).toEqual([
      { actor_type: 'system', actor_id: 'first', details: { reason: 'scheduled', from_state: 'stopped' } },
      { actor_type: 'webhook', actor_id: 'second', details: { reason: 'github_event', from_state: 'running' } },
    ])
  })
})

describe('one workspace for the whole organisation', () => {
  test('five requests of three projects all end, in order, and nobody asks twice', async () => {
    const server = l.server({ workMs: () => 5 })
    const asked = [[0, 'q1'], [1, 'q2'], [2, 'q3'], [0, 'q4'], [1, 'q5']] as const
    const answers = []
    for (const [i, subject] of asked) {
      answers.push(await server.ask(acme.orgId, agents[i]!, l.request({ orgId: acme.orgId, workspaceId: agents[i]!, subject })))
      l.w.clock.now += 10
    }
    expect(answers[0]).toBe('started')
    expect(answers.slice(1, 3)).toEqual(['waiting', 'waiting'])
    await server.run(() => l.ended.length === 5)
    expect([...l.ended].sort()).toEqual(['q1', 'q2', 'q3', 'q4', 'q5'])
    // q4 is for the workspace that q1 has, so the two run beside each other and either may end first
    expect(l.ended.slice(0, 2).sort()).toEqual(['q1', 'q4'])
    expect(l.ended.indexOf('q2')).toBeLessThan(l.ended.indexOf('q3'))
    expect(l.provider.most).toBe(1)
    expect(await states()).toEqual({ q1: 'ended', q2: 'ended', q3: 'ended', q4: 'ended', q5: 'ended' })
  })

  test('a question goes in between two parts of a run of another project', async () => {
    const server = l.server({ workMs: () => 5 })
    const at = (i: number, subject: string, o: { rank: LineRank; kind: 'chat' | 'run' }) => server.ask(acme.orgId, agents[i]!, l.request({ orgId: acme.orgId, workspaceId: agents[i]!, subject, ...o }))
    expect(await at(0, 'part1', { rank: 3, kind: 'run' })).toBe('started')
    expect(await at(1, 'question', { rank: 1, kind: 'chat' })).toBe('waiting')
    await server.run(() => l.ended.includes('part1'))
    // The run goes on: its workspace may still be there, and it waits all the same.
    expect(await at(0, 'part2', { rank: 3, kind: 'run' })).toBe('waiting')
    await server.run(() => l.ended.length === 3)
    expect(l.ended).toEqual(['part1', 'question', 'part2'])
    expect(l.provider.most).toBe(1)
  })

  test('the place, how long it takes, and what the others wait for', async () => {
    const server = { runners: l.services() }
    expect(await ask(server, 0, 'q1')).toEqual({ state: 'started', isNew: true })
    expect(await ask(server, 1, 'run', { rank: 3, kind: 'run' })).toEqual({ state: 'waiting', blockedBy: 'plan', max: 1 })
    l.w.clock.now += 1_000
    expect(await ask(server, 2, 'q2')).toEqual({ state: 'waiting', blockedBy: 'plan', max: 1 })
    const seen = await look(server)
    expect(seen.waiting.map((r) => [r.row.subject, r.place])).toEqual([['q2', 1], ['run', 2]])
    expect(seen.waiting[0]!.aboutSeconds).toBeGreaterThan(60)
    expect(seen.waiting[1]!.aboutSeconds).toBeGreaterThan(seen.waiting[0]!.aboutSeconds!)
    expect([seen.machines.length, seen.max]).toEqual([1, 1])
    expect(seen.work.map((r) => r.subject)).toEqual(['q1'])
  })

  test('the same request twice, one after the other and at the same moment, is one, and does not move up', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await ask(server, 1, 'mine', { userId: acme.owner.userId })
    l.w.clock.now += 1_000
    await ask(server, 2, 'other')
    await Promise.all(Array.from({ length: 10 }, () => ask(server, 1, 'mine', { userId: acme.owner.userId })))
    expect((await look(server)).waiting.map((r) => r.row.subject)).toEqual(['mine', 'other'])
    // Started, it is started for each who asks again.
    expect(await ask(server, 0, 'q1')).toEqual({ state: 'started', isNew: false })
  })

  test('after a quarter of an hour the background goes first', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await ask(server, 1, 'run', { rank: 3, kind: 'run' })
    l.w.clock.now += MOVES_UP_AFTER_MS
    await ask(server, 2, 'q2')
    expect((await look(server)).waiting.map((r) => r.row.subject)).toEqual(['run', 'q2'])
  })

  test('a workspace that is busy, has a person in it or an open terminal is never put to sleep; one that rests is, at once', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await settle(server)
    await end(server, 'q1')
    l.w.clock.now += 100_000
    for (const [open, busy] of [[1, false], [0, true]] as const) {
      l.said.open.set(agents[0]!, open)
      l.said.busy.set(agents[0]!, busy)
      expect((await ask(server, 1, 'q2')).state).toBe('waiting')
      await settle(server)
      expect(l.provider.activeRunnerOf(agents[0]!)?.phase).toBe('running')
    }
    l.said.open.clear()
    l.said.busy.clear()
    await server.runners.line.pass()
    await settle(server)
    await server.runners.line.pass()
    await settle(server)
    expect(l.provider.activeRunnerOf(agents[1]!)?.phase).toBe('running')
    expect(await states()).toEqual({ q1: 'ended', q2: 'started' })
    expect(l.provider.most).toBe(1)
  })

  test("a person's workspace is never stopped for somebody who waits", async () => {
    const server = { runners: l.services() }
    const id = Bun.randomUUIDv7()
    await l.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, provider) values (${id}, ${acme.orgId}, 'Mine', ${acme.owner.userId}, 'stopped', 'stopped', 'fake')`
    await l.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${acme.orgId}, ${acme.owner.userId}, 'owner', ${acme.owner.userId}, now())`
    expect(await server.runners.wake(acme.orgId, id, 'connect', { actor: { type: 'user', id: acme.owner.userId } })).toBe('woken')
    await settle(server)
    expect((await ask(server, 1, 'q')).state).toBe('waiting')
    l.w.clock.now += 3_600_000
    await server.runners.line.pass()
    await settle(server)
    expect(l.provider.activeRunnerOf(id)?.phase).toBe('running')
    expect(await states()).toMatchObject({ q: 'waiting' })
    // Whoever opens it again joins no line.
    expect(await server.runners.wake(acme.orgId, id, 'connect', { actor: { type: 'user', id: acme.owner.userId } })).toBe('already')
    await l.w.t.admin`delete from workspace_line`
    await l.w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleted' where id = ${id}`
  })

  test('one that hangs is given up after a while', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await settle(server)
    await end(server, 'q1')
    l.said.busy.set(agents[0]!, null)
    await ask(server, 1, 'q2')
    l.w.clock.now += 9 * 60_000
    await server.runners.line.pass()
    await settle(server)
    expect(await states()).toMatchObject({ q2: 'waiting' })
    l.w.clock.now += 2 * 60_000
    await server.runners.line.pass()
    await settle(server)
    await server.runners.line.pass()
    expect(await states()).toMatchObject({ q2: 'started' })
  })
})

describe('who leaves the line', () => {
  test('a request that is taken out, one whose person left the organisation, and one that nobody asks for any more', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    const ben = await l.w.signIn(`ben-${Bun.randomUUIDv7().slice(-6)}@acme.test`)
    await l.w.t.admin`insert into memberships (org_id, user_id, role) values (${acme.orgId}, ${ben.userId}, 'editor')`
    await ask(server, 1, 'taken')
    await ask(server, 2, 'left', { userId: ben.userId })
    // A page that reads a file does not wait in line by itself.
    await expect(server.runners.ensureRunning(acme.orgId, agents[3]!, 'platform_call')).rejects.toMatchObject({ reason: 'quota' })
    expect((await look(server)).waiting).toHaveLength(3)
    await l.w.t.db.withOrg(acme.orgId, (tx) => server.runners.line.leave(tx, 'taken', 'taken_out'), { name: 'test' })
    await l.w.t.admin`delete from memberships where org_id = ${acme.orgId} and user_id = ${ben.userId}`
    l.w.clock.now += FORGOTTEN_MS
    await server.runners.line.advance(acme.orgId)
    expect((await look(server)).waiting).toEqual([])
    // Its own work ends it: it learns that the person is gone.
    expect(await resumed()).toEqual(['left'])
    expect(l.provider.most).toBe(0)
  })

  test('a workspace that is deleted while others wait makes room; what waited for itself is told', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await settle(server)
    await ask(server, 1, 'q2')
    await l.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${agents[1]!}`
    await ask(server, 2, 'q3')
    await end(server, 'q1')
    l.w.clock.now += 60_000
    for (let i = 0; i < 3; i++) {
      await server.runners.line.pass()
      await settle(server)
    }
    expect(await states()).toMatchObject({ q3: 'started' })
    expect(await resumed()).toContain('q3')
    await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', deleted_at = null where id = ${agents[1]!}`
  })
})

describe('two changes at the same moment (#2487)', () => {
  /** What somebody does to requests, one after the other, in a transaction of its own; `between` comes after the first one. */
  const endsThem = (subjects: readonly string[], between: () => Promise<unknown>) =>
    l.w.t.db.withOrg(
      acme.orgId,
      async (tx) => {
        for (const [i, subject] of subjects.entries()) {
          if (i === 1) await between()
          await leaveLine(tx, subject, new Date(l.w.clock.now), 'taken_out')
        }
      },
      { name: 'test' },
    )

  test('three pieces of work are ended together while the line begins them: nobody waits in a circle, and no workspace starts for the one that is over', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await settle(server)
    for (const [i, subject] of ['w1', 'w2', 'w3'].entries()) await ask(server, i + 1, subject)
    l.limits.maxRunning = 4
    let round: Promise<void> | undefined
    // the last one first: the line goes from the first one on
    await endsThem(['w3', 'w2', 'w1'], async () => {
      round = server.runners.line.advance(acme.orgId)
      await Promise.race([round, Bun.sleep(700)])
    })
    await round
    expect(await states()).toMatchObject({ w1: 'ended', w2: 'ended', w3: 'ended' })
    const [ws] = (await l.w.t.admin`select desired_state from workspaces where id = ${agents[3]!}`) as [{ desired_state: string }]
    expect(ws.desired_state).toBe('stopped')
  })

  test('whoever only looks at a request, or does not end it after all, takes it no place: it begins with the next look', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await settle(server)
    await ask(server, 1, 'w1')
    await ask(server, 2, 'w2')
    l.limits.maxRunning = 2
    await l.w.t.admin.begin(async (tx) => {
      await tx`select 1 from workspace_line where org_id = ${acme.orgId} and subject = 'w1' for update`
      await server.runners.line.advance(acme.orgId)
      // the second one does not go in front of it
      expect(await states()).toMatchObject({ w1: 'waiting', w2: 'waiting' })
    })
    await server.runners.line.advance(acme.orgId)
    expect(await states()).toMatchObject({ w1: 'started', w2: 'waiting' })
  })
})

describe('the limits', () => {
  test('fifty requests at the same moment never pass the limit, of the plan or of the environment', async () => {
    const globex = await l.org('Globex')
    const theirs: string[] = []
    for (let i = 0; i < 6; i++) theirs.push(await l.agentWorkspace(globex, await l.project(globex, `G${i}`)))
    l.limits.maxRunning = 3
    l.limits.maxRunners = 4
    const servers = [l.server({ workMs: () => 3 }), l.server({ workMs: () => 3 })]
    const owner = new Map([...agents.map((id) => [id, acme.orgId] as const), ...theirs.map((id) => [id, globex.orgId] as const)])
    l.provider.orgOf = (id) => owner.get(id) ?? 'none'
    await Promise.all(
      Array.from({ length: 50 }, (_, i) => {
        const mine = i % 2 === 0
        const orgId = mine ? acme.orgId : globex.orgId
        const workspaceId = mine ? agents[i % agents.length]! : theirs[i % theirs.length]!
        return servers[i % 2]!.ask(orgId, workspaceId, l.request({ orgId, workspaceId, subject: `r${i}` }))
      }),
    )
    await Promise.all(servers.map((s) => s.run(() => new Set(l.ended).size === 50)))
    expect(l.ended).toHaveLength(50)
    expect(l.provider.most).toBeLessThanOrEqual(4)
    expect(Math.max(...l.provider.mostOf.values())).toBeLessThanOrEqual(3)
    const [count] = (await l.w.t.admin`select running, draining from runner_capacity`) as Array<{ running: number; draining: number }>
    const [real] = (await l.w.t.admin`select count(*) filter (where runner_capacity_holds(desired_state, state) = 1)::int as running, count(*) filter (where runner_capacity_draining(desired_state, state) = 1)::int as draining from workspaces`) as Array<{ running: number; draining: number }>
    expect(count).toMatchObject(real!)
    l.provider.orgOf = () => 'all'
  })

  test('the plan is raised or lowered in the middle', async () => {
    const server = { runners: l.services() }
    l.limits.maxRunning = 2
    for (const i of [0, 1, 2, 3]) await ask(server, i, `q${i}`)
    expect(await states()).toEqual({ q0: 'started', q1: 'started', q2: 'waiting', q3: 'waiting' })
    l.limits.maxRunning = 3
    await server.runners.line.pass()
    expect(await states()).toMatchObject({ q2: 'started', q3: 'waiting' })
    l.limits.maxRunning = 1
    await settle(server)
    await end(server, 'q0')
    l.w.clock.now += 60_000
    await server.runners.line.pass()
    await settle(server)
    await server.runners.line.pass()
    expect(await states()).toMatchObject({ q3: 'waiting' })
    l.limits.maxRunning = 0
    await expect(ask(server, 0, 'q4')).rejects.toBeInstanceOf(WorkspaceUnavailableError)
  })

  test('the clock is set back: nobody is lost, and nobody starts twice', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await settle(server)
    await ask(server, 1, 'q2')
    l.w.clock.now -= 3_600_000
    await ask(server, 1, 'q2')
    await end(server, 'q1').catch(() => undefined)
    l.w.clock.now += 3_700_000
    await server.runners.line.pass()
    await settle(server)
    await server.runners.line.pass()
    expect(await states()).toMatchObject({ q2: 'started' })
    expect((await resumed()).filter((s) => s === 'q2')).toHaveLength(1)
  })
})

describe('a server that goes away', () => {
  test('those that wait are found again by another one, and one that had its place and did not begin is begun again', async () => {
    const before = { runners: l.services() }
    await ask(before, 0, 'q1')
    await ask(before, 1, 'q2')
    await before.runners.close()
    const after = { runners: l.services() }
    expect(await states()).toEqual({ q1: 'started', q2: 'waiting' })
    await after.runners.line.pass()
    expect(await resumed()).toEqual([])
    l.w.clock.now += NOT_BEGUN_MS + 1
    await after.runners.line.pass()
    expect(await resumed()).toEqual(['q1'])
    // Once is enough: the job that was queued has its own time.
    await after.runners.line.pass()
    expect(await resumed()).toEqual(['q1'])
    // Work that began is not begun again, however long it takes.
    await after.runners.line.holds(acme.orgId, 'q1', true)
    l.w.clock.now += 3_600_000
    await after.runners.line.pass()
    expect(await resumed()).toEqual(['q1'])
  })

  test('five hundred requests with servers that stop in the middle: none is lost, none is done twice, and the next one begins within seconds', async () => {
    l.limits.maxRunning = 4
    const workspaces = [...agents]
    for (let i = 0; i < 12; i++) workspaces.push(await l.agentWorkspace(acme, await l.project(acme, `M${i}`)))
    let seed = 7
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647
    // One in twenty is given up in the middle, as by a server that was killed; the clock runs fast, so that it is noticed soon.
    const servers = Array.from({ length: 3 }, () => l.server({ workMs: () => 1 + random() * 4, crashes: () => random() < 0.05 }))
    const clock = setInterval(() => (l.w.clock.now += 2_000), 50)
    const count = 500
    let asked = 0
    const asks = (async () => {
      while (asked < count) {
        const batch = Array.from({ length: Math.min(25, count - asked) }, () => asked++)
        await Promise.all(
          batch.map((i) => {
            const workspaceId = workspaces[Math.floor(random() * workspaces.length)]!
            const rank = (1 + Math.floor(random() * 3)) as LineRank
            return servers[i % 3]!.ask(acme.orgId, workspaceId, l.request({ orgId: acme.orgId, workspaceId, subject: `r${i}`, rank, userId: random() < 0.5 ? acme.owner.userId : null }))
          }),
        )
      }
    })()
    try {
      await Promise.all([asks, ...servers.map((s) => s.run(() => new Set(l.ended).size === count, 200_000))])
    } finally {
      clearInterval(clock)
    }
    expect(l.ended).toHaveLength(count)
    expect(new Set(l.began.map((b) => b.subject)).size).toBe(count)
    expect(l.began).toHaveLength(count)
    expect(l.provider.most).toBeLessThanOrEqual(4)
    console.log(`500 requests: ${l.began.length} begun, ${l.ended.length} ended, at most ${l.provider.most} workspaces at once`)
  }, 240_000)
})

describe('how soon the next one begins', () => {
  test('from the moment that a place is free: within five seconds in 95 of 100 cases, with a look every five seconds as in production', async () => {
    l.limits.maxRunning = 2
    const workspaces = [...agents]
    while (workspaces.length < 40) workspaces.push(await l.agentWorkspace(acme, await l.project(acme, `F${workspaces.length}`)))
    const server = l.server({ workMs: () => 5, passMs: 5_000 })
    l.provider.stops.length = l.provider.starts.length = 0
    await Promise.all(workspaces.map((workspaceId, i) => server.ask(acme.orgId, workspaceId, l.request({ orgId: acme.orgId, workspaceId, subject: `s${i}` }))))
    await server.run(() => l.ended.length === workspaces.length, 60_000)
    // The two first ones took no place of another; from then on each start follows a stop.
    const starts = l.provider.starts.slice(2)
    const waits = starts.map((at, i) => at - l.provider.stops[i]!).sort((a, b) => a - b)
    expect(waits.length).toBe(38)
    const p95 = waits[Math.ceil(waits.length * 0.95) - 1]!
    console.log(`from a free place to the next start: ${waits.length} times, median ${Math.round(waits[Math.floor(waits.length / 2)]!)} ms, p95 ${Math.round(p95)} ms`)
    expect(p95).toBeLessThan(5_000)
    expect(l.provider.most).toBeLessThanOrEqual(2)
  }, 70_000)
})

describe('the switch', () => {
  test('off: a start that passes the limit is refused at once, and nobody stands in line; what waits already goes on', async () => {
    const server = { runners: l.services() }
    await ask(server, 0, 'q1')
    await settle(server)
    await ask(server, 1, 'q2')
    l.flag.on = false
    await expect(server.runners.ensureRunning(acme.orgId, agents[2]!, 'platform_call')).rejects.toMatchObject({ reason: 'quota' })
    await expect(server.runners.wake(acme.orgId, agents[2]!, 'platform_call')).rejects.toMatchObject({ reason: 'quota' })
    expect(Object.keys(await states())).toEqual(['q1', 'q2'])
    await end(server, 'q1')
    l.w.clock.now += 60_000
    await server.runners.line.pass()
    await settle(server)
    await server.runners.line.pass()
    expect(await states()).toMatchObject({ q2: 'started' })
  })
})
