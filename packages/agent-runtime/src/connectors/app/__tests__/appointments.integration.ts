/**
 * Two customers get the same appointment (#2215), with the real gateway, ledger and approvals on PostgreSQL and the made-up calendar of Google. Each test looks at what
 * stands in the calendar in the end. (docs/agents/appointments.md)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { googleOf } from '../../../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import { APPS } from '@nexgile/agent-connectors/all'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEFAULT_CONTENT_POLICY } from '../../../content-checks/index.ts'
import type { ActionRequest, ActionResult, JsonObject, RunScope } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from '../../../gateway/__tests__/world.ts'
import { Appointments } from '../../../gateway/index.ts'
import { deleteOldHours } from '../../../store/index.ts'
import { openConnections } from '../../../store/testing/index.ts'
import type { WorkingTime } from '../../../work-time/index.ts'
import { createAppConnector } from '../index.ts'

const MINUTE = 60_000
const [MIA, EDDIE] = ['member@acme.test', 'editor@acme.test']
const OTTO = 'otto@northwind.test'
const text = { type: 'string', maxLength: 500 }

/** The package `refunds` with a calendar: an agent, and a step of its workflow, make appointments and move them. */
function calendarPackage(): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid, object: 'appointment', connection: 'office', check: 'none', because: 'A test.', limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, undo: null, effect: 'final' }
  const time = { type: 'string', format: 'date-time' }
  const make = {
    id: 'make', title: 'Make an appointment', call: { action: 'make-event', version: '1' }, input: { type: 'object', properties: { title: text, from: time, until: time, guests: { type: 'array', items: { type: 'string', format: 'email' } } }, required: ['title', 'from', 'until'] },
    key: ['${input.title}', '${input.from}'], ...stands,
  }
  Object.assign(it.objects, { appointment: { id: 'appointment', title: 'An appointment', key: ['event'], fields: { event: { type: 'string' } }, state, source, owner, valid } })
  Object.assign(it.actions, {
    make, 'make-asked': { ...make, id: 'make-asked', approval: { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } },
    move: { ...make, id: 'move', title: 'Move an appointment', call: { action: 'change-event', version: '1' }, input: { type: 'object', properties: { event: text, from: time }, required: ['event', 'from'] }, key: ['${input.event}', '${input.from}'] },
  })
  it.workflows.refund!.steps.push(...['make', 'make-asked', 'move'].map((action) => ({ id: action, title: action, kind: 'action', action, with: {} })) as never[])
  it.agents['refund-agent']!.tools.push('action:make', 'action:make-asked', 'action:move')
  Object.assign(it.connections!.connections, { office: { kind: 'app', app: 'google-workspace', access: 'itself' } })
  return it
}

let w: GatewayWorld
let apps: FakeApps
let scope: RunScope
let working: WorkingTime = {}
let settings: JsonObject = {}
/** What stands in the way of each call to the calendar. */
let onTheWay: (line: string) => void | Response | Promise<void | Response> = () => {}
const YES = { allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  w.package = calendarPackage()
  await openConnections(w.people.t.store, 'finance', w.package)
  const now = () => w.people.clock.now()
  apps = await startFakeApps({ port: 0, now })
  const google = googleOf(() => apps, () => now().getTime())
  let secret = ''
  const connector = createAppConnector({
    now, connectionOf: async (_area, name) => {
      if (name !== 'office') return null
      if (secret === '') {
        await apps.do('google', 'service_account', { delegated_scopes: Object.keys(APPS['google-workspace']!.rights) })
        secret = JSON.stringify(await google.newKey())
      }
      return { settings: { app: 'google-workspace', sign_in: { service_account: { acts_for: [MIA] } }, actions: ['make-event', 'change-event', 'find-free-times'], made_up: apps.url, ...settings }, secret }
    },
    fetch: (async (address: string, init: RequestInit) => (await onTheWay(`${init.method} ${new URL(address).pathname.replace(/^.*\/calendar\/v3/, '')}`)) ?? fetch(address, init)) as unknown as typeof fetch,
  })
  w.parts.connectors = { of: async (_area, name) => (name === 'office' ? connector : null) }
  w.parts.appointments = new Appointments({ store: w.people.t.store, keys: w.keys, clock: w.people.clock, workingTime: () => working })
}, 60_000)
afterAll(async () => {
  await apps.stop()
  await w.drop()
})
beforeEach(async () => {
  Object.assign(w, { package: calendarPackage(), stop: () => null, policy: () => YES, content: DEFAULT_CONTENT_POLICY })
  w.broken.clear()
  onTheWay = () => {}
  working = {}
  settings = {}
  // the next day, in the morning
  const now = w.people.clock.now().getTime()
  w.people.clock.forward(24 * 60 * MINUTE - (now % (24 * 60 * MINUTE)) + 7 * 60 * MINUTE)
  w.restart()
  scope = await begin()
})

