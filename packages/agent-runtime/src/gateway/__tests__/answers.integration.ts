/** Operators hear that a system is another one than before: a field that always came stays empty, or no run gets an answer that it can use (#2215). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { ActionRequest, RunScope, ToolOutcome } from '../../contracts/index.ts'
import { listTroubles, noteTrouble } from '../../store/index.ts'
import type { AnswerAbout } from '../index.ts'
import { StoredAnswers } from '../index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
let w: GatewayWorld
let scopes: RunScope[]
let scope: RunScope
let answers: StoredAnswers
let warnings: string[]
beforeAll(async () => {
  w = await gatewayWorld()
  scopes = []
  for (let i = 0; i < 12; i++) scopes.push(await w.newRun())
})
afterAll(() => w.drop())
const counting = (): StoredAnswers => new StoredAnswers({ store: w.people.t.store, clock: w.people.clock, log: { warn: (event, { tool, trigger, what }) => void warnings.push(`${event} ${tool ?? trigger}: ${what}`) }, writeAfterMs: 2 ** 30 })
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  w.testAreas.clear()
  warnings = []
  await w.people.sql`delete from troubles`
  await w.people.sql`delete from answers_seen`
  await w.people.sql`update cases set is_try = false`
  w.parts.answers = answers = counting()
  w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00', iban: 'DE02' })
  scope = scopes[0]!
})

const invoice = (by = scope): ActionRequest => ({ scope: by, requestKey: `read/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const read = async (times = 1, everyMs = 0, by = scope): Promise<string[]> => {
  const all: string[] = []
  for (let i = 0; i < times; i++) {
    all.push(codeOf(await w.gateway.act(invoice(by))))
    w.people.clock.forward(everyMs)
  }
  return all
}
const troubles = async () => w.people.t.store.inArea('finance', (tx) => listTroubles(tx, { withNoted: true }))
const about = { connection: 'ledgerly', package: 'refunds', tool: 'read:get-invoice' }

/** Four days with an answer each hour. */
async function usual(): Promise<void> {
  await read(4 * 24, HOUR)
  await answers.write()
  expect(await troubles()).toEqual([])
}

describe('a field that always came', () => {
  test('stays empty: nothing fails, and the operators hear which one, since when, and how it was before. Then it comes again, and the entry goes', async () => {
    await usual()
    const since = w.people.clock.now().toISOString().slice(0, 16).replace('T', ' ')
    w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00', IBAN: 'DE02' })
    expect(await read(29, 5 * MINUTE)).toEqual(Array.from({ length: 29 }, () => 'done'))
    await answers.write()
    expect(await troubles()).toEqual([])
    await read(1)
    await answers.write()
    const [trouble, ...more] = await troubles()
    expect([trouble, more]).toEqual([expect.objectContaining({ code: 'connection.changed', about, times: 1 }), []])
    expect(trouble!.message).toBe(
      `In the read "get-invoice" of the package "refunds" over the connection "ledgerly" nothing stands in "iban" any more: the last 30 answers since ${since} UTC were without it. Before that, 96 of 96 had it. ` +
        'No run fails because of this, and none says it: what is missing is left out. Perhaps the system calls the field otherwise since an update, or nobody fills it any more. Look at what the system sends today, and make a new version of the package when it has to be another one.',
    )
    expect(warnings).toEqual(['system_changed read:get-invoice: a field stays empty'])
    // it is told once, also by the next program, and somebody who took note of it is not asked again
    await w.people.t.store.inArea('finance', (tx) => noteTrouble(tx, trouble!.id, { by: 'olivia', at: w.people.clock.now(), times: 1 }))
    w.parts.answers = answers = counting()
    await read(5, MINUTE)
    await answers.write()
    expect(await troubles()).toEqual([expect.objectContaining({ times: 1, notedBy: 'olivia' })])
    w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00', iban: 'DE02' })
    await read()
    await answers.write()
    expect(await troubles()).toEqual([])
  })

  test('never holds a value, or a name that only the system knows', async () => {
    await usual()
    w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '4711.99', 'Ada Lovelace': 'DE02' })
    await read(40, 5 * MINUTE)
    await answers.write()
    const kept = JSON.stringify([await troubles(), await w.people.sql`select * from answers_seen`])
    expect(kept).toContain('iban')
    for (const value of ['4711', 'Ada', 'DE02', 'inv-1']) expect({ value, isThere: kept.includes(value) }).toEqual({ value, isThere: false })
  })

  test('a new version of the package names the field as the system calls it now: the entry goes with the first answer, and the count begins anew', async () => {
    await usual()
    w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00', accountNumber: 'DE02' })
    await read(40, 5 * MINUTE)
    await answers.write()
    expect(await troubles()).toHaveLength(1)
    const changed = refundsPackage()
    const output = changed.reads['get-invoice']!.output as unknown as { properties: Record<string, unknown> }
    output.properties.accountNumber = { type: 'string' }
    delete output.properties.iban
    w.package = changed
    w.restart()
    w.people.clock.forward(2 * HOUR)
    await read()
    await answers.write()
    expect(await troubles()).toEqual([])
  })
})

