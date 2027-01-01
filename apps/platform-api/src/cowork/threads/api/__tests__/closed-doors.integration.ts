/**
 * The epic DOR (#2295) on PostgreSQL: an administrator closes and opens the API, other AI tools and the terminal program for the whole organisation.
 * Through a closed way in comes no thread, no message and no answer; reading and stopping go on, and the other ways in stay as they are. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { CLOSABLE_THREAD_DOORS, type ClosableThreadDoor, type CoworkThreadPlace, type ThreadDoor } from '@nexgile/platform-client'
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mcpWorld, type McpWorld, type SignIn } from '../../../../mcp/cowork/__tests__/world.ts'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { WORK_JOB } from '../../service.ts'
import type { Token, Who } from './world.ts'

setDefaultTimeout(60_000)
const TASK = 'Fix the red test in cart.test.ts.'
const SENTENCE = 'An administrator of this organisation has closed this way in: threads are not started, written to or answered'

let T: McpWorld
let script: Token
let computer: Token
let tool: SignIn
beforeAll(async () => {
  T = await mcpWorld('dorx')
  for (const org of [T.A, T.c.orgB.id]) {
    await T.w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.terminal_program', ${{ enabled: true, allowOrgs: [org] }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = jsonb_set(feature_flags.rules, '{allowOrgs}', (feature_flags.rules->'allowOrgs') || ${[org]}::jsonb)`
  }
  await Promise.all([T.w.deps.flags.reread(), T.app.deps.flags.reread()])
  script = await T.token('personal', T.P.ravi)
  computer = await T.terminal(T.P.ravi)
  tool = await T.signIn(T.P.ravi)
}, 120_000)
afterAll(async () => {
  await T?.close()
})
afterEach(async () => {
  Object.assign(T.instead, { start: null, send: null, read: null, inside: null })
  T.flags['cloud.start_outside'] = true
  await T.w.t.admin`delete from cowork_closed_doors where org_id in (${T.A}, ${T.c.orgB.id})`
})

const press = (door: ClosableThreadDoor, isOpen: boolean, who: Who = T.P.admin): Promise<ThreadDoor> => T.get('threadDoors.set', who, { door, body: { isOpen } })
const doorsNow = async (who: Who = T.P.owner): Promise<ThreadDoor[]> => (await T.get('threadDoors.list', who)).doors
const closedNow = async () => (await doorsNow()).filter((one) => !one.isOpen).map((one) => one.door)
const start = (who: Who, body: Record<string, unknown> = {}, o: { key?: string; status?: number } = {}) => T.get('threads.start', who, { body: { workspaceId: T.WS.ravi, task: TASK, ...body }, ...o })
const threadsOf = async () => Number((await T.w.t.admin<Array<{ n: string }>>`select count(*) as n from cowork_threads where org_id = ${T.A}`)[0]!.n)
const messagesOf = async (id: string) => Number((await T.w.t.admin<Array<{ n: string }>>`select count(*) as n from cowork_thread_messages where org_id = ${T.A} and thread_id = ${id}`)[0]!.n)
const recorded = async (of: string) => await T.w.t.admin<Array<{ action: string; actor: string; details: Record<string, unknown> }>>`
  select action, actor_id as actor, details from audit_events where org_id = ${T.A} and action like ${of} order by occurred_at, id`
/** One that works, and asks something that a person answers. */
async function asking(who: Who): Promise<string> {
  const { id } = await start(who)
  expect(await T.jobs(WORK_JOB, id)).toEqual([null])
  T.at.get(id)!.inside = { now: { ok: true, what: 'now', report: null, asks: [{ id: 'ask-1', action: 'run', what: 'bun install', reason: 'It writes outside the folder.' }] as never } }
  return id
}

