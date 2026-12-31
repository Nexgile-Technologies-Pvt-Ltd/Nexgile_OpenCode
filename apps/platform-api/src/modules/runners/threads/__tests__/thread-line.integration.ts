/**
 * What a workspace and the machines of its threads say to each other through the platform (MCH-2), against PostgreSQL, with the real
 * credentials of runners: who hears whom, for whom it is done, and what of it the platform keeps.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { useOwnRolesSwitch } from '@nexgile/db'
import { RunnerThreadMachines } from '@nexgile/platform-client/internal'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { RunnerCallError, type RunnerCallOptions } from '../../call-runner.ts'
import { HOUR, threadsWorld, type ThreadsWorld } from './threads-world.ts'

const { THREAD, HOME } = RPC_CHANNELS.machine
const SECRET = 'words-of-the-chat-that-nobody-keeps'

let x: ThreadsWorld
const members = () => x.ctx.members.A
const A = () => x.ctx.orgA.id
let heard: Array<{ to: string; channel: string; call: any; options: RunnerCallOptions }> = []

beforeAll(async () => {
  x = await threadsWorld()
})
afterAll(async () => {
  await x?.close()
})
beforeEach(async () => {
  await x.later(2 * HOUR)
  x.runner.heal()
  x.flag.on = true
  x.limits.maxRunning = 1_000
  heard = []
  x.runner.onLine = (to, channel, call, options) => {
    heard.push({ to, channel, call, options })
    return { heard: true }
  }
})

const addTo = async (workspaceId: string, who: Person, role: 'editor' | 'viewer') =>
  void (await x.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${workspaceId}, ${A()}, ${who.userId}, ${role}, ${members().owner.userId})`)
const auditOf = async (workspaceId: string) =>
  (await x.w.t.admin`select action, actor_type, actor_id, details from audit_events where org_id = ${A()} and action like 'thread_machine.%' and target_id = ${workspaceId} order by occurred_at, id`) as Array<{ action: string; actor_type: string; actor_id: string; details: Record<string, unknown> }>
const start = (workspaceId: string, body: Record<string, unknown> = {}) => x.asRunner(workspaceId, 'POST', 'thread-machines/start', { threadId: 'thr_1', userId: members().owner.userId, ...body })
/** A workspace with the machine of one thread, both running. */
async function pair(threadId = 'thr_1'): Promise<{ home: string; machine: string }> {
  const home = await x.workspace()
  const res = await start(home, { threadId })
  expect(res.status).toBe(200)
  await x.running(home, res.body.machine.id)
  return { home, machine: res.body.machine.id }
}
const ask = (home: string, machineId: string, body: Record<string, unknown> = {}) => x.asRunner(home, 'POST', 'thread-machines/call', { machineId, userId: null, timeoutMs: 5_000, message: { say: SECRET }, ...body })
const tell = (machine: string, body: Record<string, unknown> = {}) => x.asRunner(machine, 'POST', 'thread-home', { wake: false, timeoutMs: 5_000, message: { steps: [SECRET] }, ...body })

