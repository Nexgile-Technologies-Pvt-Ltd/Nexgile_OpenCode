/**
 * Schedules that people look after on a page (FLW-1, #2062) in the running program, over HTTP: what the page shows, what an administrator changes by a setting,
 * the buttons of an operator, and what nobody can do. The times and the clock are tested in packages/agent-runtime/src/triggers.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { nightly, NIGHTLY, SCHEDULES } from './schedule-things.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const NAME = 'nights_returns_nightly'
const OWN = 'nights_returns__k3f9a2xy'
const OWN_ID = 'nights.returns._k3f9a2xy'
const OWN_VALUE = { title: 'Read what came back', at: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', input: { order: { time: 'day' } }, case: 'each_time' }

let t: TestInstallation
/** The one that runs now. */
let program: Program
let ada: TestCaller
let otto: TestCaller
let key: TestCaller
beforeAll(async () => {
  t = await createInstallation(withFeatures('schedules', 'settings'))
  program = await t.start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  key = await addKey(program, 'finance', 'operator')
  await activate(program, { ...nightly(), ...workflow({ id: 'letters', triggers: '- { id: shop, kind: event, proof: signature }' }), ...workflow({ id: 'papers', needs: 'order, paper', more: '    paper: { type: string, format: file }\n' }) }, 'finance', 'nights')
})
afterAll(() => t?.drop())