async function begin(): Promise<RunScope> {
  const run = await w.newRun()
  await w.people.sql`update runs set created_at = ${w.people.clock.now()} where id = ${run.runId}`
  return run
}
/** A time of the next Wednesday in Berlin, `10:00`. */
function on(hour: string): string {
  const day = new Date(w.people.clock.now().getTime() + 24 * 60 * MINUTE)
  while (day.getUTCDay() !== 3) day.setTime(day.getTime() + 24 * 60 * MINUTE)
  return new Date(`${day.toISOString().slice(0, 10)}T${hour}:00Z`).toISOString().replace('.000Z', 'Z')
}
const ten = (title = 'Consultation', more: JsonObject = {}): JsonObject => ({ title, from: on('10:00'), until: on('11:00'), ...more })
let count = 0
const ask = (id: string, input: JsonObject, more: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `work/${++count}`, tool: { kind: 'action', id }, input, agentId: 'refund-agent', forPerson: null, observationIds: [], ...more })
const act = (id: string, input: JsonObject, more: Partial<ActionRequest> = {}): Promise<ActionResult> => w.gateway.act(ask(id, input, more))
const other = (from: string, until: string, more: JsonObject = {}) => apps.do('google', 'event', { person: 'mia', summary: 'The Miller divorce', start: on(from), end: on(until), zone: 'UTC', ...more })
/** What stands in the calendar of Mia on that day. */
const there = async (): Promise<string[]> => {
  const google = googleOf(() => apps, () => w.people.clock.now().getTime())
  const { body } = await google.call(await google.asService(MIA, 'calendar.events'), 'GET', `www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&timeMin=${on('00:00')}&timeMax=${on('23:59')}`)
  return (body.items as Array<{ summary: string; start: { dateTime: string } }>).map(({ summary, start }) => `${new Date(start.dateTime).toISOString().slice(11, 16)} ${summary}`)
}
const held = (result: ActionResult): string => {
  if (result.kind !== 'waiting') throw new Error(`It should wait: ${JSON.stringify(result)}`)
  return result.approvalId
}
const requestOf = async (approvalId: string) => (await w.people.approvals.get('finance', approvalId))!.request
const decide = (approvalId: string, answer: 'yes' | 'no' = 'yes', person = 'ben') => w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'Another time.' : null })
const hours = async (): Promise<number> => (await w.people.sql<Array<{ n: number }>>`select count(*)::int as n from taken_hours`)[0]!.n

