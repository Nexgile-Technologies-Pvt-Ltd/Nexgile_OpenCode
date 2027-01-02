/**
 * A second letter comes about the same case (#2215, docs/agents/came-again.md), with the whole program and its real engine: it starts nothing, and whoever has to say yes, whoever looks
 * after the run and whoever follows it over HTTP hears of it. What each kind of start does is in `packages/agent-runtime/src/triggers/__tests__/came-again.integration.ts`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { activeSecondLetters, type SecondFlow } from './came-again-flows.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let t: TestInstallation
let program: Program
let outside: OutsideOfBookings
const who = {} as Record<'olga' | 'lea' | 'leo' | 'aud' | 'cleo' | 'key', TestCaller>
beforeAll(async () => {
  outside = startOutsideOfBookings()
  t = await createInstallation((text) => forBookings(outside.origin)(withFeatures('runs')(text)))
  program = await t.start()
  who.olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  who.lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  who.leo = await addPerson(program, 'Leo', { finance: ['finance-lead'] })
  who.aud = await addPerson(program, 'Aud', { finance: ['approver'] })
  who.cleo = await addPerson(program, 'Cleo', { finance: ['clerk'] })
  who.key = await addKey(program, 'finance', 'operator')
  await activeSecondLetters(program, who.olga.id)
})
afterAll(async () => {
  await t?.drop()
  await outside?.stop()
})

const ask = (by: TestCaller, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => call(program, by, method, `/api/v1/areas/finance/${path}`, body) as never
const get = async (path: string, by = who.olga) => {
  const answer = await ask(by, 'GET', path)
  if (answer.status !== 200) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
let count = 0
const invoice = (): string => `INV-${++count}`
const start = (flow: SecondFlow, input: object, by = who.olga) => ask(by, 'POST', `workflows/${flow}/runs`, { input })
const state = async (run: string) => (await get(`runs/${run}`)).state
/** What waits for this person in the run. */
async function waiting(run: string, by = who.lea): Promise<any> {
  let found: any
  await until('somebody is asked', async () => (found = (await get('inbox?limit=100', by)).entries.find((one: any) => one.run === run)) !== undefined, 5_000).catch(async (e) => { console.log(JSON.stringify(await get(`runs/${run}`)).slice(0, 900)); throw e })
  return found
}
const approvalOf = async (run: string, by = who.lea) => get(`approvals/${(await waiting(run, by)).id}`, by)
const decide = (id: string, body: object, by = who.lea) => ask(by, 'POST', `approvals/${id}/decide`, body)