const ask = (method: string, path = '', body?: unknown, who = ada, headers: Record<string, string> = {}) => call(program, who, method, path.startsWith('/api') ? path : `${SCHEDULES}${path}`, body, headers)
const listed = async (query = '', who = ada) => (await ask('GET', query, undefined, who)).body
const one = async (id = NIGHTLY) => (await ask('GET', `/${id}`)).body
const set = async (name: string, value: unknown, more: object = {}, who = ada) => {
  const { change } = (await ask('GET', `/${name === NAME ? NIGHTLY : OWN_ID}`)).body.setting ?? { change: null }
  const replaces = change?.number ?? (await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${`schedules.${name}`}`)[0].n
  return call(program, who, 'PUT', `/api/v1/areas/finance/settings/schedules.${name}`, { value, replaces, reason: 'It fits better', ...more })
}
const back = async (name: string) => {
  const [{ n }] = await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${`schedules.${name}`}`
  if (n !== null) await call(program, ada, 'POST', `/api/v1/areas/finance/settings/schedules.${name}/back`, { to: 0, replaces: n, reason: 'The next test' })
}
beforeEach(async () => {
  for (const name of [NAME, OWN]) await back(name)
  await ask('POST', `/${NIGHTLY}/go-on`, {})
  await t.owner`delete from schedule_starts`
})

describe('the list', () => {
  test('shows those of the package and those of the area, with their next time and what became of the last one', async () => {
    expect(await listed()).toEqual({
      timeZone: 'Europe/Berlin', next: null, count: 1, paused: 0, mayChange: true, mayAct: true,
      schedules: [{
        id: NIGHTLY, name: NAME, title: 'Every night', isOwn: false, isChanged: false, package: 'nights', packageTitle: 'Orders', version: '1.0.0', workflow: 'returns', workflowTitle: 'Take back an order',
        at: ['30 2 * * *'], timeZone: 'Europe/Berlin', leaveOut: null, catchUp: 'last', whileRunning: 'start', tryAgain: null, safeAgain: null, call: null, connections: null, state: 'on', paused: null, nextAt: expect.any(String), missed: null, wrong: null, last: null, lastAt: null, realSystems: [],
      }],
    })
    expect((await set(OWN, OWN_VALUE)).status).toBe(200)
    expect(await listed()).toMatchObject({ count: 2, schedules: [{ title: 'Every night' }, { id: OWN_ID, title: 'Read what came back', isOwn: true, isChanged: false, at: OWN_VALUE.at }] })
    expect(await listed('?limit=1')).toMatchObject({ schedules: [{}], next: `${NIGHTLY}~Every night` })
    expect(await listed(`?limit=1&after=${NIGHTLY}`)).toMatchObject({ schedules: [{ id: OWN_ID }], next: null })
    // the last one of the page was paused while somebody looked at it: they go on behind it, and do not see the first ones again
    expect((await ask('POST', `/${NIGHTLY}/pause`, { reason: 'We count the stock' })).status).toBeLessThan(300)
    expect(await listed(`?state=on&limit=1&after=${NIGHTLY}`)).toMatchObject({ schedules: [{ id: OWN_ID }], next: null })
    expect(await listed(`?state=paused&after=${OWN_ID}`)).toMatchObject({ schedules: [], next: null })
    // it goes on behind its place also when it is called something else meanwhile, or when it is gone
    for (const last of [`${NIGHTLY}~At midnight`, `${NIGHTLY}~Every night`, 'gone~Every week', 'gone~Öfter']) expect((await listed(`?limit=5&after=${encodeURIComponent(last)}`)).schedules.at(-1)).toMatchObject({ id: OWN_ID })
    expect((await listed(`?after=${encodeURIComponent('gone~Every week')}`)).schedules).toHaveLength(1)
    expect((await listed(`?after=${encodeURIComponent('gone~Read what comes')}`)).schedules).toEqual([])
    // an id of one that was never there, without its name: from the beginning
    expect(await listed('?state=on&after=nobody')).toMatchObject({ schedules: [{ id: OWN_ID }] })
    await ask('POST', `/${NIGHTLY}/go-on`, {})
    expect((await listed('?search=CAME%20orders')).schedules.map(({ id }: { id: string }) => id)).toEqual([OWN_ID])
    expect(await listed('?search=nothing')).toMatchObject({ schedules: [], count: 2 })
    expect(await listed('?state=paused')).toMatchObject({ schedules: [], count: 2 })
    // an operator acts and changes nothing, an auditor reads
    expect(await listed('', otto)).toMatchObject({ mayChange: false, mayAct: true })
    expect((await ask('GET', `/${NIGHTLY}`, undefined, otto)).body).toMatchObject({ setting: null, mayChange: false, ofPackage: { title: 'Every night', at: ['30 2 * * *'], catchUp: 'last', input: { order: '${run.startedAt}' } } })
    expect(await listed('', await addPerson(program, 'Rita', { finance: ['auditor'] }))).toMatchObject({ mayChange: false, mayAct: false })
    expect(await listed('', key)).toMatchObject({ mayChange: false, mayAct: true })
  })

  test('the start of a workflow says that it is paused too, on the page of before', async () => {
    await ask('POST', `/${NIGHTLY}/pause`, undefined, otto)
    const { starts } = (await ask('GET', '/api/v1/areas/finance/starts')).body
    expect(starts.find(({ id }: { id: string }) => id === NIGHTLY)).toMatchObject({ schedule: { nextAt: null, pausedAt: expect.any(String) } })
  })
})

describe('an administrator', () => {
  test('changes the times of a package, and goes back to them', async () => {
    const value = { at: ['15 6 * * 1-5', '15 18 * * 1-5'], leaveOut: { holidays: 'de-be', days: ['2027-05-07'] }, whileRunning: 'leave_out', catchUp: 'none' }
    expect((await set(NAME, value)).status).toBe(200)
    expect(await one()).toMatchObject({ schedule: { ...value, isChanged: true }, setting: { value, change: { reason: 'It fits better', by: { name: 'Ada' } }, may: 'free', second: 'never' }, waits: null, mayChange: true })
    await back(NAME)
    expect(await one()).toMatchObject({ schedule: { at: ['30 2 * * *'], isChanged: false, leaveOut: null, whileRunning: 'start' }, setting: { value: null } })
    const { changes } = (await ask('GET', '/api/v1/areas/finance/settings/changes?limit=2')).body
    expect(changes.map(({ name }: { name: string }) => name)).toEqual([`schedules.${NAME}`, `schedules.${NAME}`])
  })

  test('hears what is wrong with its field, and nothing is saved', async () => {
    const problems = async (value: unknown, name = OWN) => {
      const { status, body } = await set(name, value)
      return [status, ...(body.error?.fields ?? []).map(({ field }: { field: string }) => field)]
    }
    expect(await problems({ ...OWN_VALUE, at: ['every day'] })).toEqual([400, 'value.at.0'])
    expect(await problems({ ...OWN_VALUE, timeZone: 'Mars/North' })).toEqual([400, 'value.timeZone'])
    expect(await problems({ ...OWN_VALUE, leaveOut: { holidays: 'atlantis' } })).toEqual([400, 'value.leaveOut.holidays'])
    expect(await problems({ ...OWN_VALUE, catchUp: { all: 101 } })).toEqual([400, 'value.catchUp.all'])
    expect(await problems({ ...OWN_VALUE, input: { order: { time: 'yesterday' } } })).toEqual([400, 'value.input.order.time'])
    expect(await problems({ ...OWN_VALUE, workflow: 'other' })).toEqual([400, 'value.workflow'])
    expect(await problems({ ...OWN_VALUE, input: {} })).toEqual([400, 'value.input.order'])
    expect(await problems({ at: ['0 7 * * *'], case: 'each_time' }, NAME)).toEqual([400, 'value.case'])
    for (const wrong of [null, [], 'x', 7]) expect((await set(OWN, wrong)).status).toBe(400)
    // a name that says no workflow, or one that is not there
    for (const name of ['nights', 'nights_returns__short', 'nights_nothing__k3f9a2xy', 'nights_returns_other']) expect((await call(program, ada, 'PUT', `/api/v1/areas/finance/settings/schedules.${name}`, { value: OWN_VALUE, replaces: null, reason: 'Odd' })).status).toBeOneOf([400, 404])
    expect(await listed()).toMatchObject({ count: 1 })
  })

  test('is told when somebody else was faster', async () => {
    await set(NAME, { at: ['0 5 * * *'] })
    const { status, body } = await set(NAME, { at: ['0 6 * * *'] }, { replaces: null })
    expect([status, body.error.code]).toEqual([409, 'conflict'])
    expect((await one()).schedule.at).toEqual(['0 5 * * *'])
  })

  test('looks at the next five before anything is saved', async () => {
    const look = async (value: unknown, name = OWN) => (await ask('POST', '/look', { name, value })).body
    const seen = await look({ ...OWN_VALUE, leaveOut: { holidays: 'de-be', days: [] } })
    expect(seen).toMatchObject({ problems: [], isSameCase: false, first: { input: { order: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) } } })
    expect(seen.next.filter(({ leftOut }: { leftOut: object | null }) => leftOut === null)).toHaveLength(5)
    expect(await look({ ...OWN_VALUE, input: {} })).toMatchObject({ problems: [{ field: 'input.order' }], first: null })
    expect(await look({ ...OWN_VALUE, at: 'x' })).toMatchObject({ problems: [{ field: 'at' }], next: [] })
    expect(await look(null, NAME)).toMatchObject({ problems: [], next: [{}, {}, {}, {}, {}] })
    expect(await look(null)).toMatchObject({ problems: [{}], next: [] })
    // the days between that are left out are named
    const days = await look({ ...OWN_VALUE, at: ['0 7 * 12,1 *'], leaveOut: { holidays: 'de-be' } })
    expect(days.next.filter(({ leftOut }: { leftOut: object | null }) => leftOut !== null).every(({ leftOut }: { leftOut: { holiday: { en: string; de: string } } }) => leftOut.holiday.en !== '' && leftOut.holiday.de !== '')).toBe(true)
    for (const body of [{}, { name: 'x', value: OWN_VALUE }, { name: OWN, value: OWN_VALUE, more: 1 }, []]) expect((await ask('POST', '/look', body)).status).toBe(400)
    expect(await listed()).toMatchObject({ count: 1 })
  })

  test('chooses among the workflows, countries and values that there are', async () => {
    const { workflows, calendars, timeValues, timeZone } = (await ask('GET', '/choices')).body
    expect(timeZone).toBe('Europe/Berlin')
    expect(workflows.map(({ package: name, workflow: id, whyNot }: { package: string; workflow: string; whyNot: string | null }) => [name, id, whyNot])).toEqual([['nights', 'letters', 'only_by_events'], ['nights', 'papers', 'needs_file'], ['nights', 'returns', null]])
    expect(workflows[2].input).toMatchObject({ properties: { order: { type: 'string' } }, required: ['order'] })
    expect(calendars.find(({ id }: { id: string }) => id === 'de')).toMatchObject({ en: 'Germany', de: 'Deutschland', regions: expect.arrayContaining([{ id: 'de-be', en: 'Berlin', de: 'Berlin' }]) })
    expect(timeValues.find(({ id }: { id: string }) => id === 'day_before').now).toMatch(/^\d{4}-\d\d-\d\d$/)
  })
})