describe('the workspace starts and ends the machines of its threads', () => {
  test('for a person, and for itself where nobody is behind it: the same machine, the same line, the same audit rows', async () => {
    const home = await x.workspace()
    const first = await start(home, { resourceClass: 'medium' })
    expect(first.status).toBe(200)
    expect(first.body.machine).toMatchObject({ threadId: 'thr_1', resourceClass: 'medium', startedBy: { userId: members().owner.userId } })
    expect((await start(home, { userId: null })).body.machine.id).toBe(first.body.machine.id)
    const alone = await start(home, { threadId: 'thr_2', userId: null })
    expect(alone.body.machine).toMatchObject({ threadId: 'thr_2', resourceClass: 'small', startedBy: { userId: members().owner.userId } })

    const list = await x.asRunner(home, 'GET', 'thread-machines')
    expect(RunnerThreadMachines.parse(list.body)).toMatchObject({ isOn: true, max: 1_000, sizes: ['small', 'medium', 'large'], ownSize: 'small' })
    expect(list.body.items.map((m: { threadId: string }) => m.threadId).sort()).toEqual(['thr_1', 'thr_2'])

    await x.running(home, first.body.machine.id)
    expect((await x.asRunner(home, 'POST', 'thread-machines/rest', { machineId: first.body.machine.id, how: 'stop', userId: null })).status).toBe(200)
    await x.until(async () => (await x.machine(home, first.body.machine.id))?.state === 'stopped')
    expect((await x.asRunner(home, 'POST', 'thread-machines/rest', { machineId: first.body.machine.id, how: 'over', userId: members().owner.userId })).body.machine.overAt).not.toBeNull()
    expect((await x.asRunner(home, 'POST', 'thread-machines/rest', { machineId: alone.body.machine.id, how: 'now', userId: null })).status).toBe(200)

    expect((await auditOf(home)).map((r) => [r.action, r.actor_type, r.actor_id === members().owner.userId, r.details.machine_id === first.body.machine.id])).toEqual([
      ['thread_machine.started', 'user', true, true],
      ['thread_machine.started', 'system', false, true],
      ['thread_machine.started', 'system', false, false],
      ['thread_machine.stopped', 'system', false, true],
      ['thread_machine.ended', 'user', true, true],
      ['thread_machine.deleted', 'system', false, false],
    ])
  })

  test('a viewer, somebody who lost the workspace and somebody of another organisation start and end nothing', async () => {
    const { home, machine } = await pair()
    await addTo(home, members().viewer, 'editor') // a viewer of the organisation stays one
    await addTo(home, members().editor, 'viewer')
    const before = (await auditOf(home)).length
    for (const who of [members().viewer, members().editor, members().admin, x.ctx.members.B.owner]) {
      expect([(await start(home, { threadId: 'thr_9', userId: who.userId })).status, (await x.asRunner(home, 'POST', 'thread-machines/rest', { machineId: machine, how: 'now', userId: who.userId })).status]).toEqual([403, 403])
    }
    expect((await auditOf(home)).length).toBe(before)
    expect((await x.machine(home, machine))?.state).toBe('running')
  })

  test('an own role: whoever works there wakes a machine and puts it to sleep, only who may start threads gets a new one or ends it; the other side hears the rights', async () => {
    const { home, machine } = await pair()
    const { viewer } = members()
    await addTo(home, viewer, 'editor')
    const roleId = Bun.randomUUIDv7()
    const may = async (rights: string[]) => {
      await x.w.t.admin`delete from org_roles where org_id = ${A()}`
      await x.w.t.admin`insert into org_roles (org_id, id, name, rights, known) values (${A()}, ${roleId}, 'Here for some things', ${rights}, ${rights})`
      await x.w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A()}, gen_random_uuid(), ${roleId}, ${viewer.userId})`
      const as = { userId: viewer.userId }
      const wakes = (await start(home, as)).status
      await x.running(home, machine)
      heard = []
      await ask(home, machine, as)
      const rests = (await x.asRunner(home, 'POST', 'thread-machines/rest', { machineId: machine, how: 'stop', ...as })).status
      return { wakes, rests, hears: heard[0]?.call.as.rights?.toSorted(), isNew: (await start(home, { threadId: `thr_new_${rights.length}`, ...as })).status, ends: (await x.asRunner(home, 'POST', 'thread-machines/rest', { machineId: Bun.randomUUIDv7(), how: 'now', ...as })).status }
    }
    try {
      useOwnRolesSwitch((orgId) => orgId === A())
      expect(await may(['cowork.approve'])).toEqual({ wakes: 200, rests: 200, hears: ['cowork.approve'], isNew: 403, ends: 403 })
      expect(await may(['cowork.approve', 'cowork.threads.start'])).toEqual({ wakes: 200, rests: 200, hears: ['cowork.approve', 'cowork.threads.start'], isNew: 200, ends: 404 })
    } finally {
      useOwnRolesSwitch(() => false)
      await x.w.t.admin`delete from org_roles where org_id = ${A()}`
    }
  })

  test('the switch off: no new one; those that are there go on, end, and the list says that it is off', async () => {
    const { home, machine } = await pair()
    x.flag.on = false
    expect((await start(home, { threadId: 'thr_2' })).body.error).toMatchObject({ code: 'feature_disabled' })
    expect((await x.asRunner(home, 'GET', 'thread-machines')).body).toMatchObject({ isOn: false, items: [{ id: machine }] })
    expect((await ask(home, machine)).status).toBe(200)
    expect((await tell(machine)).status).toBe(200)
    expect((await x.asRunner(home, 'POST', 'thread-machines/rest', { machineId: machine, how: 'over', userId: null })).status).toBe(200)
  })

  test('a workspace that asks for too many is held back like a person', async () => {
    const home = await x.workspace()
    const statuses: number[] = []
    for (let i = 0; i < 121; i++) {
      if (i % 100 === 99) await x.later(61_000)
      statuses.push((await start(home)).status)
    }
    expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true)
    expect(statuses[120]).toBe(429)
  }, 120_000)
})

describe('what the two say to each other', () => {
  test('goes to the other one and comes back, with who it is, as the platform knows it', async () => {
    const { home, machine } = await pair()
    await addTo(home, members().editor, 'editor')
    const asked = await ask(home, machine, { userId: members().editor.userId, message: { say: SECRET, as: { role: 'owner' } } })
    expect([asked.status, asked.body]).toEqual([200, { answer: { heard: true } }])
    const told = await tell(machine)
    expect([told.status, told.body]).toEqual([200, { answer: { heard: true } }])
    expect(heard.map(({ to, channel, call }) => ({ to, channel, call }))).toEqual([
      { to: machine, channel: THREAD, call: { as: { userId: members().editor.userId, name: expect.any(String), role: 'editor' }, message: { say: SECRET, as: { role: 'owner' } } } },
      { to: home, channel: HOME, call: { machineId: machine, threadId: 'thr_1', message: { steps: [SECRET] } } },
    ])
    expect(heard[0]!.options).toMatchObject({ service: 'thread-machines', actingFor: { userId: members().editor.userId }, wake: false })
    expect(heard[1]!.options).toMatchObject({ service: 'thread-machines', actingFor: { automation: `thread:${machine}` }, wake: false })
  })

  test('the role is the one of this moment, and somebody without one asks nothing', async () => {
    const { home, machine } = await pair()
    await addTo(home, members().editor, 'editor')
    const role = async () => {
      heard = []
      const res = await ask(home, machine, { userId: members().editor.userId })
      return res.status === 200 ? heard[0]!.call.as.role : res.status
    }
    expect(await role()).toBe('editor')
    await x.w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${home} and user_id = ${members().editor.userId}`
    expect(await role()).toBe('viewer')
    await x.w.t.admin`delete from workspace_access where workspace_id = ${home} and user_id = ${members().editor.userId}`
    expect(await role()).toBe(403)
    expect((await ask(home, machine, { userId: x.ctx.members.B.owner.userId })).status).toBe(403)
    expect(heard).toEqual([])
  })

  test('a workspace reaches its own machines alone, a machine its own workspace alone, and neither plays the other', async () => {
    const [one, two] = [await pair(), await pair()]
    expect((await ask(one.home, two.machine)).status).toBe(404)
    expect((await ask(one.home, two.home)).status).toBe(404)
    expect((await ask(one.home, one.home)).status).toBe(404)
    expect((await x.asRunner(one.home, 'POST', 'thread-machines/rest', { machineId: two.machine, how: 'now', userId: null })).status).toBe(404)
    // A machine has no machines, and a workspace has no workspace that it belongs to
    expect((await ask(one.machine, one.machine)).status).toBe(404)
    expect((await start(one.machine)).status).toBe(404)
    expect((await x.asRunner(one.machine, 'GET', 'thread-machines')).status).toBe(404)
    expect((await tell(one.home)).status).toBe(404)
    expect(heard).toEqual([])
  })

  test('why there is no answer: it sleeps, it is away, or it refused, in its own words; never a 5xx, which a runner sends again', async () => {
    const { home, machine } = await pair()
    const cause = Object.assign(new Error('The thread is not there any more.'), { code: 'HANDLER_ERROR' })
    for (const [error, reason, message] of [
      [new RunnerCallError('workspace_unavailable', 'x', 'not_running'), 'asleep', 'It does not run now.'],
      [new RunnerCallError('timeout', 'x'), 'away', 'It does not answer now.'],
      [new RunnerCallError('disconnected', 'x', 'network'), 'away', 'It does not answer now.'],
      [new RunnerCallError('runner_error', 'The runner answered machine:thread with an error: x', 'HANDLER_ERROR', { cause }), 'refused', 'The thread is not there any more.'],
    ] as const) {
      x.runner.onLine = () => { throw error }
      for (const res of [await ask(home, machine), await tell(machine)]) {
        expect(res.status).toBe(409)
        expect(res.body.error).toMatchObject({ message, details: { reason } })
      }
    }
    expect((await ask(home, machine)).body.error.details.code).toBe('HANDLER_ERROR')
  })

  test('a report wakes the workspace that went to sleep, not the one that a person stopped', async () => {
    const { home, machine } = await pair()
    const wakes = async (wake: boolean) => {
      heard = []
      await tell(machine, { wake })
      return heard[0]!.options.wake
    }
    const sleeps = (reason: string) => x.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', desired_reason = ${reason}, state_reason = ${reason} where id = ${home}`
    expect([await wakes(false), await wakes(true)]).toEqual([false, true])
    await sleeps('idle')
    expect([await wakes(false), await wakes(true)]).toEqual([false, true])
    await sleeps('api_stop')
    expect([await wakes(false), await wakes(true)]).toEqual([false, false])
  })

  test('nothing of what they say is in the database or in the log', async () => {
    const { home, machine } = await pair()
    await ask(home, machine, { userId: members().owner.userId })
    await tell(machine)
    x.runner.onLine = () => { throw new RunnerCallError('timeout', 'x') }
    await ask(home, machine)
    await tell(machine)
    expect(x.log.lines.join('\n')).not.toContain(SECRET)
    const tables = (await x.w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
    const found: string[] = []
    for (const { name } of tables) {
      const [row] = await x.w.t.admin.unsafe(`select count(*)::int as n from "${name}" t where t::text like '%${SECRET}%'`)
      if (row.n > 0) found.push(name)
    }
    expect(found).toEqual([])
  })

  test('a message of 8 MB goes through, and a larger one is refused', async () => {
    const { home, machine } = await pair()
    expect((await ask(home, machine, { message: 'x'.repeat(7_900_000) })).status).toBe(200)
    expect((await ask(home, machine, { message: 'x'.repeat(8_500_000) })).status).toBe(413)
    expect((await tell(machine, { message: 'x'.repeat(8_500_000) })).status).toBe(413)
    expect(heard).toHaveLength(1)
  })

  test('without the credential of a runner, or on the public address, there is nothing', async () => {
    for (const [method, route] of [['GET', 'thread-machines'], ['POST', 'thread-machines/start'], ['POST', 'thread-machines/rest'], ['POST', 'thread-machines/call'], ['POST', 'thread-home']] as const) {
      const init = { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) }
      expect((await x.main.app.request(`/internal/v1/runner/${route}`, { ...init, listener: 'internal' })).status).toBe(401)
      expect((await x.main.app.request(`/internal/v1/runner/${route}`, init)).status).toBe(404)
    }
  })
})
