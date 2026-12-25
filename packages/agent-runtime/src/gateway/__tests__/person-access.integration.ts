/** Systems that are used with the account of the person behind a request (GTW-7): when they are asked for it, and when nothing leaves. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '../../contracts/index.ts'
import type { PeopleAccess } from '../index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

/** The accounts of people in the made-up system. */
class MadeUpAccess implements PeopleAccess {
  /** Who has connected which connection: `own-access sam`. */
  readonly ready = new Set<string>()
  readonly takenBack = new Set<string>()
  readonly questions: Array<Parameters<PeopleAccess['ask']>[0]> = []
  says: 'no' | null = null
  isDown = false
  onAsk = (): void => {}
  async look(_: string, connection: string, personId: string) {
    if (this.isDown) throw new Error('the sign-in service does not answer')
    const key = `${connection} ${personId}`
    return this.takenBack.has(key) ? ('taken_back' as const) : this.ready.has(key) ? ('ready' as const) : ('missing' as const)
  }
  async ask(request: Parameters<PeopleAccess['ask']>[0]) {
    this.questions.push(request)
    this.onAsk()
    if (this.says === 'no') return { kind: 'no' as const, message: 'The person did not want to connect their account of "own-access".' }
    return this.ready.has(`${request.connection} ${request.personId}`) ? { kind: 'ready' as const } : { kind: 'needs_access' as const, questionId: `q-${request.requestKey}` }
  }
}

let w: GatewayWorld
let scope: RunScope
let people: MadeUpAccess
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  w.package.reads['get-invoice']!.connection = 'own-access'
  people = new MadeUpAccess()
  w.parts.personAccess = people
  await openConnections(w.people.t.store, 'finance', w.package)
  w.people.clock.forward(8 * 24 * 3_600_000)
  w.restart()
  w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00' })
  scope = await w.newRun()
  for (const list of [w.trace, w.finance.writes, w.finance.reads]) list.length = 0
})

