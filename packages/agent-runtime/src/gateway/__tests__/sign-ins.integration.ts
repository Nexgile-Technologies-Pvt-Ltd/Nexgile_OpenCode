/** Operators hear once that a system takes the sign-in of a connection no more, and only when it is theirs to repair (RTM-8, #1643). */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '../../contracts/index.ts'
import { CallFailure } from '../../connectors/failure.ts'
import { listTroubles, putConnection } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredSignIns } from '../index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
let scope: RunScope
let warnings: string[]
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  w.testAreas.clear()
  warnings = []
  await w.people.sql`delete from troubles`
  w.parts.signIns = new StoredSignIns({ store: w.people.t.store, clock: w.people.clock, log: { warn: (event, details) => void warnings.push(`${event} ${details.connection}`) } })
  w.parts.personAccess = { look: () => Promise.resolve('ready'), ask: () => Promise.resolve({ kind: 'ready' }) }
  w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00' })
  scope = await w.newRun()
})

const REFUSED = { kind: 'refused', code: 'sign_in_needed', message: 'Ledgerly does not accept the sign-in of the connection (HTTP 401).' } as const
const invoice = (forPerson: string | null = null): ActionRequest => ({ scope, requestKey: `read/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-agent', forPerson, observationIds: [] })
const troubles = async (areaId = 'finance') => (await w.people.t.store.inArea(areaId, (tx) => listTroubles(tx, { withNoted: true }))).map(({ code, about, times }) => ({ code, about, times }))
const once = [{ code: 'connection.refused', about: { connection: 'ledgerly' }, times: 1 }]

test('many reads fail for the same reason: one entry, and another one when it is still so after ten minutes', async () => {
  w.finance.readsFail = REFUSED
  for (let i = 0; i < 3; i++) expect(codeOf(await w.gateway.act(invoice()))).toBe('refused sign_in_needed')
  expect(await troubles()).toEqual(once)
  w.people.clock.forward(10 * 60_000 - 1)
  await w.gateway.act(invoice())
  expect(await troubles()).toEqual(once)
  w.people.clock.forward(1)
  await w.gateway.act(invoice())
  expect(await troubles()).toEqual([{ ...once[0]!, times: 2 }])
})

test('an account of a database that is not taken is told too, and any other failure is not', async () => {
  for (const code of ['not_there', 'not_allowed', 'too_many_calls', 'timeout']) {
    w.finance.readsFail = { ...REFUSED, code }
    await w.gateway.act(invoice())
  }
  expect(await troubles()).toEqual([])
  w.finance.readsFail = { ...REFUSED, code: 'no_login' }
  await w.gateway.act(invoice())
  expect(await troubles()).toEqual(once)
})

test('the call of an action', async () => {
  w.finance.next = ['refuses_key']
  expect(codeOf(await w.gateway.act(book(scope)))).toContain('sign_in_needed')
  expect(await troubles()).toEqual(once)
})

test('whoever tries a draft reads it there, and no operator hears of it', async () => {
  await w.people.t.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, secret: null, forTests: true, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))
  await w.people.sql`update cases set is_try = true where id = ${scope.caseId}`
  w.finance.readsFail = REFUSED
  expect(await w.gateway.act(invoice())).toMatchObject({ kind: 'refused', code: 'sign_in_needed', message: expect.stringContaining('HTTP 401') })
  expect(await troubles()).toEqual([])
})

test('the database does not take the entry: the step ends as it would, and the next one tells it', async () => {
  w.finance.readsFail = REFUSED
  await w.people.sql`alter table troubles rename to troubles_away`
  try {
    expect(codeOf(await w.gateway.act(invoice()))).toBe('refused sign_in_needed')
  } finally {
    await w.people.sql`alter table troubles_away rename to troubles`
  }
  expect([warnings, await troubles()]).toEqual([['operators_not_told ledgerly'], []])
  await w.gateway.act(invoice())
  expect(await troubles()).toEqual(once)
})

test('with the account of a person: the system may turn away them alone, but the client of the installation is for operators to repair', async () => {
  w.package.reads['get-invoice']!.connection = 'own-access'
  await openConnections(w.people.t.store, 'finance', w.package)
  w.people.clock.forward(8 * 24 * 3_600_000)
  w.restart()
  w.finance.readsFail = REFUSED
  await w.gateway.act(invoice('sam'))
  expect(await troubles()).toEqual([])
  const own = [{ code: 'connection.refused', about: { connection: 'own-access' }, times: 1 }]
  w.finance.readsFail = { ...REFUSED, kind: 'not_sent' }
  await w.gateway.act(invoice('sam'))
  expect(await troubles()).toEqual(own)

  // most often it is seen before the call, when an access is near its end
  await w.people.sql`delete from troubles`
  w.people.clock.forward(10 * 60_000)
  w.finance.readsFail = null
  for (const [problem, told] of [[new CallFailure('not_sent', 'sign_in_not_possible', 'The service does not answer.', true), []], [new CallFailure('not_sent', 'sign_in_needed', 'The service gives no access.'), own]] as const) {
    w.parts.personAccess = { look: () => Promise.reject(problem), ask: () => Promise.reject(problem) }
    w.restart()
    expect(codeOf(await w.gateway.act(invoice('sam')))).toBe('refused unavailable')
    expect(await troubles()).toEqual([...told])
  }
})