describe('an operator', () => {
  test('pauses a schedule, starts it now and lets it go on, and each is written down', async () => {
    expect(await ask('POST', `/${NIGHTLY}/pause`, undefined, otto)).toMatchObject({ status: 200, body: { schedule: { state: 'paused', nextAt: null, paused: { by: { id: otto.id, name: 'Otto' } } } } })
    expect(await listed()).toMatchObject({ paused: 1 })
    const started = await ask('POST', `/${NIGHTLY}/start`, undefined, otto, { 'idempotency-key': 'press 1' })
    expect(started).toMatchObject({ status: 201, body: { isNew: true } })
    expect((await ask('POST', `/${NIGHTLY}/start`, undefined, otto, { 'idempotency-key': 'press 1' })).body).toEqual({ ...started.body, isNew: false })
    await until('the end of the run', async () => (await ask('GET', `/${NIGHTLY}/starts`)).body.starts[0]?.run?.state === 'done')
    expect((await ask('GET', `/${NIGHTLY}/starts`)).body).toMatchObject({ next: null, starts: [{ outcome: 'started', why: null, times: 1, by: { name: 'Otto' }, isLate: false, run: { id: started.body.runId, endedAt: expect.any(String), error: null } }] })
    expect(await ask('POST', `/${NIGHTLY}/go-on`, {}, otto)).toMatchObject({ status: 200, body: { run: null, schedule: { state: 'on', paused: null, nextAt: expect.any(String), last: { run: { state: 'done' } } } } })
    const { body } = await call(program, ada, 'GET', '/api/v1/areas/finance/events?limit=5')
    if (body.events) expect(body.events.map(({ type }: { type: string }) => type)).toEqual(expect.arrayContaining(['schedule.paused', 'schedule.went_on']))
  })

  test('has the last missed start made up for, when they say so', async () => {
    await ask('POST', `/${NIGHTLY}/pause`, undefined, otto)
    // as if it was paused three days ago
    await t.owner`update triggers set paused_at = now() - interval '3 days', next_at = now() - interval '2 days 12 hours' where area_id = 'finance' and id = ${NIGHTLY}`
    expect((await one()).schedule.missed).toMatchObject({ last: expect.any(String) })
    const { body } = await ask('POST', `/${NIGHTLY}/go-on`, { catchUp: true }, otto)
    expect(body).toMatchObject({ schedule: { state: 'on', missed: null }, run: { isNew: true } })
    const { starts } = (await ask('GET', `/${NIGHTLY}/starts`)).body
    expect(starts).toMatchObject([{ outcome: 'started', by: { name: 'Otto' }, isLate: true, run: { id: body.run.runId } }])
  })

  test('cannot change a time, and hears why a start is not possible', async () => {
    expect((await set(NAME, { at: ['0 5 * * *'] }, {}, otto)).status).toBe(403)
    expect((await ask('POST', '/look', { name: NAME, value: null }, otto)).status).toBe(403)
    expect((await ask('GET', '/choices', undefined, otto)).status).toBe(403)
    await activate(program, nightly({ key: 'today()' }), 'finance', 'nights')
    expect(await ask('POST', `/${NIGHTLY}/start`, undefined, otto)).toMatchObject({ body: { isNew: true } })
    expect(await ask('POST', `/${NIGHTLY}/start`, undefined, otto)).toMatchObject({ body: { isNew: false } })
    await activate(program, { ...nightly(), ...workflow({ id: 'letters', triggers: '- { id: shop, kind: event, proof: signature }' }) }, 'finance', 'nights')
  })

  test('of another area, or for a schedule that is not there, gets the same 404', async () => {
    const sales = await addPerson(program, 'Sam', { sales: ['operator'] })
    for (const [who, path] of [[sales, NIGHTLY], [otto, 'nights.returns.other'], [otto, 'nights.returns.by-hand'], [otto, OWN_ID]] as const) {
      const answers = [await ask('GET', `/${path}`, undefined, who), await ask('GET', `/${path}/starts`, undefined, who), await ask('POST', `/${path}/pause`, undefined, who), await ask('POST', `/${path}/go-on`, {}, who), await ask('POST', `/${path}/start`, undefined, who)]
      expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404])
    }
    // nor the list, and somebody with a role of a package only may not see it
    for (const [who, no] of [[sales, 404], [await addPerson(program, 'Cleo', { finance: ['clerk'] }), 403]] as const)
      for (const answer of [ask('GET', '', undefined, who), ask('GET', `/${NIGHTLY}`, undefined, who), ask('GET', '/choices', undefined, who), ask('POST', '/look', { name: NAME, value: null }, who)]) expect((await answer).status).toBe(no)
    for (const body of [undefined, [], { catchUp: 'yes' }, { catchUp: true, more: 1 }]) expect((await ask('POST', `/${NIGHTLY}/go-on`, body, otto)).status).toBeOneOf([400, 415])
  })
})