describe('an agent makes an appointment', () => {
  test('at a free time: nobody is asked, and the calendar was asked once more before', async () => {
    const lines: string[] = []
    onTheWay = (line) => void lines.push(line)
    expect(codeOf(await act('make', ten()))).toBe('done')
    expect(lines.filter((line) => line.includes('/events')).map((line) => line.split(' ')[0])).toEqual(['GET', 'POST'])
    expect(await there()).toEqual(['10:00 Consultation'])
  })
  test('where something else stands: it hears when, and when it is free, and nobody else. With a free time it goes on', async () => {
    await other('10:30', '11:30')
    const refused = await act('make', ten())
    expect(refused).toMatchObject({ kind: 'refused', code: 'odd_time', message: expect.stringMatching(/^The calendar was asked once more.* is taken already\. Busy is member@acme\.test: Wednesday .*, 10:30 to 11:30\. Nothing has happened\./) })
    // whose appointment that is, is nobody's business
    expect(JSON.stringify(refused)).not.toContain('Miller')
    expect((refused as { message: string }).message).toContain(`(from "${on('11:30').replace('Z', '+00:00')}")`.replace('+00:00', ''))
    expect(await there()).toEqual(['10:30 The Miller divorce'])
    expect(codeOf(await act('make', { ...ten(), from: on('11:30'), until: on('12:30') }))).toBe('done')
    expect(await there()).toEqual(['10:30 The Miller divorce', '11:30 Consultation'])
    // the record says that it was so, without an address
    const events = (await w.events(scope.runId)).filter(({ type }) => type === 'action.refused')
    expect(events).toMatchObject([{ problem: { code: 'odd_time', details: { from: new Date(on('10:00')).toISOString(), what: ['taken'] } } }])
  })
  test('and stays with its time: a person decides, and reads what stands there and when it is free', async () => {
    await other('10:30', '11:30')
    expect(codeOf(await act('make', ten()))).toBe('refused odd_time')
    const request = ask('make', ten())
    const approvalId = held(await w.gateway.act(request))
    const { askedBy, alsoBy, appointment } = await requestOf(approvalId)
    expect([askedBy, alsoBy]).toEqual(['time-check', undefined])
    expect(appointment).toMatchObject({ from: new Date(on('10:00')).toISOString(), isPast: false, isSeries: false, more: 0, taken: [{ of: MIA, kind: 'calendar', from: new Date(on('10:30')).toISOString(), until: new Date(on('11:30')).toISOString() }] })
    expect(appointment!.free.map(({ from }) => from)).toContain(new Date(on('11:30')).toISOString())
    expect(JSON.stringify(appointment)).not.toContain('Miller')
    // asked again it waits for the same answer
    expect(held(await w.gateway.act(request))).toBe(approvalId)
    await decide(approvalId)
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
    expect(await there()).toEqual(['10:00 Consultation', '10:30 The Miller divorce'])
  })
  test('the no of a person holds', async () => {
    await other('10:00', '11:00')
    await act('make', ten())
    const request = ask('make', ten())
    const approvalId = held(await w.gateway.act(request))
    await decide(approvalId, 'no')
    expect(await w.gateway.act({ ...request, approvalId })).toMatchObject({ kind: 'refused', code: 'said_no' })
    expect(await there()).toEqual(['10:00 The Miller divorce'])
  })
  test('last week, and at three at night: it hears both, and the night is no reason to ask a person', async () => {
    const past = { title: 'Last week', from: '2020-01-08T10:00:00Z', until: '2020-01-08T11:00:00Z', guests: [OTTO] }
    expect(await act('make', past)).toMatchObject({ code: 'odd_time', message: expect.stringContaining('and that is over. Look at the year') })
    expect((await requestOf(held(await act('make', past)))).appointment).toMatchObject({ isPast: true, taken: [] })
    const night = ten('At night', { from: on('03:00'), until: on('04:00'), guests: [OTTO] })
    expect(await act('make', night)).toMatchObject({ code: 'odd_time', message: expect.stringContaining('That is at night.') })
    expect(codeOf(await act('make', night))).toBe('done')
  })
  test('on a day on which nobody works here', async () => {
    working = { closed: [on('10:00').slice(0, 10)] }
    expect(await act('make', ten('Visit', { guests: [OTTO] }))).toMatchObject({ code: 'odd_time', message: expect.stringContaining('on that day nobody works here') })
    expect(codeOf(await act('make', ten('Visit', { guests: [OTTO] })))).toBe('done')
  })
  test('with a colleague who is busy then', async () => {
    await other('10:00', '11:00', { person: 'eddie' })
    expect(await act('make', ten('With Eddie', { guests: [EDDIE, OTTO] }))).toMatchObject({ code: 'odd_time', message: expect.stringContaining(`Busy is ${EDDIE}: `) })
    expect(codeOf(await act('make', ten('Without Eddie', { guests: [OTTO] })))).toBe('done')
  })
  test('in a calendar in which several may stand at the same time: nobody hears anything', async () => {
    settings = { fields: { many_at_once: 'own' } }
    await other('10:00', '11:00')
    expect(codeOf(await act('make', ten()))).toBe('done')
    expect(codeOf(await act('make', ten('Another one')))).toBe('done')
    expect(await hours()).toBe(0)
  })
})

describe('a step of the workflow', () => {
  const step = { agentId: null }
  test('has nobody who could hear it, so a person decides', async () => {
    await other('10:00', '11:00')
    const request = ask('make', ten(), step)
    const approvalId = held(await w.gateway.act(request))
    expect((await requestOf(approvalId)).askedBy).toBe('time-check')
    await decide(approvalId)
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
  })
  test('at a free time nobody is asked, and nobody at night either: whoever has written the workflow knows its hours', async () => {
    expect(codeOf(await act('make', ten(), step))).toBe('done')
    expect(codeOf(await act('make', ten('At night', { from: on('03:00'), until: on('04:00'), guests: [OTTO] }), step))).toBe('done')
  })
})

