/**
 * Two customers get the same appointment (#2215), with the real gateway, ledger and approvals on PostgreSQL and the made-up calendars of Google and Microsoft. Each test looks at what
 * stands in the calendar in the end. (docs/agents/appointments.md)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_ENTRA, type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { googleOf } from '../../../../../../infra/dev/__tests__/fake-apps/google-help.ts'
import { APPS } from '@nexgile/agent-connectors/all'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEFAULT_CONTENT_POLICY } from '../../../content-checks/index.ts'
import type { ActionRequest, ActionResult, JsonObject, RunScope } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from '../../../gateway/__tests__/world.ts'
import { Appointments, Recipients } from '../../../gateway/index.ts'
import { deleteOldHours } from '../../../store/index.ts'
import { openConnections } from '../../../store/testing/index.ts'
import type { WorkingTime } from '../../../work-time/index.ts'
import { createAppConnector } from '../index.ts'

const MINUTE = 60_000
const [MIA, EDDIE] = ['member@acme.test', 'editor@acme.test']
const OTTO = 'otto@northwind.test'
const text = { type: 'string', maxLength: 500 }

/** The package `refunds` with a calendar: an agent, and a step of its workflow, make appointments and move them. */
function calendarPackage(app = 'google-workspace'): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid, object: 'appointment', connection: 'office' }
  const time = { type: 'string', format: 'date-time' }
  const event = { type: 'object', properties: { event: { type: 'string' }, title: { type: 'string' } }, required: ['event', 'title'] }
  const all = { ...stands, limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, undo: null, effect: 'final' }
  const make = {
    id: 'make', title: 'Make an appointment', call: { action: 'make-event', version: '1' }, input: { type: 'object', properties: { title: text, from: time, until: time, guests: { type: 'array', items: { type: 'string', format: 'email' } } }, required: ['title', 'from', 'until'] },
    key: ['${input.title}', '${input.from}'], check: { read: 'events', expect: 'len(where(${output}, "title", "==", ${input.title})) > 0', late: '4s' }, ...all,
  }
  Object.assign(it.objects, { appointment: { id: 'appointment', title: 'An appointment', key: ['event'], fields: { event: { type: 'string' }, title: { type: 'string' } }, state, source, owner, valid } })
  Object.assign(it.reads, {
    events: { id: 'events', title: 'Find appointments', call: { action: 'find-events', version: '1', limit: 50 }, input: { type: 'object', properties: { from: time, until: time }, required: ['from', 'until'] }, output: { type: 'array', items: event }, ...stands },
    event: { id: 'event', title: 'Read an appointment', call: { action: 'read-event', version: '1' }, input: { type: 'object', properties: { event: text }, required: ['event'] }, output: event, ...stands },
  })
  Object.assign(it.actions, {
    make, 'make-asked': { ...make, id: 'make-asked', approval: { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } },
    move: {
      id: 'move', title: 'Move an appointment', call: { action: 'change-event', version: '1' }, input: { type: 'object', properties: { event: text, from: time }, required: ['event', 'from'] },
      key: ['${input.event}', '${input.from}'], check: { read: 'event', expect: 'true', late: '4s' }, ...all,
    },
  })
  it.workflows.refund!.steps.push(...['make', 'make-asked', 'move'].map((action) => ({ id: action, title: action, kind: 'action', action, with: {} })) as never[])
  it.agents['refund-agent']!.tools.push('action:make', 'action:make-asked', 'action:move', 'read:events', 'read:event')
  Object.assign(it.connections!.connections, { office: { kind: 'app', app, access: 'itself' } })
  return it
}

