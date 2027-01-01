/**
 * Runs that failed and are tried again as a whole (STP-5, #2173), in the running program and over HTTP, with real workflows in front of a finance system
 * that is away now and then and counts what it is asked for. When a try begins is tested in packages/agent-runtime/src/series.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { forBookings } from './agent-things.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { activeRepairs, type Ledgerly, type RepairOptions, sponsorRepairs, startLedgerly } from './repairs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const NIGHTLY = 'repairs.repair.nightly'
/** Of the package: three tries for whichever failure, and it goes on from the step that failed. */
const OF_PACKAGE: RepairOptions = {
  safeAgain: 'from_failed_step',
  triggers: `{ id: by-hand, kind: manual }, { id: by-program, kind: api }, { id: nightly, kind: schedule, title: Every night, cron: "0 2 * * *", case_key: "\${run.id}", try_again: { times: 3, pause: 10s }, input: { invoiceId: N-1, amount: "40.00", others: [N-2], asks: false } }`,
}

let t: TestInstallation
let books: Ledgerly
let program: Program
let ada: TestCaller
let otto: TestCaller
let lea: TestCaller
let key: TestCaller
beforeAll(async () => {
  books = startLedgerly()
  t = await createInstallation((text) => withFeatures('runs', 'flows', 'memory', 'budgets', 'settings', 'schedules')(forBookings(books.origin)(text)))
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator', 'finance-lead'] })
  lea = await addPerson(program, 'Lea', { finance: ['approver', 'finance-lead'] })
  key = await addKey(program, 'finance', 'operator')
  await sponsorRepairs(program, otto.id)
  await activeRepairs(program, OF_PACKAGE)
})
afterAll(async () => {
  await t?.drop()
  await books?.stop()
})
beforeEach(async () => {
  Object.assign(books, { isAway: null, refusesRefunds: false, says: null })
  await t.owner`update run_series set state = 'stopped', next_at = null where state in ('runs', 'waits')`
})

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}/${path}`
const get = async (path: string, by = otto): Promise<any> => (await call(program, by, 'GET', at(path))).body
const events = async (runId: string): Promise<any[]> => (await get(`runs/${runId}/events`)).events.map(({ event }: any) => event)
const seriesOf = async (runId: string): Promise<any> => (await get(`runs/${runId}/tries`)).series
const reaches = async (runId: string, state: string): Promise<any> => {
  await until(`the tries of ${runId} are ${state}`, async () => (await seriesOf(runId)).state === state)
  return seriesOf(runId)
}
/** What the page Problems asks for: the runs that failed, without those that nobody has to look at. */
const toLookAt = async (runs: readonly string[]): Promise<string[]> => (await get('runs?state=failed,overdue&endedWithinHours=24&without=tried_again&limit=200')).runs.map(({ id }: any) => id).filter((id: string) => runs.includes(id))
const press = (runId: string, button: 'now' | 'stop', by = otto, body: unknown = button === 'now' ? {} : { reason: 'We do it by hand' }) => call(program, by, 'POST', at(`runs/${runId}/tries/${button}`), body)
let count = 0
/** An invoice of its own for each test. */
const invoice = () => `T-${++count}`
async function begin(tryAgain: object | undefined, input: object = {}, by = otto): Promise<string> {
  const { status, body } = await call(program, by, 'POST', at('workflows/repair/runs'), { input: { invoiceId: invoice(), amount: '40.00', others: [], asks: false, ...input }, ...(tryAgain && { tryAgain }) })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
/** The time of the next try has come. */
const due = (runId: string) => t.owner`update run_series set next_at = now() where run_id = ${runId} and state = 'waits'`
const taken = async (runId: string): Promise<string[]> => (await events(runId)).flatMap((event) => (event.type === 'steps.taken' ? event.steps.map(({ step }: any) => step) : []))
const refundsOf = (invoiceId: string) => books.asked.filter((one) => one.invoiceId === invoiceId && one.what === 'refund').length

describe('a schedule whose system is away', () => {
  test('is tried again at its time, goes on from the step that failed, and ends well: its history shows one start with three tries', async () => {
    books.isAway = ({ method, invoiceId }) => (method === 'GET' && invoiceId === 'N-2' ? 'before' : null)
    const { body } = await call(program, otto, 'POST', at(`schedules/${NIGHTLY}/start`), undefined)
    const first = body.runId as string
    const waits = await reaches(first, 'waits')
    expect(new Date(waits.next.at).getTime() - new Date(waits.tries[0].endedAt).getTime()).toBe(10_000)
    expect(waits).toMatchObject({
      id: first, why: null, times: 3, begins: 'from_failed_step', tries: [{ number: 1, runId: first, state: 'failed', how: 'clock', by: null, failed: { as: 'away', step: 'every', stepTitle: 'Each of the others', system: 'ledgerly' } }],
      next: { number: 2, at: expect.any(String) }, then: [expect.any(String), expect.any(String)], outside: null,
    })
    expect((await get(`schedules/${NIGHTLY}/starts`)).open).toMatchObject([{ id: first, state: 'waits', next: { number: 2 } }])
    expect(await toLookAt([first])).toEqual([])
    // the second one begins by itself, and fails too
    await until('the second try failed', async () => (await seriesOf(first)).tries.length === 2 && (await seriesOf(first)).state === 'waits')
    books.isAway = null
    await due(first)
    // the clock began the first two: only somebody who presses the button is written down as the one who began it
    const over = await reaches(first, 'done')
    expect(over.tries.map(({ number, state, how }: any) => [number, state, how])).toEqual([[1, 'failed', 'clock'], [2, 'failed', 'clock'], [3, 'done', 'clock']])
    // two runs failed, and nobody has to look at them. Whoever asks for all of them finds them
    const those = over.tries.map(({ runId }: any) => runId)
    expect(await toLookAt(those)).toEqual([])
    expect((await get('runs?state=failed&endedWithinHours=24&limit=200')).runs.map(({ id }: any) => id)).toEqual(expect.arrayContaining(those.slice(0, 2)))
    const third = over.tries[2].runId
    expect(await taken(third)).toEqual(['read', 'sum'])
    expect(refundsOf('N-1')).toBe(1)
    const { starts, open } = await get(`schedules/${NIGHTLY}/starts`)
    expect(open).toEqual([])
    expect(starts).toHaveLength(1)
    expect(starts[0]).toMatchObject({ outcome: 'started', run: { id: first, state: 'failed' }, series: { id: first, state: 'done', tries: [{}, {}, { runId: third }] } })
    // the list says the same of the last time, and not that it failed
    const { schedules } = await get('schedules')
    expect(schedules.find(({ id }: any) => id === NIGHTLY).last).toMatchObject({ run: { id: first, state: 'failed' }, series: { state: 'done', tries: [{}, {}, { runId: third }] } })
    expect((await get(`schedules/${NIGHTLY}`)).schedule.last.series).toMatchObject({ id: first, state: 'done' })
    // each record names the other one
    expect((await events(first)).at(-1)).toEqual({ type: 'run.tried_again', v: 1, run: first, as: over.tries[1].runId, from: ['every'], number: 2 })
    expect((await events(third)).slice(0, 2)).toMatchObject([{ type: 'run.tried_again', run: over.tries[1].runId, as: third, from: ['every'], number: 3 }, { type: 'run.started' }])
    // it is the work of whoever began the first one
    const { startedBy } = await get(`runs/${first}`)
    expect(await get(`runs/${third}`)).toMatchObject({ repeats: { run: over.tries[1].runId }, startedBy, state: 'done', hasTries: true })
    // whichever run of them somebody looks at, it is the same series
    for (const { runId } of over.tries) expect(await seriesOf(runId)).toEqual(over)
  })
})

test('of a list, of several and in a run of its own: whatever failed by itself says which kind it was', async () => {
  const [good, away, no] = [invoice(), invoice(), invoice()]
  const waits = async (others: string[], more: object = {}) => {
    const runId = await begin({ times: 1, pause: '24h', begins: 'from_failed_step' }, { others, ...more })
    await until(`${runId} was looked at`, async () => (await seriesOf(runId)).state !== 'runs')
    return seriesOf(runId)
  }
  books.isAway = ({ method, invoiceId }) => (method === 'GET' && invoiceId === away ? 'before' : null)
  expect(await waits([good, away])).toMatchObject({ state: 'waits', tries: [{ failed: { as: 'away', code: 'system_away', step: 'every', system: 'ledgerly' } }] })
  // one of them is away and the other one was refused: the next try would be refused too
  books.isAway = ({ path, method, invoiceId }) => (path.endsWith('/aside') && method === 'POST' && invoiceId === no ? 'refused' : method === 'GET' && invoiceId === away ? 'before' : null)
  expect(await waits([away, no])).toMatchObject({ state: 'over', why: 'other_failure', tries: [{ failed: { as: 'other', code: 'server_refused', step: 'every', system: 'ledgerly' } }] })
  // the run inside reads the invoice after it was booked
  books.isAway = ({ method, invoiceId, path }) => (method === 'GET' && !path.endsWith('/refunds') && books.refunds.has(invoiceId) ? 'before' : null)
  const inside = await waits([])
  expect(inside).toMatchObject({ state: 'waits', tries: [{ failed: { as: 'away', code: 'system_away', step: 'inner', stepTitle: 'Look in a run of its own', system: 'ledgerly' } }] })
  const children = (await get(`runs/${inside.id}`)).children.map(({ id }: any) => id)
  expect(children).toHaveLength(1)
  expect(await toLookAt([inside.id, ...children])).toEqual([])
  // the tries are stopped: from now on somebody has to look at it, and at what it had started
  expect((await press(inside.id, 'stop')).status).toBe(200)
  expect((await toLookAt([inside.id, ...children])).toSorted()).toEqual([inside.id, ...children].toSorted())
  await t.owner`update run_series set state = 'waits', why = null, by = null, next_at = now() + interval '1 day' where run_id = ${inside.id}`
  books.isAway = null
  await due(inside.id)
  const { tries } = await reaches(inside.id, 'done')
  expect(await taken(tries[1].runId)).toEqual(['read', 'sum', 'every', 'book', 'count'])
})

describe('an operator', () => {
  const waiting = async (tryAgain: object = { times: 2, pause: '24h', errors: ['any'] }): Promise<string> => {
    books.refusesRefunds = true
    const runId = await begin(tryAgain)
    await reaches(runId, 'waits')
    books.refusesRefunds = false
    return runId
  }

  test('lets the next try begin now: twice at the same moment is once', async () => {
    const runId = await waiting()
    const answers = await Promise.all([press(runId, 'now'), press(runId, 'now')])
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(answers.find(({ status }) => status === 409)!.body.error).toMatchObject({ code: 'conflict', reason: 'not_waiting' })
    const { tries } = await reaches(runId, 'done')
    expect(tries).toMatchObject([{ number: 1 }, { number: 2, how: 'now', by: { id: otto.id, name: 'Otto' }, runId: answers.find(({ status }) => status === 200)!.body.runId }])
    expect(await press(runId, 'now')).toMatchObject({ status: 409 })
    expect(await press(runId, 'stop')).toMatchObject({ status: 409 })
  })

  test('stops the tries, with a reason, and none comes any more', async () => {
    const runId = await waiting()
    expect(await press(runId, 'stop', otto, {})).toMatchObject({ status: 400 })
    expect(await press(runId, 'stop', otto, { reason: 'x', more: 1 })).toMatchObject({ status: 400 })
    expect(await press(runId, 'stop')).toMatchObject({ status: 200, body: { series: { state: 'stopped', why: 'by_person', by: { name: 'Otto' }, next: null } } })
    const [{ actor_id: actor, details }] = (await t.owner`select actor_id, details from area_events where area_id = 'finance' and type = 'tries.stopped' order by number desc limit 1`) as any[]
    expect([actor, details]).toEqual([otto.id, { run: runId, number: 1, reason: 'We do it by hand' }])
    await Bun.sleep(1500)
    expect((await seriesOf(runId)).tries).toHaveLength(1)
  })

  test('repeats the run by hand while a try waits: it belongs to the same series, and nothing begins by itself any more', async () => {
    const runId = await waiting()
    const { body } = await call(program, otto, 'POST', at(`runs/${runId}/repeat`), { step: 'book', reason: 'It answers again' })
    const over = await reaches(runId, 'done')
    expect(over.tries).toMatchObject([{ number: 1 }, { number: 2, how: 'by_hand', by: { name: 'Otto' }, runId: body.runId, state: 'done' }])
    expect(refundsOf((await get(`runs/${runId}`)).caseKey)).toBe(2)
  })

  const goOn = (runId: string) => call(program, otto, 'POST', at(`runs/${runId}/retry-step`), { step: 'book', reason: 'It answers again' })
  const failsAgain = (runId: string) => until('it has failed again', async () => (await events(runId)).filter(({ type }) => type === 'run.finished').length === 2)
  const told = async (runId: string): Promise<string[]> => (await get('troubles')).troubles.flatMap(({ code, about }: any) => (about?.run === runId ? [code] : []))

  test('lets the run of the last try go on: what becomes of it is the end of the series, and the entry for the operators goes', async () => {
    const first = await waiting({ times: 1, pause: '24h', errors: ['any'] })
    books.refusesRefunds = true
    await due(first)
    const { tries } = await reaches(first, 'over')
    expect(await told(first)).toEqual(['tries.over'])
    // it fails once more: there is one entry again, and no try begins by itself
    expect((await goOn(tries[1].runId)).status).toBe(204)
    await failsAgain(tries[1].runId)
    expect(await reaches(first, 'over')).toMatchObject({ why: 'last', tries: [{ state: 'failed' }, { state: 'failed' }] })
    expect(await told(first)).toEqual(['tries.over'])

    books.refusesRefunds = false
    expect((await goOn(tries[1].runId)).status).toBe(204)
    expect((await reaches(first, 'done')).tries).toMatchObject([{ state: 'failed' }, { runId: tries[1].runId, state: 'done', failed: null }])
    expect(await told(first)).toEqual([])
    expect(refundsOf((await get(`runs/${first}`)).caseKey)).toBe(4)
  })

  test('lets a run go on whose next try waits: it ends well, and the try does not begin', async () => {
    const runId = await waiting()
    expect((await goOn(runId)).status).toBe(204)
    expect((await reaches(runId, 'done')).tries).toMatchObject([{ number: 1, state: 'done' }])
  })

  test('lets a run go on after somebody has stopped its tries: they stay stopped, whatever becomes of it', async () => {
    const runId = await waiting()
    expect((await press(runId, 'stop')).status).toBe(200)
    books.refusesRefunds = true
    expect((await goOn(runId)).status).toBe(204)
    await failsAgain(runId)
    expect(await seriesOf(runId)).toMatchObject({ state: 'stopped', why: 'by_person', tries: [{ number: 1 }] })
  })

  test('finds a run that changed something outside before it failed: nobody but a person goes on with it', async () => {
    books.refusesRefunds = true
    const runId = await begin({ times: 2, pause: '10s', errors: ['any'], begins: 'unchanged' }, { others: [invoice()] })
    expect(await reaches(runId, 'asks')).toMatchObject({ why: 'changed', outside: { done: 1, unknown: 0 }, next: null })
    expect(await press(runId, 'now')).toMatchObject({ status: 409 })
    const { troubles } = await get('troubles')
    expect(troubles.filter(({ code }: any) => code === 'tries.asks')).toHaveLength(1)
    books.refusesRefunds = false
    await call(program, otto, 'POST', at(`runs/${runId}/repeat`), { step: 'book', reason: 'It answers again' })
    await reaches(runId, 'done')
    expect((await get('troubles')).troubles.filter(({ code }: any) => code === 'tries.asks')).toEqual([])
  })
})

test('each person sees and does what the role may, and whoever has no role here finds nothing', async () => {
  books.refusesRefunds = true
  const runId = await begin({ times: 1, pause: '24h', errors: ['any'] })
  await reaches(runId, 'waits')
  const rita = await addPerson(program, 'Rita', { finance: ['auditor'] })
  const bea = await addPerson(program, 'Bea', { finance: ['builder'] })
  const clerk = await addPerson(program, 'Cleo', { finance: ['clerk'] })
  const grace = await addPerson(program, 'Grace', { sales: ['administrator', 'operator'] })
  const other = await addKey(program, 'sales', 'operator')
  const tries = (by: TestCaller, area = 'finance') => call(program, by, 'GET', at(`runs/${runId}/tries`, area))
  for (const [who, mayAct] of [[ada, true], [otto, true], [key, true], [lea, false], [rita, false], [bea, false]] as const) expect([who, await tries(who)]).toEqual([who, expect.objectContaining({ status: 200, body: { series: expect.objectContaining({ state: 'waits' }), mayAct } })])
  for (const who of [lea, rita, bea, clerk]) for (const button of ['now', 'stop'] as const) expect((await press(runId, button, who)).status).toBe(403)
  // somebody with a role of the package alone sees the runs of their own cases, and this is none
  expect((await tries(clerk)).status).toBe(404)
  for (const who of [grace, other]) {
    const answers = [await tries(who), await press(runId, 'now', who), await press(runId, 'stop', who), await tries(who, 'sales')]
    expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404])
    expect(JSON.stringify(answers)).not.toContain('T-')
  }
  expect((await tries(NOBODY)).status).toBe(401)
  expect(await seriesOf(runId)).toMatchObject({ state: 'waits', tries: [{}] })
  // a run without tries, and one that is not there
  books.refusesRefunds = false
  const plain = await begin(undefined)
  expect(await call(program, otto, 'GET', at(`runs/${plain}/tries`))).toMatchObject({ status: 200, body: { series: null } })
  for (const button of ['now', 'stop'] as const) {
    expect((await press(plain, button)).status).toBe(404)
    expect((await press(crypto.randomUUID(), button)).status).toBe(404)
  }
})

test('a start says how often, and hears what is wrong with it: nothing begins then', async () => {
  const before = (await t.owner`select count(*)::int as n from runs`)[0].n
  const start = (tryAgain: unknown, by = key) => call(program, by, 'POST', at('workflows/repair/runs'), { input: { invoiceId: invoice(), amount: '40.00', others: [], asks: false }, tryAgain })
  for (const [wrong, field] of [[{ times: 11 }, 'tryAgain.times'], [{ times: -1 }, 'tryAgain.times'], [{ pause: '1h' }, 'tryAgain.times'], [{ times: 1, pause: '9s' }, 'tryAgain.pause'], [{ times: 1, pause: '25h' }, 'tryAgain.pause'],
    [{ times: 1, errors: [] }, 'tryAgain.errors'], [{ times: 1, errors: ['none'] }, 'tryAgain.errors.0'], [{ times: 1, notAfter: '25:00' }, 'tryAgain.notAfter'], [{ times: 1, more: 1 }, 'tryAgain']] as const) {
    const { status, body } = await start(wrong)
    expect([wrong, status, body.error?.fields?.map((one: any) => one.field)]).toEqual([wrong, 400, [field]])
  }
  // the package says that it can go on from the step that failed, and not that it can be done again from its beginning
  expect(await start({ times: 1, begins: 'from_start' })).toMatchObject({ status: 400, body: { error: { message: expect.stringContaining('safe_again: from_start') } } })
  expect((await t.owner`select count(*)::int as n from runs`)[0].n).toBe(before)
  // exactly the most that there can be
  expect((await start({ times: 10, pause: '24h', longer: true, notAfter: '06:00', errors: ['system_away', 'time_up', 'any'], begins: 'from_failed_step', tellEach: true })).status).toBe(201)
  // the package says three tries for the start by its schedule alone
  expect(await seriesOf(await begin(undefined, {}, key))).toBeNull()
})

test('the limit is used up: no try begins, and one entry says why', async () => {
  books.refusesRefunds = true
  const runId = await begin({ times: 2, pause: '24h', errors: ['any'] })
  await reaches(runId, 'waits')
  const budget = async (value: object | null, replaces: number | null): Promise<number> => {
    const { status, body } = await call(program, ada, 'PUT', at('settings/budgets.repairs'), { value, replaces, reason: 'For a test' })
    expect([status, body.error]).toEqual([200, undefined])
    return body.number
  }
  const number = await budget({ for: 'package', package: 'repairs', per: 'month', runs: 1, atEnd: 'refuse' }, null)
  await due(runId)
  const { why, tries } = await reaches(runId, 'over')
  expect([why, tries.length]).toEqual(['budget_over', 1])
  expect((await get('troubles')).troubles.filter(({ code, about }: any) => code === 'tries.over' && about.run === runId)).toMatchObject([{ message: expect.stringMatching(/^"Answer a letter" did not go well: .*A limit of the area is used up\.$/) }])
  await budget({ for: 'package', package: 'repairs', per: 'month', runs: 9_000, atEnd: 'refuse' }, number)
})

test('the program was started again between two tries, and without the part nothing of it is there: what waits goes on when it is back', async () => {
  books.refusesRefunds = true
  const runId = await begin({ times: 2, pause: '24h', errors: ['any'] })
  await reaches(runId, 'waits')
  await program.stop()
  // another release came meanwhile, without the part it needs nothing of it
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) }, t.settings((text) => text.replace(/schedules, |, schedules/g, ''), ['schedules']))
  await due(runId)
  await Bun.sleep(2500)
  for (const [method, path] of [['GET', ''], ['POST', '/now'], ['POST', '/stop']] as const) expect((await call(program, otto, method, at(`runs/${runId}/tries${path}`), method === 'GET' ? undefined : { reason: 'x' })).status).toBe(404)
  expect(await call(program, otto, 'POST', at('workflows/repair/runs'), { input: { invoiceId: invoice(), amount: '40.00', others: [], asks: false }, tryAgain: { times: 1 } })).toMatchObject({ status: 400 })
  expect((await t.owner`select state, number from run_series where id = ${runId}`)[0]).toMatchObject({ state: 'waits', number: 1 })
  await program.stop()
  books.refusesRefunds = false
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  expect((await reaches(runId, 'done')).tries).toHaveLength(2)
})
