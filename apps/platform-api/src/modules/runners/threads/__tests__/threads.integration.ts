/**
 * The machine of a thread from its first request to the day its disk is deleted (MCH-1), through the routes, against PostgreSQL
 * and the fake provider: what is on its disk, who may do what, more threads than machines, and what is left afterwards.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { THREAD_MACHINES_MAX, type ThreadMachine } from '@nexgile/platform-client'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { testConfig } from '../../../../config.ts'
import { mintToken } from '../../../../../test/helpers/api-tokens.ts'
import { uniqueEmail, type Person } from '../../../../../test/helpers/two-orgs.ts'
import type { Principal } from '../../../../http/context.ts'
import { WORKSPACE_ACCESS_CHANNEL, placeFor, workspaceGrantResolver } from '../../access.ts'
import { recordRunnerSeconds } from '../../../usage/runner-seconds.ts'
import { createUsageRecorder } from '../../../usage/record.ts'
import { setSuspension } from '../../../../admin/suspension.ts'
import { VolumeCopyError } from '../../volume-copies.ts'
import { HOUR, MINUTE, threadsWorld, type ThreadsWorld } from './threads-world.ts'

const { HOLD, RELEASE, LOAD } = RPC_CHANNELS.machine

let x: ThreadsWorld
const owner = () => x.ctx.members.A.owner
const A = () => x.ctx.orgA.id

beforeAll(async () => {
  x = await threadsWorld()
})
afterAll(async () => {
  await x?.close()
})
beforeEach(async () => {
  // The limits of the routes are counted by the minute.
  await x.later(2 * HOUR)
  x.runner.heal()
  x.runner.onHold = null
  x.flag.on = true
  x.limits.maxRunning = 1_000
})

const auditOf = async (action: string, workspaceId: string) =>
  (await x.w.t.admin`select actor_type, actor_id, outcome, details from audit_events where org_id = ${A()} and action = ${action} and target_id = ${workspaceId} order by occurred_at, id`) as Array<{ actor_type: string; actor_id: string; outcome: string; details: Record<string, unknown> }>
const send = (who: Person | null, method: string, workspaceId: string, tail = '', body?: unknown) => x.call(who, method, x.path(workspaceId, tail), body)

describe('the start', () => {
  test('a thread gets a machine of its own with everything that is on the disk, and the workspace goes on', async () => {
    const ws = await x.workspace()
    const asked = await x.start(ws, 'thread-1')
    expect(asked).toMatchObject({ threadId: 'thread-1', state: 'copying', resourceClass: 'small', overAt: null, deleteAt: null, isKept: false, canChange: true, readySeconds: null, startedBy: { userId: owner().userId } })
    await x.running(ws, asked.id)
    const machine = (await x.machine(ws, asked.id))!
    expect(machine).toMatchObject({ state: 'running', problem: null, retryAt: null, line: null })
    expect(machine.readySeconds).toBeGreaterThanOrEqual(0)
    expect(x.provider.readFile(asked.id, 'README.md')).toBe(`the files of ${ws}`)
    expect(x.provider.activeRunnerOf(asked.id)?.spec.env.NEXGILE_RUNNER_COPY_OF).toBe(ws)
    // Each has its own disk from now on
    x.provider.writeFile(asked.id, 'README.md', 'changed by the thread')
    expect(x.provider.readFile(ws, 'README.md')).toBe(`the files of ${ws}`)
    expect(x.provider.activeRunnerOf(ws)?.phase).toBe('running')
    expect(x.runner.held.size).toBe(0)
    expect(await auditOf('thread_machine.started', ws)).toEqual([{ actor_type: 'user', actor_id: owner().userId, outcome: 'success', details: { machine_id: asked.id, resource_class: 'small', is_new: true } }])
    // No list of workspaces has it
    const list = await x.call(owner(), 'GET', `/api/v1/orgs/${A()}/workspaces?limit=100`)
    expect(list.text).toContain(ws)
    expect(list.text).not.toContain(asked.id)
    expect((await x.call(owner(), 'GET', `/api/v1/orgs/${A()}/workspaces/${asked.id}`)).status).toBe(404)
    // The copy is not needed once the machine runs
    await x.sweep(ws)
    expect(x.provider.copied.size).toBe(0)
  })

  test('what is on the disk when its machine is free for it is on the disk of the thread; what comes later is not', async () => {
    const ws = await x.workspace()
    x.runner.onHold = (id) => x.provider.writeFile(id, 'last.txt', 'written right before the cut')
    const { id } = await x.start(ws, 'thread-files')
    x.provider.writeFile(ws, 'after-the-request.txt', 'here')
    await x.running(ws, id)
    x.provider.writeFile(ws, 'later.txt', 'not in the copy')
    expect(x.provider.readFile(id, 'after-the-request.txt')).toBe('here')
    expect(x.provider.readFile(id, 'last.txt')).toBe('written right before the cut')
    expect(x.provider.readFile(id, 'later.txt')).toBeUndefined()
  })

  test('the same thread asked for by two instances at once, and again later, has one machine', async () => {
    const ws = await x.workspace()
    const other = x.instance()
    const body = { threadId: 'thread-twice' }
    const answers = await Promise.all([x.main, other, x.main, other].map((one) => one.app.call(owner(), 'POST', x.path(ws), body)))
    expect(answers.map((a) => a.status)).toEqual([202, 202, 202, 202])
    expect(new Set(answers.map((a) => a.body.machine.id)).size).toBe(1)
    const { id } = answers[0]!.body.machine
    await x.until(async () => (await x.machine(ws, id))?.state === 'running', { instances: [x.main, other] })
    expect(x.provider.runnersOf(id)).toHaveLength(1)
    expect((await x.start(ws, 'thread-twice')).id).toBe(id)
    expect((await send(owner(), 'GET', ws)).body.items).toHaveLength(1)
    expect((await auditOf('thread_machine.started', ws)).filter((r) => r.details.is_new)).toHaveLength(1)
  })

  test('twenty threads at once share a copy, so the workspace stands still once', async () => {
    const ws = await x.workspace()
    const before = x.runner.count(HOLD)
    // The first try does not reach the runner, so its copy is still to be cut when the others ask.
    x.runner.fail(HOLD, 'timeout', 1)
    const first = await x.start(ws, 'many-0')
    await x.main.drain()
    expect(x.runner.count(HOLD) - before).toBe(1)
    const ids = [first.id, ...(await Promise.all(Array.from({ length: THREAD_MACHINES_MAX - 1 }, (_, i) => x.start(ws, `many-${i + 1}`)))).map((m) => m.id)]
    await x.until(async () => ((await send(owner(), 'GET', ws)).body.items as Array<{ state: string }>).every((m) => m.state === 'running'))
    expect(new Set(ids).size).toBe(THREAD_MACHINES_MAX)
    expect(x.runner.count(HOLD) - before).toBe(2)
    expect(ids.every((id) => x.provider.readFile(id, 'README.md') === `the files of ${ws}`)).toBe(true)
    // One more: none of them is over
    const full = await send(owner(), 'POST', ws, '', { threadId: 'one-too-many' })
    expect([full.status, full.body.error.details]).toEqual([409, { reason: 'too_many_thread_machines', max: THREAD_MACHINES_MAX }])
    // The one that is over for the longest time makes room, not the one that is kept
    await send(owner(), 'DELETE', ws, `/${ids[3]}`, {})
    x.w.clock.now += 1_000
    await send(owner(), 'DELETE', ws, `/${ids[4]}`, {})
    await send(owner(), 'PATCH', ws, `/${ids[3]}`, { keep: true })
    expect((await send(owner(), 'POST', ws, '', { threadId: 'one-more' })).status).toBe(202)
    const states = new Map(((await send(owner(), 'GET', ws)).body.items as Array<{ id: string; state: string }>).map((m) => [m.id, m.state]))
    expect(states.get(ids[4]!)).toBe('deleting')
    expect(states.get(ids[3]!)).not.toBe('deleting')
  }, 60_000)

  test('a workspace that sleeps is copied without waking it; one that never ran has nothing to copy', async () => {
    const ws = await x.workspace({ running: false })
    const before = x.runner.count(HOLD)
    const { id } = await x.start(ws, 'thread-asleep')
    await x.running(ws, id)
    expect(x.runner.count(HOLD)).toBe(before)
    expect(x.provider.readFile(id, 'README.md')).toBe(`the files of ${ws}`)
    expect(x.provider.activeRunnerOf(ws)).toBeUndefined()
    const fresh = await x.workspace({ started: false })
    const refused = await send(owner(), 'POST', fresh, '', { threadId: 'thread-1' })
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'workspace_not_started' }])
    // Nor can the disk be copied that lies on a machine of the organisation
    const away = await x.workspace()
    const machine = Bun.randomUUIDv7()
    await x.w.t.admin`insert into own_machines (id, org_id, name, system, version, paired_at) values (${machine}, ${A()}, 'cellar', 'linux', '1.0.0', now())`
    await x.w.t.admin`update workspaces set own_machine_id = ${machine} where id = ${away}`
    expect((await send(owner(), 'POST', away, '', { threadId: 'thread-1' })).body.error.details).toEqual({ reason: 'on_own_machine' })
    await x.w.t.admin`update workspaces set own_machine_id = null where id = ${away}`
  })

  test('no machine of a thread is larger than the sets of rules allow: a named size is refused, and one without a name gets what it may have', async () => {
    const { w, ctx } = x
    const ws = await x.workspace({ resourceClass: 'large' })
    const flag = async (on: boolean) => {
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.rule_sets', ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
        on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      for (let i = 0; i < 2; i++) await w.deps.flags.refresh()
    }
    await flag(true)
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into org_rule_sets (id, org_id, name, description, rules, created_by, updated_by) values (${id}, ${ctx.orgA.id}, 'Trying things', '', ${{ size: 'small' }}::jsonb, ${ctx.members.A.owner.userId}, ${ctx.members.A.owner.userId})`
    await w.t.admin`insert into org_rule_set_places (id, org_id, set_id, workspace_id, given_by) values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${id}, ${ws}, ${ctx.members.A.owner.userId})`
    const large = await x.call(ctx.members.A.owner, 'POST', x.path(ws), { threadId: 'named', resourceClass: 'medium' })
    expect([large.status, large.body.error.details]).toEqual([403, { reason: 'rule_set', rule: 'size', sets: ['Trying things'], most: 'small' }])
    const machine = await x.start(ws, 'unnamed')
    await x.until(async () => (await x.machine(ws, machine.id))?.state === 'running')
    expect((await x.machine(ws, machine.id))!.resourceClass).toBe('small')
    await flag(false)
  })

  test('a larger size is the thread’s own, its disk is never smaller than the workspace’s, and the plan is asked', async () => {
    const ws = await x.workspace({ resourceClass: 'medium' })
    const large = await x.start(ws, 'large', { resourceClass: 'large' })
    const small = await x.start(ws, 'small', { resourceClass: 'small' })
    await x.running(ws, large.id)
    await x.running(ws, small.id)
    const specOf = (id: string) => x.provider.activeRunnerOf(id)!.spec
    expect([specOf(ws), specOf(large.id), specOf(small.id)].map((s) => [s.resourceClass, s.volume.sizeGiB])).toEqual([['medium', 20], ['large', 40], ['small', 20]])
    expect([large.diskGiB, small.diskGiB]).toEqual([40, 20])
    // A thread that has a machine keeps its size
    expect((await x.start(ws, 'small', { resourceClass: 'large' })).resourceClass).toBe('small')
    expect((await send(owner(), 'POST', ws, '', { threadId: 'x', resourceClass: 'huge' })).status).toBe(400)
    expect((await send(owner(), 'POST', ws, '', { threadId: '../x' })).status).toBe(400)
  })
})

describe('more threads than machines', () => {
  test('the fourth thread waits with its place, and begins by itself when a machine is free', async () => {
    const ws = await x.workspace()
    const busy = ((await x.w.t.admin`select count(*)::int as n from workspaces where org_id = ${A()} and desired_state = 'running'`) as Array<{ n: number }>)[0]!.n
    x.limits.maxRunning = busy + 3
    const three = [await x.start(ws, 'q-1'), await x.start(ws, 'q-2'), await x.start(ws, 'q-3')]
    const fourth = await x.start(ws, 'q-4')
    const fifth = await x.start(ws, 'q-5')
    expect(fourth).toMatchObject({ state: 'waiting', problem: null, line: { place: 1, max: busy + 3 } })
    expect(fifth).toMatchObject({ state: 'waiting', line: { place: 2, waiting: 2, running: busy + 3 } })
    for (const m of three) await x.running(ws, m.id)
    expect((await x.machine(ws, fourth.id))!.state).toBe('waiting')
    expect(x.provider.runnersOf(fourth.id)).toHaveLength(0)
    x.provider.writeFile(ws, 'while-it-waited.txt', 'yes')
    // The second is over: the fourth has its machine, with what came meanwhile
    expect((await send(owner(), 'DELETE', ws, `/${three[1]!.id}`, {})).status).toBe(202)
    await x.running(ws, fourth.id)
    expect(x.provider.readFile(fourth.id, 'while-it-waited.txt')).toBe('yes')
    // Its time began when the machine was free, not when it was asked for
    expect((await x.machine(ws, fourth.id))!.readySeconds!).toBeLessThan(60)
    // One that waits can be taken out of the line
    expect((await send(owner(), 'POST', ws, `/${fifth.id}/stop`)).body.machine).toMatchObject({ state: 'stopped', line: null })
    await send(owner(), 'DELETE', ws, `/${three[0]!.id}`, {})
    await x.main.drain()
    expect((await x.machine(ws, fifth.id))!.state).toBe('stopped')
  })
})

describe('the end', () => {
  test('the machine stops at once, its disk goes 6 hours later, and nothing is left but the numbers', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'over')
    await x.running(ws, id)
    await x.later(10 * MINUTE)
    const ended = (await send(owner(), 'DELETE', ws, `/${id}`, {})).body.machine
    expect(Date.parse(ended.deleteAt) - Date.parse(ended.overAt)).toBe(6 * HOUR)
    await x.until(async () => (await x.machine(ws, id))?.state === 'stopped')
    expect(x.provider.activeRunnerOf(id)).toBeUndefined()
    await x.later(6 * HOUR - 5 * MINUTE)
    await x.sweep()
    expect((await x.machine(ws, id))?.state).toBe('stopped')
    await x.later(6 * MINUTE)
    await x.sweep()
    expect(await x.machine(ws, id)).toBeNull()
    expect(await x.left(ws)).toEqual({ machines: 0, disks: 0, copies: 0 })
    // The row says what it cost
    const [row] = (await x.w.t.admin`select gone_at, thread_id from thread_machines where workspace_id = ${id}`) as Array<{ gone_at: Date | null; thread_id: string }>
    expect(row!.gone_at).toBeInstanceOf(Date)
    expect((await auditOf('thread_machine.ended', ws)).map((r) => r.actor_id)).toEqual([owner().userId])
    expect((await auditOf('thread_machine.deleted', ws)).map((r) => [r.actor_type, r.actor_id])).toEqual([['system', 'runner.threads']])
    // The thread goes on after all: a new machine
    expect((await x.start(ws, 'over')).id).not.toBe(id)
  })

  test('a thread that goes on before its disk is gone has everything again', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'again')
    await x.running(ws, id)
    x.provider.writeFile(id, 'work.txt', 'half done')
    await send(owner(), 'DELETE', ws, `/${id}`, {})
    await x.until(async () => (await x.machine(ws, id))?.state === 'stopped')
    // Nothing but a person starts it while it is over
    await expect(x.main.runners.wake(A(), id, 'connect')).rejects.toMatchObject({ reason: 'deleted' })
    const again = await x.start(ws, 'again')
    expect(again).toMatchObject({ id, overAt: null, deleteAt: null })
    await x.running(ws, id)
    expect(x.provider.readFile(id, 'work.txt')).toBe('half done')
    await x.later(7 * HOUR)
    await x.sweep()
    expect((await x.machine(ws, id))?.state).toBe('running')
  })

  test('“Keep it” is 30 days, and can be taken back; “now” is now', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'kept')
    await x.running(ws, id)
    expect((await send(owner(), 'PATCH', ws, `/${id}`, { keep: true })).body.machine).toMatchObject({ isKept: true, deleteAt: null })
    const ended = (await send(owner(), 'DELETE', ws, `/${id}`, {})).body.machine
    expect(Date.parse(ended.deleteAt) - Date.parse(ended.overAt)).toBe(30 * 24 * HOUR)
    await x.main.drain()
    await x.later(24 * HOUR)
    await x.sweep()
    expect((await x.machine(ws, id))?.state).toBe('stopped')
    // Its six hours are long over: whoever takes it back has an hour to think again
    const back = (await send(owner(), 'PATCH', ws, `/${id}`, { keep: false })).body.machine
    expect(back.isKept).toBe(false)
    expect(Date.parse(back.deleteAt) - x.w.clock.now).toBe(HOUR)
    expect((await auditOf('thread_machine.kept', ws)).map((r) => r.details.is_kept)).toEqual([true, false])
    const other = await x.start(ws, 'now')
    await x.running(ws, other.id)
    expect((await send(owner(), 'DELETE', ws, `/${other.id}`, { now: true })).body.machine.state).toBe('deleting')
    // Between the press and the deletion nothing brings it back
    expect((await send(owner(), 'POST', ws, '', { threadId: 'now' })).body.error.details).toEqual({ reason: 'thread_machine_deleting' })
    await x.main.drain()
    expect(await x.machine(ws, other.id)).toBeNull()
    expect(x.provider.volumes.has(x.provider.volumeRefOf(other.id))).toBe(false)
  })

  test('a machine that somebody puts to sleep is in the audit log once, with who did it, and not for a second press', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'sleeps')
    await x.running(ws, id)
    for (let press = 0; press < 2; press++) expect((await send(owner(), 'POST', ws, `/${id}/stop`)).status).toBe(200)
    await x.main.drain()
    expect((await x.machine(ws, id))?.state).toBe('stopped')
    expect(await auditOf('thread_machine.stopped', ws)).toEqual([{ actor_type: 'user', actor_id: owner().userId, outcome: 'success', details: { machine_id: id, reason: 'api_stop' } }])
  })

  test('a machine that waits for its copy can be stopped and deleted; the copy goes with it', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'in-the-middle')
    // its row is there, and no job has run yet
    expect((await send(owner(), 'DELETE', ws, `/${id}`, { now: true })).status).toBe(202)
    await x.main.drain()
    x.w.clock.now += 11_000
    await x.sweep()
    expect(await x.machine(ws, id)).toBeNull()
    expect((await x.w.t.admin`select 1 from workspace_copies where workspace_id = ${ws}`).length).toBe(0)
    expect(x.provider.volumes.has(x.provider.volumeRefOf(id))).toBe(false)
  })

  test('a deleted workspace takes the machines of its threads with it at once', async () => {
    const ws = await x.workspace()
    const [a, b] = [await x.start(ws, 'one'), await x.start(ws, 'two')]
    await x.running(ws, a.id)
    await x.running(ws, b.id)
    const [{ name }] = (await x.w.t.admin`select name from workspaces where id = ${ws}`) as [{ name: string }]
    expect((await x.call(owner(), 'DELETE', `/api/v1/orgs/${A()}/workspaces/${ws}`, { confirmName: name })).status).toBeLessThan(300)
    await x.until(async () => (await x.left(ws)).disks === 0)
    expect(await x.left(ws)).toEqual({ machines: 0, disks: 0, copies: 0 })
    expect((await send(owner(), 'GET', ws)).status).toBe(404)
  })

  test('a thread that nobody ended is over after 30 days of sleep', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'forgotten')
    await x.running(ws, id)
    await send(owner(), 'POST', ws, `/${id}/stop`)
    await x.until(async () => (await x.machine(ws, id))?.state === 'stopped')
    await x.later(29 * 24 * HOUR)
    await x.sweep()
    expect((await x.machine(ws, id))?.overAt).toBeNull()
    await x.later(2 * 24 * HOUR)
    await x.sweep()
    expect((await x.machine(ws, id))?.overAt).not.toBeNull()
    await x.later(7 * HOUR)
    await x.sweep()
    expect(await x.machine(ws, id)).toBeNull()
  })
})

describe('rights', () => {
  test('each route: its workspace’s people, with the rights that they have there', async () => {
    const { editor, viewer, admin } = x.ctx.members.A
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'rights')
    await x.running(ws, id)
    const routes: Array<[string, string, unknown?]> = [['GET', ''], ['GET', `/${id}`], ['GET', `/${id}/load`], ['POST', '', { threadId: 'rights' }], ['PATCH', `/${id}`, { keep: true }], ['POST', `/${id}/stop`], ['DELETE', `/${id}`, {}]]
    const statuses = async (who: Person | null, workspaceId = ws, orgId = A()) => {
      const out: number[] = []
      for (const [method, tail, body] of routes) out.push((await x.call(who, method, x.path(workspaceId, tail, orgId), body)).status)
      return out
    }
    // nobody: not signed in; another organisation; a member of this one who was not added to the workspace, as for the workspace itself
    expect(await statuses(null)).toEqual([401, 401, 401, 401, 401, 401, 401])
    expect(await statuses(x.ctx.members.B.owner)).toEqual([404, 404, 404, 404, 404, 404, 404])
    expect(await statuses(x.ctx.members.B.owner, ws, x.ctx.orgB.id)).toEqual([404, 404, 404, 404, 404, 404, 404])
    expect(await statuses(editor)).toEqual([403, 403, 403, 403, 403, 403, 403])
    const access = (who: Person, role: string | null) => (role ? x.call(owner(), 'PUT', `/api/v1/orgs/${A()}/workspaces/${ws}/access/${who.userId}`, { role }) : x.call(owner(), 'DELETE', `/api/v1/orgs/${A()}/workspaces/${ws}/access/${who.userId}`))
    await access(viewer, 'viewer')
    expect(await statuses(viewer)).toEqual([200, 200, 200, 403, 403, 403, 403])
    expect((await x.call(viewer, 'GET', x.path(ws))).body.items[0].canChange).toBe(false)
    expect(((await x.w.t.admin`select count(*)::int as n from audit_events where org_id = ${A()} and action = 'authz.denied' and actor_id = ${viewer.userId} and details->>'reason' = 'workspace_viewer'`) as Array<{ n: number }>)[0]!.n).toBe(4)
    await access(editor, 'editor')
    expect(await statuses(editor)).toEqual([200, 200, 200, 202, 200, 200, 202])
    // who runs the organisation may, as for the workspace itself
    expect(await statuses(admin)).toEqual([200, 200, 200, 202, 200, 200, 202])
    // loses the workspace, and its machines in the same moment
    await access(editor, null)
    expect(await statuses(editor)).toEqual([403, 403, 403, 403, 403, 403, 403])
    // a machine of another workspace, an id of nothing, and a body with a field too many
    const other = await x.workspace()
    expect((await send(owner(), 'GET', other, `/${id}`)).status).toBe(404)
    expect((await send(owner(), 'DELETE', other, `/${id}`, { now: true })).status).toBe(404)
    expect((await send(owner(), 'GET', ws, `/${Bun.randomUUIDv7()}`)).status).toBe(404)
    expect((await send(owner(), 'GET', ws, '/not-an-id')).status).toBe(400)
    expect((await send(owner(), 'PATCH', ws, `/${id}`, {})).status).toBe(400)
    expect((await send(owner(), 'POST', ws, '', { threadId: 'a', workspaceId: other })).status).toBe(400)
  }, 60_000)

  test('whoever may open the workspace may connect to the machine, with the same role, and is cut off when it is taken away', async () => {
    const { editor, viewer } = x.ctx.members.A
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'connect')
    const role = (who: Person, workspaceId = id) => x.w.t.db.withOrg(A(), async (tx) => (await placeFor(tx, workspaceId, who.userId))?.role ?? null, { name: 'test' })
    expect(await role(owner())).toBe('owner')
    expect(await role(editor)).toBeNull()
    const told: Array<{ workspace_id: string; user_id: string; role: string | null }> = []
    const listening = await x.w.t.db.listen(WORKSPACE_ACCESS_CHANNEL, (payload) => void told.push(JSON.parse(payload)))
    const url = `/api/v1/orgs/${A()}/workspaces/${ws}/access/${editor.userId}`
    await x.call(owner(), 'PUT', url, { role: 'editor' })
    expect([await role(editor), await role(viewer)]).toEqual(['editor', null])
    await x.call(owner(), 'DELETE', url)
    expect(await role(editor)).toBeNull()
    for (let i = 0; i < 100 && told.length < 4; i++) await Bun.sleep(20)
    expect(told.filter((t) => t.user_id === editor.userId).map((t) => [t.workspace_id, t.role]).sort()).toEqual([[ws, 'editor'], [id, 'editor'], [ws, null], [id, null]].sort())
    await listening.unlisten()
    // A workspace that goes: nobody connects any more
    await x.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${ws}`
    expect(await role(owner())).toBeNull()
  })

  test('it is no workspace: no route of the workspaces takes it, not from its owner either', async () => {
    const { editor } = x.ctx.members.A
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'no-workspace')
    await x.running(ws, id)
    const url = `/api/v1/orgs/${A()}/workspaces/${id}`
    const tries: Array<[method: string, tail: string, body?: unknown]> = [
      ['GET', ''], ['PATCH', '', { name: 'mine' }], ['PATCH', '', { resourceClass: 'large' }], ['DELETE', '', { confirmName: ws }], ['POST', '/start'], ['POST', '/stop'],
      ['GET', '/events'], ['GET', '/access'], ['PUT', `/access/${editor.userId}`, { role: 'editor' }], ['DELETE', `/access/${editor.userId}`], ['POST', '/transfer', { toUserId: editor.userId }],
      ['GET', '/thread-machines'], ['POST', '/thread-machines', { threadId: 'of-a-thread' }],
    ]
    for (const [method, tail, body] of tries) {
      const { status } = await x.call(owner(), method, url + tail, body)
      expect([method, tail, status, status === 403 || status === 404]).toEqual([method, tail, status, true])
    }
    const all = (await x.call(owner(), 'GET', `/api/v1/orgs/${A()}/workspaces?limit=100`)).body.items as Array<{ id: string }>
    expect([all.some((w) => w.id === ws), all.some((w) => w.id === id)]).toEqual([true, false])
    expect((await x.machine(ws, id))!).toMatchObject({ state: 'running' })
    // Its owner may connect to it, and nothing else that an owner of a workspace may
    const grants = (workspaceId: string) => x.w.t.db.withOrg(A(), (tx) => workspaceGrantResolver.resolve(tx, { kind: 'user', userId: owner().userId } as Principal, { type: 'workspace', id: workspaceId, orgId: A() }), { name: 'test' })
    expect([...(await grants(id))!]).toEqual(['workspace.connect'])
    expect((await grants(ws))!.has('workspace.secret.manage')).toBe(true)
  })

  test('an API token needs the scope, and sees its person’s workspaces', async () => {
    const ws = await x.workspace()
    const token = async (scopes: string[]): Promise<string> => {
      const res = await x.call(owner(), 'POST', `/api/v1/orgs/${A()}/me/api-tokens`, { name: scopes.join(' '), scopes, expiresInDays: 30 })
      expect([res.status, res.text.slice(0, 200)]).toEqual([201, expect.any(String)])
      return res.body.token
    }
    const read = await token(['workspaces:read'])
    const write = await token(['workspaces:read', 'workspaces:write'])
    const as = (t: string, method: string, tail = '', body?: unknown) => x.call(null, method, x.path(ws, tail), body, { authorization: `Bearer ${t}` })
    expect((await as(read, 'GET')).status).toBe(200)
    expect((await as(read, 'POST', '', { threadId: 'by-token' })).status).toBe(403)
    const started = await as(write, 'POST', '', { threadId: 'by-token' })
    expect(started.status).toBe(202)
    expect((await auditOf('thread_machine.started', ws)).at(-1)).toMatchObject({ actor_type: 'api_token', outcome: 'success' })
    // A service token has its own role, and reaches the workspaces of the person who made it
    const { editor } = x.ctx.members.A
    expect((await x.call(owner(), 'PUT', `/api/v1/orgs/${A()}/workspaces/${ws}/access/${editor.userId}`, { role: 'editor' })).status).toBeLessThan(300)
    const service = async (who: Person, role: 'editor' | 'viewer', scopes: string[] = ['workspaces:read', 'workspaces:write']) => (await mintToken(x.w, A(), who, scopes, { service: role })).token
    expect((await as(await service(editor, 'editor'), 'POST', '', { threadId: 'by-service' })).status).toBe(202)
    const looks = await service(editor, 'viewer')
    expect((await as(looks, 'GET')).status).toBe(200)
    expect((await as(looks, 'POST', '', { threadId: 'by-viewer' })).status).toBe(403)
    const lacks = await as(await service(editor, 'editor', ['workspaces:read']), 'POST', '', { threadId: 'without' })
    expect([lacks.status, lacks.text.includes('workspaces:write')]).toEqual([403, true])
  })

  test('the switch off: nothing new, and what is there can be seen, stopped and deleted', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'switch')
    await x.running(ws, id)
    x.flag.on = false
    const refused = await send(owner(), 'POST', ws, '', { threadId: 'another' })
    expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
    expect((await send(owner(), 'GET', ws)).body.items).toHaveLength(1)
    expect((await send(owner(), 'POST', ws, `/${id}/stop`)).status).toBe(200)
    expect((await send(owner(), 'DELETE', ws, `/${id}`, { now: true })).status).toBe(202)
    await x.main.drain()
    expect((await send(owner(), 'GET', ws)).body.items).toHaveLength(0)
  })

  test('a suspended workspace has no machine that works, and gets none', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'suspended')
    await x.running(ws, id)
    const deps = { db: x.w.t.db, identity: x.main.app.config.identity, notifier: x.main.app.deps.notifier, audit: x.main.app.deps.auditSink, logger: x.log.logger, now: () => x.w.clock.now }
    const done = await setSuspension(deps, { kind: 'workspace', id: ws }, { suspend: true, reason: 'a test', operator: 'ops@acme.test' })
    expect(done.runnersStopped).toBe(2)
    await x.until(async () => (await x.machine(ws, id))?.state === 'stopped')
    expect((await send(owner(), 'POST', ws, '', { threadId: 'suspended' })).status).toBe(403)
    await setSuspension(deps, { kind: 'workspace', id: ws }, { suspend: false, reason: 'a test', operator: 'ops@acme.test' })
    await x.start(ws, 'suspended')
    await x.running(ws, id)
  })

  test('an owner who left: the machines of their threads stop, and start again for the next owner', async () => {
    const leaver = await x.w.signIn(uniqueEmail('leaver'))
    await x.w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${leaver.userId}, 'editor')`
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'left-behind')
    await x.running(ws, id)
    await x.w.t.admin`update workspaces set owner_user_id = ${leaver.userId} where id = ${ws} or thread_of = ${ws}`
    await x.w.t.admin`update workspace_access set user_id = ${leaver.userId} where workspace_id = ${ws} and role = 'owner'`
    const { registerRunnerHooks } = await import('../../hooks.ts')
    const off = registerRunnerHooks({ runners: x.main.runners, auditSink: x.main.app.deps.auditSink, logger: x.log.logger } as never)
    expect((await x.call(owner(), 'DELETE', `/api/v1/orgs/${A()}/members/${leaver.userId}`)).status).toBeLessThan(300)
    off()
    await x.until(async () => (await x.w.t.admin`select state from workspaces where id = ${id}`)[0]!.state === 'stopped')
    const refused = await send(owner(), 'POST', ws, '', { threadId: 'left-behind' })
    expect([refused.status, refused.body.error.details?.reason]).toEqual([409, 'owner_left'])
    expect((await x.call(owner(), 'POST', `/api/v1/orgs/${A()}/workspaces/${ws}/transfer`, { toUserId: owner().userId })).status).toBe(200)
    await x.start(ws, 'left-behind')
    await x.running(ws, id)
  })
})

describe('what a machine uses, and what it costs', () => {
  test('the load is measured in the machine, at the most every two seconds', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'load')
    expect((await send(owner(), 'GET', ws, `/${id}/load`)).body).toEqual({ load: null })
    await x.running(ws, id)
    x.w.clock.now += 3_000
    const before = x.runner.count(LOAD)
    const { load } = (await send(owner(), 'GET', ws, `/${id}/load`)).body
    expect(load).toEqual({ cpuPercent: 100, memoryBytes: 3_000_000_000, memoryMaxBytes: 2 * 1024 ** 3, diskBytes: 6_000_000_000, diskMaxBytes: 10 * 1024 ** 3 })
    await send(owner(), 'GET', ws, `/${id}/load`)
    expect(x.runner.count(LOAD) - before).toBe(1)
    x.w.clock.now += 3_000
    x.runner.fail(LOAD, 'timeout')
    expect((await send(owner(), 'GET', ws, `/${id}/load`)).body).toEqual({ load: null })
  })

  test('its time is its workspace’s on the page of use, and is told for each thread', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'usage')
    await x.running(ws, id)
    const from = x.w.clock.now
    await x.later(90 * MINUTE)
    await x.w.t.admin`update runner_instances set last_heartbeat_at = ${new Date(x.w.clock.now)} where workspace_id = ${id}`
    const machine = (await x.machine(ws, id))!
    expect(machine.ranSeconds).toBeGreaterThanOrEqual(90 * 60)
    expect(machine.ranSeconds).toBeLessThan(90 * 60 + 60)
    // small: 0.02 US dollars an hour
    expect(machine.costMicroUsd!).toBeGreaterThanOrEqual(30_000)
    expect(machine.costMicroUsd!).toBeLessThan(31_000)
    const { items, total } = (await x.call(owner(), 'GET', `/api/v1/orgs/${A()}/usage/threads`)).body
    const mine = items.find((i: { machineId: string }) => i.machineId === id)
    expect(mine).toMatchObject({ workspaceId: ws, resourceClass: 'small', isGone: false, startedBy: { userId: owner().userId } })
    expect(JSON.stringify(items)).not.toContain('"usage"')
    expect(Math.abs(mine.seconds - machine.ranSeconds)).toBeLessThanOrEqual(1)
    expect(total.threads).toBe(items.length)
    expect((await x.call(x.ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/usage/threads`)).status).toBe(403)
    // the hours that are over, in the rollups
    const recorder = createUsageRecorder({ log: x.log.logger })
    await recordRunnerSeconds({ db: x.w.t.db, recorder, log: x.log.logger }, new Date(x.w.clock.now + HOUR))
    const rows = (await x.w.t.admin`select dimension_key as key, sum(quantity)::int as n from usage_daily where org_id = ${A()} and meter = 'runner.seconds' and dimension_key in (${`threadMachineId=${id}`}, ${`workspaceId=${ws}`}, ${`workspaceId=${id}`}) group by 1 order by 1`) as Array<{ key: string; n: number }>
    expect(rows.map((r) => r.key)).toEqual([`threadMachineId=${id}`, `workspaceId=${ws}`])
    expect(rows[1]!.n).toBeGreaterThan(rows[0]!.n)
    expect(from).toBeLessThan(x.w.clock.now)
  })

  test('without a price there is no cost, not a cost of nothing', async () => {
    const free = await threadsWorld({ config: { hourPrices: null } })
    try {
      const ws = await free.workspace()
      const { id } = await free.start(ws, 'free')
      await free.running(ws, id)
      expect((await free.machine(ws, id))!.costMicroUsd).toBeNull()
      expect((await free.call(free.ctx.members.A.owner, 'GET', `/api/v1/orgs/${free.ctx.orgA.id}/usage/threads`)).body.total.costMicroUsd).toBeNull()
    } finally {
      await free.close()
    }
  }, 60_000)
})

describe('what can go wrong', () => {
  test('a host without room says so, is asked again, and the thread begins by itself', async () => {
    const ws = await x.workspace()
    const real = x.provider.ensureVolume.bind(x.provider)
    x.provider.ensureVolume = async () => { throw new VolumeCopyError('no_space', 'the pool of disks is full') }
    const { id } = await x.start(ws, 'no-room')
    await x.until(async () => (await x.machine(ws, id))?.problem === 'no_room')
    const waiting = (await x.machine(ws, id))!
    expect(waiting.state).toBe('copying')
    expect(Date.parse(waiting.retryAt!)).toBeGreaterThan(x.w.clock.now - MINUTE)
    await x.later(5 * MINUTE)
    await x.main.drain()
    expect((await x.machine(ws, id))!.state).toBe('copying')
    x.provider.ensureVolume = real
    await x.running(ws, id)
    expect((await x.machine(ws, id))!.problem).toBeNull()
    // Half an hour without room: it says that it did not start, and a press tries again
    x.provider.ensureVolume = async () => { throw new VolumeCopyError('no_space', 'the pool of disks is full') }
    const second = await x.start(ws, 'no-room-2')
    await x.until(async () => (await x.machine(ws, second.id))?.state === 'failed', { stepMs: 20_000 })
    expect((await x.machine(ws, second.id))!).toMatchObject({ problem: 'no_room', retryAt: null })
    x.provider.ensureVolume = real
    await x.start(ws, 'no-room-2')
    await x.running(ws, second.id)
  }, 60_000)

  test('a workspace whose runner is from before threads had machines: it says that a restart helps', async () => {
    const ws = await x.workspace()
    x.runner.fail(HOLD, 'refused')
    const { id } = await x.start(ws, 'old-runner')
    await x.until(async () => (await x.machine(ws, id))?.state === 'failed')
    expect((await x.machine(ws, id))!.problem).toBe('runner_outdated')
    expect(x.provider.volumes.has(x.provider.volumeRefOf(id))).toBe(false)
    x.runner.heal()
    await x.start(ws, 'old-runner')
    await x.running(ws, id)
  })

  test('a copy that was not cut in time is thrown away, and nothing of it is used', async () => {
    const ws = await x.workspace()
    x.runner.expiresNext = 2
    const { id } = await x.start(ws, 'expired')
    await x.running(ws, id)
    expect(x.runner.expiresNext).toBeLessThanOrEqual(0)
    x.runner.expiresNext = 0
    await x.sweep()
    expect(x.provider.copied.size).toBe(0)
  })

  test('a runner that does not hold lets go again, and after some tries the thread says that the disk could not be copied', async () => {
    const ws = await x.workspace()
    x.runner.fail(HOLD, 'timeout')
    const { id } = await x.start(ws, 'no-hold')
    await x.until(async () => (await x.machine(ws, id))?.state === 'failed', { stepMs: 5_000 })
    expect((await x.machine(ws, id))!.problem).toBe('copy_failed')
    expect(x.runner.held.size).toBe(0)
  })

  test('a workspace that starts is waited for', async () => {
    const ws = await x.workspace({ running: false })
    // Asked to run, and no worker has looked at it yet
    await x.main.runners.wake(A(), ws, 'api_start')
    const { id } = await x.start(ws, 'while-it-starts')
    await x.running(ws, id)
    expect(x.provider.readFile(id, 'README.md')).toBe(`the files of ${ws}`)
  })

  test('a machine that is killed starts again on its disk; killed again and again it says so', async () => {
    const ws = await x.workspace()
    const { id } = await x.start(ws, 'killed')
    await x.running(ws, id)
    x.provider.writeFile(id, 'work.txt', 'here')
    x.provider.kill(x.provider.activeRunnerOf(id)!.providerRef)
    await x.main.runners.reconciler!.reconcileOne(A(), id)
    await x.running(ws, id)
    expect(x.provider.readFile(id, 'work.txt')).toBe('here')
    await x.until(async () => {
      const runner = x.provider.activeRunnerOf(id)
      if (runner?.phase === 'running') x.provider.kill(runner.providerRef)
      return (await x.machine(ws, id))?.state === 'failed'
    })
    expect((await x.machine(ws, id))!).toMatchObject({ state: 'failed', problem: 'crash_loop' })
    // The workspace noticed nothing
    expect(x.provider.activeRunnerOf(ws)?.phase).toBe('running')
  })

  test('one that is killed before it is ready starts again by itself, at once; killed each time it says so', async () => {
    const ws = await x.workspace()
    /** Starts the machine of a thread; the first `times` runners of it are killed as soon as they run, before one is ready. */
    const killedEarly = async (thread: string, times: number, end: 'running' | 'failed'): Promise<ThreadMachine> => {
      x.provider.unhealthyNext(times)
      const { id } = await x.start(ws, thread)
      let killed = 0
      const seen = new Map<string, number>()
      const killer = setInterval(() => {
        const runner = x.provider.activeRunnerOf(id)
        if (runner?.phase !== 'running' || runner.healthy) return
        // The clock goes on first, and what looks after the machine has seen it: a crash is later than the start
        const since = seen.get(runner.providerRef)
        if (since === undefined) {
          seen.set(runner.providerRef, performance.now())
          x.w.clock.now += 1_000
        } else if (performance.now() - since > 100) {
          x.provider.kill(runner.providerRef)
          killed++
        }
      }, 5)
      try {
        const from = x.w.clock.now
        await x.until(async () => (await x.machine(ws, id))?.state === end)
        expect(x.w.clock.now - from).toBeLessThan(15_000)
        expect(killed).toBe(times)
      } finally {
        clearInterval(killer)
      }
      return (await x.machine(ws, id))!
    }
    expect(await killedEarly('killed-early', 1, 'running')).toMatchObject({ state: 'running', problem: null })
    const again = await killedEarly('killed-each-time', testConfig().runners.maxRestarts + 1, 'failed')
    expect(again).toMatchObject({ state: 'failed', problem: 'crash_loop' })
  })
})