describe('no run gets an answer that it can use', () => {
  const OTHER: Exclude<ToolOutcome, { kind: 'done' }> = { kind: 'refused', code: 'bad_answer', message: 'The answer of Ledgerly does not fit the output that the package names: "amount" is missing.' }

  test('after a few runs in a row, and a run that asks again and again is one', async () => {
    await usual()
    w.finance.readsFail = OTHER
    expect(new Set(await read(20))).toEqual(new Set(['refused bad_answer']))
    await read(3, 0, scopes[1])
    await answers.write()
    expect(await troubles()).toEqual([])
    await read(1, 0, scopes[2])
    await read(1, 0, scopes[3])
    await answers.write()
    expect(await troubles()).toEqual([])
    await read(1, 0, scopes[4])
    await answers.write()
    const since = w.people.clock.now().toISOString().slice(0, 16).replace('T', ' ')
    expect(await troubles()).toEqual([expect.objectContaining({ code: 'connection.changed', about, times: 1 })])
    expect((await troubles())[0]!.message).toBe(
      `Since ${since} UTC no run gets an answer from the read "get-invoice" of the package "refunds" over the connection "ledgerly" that it can use, 5 in a row. Before that, 96 of 96 did. ` +
        'The system answers, and its answer is another one than the package expects. It says: The answer of Ledgerly does not fit the output that the package names: "amount" is missing. ' +
        'Perhaps the system was changed. Compare what it does today with the file of the package, and make a new version of the package, or have the system put right.',
    )
    // told once, however many follow
    for (const one of scopes.slice(5)) await read(1, 0, one)
    await answers.write()
    expect(await troubles()).toEqual([expect.objectContaining({ times: 1 })])
    w.finance.readsFail = null
    await read()
    await answers.write()
    expect(await troubles()).toEqual([])
  })

  test('the system has another shape than the package says, and nobody saw it before the gateway', async () => {
    await usual()
    w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: 20 })
    for (const one of scopes.slice(0, 6)) expect(await read(1, 0, one)).toEqual(['failed wrong_shape'])
    await answers.write()
    expect((await troubles())[0]?.message).toContain('has another shape than the read "get-invoice" says: wrong_type at amount')
  })

  test('the system refuses the call itself: its words can be about a case, so the entry names the run', async () => {
    await usual()
    w.finance.readsFail = { kind: 'refused', code: 'server_refused', message: 'Ledgerly refused the call (HTTP 400). It says: "branch is missing for Ada Lovelace"' }
    for (const one of scopes.slice(0, 4)) await read(1, 0, one)
    await answers.write()
    expect(await troubles()).toEqual([])
    await read(1, 0, scopes[4])
    await answers.write()
    const { message } = (await troubles())[0]!
    expect(message).toContain(`The system refuses the call itself. What is wrong with it stands in the run ${scopes[4]!.runId}.`)
    expect(message).not.toContain('Ada')
  })

  test('a system that is away, busy, or does not take the sign-in was not changed', async () => {
    await usual()
    for (const code of ['system_away', 'timeout', 'too_many_calls', 'sign_in_needed', 'not_allowed', 'server_error']) {
      w.finance.readsFail = { kind: 'refused', code, message: 'No.' }
      for (const one of scopes) await read(1, 0, one)
    }
    await answers.write()
    expect(await troubles()).toEqual([])
  })

  test('something that is often not found is no news', async () => {
    for (let i = 0; i < 60; i++) {
      w.finance.readsFail = i % 2 === 0 ? { kind: 'refused', code: 'not_found', message: 'Ledgerly does not have this (HTTP 404).' } : null
      await read(1, HOUR, scopes[i % scopes.length])
    }
    w.finance.readsFail = { kind: 'refused', code: 'not_found', message: 'Ledgerly does not have this (HTTP 404).' }
    for (const one of scopes) await read(1, 0, one)
    await answers.write()
    expect(await troubles()).toEqual([])
  })
})