test('a second letter with another amount: it starts nothing, whoever decides reads it first, and a yes without it is refused', async () => {
  const invoiceId = invoice()
  const first = await start('tells', { invoiceId, amount: '900.00', note: 'It came broken.' })
  expect([first.status, first.body.isNew, first.body.cameAs]).toEqual([201, true, undefined])
  const run = first.body.runId
  expect([(await waiting(run)).hasCameAgain, (await approvalOf(run)).cameAgain, (await get(`runs/${run}`)).cameAgain, (await get(`runs/${run}/came-again`)).cameAgain]).toEqual([false, null, null, null])

  // the same once more, and with another time of sending, is nothing new
  for (const more of [{}, { sentAt: '2027-01-02' }, { amount: '900' }]) expect((await start('tells', { invoiceId, amount: '900.00', note: 'It came  broken.', ...more }, who.key)).body).toEqual({ runId: run, isNew: false })
  const second = await start('tells', { invoiceId, amount: '80.00', note: 'Only the lid was broken.', sentAt: '2027-01-02' }, who.key)
  expect([second.status, second.body]).toEqual([200, { runId: run, isNew: false, cameAs: 1 }])

  const entry = await waiting(run)
  expect(entry.hasCameAgain).toBe(true)
  const { cameAgain, state: stand } = await approvalOf(run)
  const differs = [{ path: ['amount'], before: '900.00', now: '80.00' }, { path: ['note'], before: 'It came broken.', now: 'Only the lid was broken.' }, { path: ['sentAt'], now: '2027-01-02' }]
  expect([stand, cameAgain]).toEqual(['open', {
    came: 1, read: 0, run, last: { number: 1, at: expect.any(String), start: 'bookings.tells.by-program', by: { kind: 'api', id: expect.any(String), name: expect.any(String) }, waits: false, differs, hasMore: false, onlyThanks: false, sameLetter: false },
    fields: { titles: { invoiceId: 'Invoice', amount: 'Amount', note: 'What they wrote', sentAt: 'Sent at' }, forms: { amount: { format: 'decimal', currency: 'EUR', currencyField: null } } },
  }])

  // whoever had the page open before, or sends a yes by a program that does not know of it
  for (const more of [{}, { cameAgain: 0 }]) {
    const refused = await decide(entry.id, { answer: 'yes', ...more })
    expect([refused.status, refused.body.outcome, refused.body.problem.code, refused.body.approval.state, refused.body.approval.cameAgain.came]).toEqual([200, 'refused', 'came_again', 'open', 1])
  }
  expect([(await get(`runs/${run}`)).cameAgain, outside.booked.get(invoiceId)]).toEqual([{ came: 1, read: 0, toRead: 1, run }, undefined])
  const found = async (has: string) => (await get(`runs?with=facts&has=${has}`)).runs.map(({ id }: { id: string }) => id)
  expect([(await found('came_again')).includes(run), (await found('-came_again')).includes(run)]).toEqual([true, false])

  expect((await decide(entry.id, { answer: 'yes', cameAgain: 1 })).body).toMatchObject({ outcome: 'taken', problem: null })
  await until('it is paid', async () => (await state(run)) === 'done')
  expect(outside.booked.get(invoiceId)).toBe('900.00')
  // the yes was the look, and the record says who it was
  expect((await get(`runs/${run}`)).cameAgain).toEqual({ came: 1, read: 1, toRead: 1, run })
  expect((await get(`runs/${run}/came-again`)).cameAgain.looked).toEqual({ at: expect.any(String), person: { id: who.lea.id, name: 'Lea' }, upTo: 1 })
  expect((await found('came_again')).includes(run)).toBe(false)
  const { events } = await get(`runs/${run}/events?limit=200`)
  const order = events.map(({ event }: any) => event.type).filter((type: string) => type.startsWith('case.') || type === 'approval.said')
  expect(order).toEqual(['case.came_again', 'case.looked_at', 'approval.said'])
})

test('a letter that says nothing but thanks: it stands with the run, and a yes that has not seen it counts', async () => {
  const invoiceId = invoice()
  const { body: { runId: run } } = await start('tells', { invoiceId, amount: '900.00', note: 'It came broken.' }, who.key)
  const entry = await waiting(run)
  expect((await start('tells', { invoiceId, amount: '900.00', note: 'Thank you for the quick help!' }, who.key)).body).toEqual({ runId: run, isNew: false, cameAs: 1 })
  expect([(await waiting(run)).hasCameAgain, (await approvalOf(run)).cameAgain, (await get(`runs/${run}`)).cameAgain]).toEqual([false, null, { came: 1, read: 0, toRead: 0, run }])
  expect((await get(`runs/${run}/came-again`)).cameAgain).toMatchObject({ came: 1, read: 0, toRead: 0, looked: null, things: [{ number: 1, onlyThanks: true, waits: false, differs: [{ path: ['note'], before: 'It came broken.', now: 'Thank you for the quick help!' }] }] })
  const unread = async () => (await get('runs?with=facts&has=came_again')).runs.some(({ id }: { id: string }) => id === run)
  expect([await unread(), (await ask(who.olga, 'POST', `runs/${run}/came-again/read`, { upTo: 1 })).body.outcome]).toEqual([false, 'known'])

  // something that asks for more comes before the next thank-you: that one has to be read, and not what came after it
  await start('tells', { invoiceId, amount: '80.00', note: 'Only the lid was broken.' }, who.key)
  await start('tells', { invoiceId, amount: '80.00', note: 'Thanks!' }, who.key)
  const { cameAgain } = await approvalOf(run)
  // it names the amount of the letter before it, and no word of its own about one
  expect((await get(`runs/${run}/came-again`)).cameAgain.things.map(({ differs }: any) => differs.map(({ path: [name] }: any) => name))).toEqual([['note'], ['amount', 'note'], ['note']])
  expect([await unread(), (await get(`runs/${run}`)).cameAgain, cameAgain.came, cameAgain.last.number, cameAgain.last.onlyThanks]).toEqual([true, { came: 3, read: 0, toRead: 2, run }, 2, 2, false])
  expect((await decide(entry.id, { answer: 'yes' })).body.problem.code).toBe('came_again')
  // and one more thank-you, while they have the page open, holds nothing up
  await start('tells', { invoiceId, amount: '80.00', note: 'Thanks a lot!' }, who.key)
  expect((await decide(entry.id, { answer: 'yes', cameAgain: 2 })).body).toMatchObject({ outcome: 'taken', problem: null })
  await until('it is paid', async () => (await state(run)) === 'done')
  expect([outside.booked.get(invoiceId), await unread(), (await get(`runs/${run}`)).cameAgain]).toEqual(['900.00', false, { came: 4, read: 2, toRead: 2, run }])
})