describe('while it waits for a yes', () => {
  const waiting = async (): Promise<{ request: ActionRequest; approvalId: string }> => {
    const request = ask('make-asked', ten())
    return { request, approvalId: held(await w.gateway.act(request)) }
  }
  test('somebody else takes the hour: whoever said yes reads that, and is asked once more', async () => {
    const { request, approvalId } = await waiting()
    expect((await requestOf(approvalId)).appointment).toBeUndefined()
    await decide(approvalId)
    await other('10:00', '10:45')
    const again = held(await w.gateway.act({ ...request, approvalId }))
    expect(again).not.toBe(approvalId)
    expect(await requestOf(again)).toMatchObject({ askedBy: 'action:make-asked', alsoBy: ['time-check'], appointment: { taken: [{ of: MIA }] } })
    expect(await there()).toEqual(['10:00 The Miller divorce'])
    await decide(again)
    expect(codeOf(await w.gateway.act({ ...request, approvalId: again }))).toBe('done')
    expect(await there()).toHaveLength(2)
  })
  test('the other one is cancelled: the yes holds', async () => {
    const { event } = (await other('10:00', '11:00')) as { event: string }
    const request = ask('make', ten(), { agentId: null })
    const approvalId = held(await w.gateway.act(request))
    await decide(approvalId)
    await apps.do('google', 'change_event', { event, cancel: true })
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
    expect(await there()).toEqual(['10:00 Consultation'])
  })
  test('the hour goes by: nobody is invited to what is over without a word about it', async () => {
    const request = ask('make-asked', ten('Consultation', { guests: [OTTO] }))
    const approvalId = held(await w.gateway.act(request))
    w.people.clock.forward(Date.parse(on('10:00')) - w.people.clock.now().getTime() + 5 * MINUTE)
    await decide(approvalId)
    const again = held(await w.gateway.act({ ...request, approvalId }))
    expect((await requestOf(again)).appointment).toMatchObject({ isPast: true })
  })
})