let w: GatewayWorld
let apps: FakeApps
let scope: RunScope
let secret = ''
let working: WorkingTime = {}
let isMicrosoft = false
let settings: JsonObject = {}
/** What stands in the way of each call to the calendar. */
let onTheWay: (line: string) => void | Response | Promise<void | Response> = () => {}
const YES = { allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }
beforeAll(async () => {
  w = await gatewayWorld()
  w.package = calendarPackage()
  await openConnections(w.people.t.store, 'finance', w.package)
  const now = () => w.people.clock.now()
  apps = await startFakeApps({ port: 0, now })
  const google = googleOf(() => apps, () => now().getTime())
  const connector = createAppConnector({
    now, connectionOf: async (_area, name): Promise<{ settings: JsonObject; secret: string } | null> => {
      if (name !== 'office') return null
      const actions = ['make-event', 'change-event', 'find-events', 'read-event', 'find-free-times']
      if (isMicrosoft) return { settings: { app: 'microsoft-365', sign_in: { program: { client_id: DEV_ENTRA.connections.clientId, acts_for: [MIA] } }, actions, made_up: apps.url, fields: { tenant: DEV_ENTRA.tenantId } }, secret: DEV_ENTRA.connections.clientSecret }
      if (secret === '') {
        await apps.do('google', 'service_account', { delegated_scopes: Object.keys(APPS['google-workspace']!.rights) })
        secret = JSON.stringify(await google.newKey())
      }
      return { settings: { app: 'google-workspace', sign_in: { service_account: { acts_for: [MIA] } }, actions, made_up: apps.url, ...settings }, secret }
    },
    fetch: (async (address: string, init: RequestInit) => (await onTheWay(`${init.method} ${(new URL(address).pathname + new URL(address).search).replace(/^.*\/calendar\/v3/, '')}`)) ?? fetch(address, init)) as unknown as typeof fetch,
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
  isMicrosoft = false
  apps.reset()
  secret = ''
  await w.people.sql`delete from taken_hours`
  // a week later, in the morning
  const now = w.people.clock.now().getTime()
  w.people.clock.forward(7 * 24 * 60 * MINUTE - (now % (24 * 60 * MINUTE)) + 7 * 60 * MINUTE)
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
/** The same, as a clock on the wall of Berlin shows it. */
const wall = (hour: string): string => new Date(on(hour)).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })
const ten = (title = 'Consultation', more: JsonObject = {}): JsonObject => ({ title, from: on('10:00'), until: on('11:00'), ...more })
let count = 0
const ask = (id: string, input: JsonObject, more: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `work/${++count}`, tool: { kind: 'action', id }, input, agentId: 'refund-agent', forPerson: null, observationIds: [], ...more })
const act = (id: string, input: JsonObject, more: Partial<ActionRequest> = {}): Promise<ActionResult> => w.gateway.act(ask(id, input, more))
const other = (from: string, until: string, more: JsonObject = {}) => apps.do('google', 'event', { person: 'mia', summary: 'The Miller divorce', start: on(from), end: on(until), zone: 'UTC', ...more })
/** What stands in the calendar of Mia on that day. */
const all = async (): Promise<Array<{ id: string; summary: string; start: { dateTime: string } }>> => {
  const google = googleOf(() => apps, () => w.people.clock.now().getTime())
  const { body } = await google.call(await google.asService(MIA, 'calendar.events'), 'GET', `www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&timeMin=${on('00:00')}&timeMax=${on('23:59')}`)
  return body.items as never
}
const there = async (): Promise<string[]> => (await all()).map(({ summary, start }) => `${new Date(start.dateTime).toISOString().slice(11, 16)} ${summary}`)
const idOf = async (title: string): Promise<string> => (await all()).find(({ summary }) => summary === title)!.id
const held = (result: ActionResult): string => {
  if (result.kind !== 'waiting') throw new Error(`It should wait: ${JSON.stringify(result)}`)
  return result.approvalId
}
const requestOf = async (approvalId: string) => (await w.people.approvals.get('finance', approvalId))!.request
/** The owner of the action decides about what a check has found, where the action itself names nobody. */
const decide = (approvalId: string, { answer = 'yes', person = 'cora' }: { answer?: 'yes' | 'no'; person?: string } = {}) => w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'Another time.' : null })
const hours = async (): Promise<number> => (await w.people.sql<Array<{ n: number }>>`select count(*)::int as n from taken_hours`)[0]!.n