test('a no needs no look, and says nothing about one', async () => {
  const invoiceId = invoice()
  const { body: { runId: run } } = await start('tells', { invoiceId, amount: '900.00' })
  const { id } = await waiting(run)
  await start('tells', { invoiceId, amount: '901.00' })
  expect((await decide(id, { answer: 'no', reason: 'It is paid already.' })).body.outcome).toBe('taken')
  expect((await get(`runs/${run}`)).cameAgain).toEqual({ came: 1, read: 0, toRead: 1, run })
})

test('who reads what: the values only who sees them, and that somebody has read it only an operator says', async () => {
  const invoiceId = invoice()
  const { body: { runId: run } } = await start('tells', { invoiceId, amount: '900.00' }, who.cleo)
  expect((await start('tells', { invoiceId, amount: '910.00' }, who.cleo)).body).toEqual({ runId: run, isNew: false, cameAs: 1 })
  expect((await start('tells', { invoiceId, amount: '920.00' })).body.cameAs).toBe(2)
  // somebody else with the same role sees only their own runs, hears whose it is, and puts nothing into it
  const dora = await addPerson(program, 'Dora', { finance: ['clerk'] })
  const other = await start('tells', { invoiceId, amount: '930.00' }, dora)
  expect([other.status, other.body.error?.reason]).toEqual([409, 'case_taken'])
  const seen = async (by: TestCaller) => (await get(`runs/${run}/came-again`, by)).cameAgain.things.map(({ number, differs, by: { name } }: any) => [number, differs && differs.map(({ now }: any) => now), name])
  expect(await seen(who.olga)).toEqual([[2, ['920.00'], 'Olga'], [1, ['910.00'], 'Cleo']])
  // whoever has the run in their name reads what they have sent themselves
  expect(await seen(who.cleo)).toEqual([[2, null, 'Olga'], [1, ['910.00'], 'Cleo']])
  expect(await seen(who.aud)).toEqual([[2, null, 'Olga'], [1, null, 'Cleo']])
  expect((await ask(dora, 'GET', `runs/${run}/came-again`)).status).toBe(404)
  for (const by of [who.cleo, who.aud, who.key]) expect((await ask(by, 'POST', `runs/${run}/came-again/read`, { upTo: 2 })).status).toBe(403)
  const read = async (upTo: number) => (await ask(who.olga, 'POST', `runs/${run}/came-again/read`, { upTo })).body
  expect(await read(1)).toMatchObject({ outcome: 'more', cameAgain: { came: 2, read: 0, looked: null } })
  expect(await read(2)).toMatchObject({ outcome: 'read', cameAgain: { came: 2, read: 2, looked: { upTo: 2, person: { name: 'Olga' } } } })
  expect(await read(2)).toMatchObject({ outcome: 'known' })
  // who has to say yes reads it all the same: an operator has read it, and not they
  const { id, cameAgain } = await approvalOf(run)
  expect([cameAgain.came, cameAgain.read]).toEqual([2, 2])
  expect((await decide(id, { answer: 'yes' })).body.problem.code).toBe('came_again')
  const none = (await start('tells', { invoiceId: invoice(), amount: '900.00' })).body.runId
  expect((await ask(who.olga, 'POST', `runs/${none}/came-again/read`, { upTo: 1 })).status).toBe(404)
})

