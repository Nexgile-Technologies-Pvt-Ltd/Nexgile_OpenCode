/** A run repeated from one of its steps (FLW-10), through HTTP, with real workflows in front of a finance system that counts what it is asked for. */
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { forBookings } from './agent-things.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { activeRepairs, type Ledgerly, sponsorRepairs, startLedgerly } from './repairs.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(30_000)

let t: TestInstallation
let books: Ledgerly
let program: Program
let otto: TestCaller
let lea: TestCaller
let hugo: TestCaller
beforeAll(async () => {
  books = startLedgerly()
  t = await createInstallation((text) => withFeatures('runs', 'flows', 'memory', 'budgets', 'settings')(forBookings(books.origin)(text)).replace(/( {2}sales:[^]*?)flows, /, '$1')
    // an account number is not let in, and an address is hidden
    .replace('    connections:\n', '    content: { places: { input: { iban: refuse, email: hide }, from_outside: { email: hide } } }\n    connections:\n'))
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['approver', 'finance-lead'] })
  hugo = await addPerson(program, 'Hugo', { finance: ['operator', 'finance-lead'] })
  await sponsorRepairs(program, otto.id)
  await activeRepairs(program)
})
afterAll(async () => {
  await t?.drop()
  await books?.stop()
})
beforeEach(() => {
  books.says = null
  books.refusesRefunds = false
})

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}/${path}`
const get = async (runId: string, by = otto) => (await call(program, by, 'GET', at(`runs/${runId}`))).body
const look = (runId: string, step: string, by = otto) => call(program, by, 'GET', at(`runs/${runId}/repeat?step=${encodeURIComponent(step)}`))
const repeat = (runId: string, step: string, more: object = {}, { by = otto, key }: { by?: TestCaller; key?: string } = {}) =>
  call(program, by, 'POST', at(`runs/${runId}/repeat`), { step, reason: 'It answers again', ...more }, key === undefined ? {} : { 'idempotency-key': key })
const events = async (runId: string): Promise<any[]> => (await call(program, otto, 'GET', at(`runs/${runId}/events`))).body.events.map(({ event }: any) => event)
const ends = async (runId: string) => {
  await until(`${runId} is over`, async () => {
    const { endedAt, isSettled } = await get(runId)
    return endedAt !== null && isSettled
  })
  return get(runId)
}
let count = 0
/** An invoice of its own for each test: the case has its name. */
const invoice = () => `INV-${++count}`
async function begin({ inMyName, ...input }: { invoiceId: string; inMyName?: true } & Record<string, unknown>, by = otto): Promise<string> {
  const { status, body } = await call(program, by, 'POST', at('workflows/repair/runs'), { input: { amount: '40.00', others: [], asks: false, ...input }, ...(inMyName && { inMyName }) })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
async function repeated(runId: string, step: string, more: object = {}): Promise<string> {
  const { status, body } = await repeat(runId, step, more)
  expect([status, body.error]).toEqual([200, undefined])
  return body.runId
}
const outputOf = async (runId: string): Promise<any> => (await events(runId)).findLast(({ type }) => type === 'run.finished').output
const taken = async (runId: string): Promise<string[]> => (await events(runId)).flatMap((event) => (event.type === 'steps.taken' ? event.steps.map(({ step }: any) => step) : []))
const done = async (runId: string): Promise<string[]> => (await events(runId)).flatMap((event) => (event.type === 'step.finished' ? [event.step] : []))
/** What Lea is asked about this run. */
async function approve(runId: string, answer: 'yes' | 'no' = 'yes', by = lea) {
  let asked: any
  await until('somebody is asked', async () => {
    const { waitsFor } = await get(runId)
    asked = waitsFor.find(({ about }: any) => about === 'approval')
    return asked !== undefined
  })
  return call(program, by, 'POST', at(`approvals/${asked.id}/decide`), { answer, ...(answer === 'no' && { reason: 'Not this one' }) })
}

/** A run whose refund was refused by the system. What stands before it is done. */
async function refused(input: { invoiceId: string } & Record<string, unknown>, by = otto): Promise<string> {
  const { length } = books.asked
  const others = (input.others as string[] | undefined) ?? []
  books.refusesRefunds = true
  const runId = await begin(input, by)
  expect(await ends(runId)).toMatchObject({ state: 'failed', error: { code: 'server_refused', step: 'book' } })
  books.refusesRefunds = false
  expect(books.asked.length).toBe(length + others.length + 1)
  return runId
}

describe('the normal way', () => {
  test('the refund was refused: the system works again, the run is repeated from there, and it is booked once', async () => {
    const [id, other] = [invoice(), invoice()]
    const first = await refused({ invoiceId: id, others: [other] })
    const asked = await look(first, 'book')
    expect(asked).toMatchObject({
      status: 200,
      body: {
        run: { id: first, caseKey: id, workflow: 'repair' }, from: ['book'], begins: { step: 'book', title: 'Book the refund', kind: 'action' }, isEarlier: false, whyNot: null, releases: [{ isSame: true, whyNot: null }], takenCount: 3,
        taken: [{ key: 'read', title: 'Read the letter', result: 'done' }, { key: 'sum', result: 'done' }, { key: 'every', title: 'Each of the others', result: 'done' }],
        again: [{ step: 'book', before: 'failed', places: 1, asks: false, actions: [{ action: 'book-refund', state: 'failed', canLook: true }] }, { step: 'count' }, { step: 'word', asks: true, before: null, places: 0 }],
      },
    })
    const [{ id: action }] = asked.body.again[0].actions
    expect(await call(program, otto, 'POST', at(`actions/${action}/look`))).toMatchObject({ status: 200, body: { saw: 'not_happened', times: 0, system: 'Ledgerly, the finance system' } })

    const { length } = books.asked
    const again = await repeated(first, 'book')
    expect((await ends(again)).state).toBe('done')
    expect(books.asked.slice(length)).toEqual([expect.objectContaining({ what: 'refund', invoiceId: id })])
    expect(await taken(again)).toEqual(['read', 'sum', 'every'])
    expect(await done(again)).toEqual(['book', 'count', 'inner', 'word', 'note'])
    // each names the other one, and whoever repeats it once more does it from the new one or the old one
    expect(await get(again)).toMatchObject({ repeats: { run: first, from: ['book'] }, repeatedBy: [], caseKey: id, startedBy: { kind: 'person', id: otto.id } })
    expect(await get(first)).toMatchObject({ state: 'failed', repeats: null, repeatedBy: [{ id: again, state: 'done', by: 'Otto' }], goesOnFrom: null })
    const told = { type: 'run.repeated', v: 1, run: first, as: again, from: ['book'], person: otto.id, reason: 'It answers again', changed: [], input: null }
    expect((await events(first)).at(-1)).toEqual(told)
    expect(await events(again)).toContainEqual(told)
    // the look shows it now
    const [{ id: booked }] = (await look(again, 'book')).body.again[0].actions
    expect(await call(program, otto, 'POST', at(`actions/${booked}/look`))).toMatchObject({ status: 200, body: { saw: 'happened', times: 1 } })
  })

  test('a run that is done is repeated from its first step: everything is read again, and nothing is booked again', async () => {
    const [id, ...others] = [invoice(), invoice(), invoice()]
    const first = await begin({ invoiceId: id, others })
    const { output } = { output: await outputOf((await ends(first)).id) }
    const [{ length }, reads] = [books.asked, books.reads.get(id)!]
    const { body } = await look(first, 'read')
    expect(body.again.find(({ step }: any) => step === 'aside')).toMatchObject({ places: 2, before: 'done', actions: [{ state: 'done' }, { state: 'done' }] })
    expect(body.again.find(({ step }: any) => step === 'book')).toMatchObject({ actions: [{ state: 'done', canLook: true }] })
    const again = await repeated(first, 'read')
    expect((await ends(again)).state).toBe('done')
    expect(books.asked.length).toBe(length)
    expect(books.reads.get(id)!).toBeGreaterThan(reads)
    // the record of each run says who did it, and the step has the receipt with which somebody can look into the system
    const said = async (runId: string) => (await events(runId)).flatMap((event) => (event.type === 'action.done' && event.requestKey === 'book' ? [{ before: event.before, receipt: event.receipt }] : []))
    const [[booked], [told]] = [await said(first), await said(again)]
    expect([booked, told]).toEqual([{ before: false, receipt: expect.any(String) }, { before: true, receipt: booked!.receipt }])
    const receiptIn = async (runId: string, step: string) => (await call(program, otto, 'GET', at(`runs/${runId}/step-input?step=${step}`))).body.action
    expect([await receiptIn(first, 'book'), await receiptIn(first, 'sum')]).toEqual([booked!.receipt, null])
    // it is the same letter, so it is counted once
    expect(await outputOf(again)).toEqual(output)
  })

  test('from the third item of a list only that one, and what comes after the list', async () => {
    const [id, ...others] = [invoice(), invoice(), invoice(), invoice()]
    const first = await begin({ invoiceId: id, others })
    await ends(first)
    const before = others.map((other) => books.reads.get(other)!)
    const again = await repeated(first, 'look/3')
    expect((await ends(again)).state).toBe('done')
    expect(others.map((other) => books.reads.get(other)!)).toEqual([before[0]!, before[1]!, before[2]! + 1])
    expect((await taken(again)).toSorted()).toEqual(['aside/1', 'aside/2', 'look/1', 'look/2', 'read', 'sum'])
  })

  test('from a step in a run that a step has started: the whole run is repeated, and goes in there', async () => {
    const first = await begin({ invoiceId: invoice() })
    const { children: [{ id: inside }] } = await ends(first)
    expect((await look(inside, 'told')).body).toMatchObject({ run: { id: first }, from: ['inner', 'told'], begins: { step: 'told' }, taken: expect.arrayContaining([expect.objectContaining({ key: 'seen', inside: ['inner'] })]) })
    const { length } = books.asked
    const again = await repeated(inside, 'told')
    const { children: [{ id: anew }], repeats } = await ends(again)
    expect(repeats).toEqual({ run: first, from: ['inner', 'told'] })
    expect([await taken(anew), await done(anew)]).toEqual([['seen'], ['told']])
    expect((await get(anew)).repeats).toEqual({ run: inside, from: ['told'] })
    expect(books.asked.length).toBe(length)
  })

  test('a repeat of a repeat, and back to the first run: of all of them one booking', async () => {
    const id = invoice()
    const first = await refused({ invoiceId: id })
    const second = await repeated(first, 'book')
    await ends(second)
    const third = await repeated(second, 'count')
    await ends(third)
    const fourth = await repeated(first, 'read')
    const { state } = await ends(fourth)
    expect([state, books.asked.filter(({ what, invoiceId }) => what === 'refund' && invoiceId === id).length]).toEqual(['done', 2])
    // the first one was refused, and all of them had the same key
    expect(new Set(books.asked.filter(({ invoiceId }) => invoiceId === id).map(({ key }) => key)).size).toBe(1)
    const counted = await Promise.all([second, third, fourth].map(async (runId) => (await outputOf(runId)).letters))
    expect(new Set(counted).size).toBe(1)
    expect((await get(first)).repeatedBy.map(({ id }: any) => id)).toEqual([fourth, second])
  })

  test('whoever sends the same case again gets the run that does its work now', async () => {
    const id = invoice()
    const again = await repeated(await refused({ invoiceId: id }), 'book')
    await ends(again)
    expect(await call(program, otto, 'POST', at('workflows/repair/runs'), { input: { invoiceId: id, amount: '40.00', others: [], asks: false } })).toMatchObject({ status: 200, body: { runId: again, isNew: false } })
  })
})

describe('what holds as for every other run', () => {
  test('an approval is asked for again, and whoever has started one of the runs or repeats it does not give it', async () => {
    const id = invoice()
    books.refusesRefunds = true
    const first = await begin({ invoiceId: id, amount: '700.00' }, hugo)
    expect((await approve(first)).status).toBe(200)
    expect((await ends(first)).state).toBe('failed')
    books.refusesRefunds = false
    expect((await look(first, 'book')).body.again[0]).toMatchObject({ step: 'book', asks: true, before: 'failed' })

    const again = await repeated(first, 'book')
    // Hugo has started the first one
    expect(await approve(again, 'yes', hugo)).toMatchObject({ status: 200, body: { outcome: 'refused', problem: { code: 'own' } } })
    expect((await get(again)).state).toBe('waiting')
    expect(books.refunds.has(id)).toBe(false)
    expect((await approve(again)).body).toMatchObject({ outcome: 'taken' })
    expect((await ends(again)).state).toBe('done')
    expect(books.refunds.get(id)).toBe('700.00')
  })

  test('a no stays a no until somebody else says yes: a repeat does not go around it', async () => {
    const id = invoice()
    const first = await begin({ invoiceId: id, amount: '700.00' })
    await approve(first, 'no')
    expect(await ends(first)).toMatchObject({ state: 'failed', error: { code: 'approval_refused' } })
    const again = await repeated(first, 'book')
    await until('it waits', async () => (await get(again)).state === 'waiting')
    expect(books.asked.some(({ invoiceId }) => invoiceId === id)).toBe(false)
    await approve(again, 'no')
    expect((await ends(again)).state).toBe('failed')
  })

  test('a stop holds the new run too', async () => {
    const id = invoice()
    const first = await refused({ invoiceId: id })
    const set = await call(program, otto, 'POST', at('stops'), { covers: 'workflow', id: 'repair', form: 'pause', reason: 'Odd amounts' })
    expect(set.status).toBe(201)
    const again = await repeated(first, 'book')
    await until('it is held', async () => (await get(again)).state === 'paused')
    expect(books.refunds.has(id)).toBe(false)
    await call(program, otto, 'DELETE', at(`stops/${set.body.stop.stopId}`), { reason: 'All is well' })
    expect((await ends(again)).state).toBe('done')
  })

  test('the limit of a day counts what the runs did once, and holds what a repeat wants with other values', async () => {
    const id = invoice()
    const first = await refused({ invoiceId: id })
    const again = await repeated(first, 'book', { input: { invoiceId: id, amount: '4999.00' } })
    await approve(again)
    // 5,000 euros a day, and some were used by the tests before
    expect(await ends(again)).toMatchObject({ state: 'failed', error: { code: 'over_limit', step: 'book' } })
    expect(books.refunds.has(id)).toBe(false)
  })
})

describe('who may', () => {
  test('only an operator of the area, and only as a person: all others are refused, and the page of another area does not even say that it is there', async () => {
    const first = await refused({ invoiceId: invoice() })
    const [{ id: action }] = (await look(first, 'book')).body.again[0].actions
    const paths = [['GET', `runs/${first}/repeat?step=book`], ['POST', `runs/${first}/repeat`, { step: 'book', reason: 'Once more' }], ['POST', `actions/${action}/look`]] as const
    const answers = async (by: TestCaller, area = 'finance') => Promise.all(paths.map(async ([method, path, body]) => (await call(program, by, method, at(path, area), body)).status))
    for (const role of ['administrator', 'approver', 'builder', 'auditor', 'finance-lead']) expect([role, await answers(await addPerson(program, role, { finance: [role] }))]).toEqual([role, [403, 403, 403]])
    expect(await answers(await addKey(program, 'finance', 'operator'))).toEqual([403, 403, 403])
    expect(await answers(NOBODY)).toEqual([401, 401, 401])
    const globex = await addPerson(program, 'Grace', { sales: ['operator'] })
    expect(await answers(globex)).toEqual([404, 404, 404])
    expect(await answers(globex, 'sales')).toEqual([404, 404, 404])
    expect((await get(first)).repeatedBy).toEqual([])
  })

  test('without the part "flows" there is no such route, and the old run says nothing new', async () => {
    const olga = await addPerson(program, 'Olga', { sales: ['operator'] })
    for (const [method, path, body] of [['GET', 'runs/x/repeat?step=book'], ['POST', 'runs/x/repeat', { step: 'book', reason: 'Once more' }], ['POST', 'actions/x/look']] as const) {
      const { status, body: said } = await call(program, olga, method, at(path, 'sales'), body)
      // not "there is no such run": there is nothing at this address at all
      expect([path, status, said.error.code, said.error.reason]).toEqual([path, 404, 'not_found', undefined])
    }
  })
})

describe('what cannot be repeated', () => {
  test('a run that is at work, a step that was never done, a run that is not there, and one that somebody repeats already', async () => {
    const id = invoice()
    const open = await begin({ invoiceId: id, asks: true })
    await until('it asks', async () => (await get(open)).state === 'waiting')
    expect((await look(open, 'book')).body).toMatchObject({ whyNot: { reason: 'run_open', runId: open } })
    expect(await repeat(open, 'book')).toMatchObject({ status: 409, body: { error: { reason: 'run_open' } } })
    expect(await repeat(open, 'word')).toMatchObject({ status: 404, body: { error: { reason: 'no_such_step' } } })
    expect(await repeat('nothing', 'book')).toMatchObject({ status: 404, body: { error: { reason: 'no_such_run' } } })

    const first = await refused({ invoiceId: invoice() })
    for (const step of ['none', 'book/2', 'book/x', '@output', 'note']) expect([step, (await repeat(first, step)).status]).toEqual([step, 404])
    let letGo = () => {}
    books.hold = new Promise<void>((resolve) => (letGo = resolve))
    const again = await repeated(first, 'book')
    expect(await repeat(first, 'book')).toMatchObject({ status: 409, body: { error: { reason: 'repeat_open' } } })
    expect((await look(first, 'read')).body.whyNot).toMatchObject({ reason: 'repeat_open', runId: again })
    letGo()
    books.hold = null
    expect((await ends(again)).state).toBe('done')
  })

  test('two people at the same moment: one of them gets the run, and the other one is told', async () => {
    const id = invoice()
    const first = await refused({ invoiceId: id })
    const both = await Promise.all([repeat(first, 'book'), repeat(first, 'read', {}, { by: hugo })])
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.reason).toBe('repeat_open')
    await ends(both.find(({ status }) => status === 200)!.body.runId)
    expect(books.asked.filter(({ invoiceId }) => invoiceId === id).length).toBe(2)
  })

  test('the same request twice, also at the same moment, starts one run. With other words it is refused', async () => {
    const first = await refused({ invoiceId: invoice() })
    const twice = await Promise.all([1, 2, 3].map(() => repeat(first, 'book', {}, { key: 'press-1' })))
    expect(new Set(twice.map(({ body }) => body.runId)).size).toBe(1)
    expect(twice.filter(({ body }) => body.isNew).length).toBe(1)
    await ends(twice[0]!.body.runId)
    expect(await repeat(first, 'book', {}, { key: 'press-1' })).toMatchObject({ status: 200, body: { runId: twice[0]!.body.runId, isNew: false } })
    expect(await repeat(first, 'read', {}, { key: 'press-1' })).toMatchObject({ status: 409, body: { error: { reason: 'other_input' } } })
    // a new day, a new press
    expect((await repeat(first, 'book', {}, { key: 'press-2' })).body.isNew).toBe(true)
  })

  test('a run whose personal data was deleted', async () => {
    const first = await refused({ invoiceId: invoice() })
    const [{ case_id: caseId }] = (await t.owner`select case_id from runs where id = ${first}`) as [{ case_id: string }]
    const { store, clock, settings } = program.runtime
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'Request 17' })
    expect(await look(first, 'book')).toMatchObject({ status: 409, body: { error: { reason: 'data_deleted' } } })
    expect(await repeat(first, 'book')).toMatchObject({ status: 409, body: { error: { reason: 'data_deleted' } } })
  })

  test('the old run does not go on beside the new one', async () => {
    const first = await refused({ invoiceId: invoice() })
    expect((await get(first)).goesOnFrom).toEqual({ step: 'book', after: null })
    const again = await repeated(first, 'book')
    await ends(again)
    expect((await get(first)).goesOnFrom).toBeNull()
    expect(await call(program, otto, 'POST', at(`runs/${first}/retry-step`), { step: 'book', reason: 'Once more' })).toMatchObject({ status: 409, body: { error: { reason: 'repeated', message: expect.stringContaining(again) } } })
    const { groups } = (await call(program, otto, 'GET', at('runs/failed'))).body
    expect(groups.flatMap(({ runs }: any) => runs.map(({ id }: any) => id))).not.toContain(first)
  })

  test('of a run that somebody has settled it says who has said so and why, before anybody has the work done a second time', async () => {
    const first = await refused({ invoiceId: invoice() })
    expect((await look(first, 'book')).body.settled).toBeNull()
    const settle = async (runs: string[]) => (await call(program, otto, 'POST', at('runs/settled'), { runs, reason: 'Mia has booked it by hand.' })).body.results
    expect(await settle([first])).toEqual([{ id: first, outcome: 'settled' }])
    expect((await look(first, 'book')).body).toMatchObject({ whyNot: null, settled: { person: { id: otto.id, name: 'Otto' }, reason: 'Mia has booked it by hand.' } })
    const again = await repeated(first, 'book')
    expect((await ends(again)).state).toBe('done')
    expect(await settle([again])).toEqual([{ id: again, outcome: 'done' }])
  })
})

describe('other values', () => {
  test('the step gets them, the record says which, and only who may see a case reads them', async () => {
    const id = invoice()
    const first = await refused({ invoiceId: id })
    const { values } = (await look(first, 'book')).body
    expect(values).toMatchObject({ input: { invoiceId: id, amount: '40.00' }, whyNot: null, form: { properties: { amount: { currency: 'EUR' } }, required: ['invoiceId', 'amount'] } })
    const again = await repeated(first, 'book', { input: { invoiceId: id, amount: '35.50' } })
    expect((await ends(again)).state).toBe('done')
    expect(books.refunds.get(id)).toBe('35.50')
    const event = (await events(again)).find(({ type }) => type === 'run.repeated')
    expect(event).toMatchObject({ changed: ['amount'], input: { invoiceId: id, amount: '35.50' } })
    expect((await events(first)).at(-1)).toMatchObject({ type: 'run.repeated', changed: ['amount'], input: null })
    const bruno = await addPerson(program, 'Bruno', { finance: ['builder'] })
    const seen = (await call(program, bruno, 'GET', at(`runs/${again}/events`))).body.events.map((one: any) => one.event).find(({ type }: any) => type === 'run.repeated')
    expect(JSON.stringify(seen)).not.toContain('35.50')
    expect(JSON.stringify(seen)).not.toContain('It answers again')
  })

  test('values that do not fit the step are refused with the field, and a step without values takes none', async () => {
    const first = await refused({ invoiceId: invoice() })
    expect(await repeat(first, 'book', { input: { invoiceId: 'INV-1', amount: 'a lot' } })).toMatchObject({ status: 400, body: { error: { reason: 'input_wrong', fields: [{ field: 'amount' }] } } })
    expect(await repeat(first, 'book', { input: { invoiceId: 'INV-1', amount: '1.00', to: 'me' } })).toMatchObject({ status: 400, body: { error: { reason: 'input_wrong' } } })
    expect((await look(first, 'sum')).body.values).toEqual({ form: null, input: null, whyNot: 'no_values' })
    expect(await repeat(first, 'sum', { input: { amount: '1.00' } })).toMatchObject({ status: 400, body: { error: { reason: 'no_values' } } })
    expect((await get(first)).repeatedBy).toEqual([])
  })

  test('a changed amount of what was booked is asked about as another action, and not booked beside the first one', async () => {
    const id = invoice()
    const first = await begin({ invoiceId: id })
    await ends(first)
    const again = await repeated(first, 'book', { input: { invoiceId: id, amount: '41.00' } })
    expect(await ends(again)).toMatchObject({ state: 'failed', error: { step: 'book' } })
    expect(books.refunds.get(id)).toBe('40.00')
  })
})

describe('the rules of an area', () => {
  test('its content checks look at what a person writes in place of a value, as at every input', async () => {
    const first = await refused({ invoiceId: invoice() })
    const answer = await repeat(first, 'book', { input: { invoiceId: 'DE89370400440532013000', amount: '1.00' } })
    expect(answer).toMatchObject({ status: 400, body: { error: { reason: 'content_refused' } } })
    expect((await get(first)).repeatedBy).toEqual([])
    const again = await repeated(first, 'book', { input: { invoiceId: 'clara@example.test', amount: '40.00' } })
    await ends(again)
    const [told, ...more] = (await events(again)).filter(({ type }) => type === 'run.repeated' || type === 'content.checked')
    expect(told).toMatchObject({ type: 'run.repeated', changed: ['invoiceId'], input: { invoiceId: expect.stringMatching(/^\[email 1/) } })
    expect(more).toContainEqual(expect.objectContaining({ step: 'book', place: 'input' }))
    expect(JSON.stringify(await events(again))).not.toContain('clara@example.test')
  })

  test('a budget counts it: used up, it is refused or waits, as every start', async () => {
    const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
    const [first, second] = [await refused({ invoiceId: invoice() }), await refused({ invoiceId: invoice() })]
    let replaces: number | null = null
    const budget = async (value: object | null) => {
      const { status, body } = await call(program, ada, 'PUT', at('settings/budgets.repairs'), { value, replaces, reason: 'For a test' })
      expect([status, body.state]).toEqual([200, 'changed'])
      replaces = body.number
    }
    await budget({ for: 'package', package: 'repairs', per: 'month', runs: 1, atEnd: 'refuse' })
    expect(await repeat(first, 'book')).toMatchObject({ status: 429, body: { error: { reason: 'budget_over', message: expect.stringMatching(/used up/) } } })
    expect((await get(first)).repeatedBy).toEqual([])
    await budget({ for: 'package', package: 'repairs', per: 'month', runs: 1, atEnd: 'wait' })
    const { status, body } = await repeat(second, 'book')
    expect([status, body.waitsFor.message]).toEqual([200, expect.stringMatching(/used up/)])
    expect(await get(body.runId)).toMatchObject({ state: 'queued', repeats: { run: second } })
    await budget({ for: 'package', package: 'repairs', per: 'month', runs: 9_000, atEnd: 'wait' })
    expect((await ends(body.runId)).state).toBe('done')
    expect(await taken(body.runId)).toEqual(['read', 'sum', 'every'])
    expect((await ends(await repeated(first, 'book'))).state).toBe('done')
  })

  test('a run in the name of a person stays theirs: nobody else changes what it asks for', async () => {
    const id = invoice()
    const first = await refused({ invoiceId: id, inMyName: true }, hugo)
    const inTheirName = async (runId: string) => ((await t.owner`select for_person from starts where run_id = ${runId}`) as Array<{ for_person: string }>)[0]!.for_person
    expect(await inTheirName(first)).toBe(hugo.id)
    const { releases, values } = (await look(first, 'book')).body
    expect([releases[0].whyNot, values.input, values.whyNot]).toEqual([null, null, 'in_their_name'])
    expect(await repeat(first, 'book', { input: { invoiceId: id, amount: '1.00' } })).toMatchObject({ status: 409, body: { error: { reason: 'in_their_name' } } })
    const again = await repeated(first, 'book')
    expect(await ends(again)).toMatchObject({ state: 'done', startedBy: { id: otto.id } })
    expect(await inTheirName(again)).toBe(hugo.id)
  })
})

describe('the release', () => {
  test('the active one, when it does the same before this step. What it does otherwise after it holds', async () => {
    const first = await refused({ invoiceId: invoice() })
    await activeRepairs(program, { says: 'input.invoiceId' })
    const { releases } = (await look(first, 'book')).body
    expect(releases).toMatchObject([{ isSame: true, whyNot: null }, { isSame: false, whyNot: null }])
    const again = await repeated(first, 'book', { release: releases[1].digest })
    const { release, caseKey } = await ends(again)
    expect(release.digest).toBe(releases[1].digest)
    expect(await outputOf(again)).toMatchObject({ refund: caseKey })
  })

  test('not when it does something else before it, or wants another input', async () => {
    const first = await refused({ invoiceId: invoice() })
    await activeRepairs(program, { sum: 'steps.read.output.amount' })
    const { releases } = (await look(first, 'book')).body
    expect(releases[1]).toMatchObject({ isSame: false, whyNot: { reason: 'steps_differ', step: 'sum' } })
    expect(await repeat(first, 'book', { release: releases[1].digest })).toMatchObject({ status: 409, body: { error: { reason: 'steps_differ' } } })
    // from the step itself it is the same before
    expect((await look(first, 'sum')).body.releases[1].whyNot).toBeNull()
    await activeRepairs(program, { needs: 'customer' })
    expect((await look(first, 'read')).body.releases[1]).toMatchObject({ whyNot: { reason: 'input_differs' } })
    expect(await repeat(first, 'read', { release: releases[1].digest })).toMatchObject({ status: 409, body: { error: { reason: 'release_changed' } } })
    await activeRepairs(program)
  })

  test('one that was retired begins no new run', async () => {
    const first = await refused({ invoiceId: invoice() })
    const [{ release_id: old }] = (await t.owner`select release_id from runs where id = ${first}`) as [{ release_id: string }]
    await activeRepairs(program)
    const retired = await program.runtime.releases.retire({ areaId: 'finance', releaseId: old, actor: { kind: 'person', id: 'test' }, reason: 'Old' })
    expect(retired.kind).not.toBe('refused')
    const { releases } = (await look(first, 'book')).body
    expect(releases).toMatchObject([{ isSame: true, whyNot: { reason: 'release_retired' } }, { isSame: false, whyNot: null }])
    expect(await repeat(first, 'book')).toMatchObject({ status: 409, body: { error: { reason: 'release_retired' } } })
    expect((await ends(await repeated(first, 'book', { release: releases[1].digest }))).state).toBe('done')
  })
})

test('the business data has changed since: a repeat from before the read sees it, and one from after it goes on with what was read', async () => {
  const id = invoice()
  const first = await refused({ invoiceId: id })
  books.statuses.set(id, 'refunded')
  const { length } = books.asked
  const late = await repeated(first, 'book')
  // the read stands before the place, so the new run goes on with what it found then
  expect([(await ends(late)).state, books.asked.length - length]).toEqual(['done', 1])
  const early = await repeated(first, 'read')
  expect((await ends(early)).state).toBe('done')
  const read = async (runId: string) => (await events(runId)).find(({ type, step }) => type === 'step.finished' && step === 'read')?.output.status
  expect([await read(first), await read(late), await read(early), books.asked.length - length]).toEqual(['paid', undefined, 'refunded', 1])
})

test('a run with 200 steps, repeated from step 150: the new one is at that step in under a second', async () => {
  const steps = Array.from({ length: 199 }, (_, at) => `  - { id: s${at + 1}, title: Step ${at + 1}, kind: data, results: { n: "${at + 1}" } }\n`).join('')
  const files = packageOf({ 'workflows/long.yaml': `id: long\ntitle: A long one\ntime_zone: Europe/Berlin\ncase: { key: "\${input.order}", keep: 30d }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { order: { type: string, maxLength: 40 } }, required: [order] }\nsteps:\n${steps}  - { id: end, title: Done, kind: end, result: taken }\ndeadline: 10d\noutput: { n: "\${steps.s199.output.n}" }\n` }, 'long')
  await program.runtime.releases.activate({ areaId: 'finance', releaseId: await installedRelease(program, { files }), actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  const { body: { runId: first } } = await call(program, otto, 'POST', at('workflows/long/runs'), { input: { order: invoice() } })
  expect((await ends(first)).state).toBe('done')
  const took: number[] = []
  for (let n = 0; n < 5; n++) {
    const begun = Date.now()
    const again = await repeated(first, 's150')
    expect((await ends(again)).state).toBe('done')
    const lines = (await call(program, otto, 'GET', at(`runs/${again}/events`))).body.events as Array<{ at: string; event: any }>
    expect(await taken(again)).toHaveLength(149)
    took.push(Date.parse(lines.find(({ event }) => event.type === 'step.started')!.at) - begun)
  }
  console.log(`From the press to step 150 of 200: ${took.join(', ')} ms`)
  expect(Math.max(...took)).toBeLessThan(1_000)
})