describe('the switches', () => {
  test('all stand open at first; closing says who and when, once; opening forgets it', async () => {
    expect(await doorsNow()).toEqual(CLOSABLE_THREAD_DOORS.map((door) => ({ door, isOpen: true, closedBy: null, closedAt: null })))
    const at = T.w.clock.now
    const shut = await press('mcp', false)
    expect(shut).toEqual({ door: 'mcp', isOpen: false, closedBy: { userId: T.P.admin.userId, name: expect.any(String) }, closedAt: new Date(at).toISOString() })
    // somebody else presses it again, later: nothing changes, and nothing is written down
    T.w.clock.now += 5_000
    expect(await press('mcp', false, T.P.owner)).toEqual(shut)
    expect(await doorsNow()).toEqual([{ door: 'api', isOpen: true, closedBy: null, closedAt: null }, shut, { door: 'cli', isOpen: true, closedBy: null, closedAt: null }])
    expect(await press('mcp', true, T.P.owner)).toEqual({ door: 'mcp', isOpen: true, closedBy: null, closedAt: null })
    expect(await press('mcp', true)).toMatchObject({ isOpen: true })
    expect((await recorded('thread_door.%')).map(({ action, actor, details }) => [action, actor, details])).toEqual([
      ['thread_door.closed', T.P.admin.userId, { door: 'mcp' }],
      ['thread_door.opened', T.P.owner.userId, { door: 'mcp' }],
    ])
  })

  test('two administrators at the same moment: one of them closed it, and the record has it once', async () => {
    const before = (await recorded('thread_door.closed')).length
    const both = await Promise.all([press('api', false), press('api', false, T.P.owner), press('api', false), press('api', false, T.P.owner)])
    expect(new Set(both.map((one) => one.closedBy!.userId)).size).toBe(1)
    expect((await recorded('thread_door.closed')).length).toBe(before + 1)
  })

  test('only who looks after the tokens of the organisation reads or presses them, and only in a session', async () => {
    const theirs: Array<[string, Who, number[]]> = [
      ['somebody who works here', T.P.ravi, [403]],
      ['who only reads', T.P.viewer, [403]],
      ['the owner of another organisation', T.P.outsider, [404]],
      ['nobody', null, [401]],
      ['a token with every right for threads', await T.token('personal', T.P.owner), [401, 403]],
      ['the computer of an owner', await T.terminal(T.P.owner), [401, 403]],
    ]
    for (const [name, who, statuses] of theirs) {
      for (const [method, path, body] of [['GET', T.path('', 'thread-doors'), undefined], ['PUT', T.path('/api', 'thread-doors'), { isOpen: false }]] as const) {
        const { status } = await T.api(who, method, path, body)
        expect([name, method, statuses.includes(status) ? 'refused' : status]).toEqual([name, method, 'refused'])
      }
    }
    expect(await closedNow()).toEqual([])
  })

  test('another organisation has doors of its own', async () => {
    await press('api', false)
    const got = await T.api(T.P.outsider, 'GET', T.path('', 'thread-doors', T.c.orgB.id))
    expect([got.status, got.body.doors.map((one: ThreadDoor) => one.isOpen)]).toEqual([200, [true, true, true]])
  })

  test('a door that has a page of its own, one that nobody knows, and anything that is not a yes or a no', async () => {
    for (const door of ['slack', 'comment', 'jira', 'API', 'none', '%20']) expect([door, (await T.api(T.P.admin, 'PUT', T.path(`/${door}`, 'thread-doors'), { isOpen: false })).status]).toEqual([door, 400])
    for (const body of [{}, { isOpen: 'false' }, { isOpen: null }, { isOpen: 0 }, { isOpen: false, door: 'mcp' }, [], 'no']) expect([body, (await T.api(T.P.admin, 'PUT', T.path('/api', 'thread-doors'), body)).status]).toEqual([body, 400])
    expect(await closedNow()).toEqual([])
  })

  test('whoever closed one and left: it stays closed, without their name', async () => {
    await press('cli', false)
    await T.w.t.admin`update cowork_closed_doors set closed_by = null where org_id = ${T.A}`
    expect((await doorsNow()).at(-1)).toEqual({ door: 'cli', isOpen: false, closedBy: null, closedAt: expect.any(String) })
    await expect(start(computer, {}, { status: 403 })).resolves.toMatchObject({ details: { reason: 'door_closed' } })
  })
})