test('a workflow that waits: the run stands still until an operator has read it, and a yes is a look too', async () => {
  for (const how of ['an operator', 'a yes'] as const) {
    const invoiceId = invoice()
    const { body: { runId: run } } = await start('waits', { invoiceId, amount: '900.00' })
    const { id } = await waiting(run)
    expect((await start('waits', { invoiceId, amount: '80.00' })).body.cameAs).toBe(1)
    const stops = async () => (await get('stops')).stops.filter((one: any) => one.covers === 'run' && one.id !== undefined && JSON.stringify(one).includes(run)).length
    expect([(await approvalOf(run)).cameAgain.last.waits, await stops()]).toEqual([true, 1])
    if (how === 'an operator') {
      expect((await ask(who.olga, 'POST', `runs/${run}/came-again/read`, { upTo: 1 })).body.outcome).toBe('read')
      expect(await stops()).toBe(0)
    }
    expect((await decide(id, { answer: 'yes', cameAgain: 1 })).body.outcome).toBe('taken')
    expect(await stops()).toBe(0)
    await until('it is paid', async () => (await state(run)) === 'done')
  }
})

test('a workflow that begins anew after its end: another run of the same case, and before the end the letter stands with the run', async () => {
  const invoiceId = invoice()
  const { body: { runId: one } } = await start('anew', { invoiceId, amount: '12.00' })
  await until('it is paid', async () => (await state(one)) === 'done')
  expect((await start('anew', { invoiceId, amount: '12.00' })).body).toEqual({ runId: one, isNew: false })
  const second = await start('anew', { invoiceId, amount: '13.00' })
  expect([second.status, second.body.isNew, second.body.runId === one]).toEqual([201, true, false])
  const cases = await Promise.all([one, second.body.runId].map(async (run) => (await get(`runs/${run}`)).caseKey))
  expect(cases).toEqual([invoiceId, invoiceId])
  // the case has another run now: what comes for that stands with both for whoever sees all of them, and nowhere for an employee who began only the first
  const mine = invoice()
  const { body: { runId: hers } } = await start('anew', { invoiceId: mine, amount: '900.00' }, who.cleo)
  await decide((await waiting(hers)).id, { answer: 'no', reason: 'Not this one.' })
  await until('it is over', async () => (await state(hers)) === 'failed')
  const { body: { runId: theirs } } = await start('anew', { invoiceId: mine, amount: '902.00' })
  await waiting(theirs)
  expect((await start('anew', { invoiceId: mine, amount: '901.00' })).body.cameAs).toBe(1)
  const both = async (by: TestCaller) => [(await get(`runs/${hers}`, by)).cameAgain?.run, (await get(`runs/${hers}/came-again`, by)).cameAgain?.run]
  expect([await both(who.olga), await both(who.cleo)]).toEqual([[theirs, theirs], [undefined, undefined]])
  // one that only tells keeps it with the run that is over
  const other = invoice()
  const { body: { runId: over } } = await start('tells', { invoiceId: other, amount: '12.00' })
  await until('it is paid', async () => (await state(over)) === 'done')
  expect((await start('tells', { invoiceId: other, amount: '13.00' })).body).toEqual({ runId: over, isNew: false, cameAs: 1 })
  expect((await get(`runs/${over}`)).cameAgain).toEqual({ came: 1, read: 0, toRead: 1, run: over })
})

test('whoever is asked a question reads it there too, and answers as before', async () => {
  const invoiceId = invoice()
  const { body: { runId: run } } = await start('asks', { invoiceId, amount: '900.00' })
  const { id } = await waiting(run)
  await start('asks', { invoiceId, amount: '80.00' })
  expect((await waiting(run)).hasCameAgain).toBe(true)
  const view = await get(`questions/${id}`, who.lea)
  expect([view.cameAgain.came, view.cameAgain.last.differs]).toEqual([1, [{ path: ['amount'], before: '900.00', now: '80.00' }]])
  expect((await ask(who.lea, 'POST', `questions/${id}/answer`, { answer: { words: 'Yes' } })).body).toMatchObject({ outcome: 'taken', question: { cameAgain: null } })
})