test('the clock starts a schedule of the area, and the history says so', async () => {
  await set(OWN, OWN_VALUE)
  await t.owner`update triggers set next_at = date_trunc('minute', now()) where area_id = 'finance' and id = ${OWN_ID}`
  await until('the run of the schedule', async () => (await ask('GET', `/${OWN_ID}/starts`)).body.starts?.[0]?.run?.state === 'done')
  const { schedule } = await one(OWN_ID)
  expect(schedule).toMatchObject({ last: { outcome: 'started', by: null }, lastAt: expect.any(String) })
  expect((await call(program, ada, 'GET', `/api/v1/areas/finance/runs/${schedule.last.run.id}`)).body).toMatchObject({ startedBy: { kind: 'schedule', id: OWN_ID }, package: 'nights', workflow: 'returns' })
})

// --- With other settings. A process has one engine, so the program of the tests above is stopped first -------------------------------------------

test('without the part the times of the package hold, and nothing of it is there. With it everything is as it was', async () => {
  const byArea = async () => (await t.owner`select by_area from triggers where area_id = 'finance' and id = ${NIGHTLY}`)[0].by_area
  await set(NAME, { at: ['0 5 * * *'] })
  await ask('POST', `/${NIGHTLY}/pause`, undefined, otto)
  await program.stop()
  program = await t.start({}, t.settings((text) => text.replace(/features: \[.*\]/g, 'features: [settings]'), ['schedules']))
  await until('the times of the package hold', async () => (await byArea()) === null)
  for (const path of ['', '/choices', `/${NIGHTLY}`, `/${NIGHTLY}/starts`]) expect((await ask('GET', path)).status).toBe(404)
  for (const path of ['/look', `/${NIGHTLY}/pause`, `/${NIGHTLY}/go-on`, `/${NIGHTLY}/start`]) expect((await ask('POST', path, {})).status).toBe(404)
  // what somebody has said is kept, and shown as something that does not hold now
  expect((await ask('GET', '/api/v1/areas/finance/settings')).body.settings.filter(({ name }: { name: string }) => name.startsWith('schedules')).map(({ problem }: { problem: object | null }) => problem === null)).not.toContain(true)
  // the clock works as before
  const runs = async () => (await t.owner`select count(*)::int as n from runs where area_id = 'finance' and started_by = ${NIGHTLY}`)[0].n
  const before = await runs()
  await t.owner`update triggers set paused_at = null, next_at = date_trunc('minute', now()) where area_id = 'finance' and id = ${NIGHTLY}`
  await until('the run of the schedule', async () => (await runs()) === before + 1)
  await until('its next time', async () => (await t.owner`select next_at > now() as moved from triggers where area_id = 'finance' and id = ${NIGHTLY}`)[0].moved)
  await t.owner`update triggers set paused_at = now() where area_id = 'finance' and id = ${NIGHTLY}`
  // whoever turned the part off did not turn on what an operator had paused
  expect((await ask('GET', '/api/v1/areas/finance/starts')).body.starts.find(({ id }: { id: string }) => id === NIGHTLY).schedule).toMatchObject({ pausedAt: expect.any(String) })
  await program.stop()
  program = await t.start()
  await until('the times of the area hold again', async () => (await byArea()) !== null)
  // nobody would see the history without the part, so there is none
  expect((await ask('GET', `/${NIGHTLY}/starts`)).body.starts).toEqual([])
  expect(await one()).toMatchObject({ schedule: { state: 'paused', at: ['0 5 * * *'], paused: { by: { name: 'Otto' } } } })
  const { schedule } = (await ask('POST', `/${NIGHTLY}/go-on`, {}, otto)).body
  expect(new Date(schedule.nextAt).getUTCHours()).toBeOneOf([3, 4])
})