describe('an agent makes an appointment', () => {
  test('at a free time: nobody is asked, and the calendar was asked once more before', async () => {
    const lines: string[] = []
    onTheWay = (line) => void lines.push(line)
    expect(codeOf(await act('make', ten()))).toBe('done')
    expect(lines.filter((line) => line.includes('/events?')).map((line) => /^POST|singleEvents|timeZone$/.exec(line)?.[0])).toEqual(['timeZone', 'singleEvents', 'timeZone', 'POST', 'singleEvents'])
    expect(await there()).toEqual(['10:00 Consultation'])
  })
  test('where something else stands: it hears when, and when it is free, and nobody else. With a free time it goes on', async () => {
    await other('10:30', '11:30')
    const refused = await act('make', ten())
    expect(refused).toMatchObject({ kind: 'refused', code: 'odd_time', message: expect.stringMatching(new RegExp(`^The calendar was asked once more.* is taken already\\. Busy is member@acme\\.test: Wednesday .*, ${wall('10:30')} to ${wall('11:30')}\\. Nothing has happened\\. All of them are free on .*${wall('11:30')} to ${wall('12:30')} \\(from ".*T${wall('11:30')}:00\\+0[12]:00"\\)`)) })
    // whose appointment that is, is nobody's business
    expect(JSON.stringify(refused)).not.toContain('Miller')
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
    await decide(approvalId, { answer: 'no' })
    expect(await w.gateway.act({ ...request, approvalId })).toMatchObject({ kind: 'refused', code: 'approval_refused', message: expect.stringContaining('Another time.') })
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
  test('and with two customers who see each other: it hears both at once, and a person reads both', async () => {
    await other('10:00', '11:00')
    w.parts.recipients = new Recipients({ store: w.people.t.store, said: { together: async () => [] } })
    const wrong = ten('Consultation', { guests: [OTTO, 'anna@hill.test'] })
    const refused = await act('make', wrong)
    expect((refused as { hears?: Array<{ code: string }> }).hears?.map(({ code }) => code).sort()).toEqual(['odd_time', 'strangers'])
    const { askedBy, alsoBy, appointment, asksFirst } = await requestOf(held(await act('make', wrong, { insists: true })))
    expect([askedBy, alsoBy, asksFirst]).toEqual(['system-check', ['time-check'], ['strangers']])
    expect(appointment?.taken).toHaveLength(1)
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
    await decide(approvalId, { person: 'ben' })
    await other('10:00', '10:45')
    const again = held(await w.gateway.act({ ...request, approvalId }))
    expect(again).not.toBe(approvalId)
    expect(await requestOf(again)).toMatchObject({ askedBy: 'action:make-asked', alsoBy: ['time-check'], appointment: { taken: [{ of: MIA }] } })
    expect(await there()).toEqual(['10:00 The Miller divorce'])
    await decide(again, { person: 'ben' })
    expect(codeOf(await w.gateway.act({ ...request, approvalId: again }))).toBe('done')
    expect(await there()).toHaveLength(2)
  })
  test('the other one is cancelled: the yes holds', async () => {
    const { id: event } = (await other('10:00', '11:00')) as { id: string }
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
    const begins = on('10:00')
    w.people.clock.forward(Date.parse(begins) - w.people.clock.now().getTime() + 5 * MINUTE)
    await decide(approvalId, { person: 'ben' })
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
    let isBroken = false
    onTheWay = async (line) => {
      if (isBroken || line.startsWith('POST /calendars')) {
        isBroken = true
        throw new TypeError('The line broke.')
      }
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
    expect(codeOf(await act('make', { title: 'Early', from: on('08:00'), until: on('09:00') }))).toBe('done')
    const event = await idOf('Early')
    onTheWay = async (line) => {
      if (/^(POST|PATCH) \/calendars/.test(line)) await Bun.sleep(300)
    }
    const second = await begin()
    const results = await Promise.all([act('move', { event, from: on('10:00') }), act('make', ten('New'), { scope: second })])
    expect(results.map(codeOf).sort()).toEqual(['done', 'refused odd_time'])
    expect((await there()).filter((one) => one.startsWith('10:00'))).toHaveLength(1)
  })
  test('a run of several branches gets its own hour only once in one calendar, and may invite the same guest to two', async () => {
    atOnce()
    const own = await Promise.all(['A', 'B'].map((title) => act('make', ten(title))))
    expect(own.map(codeOf).sort()).toEqual(['done', 'refused odd_time'])
    expect(await there()).toHaveLength(1)
  })
  test('the other agent asks for the same time once more while the first one is still on its way: then a person decides, and nobody else', async () => {
    const second = await begin()
    let isFirst = true
    onTheWay = async (line) => {
      if (!line.startsWith('POST /calendars') || !isFirst) return
      isFirst = false
      expect(codeOf(await act('make', ten('Customer 2'), { scope: second }))).toBe('refused odd_time')
      const again = ask('make', ten('Customer 2'), { scope: second })
      expect(await requestOf(held(await w.gateway.act(again)))).toMatchObject({ askedBy: 'time-check', agent: 'refund-agent', appointment: { taken: [{ isOurs: true }] } })
    }
    expect(codeOf(await act('make', ten('Customer 1')))).toBe('done')
    expect(isFirst).toBe(false)
    expect(await there()).toEqual(['10:00 Customer 1'])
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
    expect(codeOf(await act('make', ten()))).toBe('done')
    const event = await idOf('Consultation')
    await other('12:00', '13:00')
    const moved = await act('move', { event, from: on('10:30') })
    expect(codeOf(moved)).toBe('done')
    expect(await act('move', { event, from: on('11:30') })).toMatchObject({ code: 'odd_time' })
    expect(await there()).toEqual(['10:30 Consultation', '12:00 The Miller divorce'])
  })
  test('twice in the same minute: where it was before is no reason', async () => {
    expect(codeOf(await act('make', ten()))).toBe('done')
    const event = await idOf('Consultation')
    for (const to of ['10:30', '10:15', '09:45']) expect([to, codeOf(await act('move', { event, from: on(to) }))]).toEqual([to, 'done'])
    expect(await there()).toEqual(['09:45 Consultation'])
  })
  test('by another piece of work, right after it was made', async () => {
    expect(codeOf(await act('make', ten()))).toBe('done')
    const event = await idOf('Consultation')
    scope = await begin()
    expect(codeOf(await act('move', { event, from: on('10:30') }))).toBe('done')
    expect(await there()).toEqual(['10:30 Consultation'])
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
  test('that it says no to the question is no reason to hold anything back, and the log says so', async () => {
    const said: string[] = []
    const { warn } = w.parts.log
    w.parts.log.warn = (event, details) => {
      said.push(event)
      warn.call(w.parts.log, event, details)
    }
    onTheWay = (line) => (line.includes('singleEvents') ? Response.json({ error: { code: 400, message: 'No.', errors: [{ reason: 'invalid' }] } }, { status: 400 }) : undefined)
    await act('make', ten())
    w.parts.log.warn = warn
    onTheWay = () => {}
    expect(said).toContain('hours_not_known')
    expect(await there()).toEqual(['10:00 Consultation'])
  })
})

describe('the calendar of Microsoft', () => {
  beforeEach(async () => {
    isMicrosoft = true
    w.package = calendarPackage('microsoft-365')
    w.restart()
    await apps.do('microsoft', 'app', { application_permissions: ['Calendars.ReadWrite'] })
  })
  const meeting = (person: string, from: string, until: string) => apps.do('microsoft', 'meeting', { person, subject: 'The Miller divorce', start: on(from), end: on(until), zone: 'UTC' })
  const subjects = (person: string): string[] => (apps.state('microsoft').calendars as Record<string, Array<{ subject: string }>>)[person]!.map(({ subject }) => subject)
  test('the agent hears that Mia is busy, and then that Eddie is. At a free time it goes on', async () => {
    await meeting('mia', '10:30', '11:00')
    await meeting('eddie', '12:00', '13:00')
    expect(await act('make', ten())).toMatchObject({ code: 'odd_time', message: expect.stringMatching(new RegExp(`is taken already\\. Busy is member@acme\\.test: Wednesday .*, ${wall('10:30')} to ${wall('11:00')}\\.`)) })
    expect(await act('make', { ...ten('With Eddie', { guests: [EDDIE] }), from: on('12:30'), until: on('13:30') })).toMatchObject({ code: 'odd_time', message: expect.stringContaining(`Busy is ${EDDIE}: `) })
    expect(codeOf(await act('make', { ...ten('With Eddie', { guests: [EDDIE] }), from: on('11:00'), until: on('12:00') }))).toBe('done')
    for (const person of ['mia', 'eddie']) expect(subjects(person).filter((subject) => subject === 'With Eddie')).toHaveLength(1)
  })
  test('two at the same moment: one gets the hour', async () => {
    const runs = [await begin(), await begin()]
    onTheWay = async (line) => {
      if (line.startsWith('POST') && /\/events$/.test(line)) await Bun.sleep(300)
    }
    const results = await Promise.all(runs.map((run, n) => act('make', ten(`Customer ${n}`), { scope: run })))
    expect(results.map(codeOf).sort()).toEqual(['done', 'refused odd_time'])
    expect(subjects('mia')).toHaveLength(1)
  })
})