describe('two at the same moment', () => {
  /** Holds each new appointment until two of them are there, or a moment has passed. */
  function atOnce(): () => number {
    let posts = 0
    onTheWay = async (line) => {
      if (!line.startsWith('POST /calendars')) return
      posts++
      await Bun.sleep(300)
    }
    return () => posts
  }
  test('two runs of two customers: one gets the hour, and the other agent hears that it is being taken', async () => {
    const [first, second] = [await begin(), await begin()]
    const posts = atOnce()
    const results = await Promise.all([first, second].map((run, n) => act('make', ten(`Customer ${n}`), { scope: run })))
    expect(results.map(codeOf).sort()).toEqual(['done', 'refused odd_time'])
    expect(results.find(({ kind }) => kind === 'refused')).toMatchObject({ message: expect.stringContaining('(another one of our agents takes it in this moment)') })
    expect(posts()).toBe(1)
    expect(await there()).toHaveLength(1)
  })
  test('ten of them, and hours that only touch each other', async () => {
    const runs = await Promise.all(Array.from({ length: 10 }, begin))
    atOnce()
    const results = await Promise.all(runs.map((run, n) => act('make', ten(`Customer ${n}`), { scope: run })))
    expect(results.filter(({ kind }) => kind === 'done')).toHaveLength(1)
    const side = await Promise.all([['11:00', '12:00'], ['12:00', '13:00'], ['09:00', '10:00']].map(async ([from, until]) => act('make', { title: from!, from: on(from!), until: on(until!) }, { scope: await begin() })))
    expect(side.map(codeOf)).toEqual(['done', 'done', 'done'])
    expect(await there()).toHaveLength(4)
  })
  test('two steps of a workflow: a person decides about the second one, and it is made with their yes', async () => {
    const [first, second] = [await begin(), await begin()]
    atOnce()
    const requests = [first, second].map((run, n) => ask('make', ten(`Customer ${n}`), { scope: run, agentId: null }))
    const results = await Promise.all(requests.map((one) => w.gateway.act(one)))
    const at = results.findIndex(({ kind }) => kind === 'waiting')
    expect(results[1 - at]!.kind).toBe('done')
    const approvalId = held(results[at]!)
    expect(await requestOf(approvalId)).toMatchObject({ askedBy: 'time-check', appointment: { taken: [{ of: MIA, kind: 'calendar', isOurs: true }] } })
    await decide(approvalId)
    // by now it stands in the calendar, and they have read about it
    expect(codeOf(await w.gateway.act({ ...requests[at]!, approvalId }))).toBe('done')
    expect(await there()).toHaveLength(2)
  })
  test('one of them fails: then it takes no time, and the other one can have it', async () => {
    onTheWay = (line) => (line.startsWith('POST /calendars') ? Response.json({ error: { code: 400, message: 'No.', errors: [{ reason: 'invalid' }] } }, { status: 400 }) : undefined)
    expect((await act('make', ten('Customer 1'))).kind).not.toBe('done')
    onTheWay = () => {}
    scope = await begin()
    expect(codeOf(await act('make', ten('Customer 2')))).toBe('done')
  })
  test('nobody knows whether it was made: it still takes the hour, for some minutes', async () => {
    onTheWay = async (line) => {
      if (line.startsWith('POST /calendars')) throw new TypeError('The line broke.')
    }
    await act('make', ten('Customer 1'))
    onTheWay = () => {}
    expect((await w.people.sql<Array<{ state: string }>>`select state from action_attempts where run_id = ${scope.runId}`)[0]!.state).toBe('unknown')
    scope = await begin()
    expect(codeOf(await act('make', ten('Customer 2')))).toBe('refused odd_time')
    w.people.clock.forward(11 * MINUTE)
    expect(codeOf(await act('make', ten('Customer 3')))).toBe('done')
  })
  test('the same request, sent twice, is one appointment and no clash with itself', async () => {
    const request = ask('make', ten())
    atOnce()
    const results = await Promise.all([w.gateway.act(request), w.gateway.act(request)])
    expect(results.map(codeOf)).toEqual(['done', 'done'])
    w.restart()
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect(await there()).toEqual(['10:00 Consultation'])
  })
  test('one is moved to where a new one is made', async () => {
    const made = await act('make', { title: 'Early', from: on('08:00'), until: on('09:00') })
    const { event } = (made as { output: { event: string } }).output
    atOnce()
    onTheWay = async (line) => {
      if (/^(POST|PATCH) \/calendars/.test(line)) await Bun.sleep(300)
    }
    const second = await begin()
    const results = await Promise.all([act('move', { event, from: on('10:00') }), act('make', ten('New'), { scope: second })])
    expect(results.map(codeOf).sort()).toEqual(['done', 'refused odd_time'])
    expect((await there()).filter((one) => one.startsWith('10:00'))).toHaveLength(1)
  })
  test('what the ledger keeps of it names nobody, and goes after a day', async () => {
    expect(codeOf(await act('make', ten('Consultation', { guests: [OTTO] })))).toBe('done')
    const rows = await w.people.sql<Array<{ line: string }>>`select row_to_json(t)::text as line from taken_hours t`
    expect(rows.length).toBeGreaterThanOrEqual(2)
    for (const word of [OTTO, MIA, 'office']) expect(rows.map(({ line }) => line).join()).not.toContain(word)
    await w.people.t.store.inArea('finance', (tx) => deleteOldHours(tx, new Date(w.people.clock.now().getTime() + 1)))
    expect(await hours()).toBe(0)
  })
})

describe('an appointment is moved', () => {
  test('to a time of its own: it is not in the way of itself, and another one is', async () => {
    const { event } = ((await act('make', ten())) as { output: { event: string } }).output
    await other('12:00', '13:00')
    expect(codeOf(await act('move', { event, from: on('10:30') }))).toBe('done')
    expect(await act('move', { event, from: on('11:30') })).toMatchObject({ code: 'odd_time' })
    expect(await there()).toEqual(['10:30 Consultation', '12:00 The Miller divorce'])
  })
})

describe('where the calendar cannot be asked', () => {
  test('that it does not answer now passes, so it is asked again later', async () => {
    onTheWay = (line) => (line.startsWith('GET /calendars') ? Response.json({ error: { code: 503, message: 'Away.' } }, { status: 503 }) : undefined)
    const result = await act('make', ten())
    expect(result.kind === 'refused' ? result.code : result.kind).toBe('unavailable')
    onTheWay = () => {}
    expect(codeOf(await act('make', ten()))).toBe('done')
  })
  test('that it says no to the question is no reason to hold anything back', async () => {
    onTheWay = (line) => (line.startsWith('GET /calendars') ? Response.json({ error: { code: 400, message: 'No.', errors: [{ reason: 'invalid' }] } }, { status: 400 }) : undefined)
    expect(codeOf(await act('make', { ...ten(), zone: undefined } as unknown as JsonObject))).toMatch(/^(done|refused)/)
  })
})