describe('a closed way in', () => {
  test('the API: no start, no message; reading and stopping go on, and so does the work', async () => {
    const id = await asking(script)
    const key = 'build-77'
    const kept = await start(script, { title: 'Before' }, { key })
    await press('api', false)
    const [threads, messages] = [await threadsOf(), await messagesOf(id)]
    const refusal = { code: 'forbidden', message: `${SENTENCE} through the API. Those that work go on, and can be read and stopped.`, details: { reason: 'door_closed', door: 'api' } }
    expect(await start(script, {}, { status: 403 })).toMatchObject(refusal)
    expect(await T.get('threads.send', script, { threadId: id, body: { text: 'Go on.' }, status: 403 })).toMatchObject(refusal)
    expect([await threadsOf(), await messagesOf(id)]).toEqual([threads, messages])
    // the same start again, whose answer was lost, hears of the thread that is there
    expect((await start(script, { title: 'Before' }, { key })).id).toBe(kept.id)
    expect((await recorded('cowork_thread.refused')).slice(-2).map(({ details }) => details)).toEqual([
      { door: 'api', asked: 'start', reason: 'door_closed', workspaceId: T.WS.ravi },
      { door: 'api', asked: 'message', reason: 'door_closed' },
    ])
    // what works goes on and can be read, with its report, its messages and its changes
    await T.say(id, T.report('finished', 'Done: it waits for the right price now.'))
    expect(await T.get('threads.read', script, { threadId: id })).toMatchObject({ state: 'finished', report: 'Done: it waits for the right price now.' })
    expect((await T.get('threads.list', script)).items.map((one: { id: string }) => one.id)).toContain(id)
    await T.get('threads.stop', script, { threadId: kept.id })
    expect(await T.get('threads.read', script, { threadId: kept.id })).toMatchObject({ state: 'stopped' })
    // the two others are open
    await start(computer)
    await T.use(tool, 'start_code_thread', { task: TASK, repository: T.repos.app.name })
    await press('api', true)
    await start(script)
  })

  test('a service token is closed out with everybody', async () => {
    const service = await T.token('service', T.P.ravi, undefined, { role: 'admin' })
    const ws = await T.workspace(T.P.admin, [T.repos.app.id])
    await T.name(service, T.P.admin, [ws])
    await start(service, { workspaceId: ws })
    await press('api', false)
    expect(await start(service, { workspaceId: ws }, { status: 403 })).toMatchObject({ details: { reason: 'door_closed' } })
  })

  test('the terminal program: no start, no message and no answer; stopping goes on', async () => {
    const id = await asking(computer)
    await press('cli', false)
    const calls = T.runner.calls.length
    const refusal = { code: 'forbidden', message: `${SENTENCE} from the terminal program. Those that work go on, and can be read and stopped.`, details: { reason: 'door_closed', door: 'cli' } }
    expect(await start(computer, {}, { status: 403 })).toMatchObject(refusal)
    expect(await T.get('threads.send', computer, { threadId: id, body: { text: 'Go on.' }, status: 403 })).toMatchObject(refusal)
    expect(await T.get('threads.answer', computer, { threadId: id, askId: 'ask-1', body: { answer: 'approve' }, key: 'press-1', status: 403 })).toMatchObject(refusal)
    expect(T.runner.calls.slice(calls).filter((c) => c.channel === 'threads:answerOutsideAsk')).toEqual([])
    expect((await recorded('cowork_thread.refused')).slice(-3).map(({ details: { door, asked, reason } }) => [door, asked, reason])).toEqual([['cli', 'start', 'door_closed'], ['cli', 'message', 'door_closed'], ['cli', 'answer', 'door_closed']])
    expect((await T.get('threads.asks', computer, { threadId: id })).items).toHaveLength(1)
    // the computer hears it before it asks for anything, the script of the same person hears nothing of it, and who may start nothing anyway hears that
    const refusedAt = async (who: Who) => (await T.get('threads.places', who, { query: `remote=${encodeURIComponent(T.repos.app.name)}` })).items.find((one: CoworkThreadPlace) => one.organisation.id === T.A)
    expect(await refusedAt(computer)).toMatchObject({ refused: 'closed', repository: null })
    expect(await refusedAt(script)).toMatchObject({ refused: null, repository: { id: T.repos.app.id } })
    expect(await refusedAt(await T.terminal(T.P.viewer))).toMatchObject({ refused: 'rights' })
    await T.get('threads.stop', computer, { threadId: id })
    await start(script)
    await press('cli', true)
    await start(computer)
  })

  test('another AI tool, with a sign-in or a token of its person: it reads why, and can still look and stop', async () => {
    const { answer: { thread } } = await T.use(tool, 'start_code_thread', { task: TASK, repository: T.repos.app.name, title: 'Cart of today' })
    expect((await T.use(tool, 'list_code_workspaces')).answer.workspaces.some((one) => one.canStart)).toBe(true)
    await press('mcp', false)
    const threads = await threadsOf()
    for (const who of [tool, await T.personal(T.P.ravi)]) {
      for (const [name, args] of [['start_code_thread', { task: TASK, repository: T.repos.app.name }], ['send_to_code_thread', { thread: thread!.id, text: 'Go on.' }]] as const) {
        expect(await T.refused(who, name, args)).toMatchObject({ code: 'forbidden', message: `${SENTENCE} from other AI tools. Those that work go on, and can be read and stopped.`, details: { reason: 'door_closed', door: 'mcp' } })
      }
    }
    expect(await threadsOf()).toBe(threads)
    const { answer, text } = await T.use(tool, 'list_code_workspaces')
    expect(answer.workspaces.length).toBeGreaterThan(0)
    expect(answer.workspaces.some((one) => one.canStart)).toBe(false)
    expect(text).toContain('an administrator lets other AI tools start nothing there')
    expect(text).toContain('An administrator has closed this way in: other AI tools start no thread there.')
    expect(text).not.toContain('only reads')
    expect((await T.use(tool, 'get_code_thread', { thread: 'cart of today' })).answer.thread!.id).toBe(thread!.id)
    await T.use(tool, 'stop_code_thread', { thread: thread!.id })
    // what closes `/mcp` does not close the API for the same person
    await start(script)
  })

  test('asked at the moment of the press: what comes after the answer of the switch is refused, and nothing is left half done', async () => {
    const threads = await threadsOf()
    const [, ...asked] = await Promise.all([press('api', false), ...Array.from({ length: 6 }, () => T.api(script, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK }))])
    const through = asked.filter(({ status }) => status < 300).length
    expect(asked.every(({ status }) => status < 300 || status === 403)).toBe(true)
    expect(await threadsOf()).toBe(threads + through)
    expect(await start(script, {}, { status: 403 })).toMatchObject({ details: { reason: 'door_closed' } })
  })

  test('the switch of the feature off and on again: what was closed is closed', async () => {
    await press('api', false)
    T.flags['cloud.start_outside'] = false
    expect(await start(script, {}, { status: 403 })).toMatchObject({ code: 'feature_disabled' })
    T.flags['cloud.start_outside'] = true
    expect(await start(script, {}, { status: 403 })).toMatchObject({ details: { reason: 'door_closed' } })
  })
})