test('an action is counted too, and the try of a draft is not', async () => {
  expect(codeOf(await w.gateway.act(book(scope)))).toBe('done')
  await answers.write()
  const tools = async () => ((await w.people.sql`select kind, tool, works->>'came' as came from answers_seen order by 1, 2`) as Array<{ kind: string; tool: string; came: string }>).map(({ kind, tool, came }) => `${kind} ${tool} ${came}`)
  expect(await tools()).toContain('action book-refund 1')
  await w.people.sql`delete from answers_seen`
  await w.people.sql`update cases set is_try = true`
  w.testAreas.add('finance')
  await read()
  await answers.write()
  expect(await tools()).toEqual([])
})

test('the database is away: nothing but a few counts is lost, and no run notices', async () => {
  await read()
  await w.people.sql`alter table answers_seen rename to answers_away`
  try {
    await answers.write()
  } finally {
    await w.people.sql`alter table answers_away rename to answers_seen`
  }
  expect(warnings).toEqual(['answers_not_counted read:get-invoice: undefined'])
  await read()
  await answers.write()
  expect(((await w.people.sql`select works->>'came' as came from answers_seen`) as unknown[])[0]).toEqual({ came: '1' })
})

test('two programs count beside each other, and nothing gets lost', async () => {
  const both = [counting(), counting()]
  const of: AnswerAbout = { areaId: 'finance', connection: 'ledgerly', package: 'refunds', kind: 'read', tool: 'get-invoice' }
  const schema = refundsPackage().reads['get-invoice']!.output!
  for (let round = 0; round < 10; round++) {
    for (const one of both) for (let i = 0; i < 5; i++) one.fits(of, schema, { invoiceId: 'inv-1', amount: '1.00' })
    await Promise.all(both.map((one) => one.write()))
  }
  expect(((await w.people.sql`select works->>'came' as came, fields->'iban'->>'missed' as missed from answers_seen`) as unknown[])[0]).toEqual({ came: '100', missed: '100' })
})

test('the events of a start: their sender calls a field otherwise', async () => {
  const of: AnswerAbout = { areaId: 'finance', connection: '', package: 'refunds', kind: 'start', tool: 'new-order' }
  const schema: DataSchema = { type: 'object', properties: { id: { type: 'string' }, priority: { type: 'string' } }, required: ['id'] }
  for (let i = 0; i < 100; i++) {
    answers.fits(of, schema, { id: 'a', priority: 'high' })
    w.people.clock.forward(HOUR)
  }
  for (let i = 0; i < 40; i++) {
    answers.fits(of, schema, { id: 'a' })
    w.people.clock.forward(HOUR)
  }
  await answers.write()
  expect(await troubles()).toEqual([expect.objectContaining({ code: 'start.changed', about: { trigger: 'new-order' }, message: expect.stringMatching(/^In the events of the start "new-order" nothing stands in "priority" any more: the last 40 events since .* were without it\. Before that, 100 of 100 had it\. .* the sender sends today/) })])
})