test('the settings file can hold schedules, lock them, and ask for two people', async () => {
  await program.stop()
  const lines = ['twoPeople: [schedules]', 'locked: [schedules.nights_returns__k3f9a2xy]', 'schedules:', '  nights_returns__k3f9a2xy: { title: From the file, at: ["0 4 * * *"], timeZone: UTC, input: { order: { time: day } } }']
  program = await t.start({}, t.settings((text) => text.replace(/^( {2}finance:\n)/m, `$1${lines.map((line) => `    ${line}\n`).join('')}`)))
  await until('the schedule of the file is there', async () => (await one(OWN_ID)).schedule?.state === 'on')
  expect(await one(OWN_ID)).toMatchObject({ schedule: { title: 'From the file', isOwn: true }, setting: { may: 'locked' } })
  expect((await set(OWN, OWN_VALUE)).status).toBe(403)
  const ben = await addPerson(program, 'Ben', { finance: ['administrator'] })
  const replaces = (await one()).setting.change?.number ?? null
  expect(await set(NAME, { at: ['0 9 * * *'] }, { replaces })).toMatchObject({ status: 200, body: { state: 'waits' } })
  expect(await one()).toMatchObject({ schedule: { at: ['30 2 * * *'] }, setting: { second: 'always' }, waits: { reason: 'It fits better', by: { name: 'Ada' } } })
  const [{ id, digest }] = (await ask('GET', '/api/v1/areas/finance/settings/proposals')).body.proposals
  expect((await ask('POST', `/api/v1/areas/finance/settings/proposals/${id}/approve`, { digest }, ben)).status).toBe(200)
  expect(await one()).toMatchObject({ schedule: { at: ['0 9 * * *'] }, waits: null })
})