const personal = (change: Parameters<typeof book>[1] = {}): ActionRequest => book(scope, { amount: '10.00', tool: { kind: 'action', id: 'personal-refund' }, forPerson: 'sam', ...change })
const invoice = (change: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `read/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-agent', forPerson: 'sam', observationIds: [], ...change })
const nothingLeft = () => expect([w.finance.writes, w.finance.reads]).toEqual([[], []])
const typesOf = async () => (await w.events(scope.runId)).map(({ type }) => type)

test('a person who has not connected their account is asked, and the same request goes on when they have', async () => {
  for (const request of [personal(), invoice()]) {
    const { requestKey } = request
    const asked = await w.gateway.act(request)
    expect(asked).toEqual({ kind: 'needs_access', questionId: `q-${requestKey}` })
    expect(people.questions.at(-1)).toEqual({ scope, requestKey, connection: 'own-access', personId: 'sam' })
    // nothing was claimed, so nothing counts against a limit while the run waits
    expect(await w.attempts(scope)).toEqual([])
    nothingLeft()
    expect(await w.gateway.act(request)).toEqual(asked)
  }
  people.ready.add('own-access sam')
  const [action, read] = [personal(), invoice()]
  expect([codeOf(await w.gateway.act(action)), codeOf(await w.gateway.act(read))]).toEqual(['done', 'done'])
  expect(w.finance.writes).toMatchObject([{ connection: 'own-access', forPerson: 'sam' }])
  // the look at what became of the action has the account that the package names for it
  expect(w.finance.reads.map(({ connection, forPerson }) => [connection, forPerson])).toEqual([['ledgerly', null], ['own-access', 'sam']])
  // asked once in the record, however often the run came with it
  expect(await typesOf()).toEqual(['action.asked', 'action.asked', 'action.asked', 'action.done', 'action.asked', 'action.done'])
})

test('the account of one person is never used for another one, and a system with an account of its own asks nobody', async () => {
  people.ready.add('own-access ben')
  expect(codeOf(await w.gateway.act(personal()))).toBe('needs_access')
  expect(codeOf(await w.gateway.act(personal({ forPerson: null })))).toBe('refused not_valid')
  nothingLeft()
  expect(codeOf(await w.gateway.act(book(scope, { forPerson: 'sam' })))).toBe('done')
  expect(w.finance.writes).toMatchObject([{ connection: 'ledgerly', forPerson: null }])
  expect(people.questions).toHaveLength(1)
})

test('what a person has taken back stays so: the next call is refused, and they are not asked for it', async () => {
  people.takenBack.add('own-access sam')
  for (const request of [personal(), invoice()]) expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'no_access', message: 'The person has taken back the access to "own-access".' })
  expect(people.questions).toEqual([])
  nothingLeft()
})

test('no is no: the step is refused with the reason', async () => {
  people.says = 'no'
  expect(await w.gateway.act(personal())).toMatchObject({ kind: 'refused', code: 'no_access', message: 'The person did not want to connect their account of "own-access".' })
  expect(await typesOf()).toEqual(['action.asked', 'action.refused'])
  nothingLeft()
})

test('an access that cannot be looked at is no yes', async () => {
  people.isDown = true
  for (const request of [personal(), invoice()]) expect(codeOf(await w.gateway.act(request))).toBe('refused unavailable')
  people.isDown = false
  delete w.parts.personAccess
  w.finance.next = ['not_reached']
  w.restart()
  // a program without this part: the connector has nothing to sign in with, and nothing leaves
  expect(codeOf(await w.gateway.act(personal()))).toBe('failed no_connection')
})

test('connected in the moment of the question: the call goes out at once', async () => {
  people.onAsk = () => void people.ready.add('own-access sam')
  expect(codeOf(await w.gateway.act(personal()))).toBe('done')
  expect(people.questions).toHaveLength(1)
})

test('the person is asked before anybody is asked for an approval, and what was approved waits when the access ends', async () => {
  w.package.actions['personal-refund']!.approval = { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } as never
  w.restart()
  const request = personal()
  expect(codeOf(await w.gateway.act(request))).toBe('needs_access')
  expect(w.trace.filter((part) => part.startsWith('approvals.request'))).toEqual([])
  people.ready.add('own-access sam')
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
  // it ends while the run waits for Ben
  people.ready.clear()
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
  const approved = { ...request, approvalId: waiting.approvalId }
  expect(codeOf(await w.gateway.act(approved))).toBe('needs_access')
  nothingLeft()
  people.ready.add('own-access sam')
  expect(codeOf(await w.gateway.act(approved))).toBe('done')
  expect(w.finance.writes).toHaveLength(1)
})

/** The service ends the access, and nobody has noticed it before the call. */
const endUnseen = () => {
  w.finance.readsFail = { kind: 'not_sent', code: 'no_person_access', message: 'The access of this person is over.' }
  people.onAsk = () => people.ready.clear()
}

test('it ends between the look and the call of a read: the person is asked', async () => {
  people.ready.add('own-access sam')
  endUnseen()
  expect(codeOf(await w.gateway.act(invoice()))).toBe('needs_access')
})

test('data that was read with the account of a person is read again with it, and they are asked when it has ended since', async () => {
  people.ready.add('own-access sam')
  const seen = await w.gateway.act(invoice())
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  endUnseen()
  const request = book(scope, { forPerson: 'sam', observationIds: [seen.receipt] })
  expect(codeOf(await w.gateway.act(request))).toBe('needs_access')
  expect(w.finance.writes).toEqual([])
  w.finance.readsFail = null
  people.ready.add('own-access sam')
  expect(codeOf(await w.gateway.act(request))).toBe('done')
  expect(w.finance.writes).toHaveLength(1)
})

test('a person who was turned off while the run waited for them: nothing leaves in their name', async () => {
  const request = personal()
  expect(codeOf(await w.gateway.act(request))).toBe('needs_access')
  people.ready.add('own-access sam')
  await w.people.sql`update people set deactivated_at = now() where id = 'sam'`
  expect(codeOf(await w.gateway.act(request))).toBe('refused not_valid')
  await w.people.sql`update people set deactivated_at = null where id = 'sam'`
  nothingLeft()
})

test('an operator who takes an action back needs an own account, and no run waits for it', async () => {
  w.package.actions['cancel-refund']!.connection = 'own-access'
  w.restart()
  people.ready.add('own-access sam')
  const booked = await w.gateway.act(personal())
  if (booked.kind !== 'done') throw new Error(JSON.stringify(booked))
  const undo = () => w.gateway.undo({ areaId: 'finance', attemptId: booked.receipt, person: 'otto' })
  expect(await undo()).toMatchObject({ kind: 'refused', code: 'no_access', message: 'Taking this back needs your own account of "own-access". Connect it first.' })
  expect(people.questions).toEqual([])
  people.ready.add('own-access otto')
  expect((await undo()).kind).toBe('done')
  expect(w.finance.writes.at(-1)).toMatchObject({ connection: 'own-access', forPerson: 'otto' })
})
