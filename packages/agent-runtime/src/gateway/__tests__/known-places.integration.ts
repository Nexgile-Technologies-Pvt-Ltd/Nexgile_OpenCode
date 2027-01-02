/**
 * A letter says that a supplier has another bank account, and the next small invoice is paid to it without a word (#2215). The package says what has to stay as it
 * was (`approval.as_before`): when it goes where nothing of it went before, a person is asked, however small it is.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Action, NeededApproval } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ApprovalRequest, PlaceUse, RunScope } from '../../contracts/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { shownText } from '../../people/shown.ts'
import { putConnection } from '../../store/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const AS_BEFORE = { to: ['${input.iban}'], for: ['${input.customer}'], within: '366d' }
const DAY = 24 * 3_600_000
/** People read a sign for an account here, as the area says. */
const SIGN = expect.stringMatching(/^\[iban 1 \w+\]$/)
const [OLD, NEW, THIRD] = ['DE89 3704 0044 0532 0130 00', 'GB29 NWBK 6016 1331 9268 19', 'FR14 2004 1010 0505 0001 3M02 606']

let w: GatewayWorld
let count = 0
/** A customer that no other test has. */
let customer: string
beforeAll(async () => void (w = await gatewayWorld()), 60_000)
afterAll(() => w.drop())
beforeEach(async () => {
  customer = `K-${++count}`
  use({})
  Object.assign(w.finance, { next: [], onWrite: () => {} })
  w.broken.clear()
  await w.people.give('otto', 'operator')
  w.people.clock.forward(DAY)
  w.finance.writes.length = 0
  w.trace.length = 0
})

/** The package with this said about what has to stay as it was, for the refund and for another action of the same kind. */
function use(place: object, change: (actions: Record<string, Action>) => void = () => {}): void {
  const pkg = refundsPackage()
  const { 'book-refund': refund } = pkg.actions
  Object.assign(refund!.input.properties, { customer: { type: 'string' }, iban: { type: 'string' } })
  Object.assign(refund!, { limit: { sum_of: '${input.amount}', currency: 'EUR', max: '500000.00', per: 'day', for: 'area' } })
  Object.assign(refund!.approval, { as_before: { ...AS_BEFORE, ...place } })
  pkg.actions['book-small-refund'] = structuredClone({ ...refund!, id: 'book-small-refund', title: 'Give a voucher' })
  change(pkg.actions)
  w.package = pkg
  w.active = () => pkg
  w.restart()
}

const pay = (scope: RunScope, iban: string, change: Partial<ActionRequest> & { input?: object } = {}): ActionRequest => {
  const request = book(scope, { amount: '10.00' })
  return { ...request, ...change, input: { ...request.input, customer, iban, ...change.input } } as ActionRequest
}
const payTo = async (iban: string, change: Parameters<typeof pay>[2] = {}): Promise<string> => codeOf(await w.gateway.act(pay(await w.newRun(), iban, change)))
const all = async (...ibans: string[]): Promise<string[]> => {
  const said: string[] = []
  for (const iban of ibans) said.push(await payTo(iban))
  return said
}
async function asked(request: ActionRequest): Promise<{ approvalId: string; request: ApprovalRequest }> {
  const result = await w.gateway.act(request)
  if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
  return { approvalId: result.approvalId, request: (await w.people.approvals.get('finance', result.approvalId))!.request }
}
const answer = async (approvalId: string, says: 'yes' | 'no', person = 'ben'): Promise<void> =>
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: says, reason: says === 'no' ? 'The supplier knows nothing of it.' : null })).kind).toBe('taken')
/** It goes there, and when somebody has to say yes, somebody does. */
async function payWithYes(iban: string, change: Parameters<typeof pay>[2] = {}): Promise<void> {
  const request = pay(await w.newRun(), iban, change)
  const { approvalId } = await asked(request)
  await answer(approvalId, 'yes')
  expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
}
const mark = (forTests: boolean) => w.people.t.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, secret: null, forTests, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))

describe('it goes somewhere else than before', () => {
  test('ten euros to another account wait for a person, and to the one of before they go out', async () => {
    await payWithYes(OLD)
    expect(await all(OLD, NEW, OLD)).toEqual(['done', 'waiting', 'done'])
    expect(w.finance.writes).toHaveLength(3)
  })

  test('whoever is asked is whom the package names, and reads how many went to the other one and when', async () => {
    await payWithYes(OLD)
    w.people.clock.forward(DAY)
    await all(OLD, OLD)
    w.people.clock.forward(DAY)
    const last = await w.people.sql<Array<{ id: string }>>`select id from action_attempts order by claimed_at desc, id desc limit 1`
    const { request } = await asked(pay(await w.newRun(), NEW))
    const { to, before } = structuredClone(request.elsewhere!)
    expect(request).toMatchObject({ askedBy: 'action:book-refund', because: null, together: null, people: { role: 'role:finance-lead' }, elsewhere: { kind: 'another', before: { count: 3, lastAttempt: last[0]!.id }, to: [SIGN], for: [customer], withinMs: 366 * DAY } })
    const { since, last: at } = before!
    expect(Math.round((Date.parse(at) - Date.parse(since)) / DAY)).toBe(1)
    expect(shownText({ ...request, elsewhere: { ...request.elsewhere!, to } })).toContain(`Goes somewhere else than before for ${customer}: ${to[0]}. 3 went to another place since ${since}, the last one at ${at}. Before a yes, ask them in a way that was known before`)
  })

  test('after a yes the place is known, and both stay known', async () => {
    await payWithYes(OLD)
    await payWithYes(NEW)
    expect(await all(NEW, OLD, NEW, THIRD)).toEqual(['done', 'done', 'done', 'waiting'])
  })

  test('a no leaves the place unknown: the next one is asked about again', async () => {
    await payWithYes(OLD)
    const request = pay(await w.newRun(), NEW)
    const { approvalId } = await asked(request)
    await answer(approvalId, 'no')
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('refused approval_refused')
    expect(await all(NEW, OLD)).toEqual(['waiting', 'done'])
  })

  test('one cent does not make an account known: it waits as well', async () => {
    await payWithYes(OLD)
    expect(await payTo(NEW, { input: { amount: '0.01' } })).toBe('waiting')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('one spelling: spaces, capital letters, full width and signs that nobody sees make no other account, and no other customer', async () => {
    await payWithYes(OLD)
    for (const iban of [OLD.replaceAll(' ', ''), OLD.toLowerCase(), ` ${OLD} `, OLD.replace('DE', 'ＤＥ'), OLD.replace(' ', '\u200b')]) expect([iban, await payTo(iban)]).toEqual([iban, 'done'])
    for (const whose of [customer.toLowerCase(), ` ${customer}`, customer.replace('K', 'Ｋ')]) expect([whose, await payTo(NEW, { input: { customer: whose } })]).toEqual([whose, 'waiting'])
    const { request } = await asked(pay(await w.newRun(), NEW, { input: { customer: customer.toLowerCase() } }))
    expect(request.elsewhere!.kind).toBe('another')
    // one digit is another account
    expect(await payTo(OLD.replace('3704', '3705'))).toBe('waiting')
  })

  test('the account of one customer is not known for another one', async () => {
    await payWithYes(OLD)
    const { request } = await asked(pay(await w.newRun(), OLD, { input: { customer: `${customer}-b` } }))
    expect(request.elsewhere).toMatchObject({ kind: 'first', before: null })
  })

  test('after the time of the package nobody remembers the place', async () => {
    use({ within: '30d' })
    await payWithYes(OLD)
    w.people.clock.forward(20 * DAY)
    expect(await payTo(OLD)).toBe('done')
    w.people.clock.forward(20 * DAY)
    expect(await payTo(OLD)).toBe('done')
    w.people.clock.forward(30 * DAY + 60_000)
    const { request } = await asked(pay(await w.newRun(), OLD))
    expect(request.elsewhere!.kind).toBe('first')
  })

  test('a large one that somebody is asked about anyway says it too, and waits by itself', async () => {
    use({}, (actions) => void Object.assign(actions['book-refund']!.approval, { together: { max_amount: { amount: '1000.00', currency: 'EUR' }, reason: 'Many of them.' } }))
    await payWithYes(OLD)
    const { request: known } = await asked(pay(await w.newRun(), OLD, { input: { amount: '900.00' } }))
    expect([known.because, known.elsewhere, known.together]).toEqual(['${input.amount} >= 500', undefined, 'Many of them.'])
    const { request } = await asked(pay(await w.newRun(), NEW, { input: { amount: '900.00' } }))
    expect([request.because, request.elsewhere?.kind, request.together]).toEqual(['${input.amount} >= 500', 'another', null])
  })

  test('where a person looks at each one, they read that it is another account', async () => {
    use({}, (actions) => void Object.assign(actions['book-refund']!.approval, { when: 'always' }))
    await payWithYes(OLD)
    expect((await asked(pay(await w.newRun(), OLD))).request.elsewhere).toBeUndefined()
    expect((await asked(pay(await w.newRun(), NEW))).request.elsewhere).toMatchObject({ kind: 'another', before: { count: 1 } })
  })
})

test('whoever is asked can read where the last one went, as long as its case is there', async () => {
  await payWithYes(OLD)
  const { request } = await asked(pay(await w.newRun(), NEW))
  const attemptId = request.elsewhere!.before!.lastAttempt
  const went = await w.gateway.wentTo({ areaId: 'finance', attemptId })
  const [row] = await w.people.sql<Array<{ caseId: string }>>`select case_id as "caseId" from action_attempts where id = ${attemptId}`
  expect(went?.caseId).toBe(row!.caseId)
  expect(went?.to).toEqual([expect.stringMatching(/^\[iban 1 \w+\]$/)])
  expect(await w.gateway.wentTo({ areaId: 'finance', attemptId: 'nobody' })).toBeNull()
  await w.people.sql`update action_attempts set input = '{"inline": null}'::jsonb where id = ${attemptId}`
  expect(await w.gateway.wentTo({ areaId: 'finance', attemptId })).toBeNull()
})

describe('the first one', () => {
  test('a person is asked about it, and reads that it is the first', async () => {
    const { request } = await asked(pay(await w.newRun(), OLD))
    expect(shownText(request)).toContain(`The first one for ${customer}: ${request.elsewhere!.to[0]}. No earlier one is known here.`)
    expect(request.elsewhere).toMatchObject({ kind: 'first', before: null, to: [SIGN], for: [customer], withinMs: 366 * DAY })
  })

  test('where the package says that it is fine, nobody is asked about the first, and everybody about the second place', async () => {
    use({ first: 'fine' })
    expect(await all(OLD, OLD, NEW)).toEqual(['done', 'done', 'waiting'])
  })

  test('of two first ones at the same moment to different places one waits, and to the same place none does', async () => {
    use({ first: 'fine' }, (actions) => void Object.assign(actions['book-refund']!, { limit: { max: 'none', reason: 'A test.' } }))
    const at = async (...ibans: string[]) => {
      const runs = await Promise.all(ibans.map(() => w.newRun()))
      return (await Promise.all(ibans.map((iban, n) => w.gateway.act(pay(runs[n]!, iban))))).map(codeOf).toSorted()
    }
    expect(await at(OLD, NEW, THIRD, 'AT61 1904 3002 3457 3201')).toEqual(['done', 'waiting', 'waiting', 'waiting'])
    expect(w.finance.writes).toHaveLength(1)
    customer += '-same'
    expect(await at(OLD, OLD, OLD)).toEqual(['done', 'done', 'done'])
  })
})

describe('only what has happened makes a place known', () => {
  const first = (iban: string) => all(iban).then(([one]) => one)
  beforeEach(() => use({ first: 'fine' }))

  test('what has failed went nowhere', async () => {
    w.finance.next = ['refuses']
    expect(await first(OLD)).toBe('refused invoice_closed')
    w.finance.next = []
    expect(await all(NEW, OLD)).toEqual(['done', 'waiting'])
  })

  test('what was lost on its way back has happened, and the system says so', async () => {
    w.finance.next = ['loses_answer']
    await first(OLD)
    expect(await all(OLD, NEW)).toEqual(['done', 'waiting'])
  })

  test('what nobody knows yet makes nothing known, and another place waits because of it', async () => {
    w.finance.onWrite = () => void (w.finance.readsFail = { kind: 'not_known', code: 'timed_out', message: 'No answer.' })
    expect(await first(OLD)).toBe('unknown')
    Object.assign(w.finance, { onWrite: () => {}, readsFail: null })
    expect(await first(NEW)).toBe('waiting')
    use({})
    expect((await asked(pay(await w.newRun(), OLD))).request.elsewhere!.kind).toBe('first')
  })

  test('what was taken back does not count any more, and the undo itself asks nobody', async () => {
    const result = await w.gateway.act(pay(await w.newRun(), OLD))
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    expect(await first(NEW)).toBe('waiting')
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: result.receipt, person: 'otto' })).kind).toBe('done')
    expect(await all(NEW, OLD)).toEqual(['done', 'waiting'])
  })

  test('the same request again gets its answer, and one that did not leave is not one of before', async () => {
    const request = pay(await w.newRun(), OLD)
    w.broken.add('ledger.send')
    await w.gateway.act(request).catch(() => null)
    w.broken.clear()
    w.restart()
    expect([codeOf(await w.gateway.act(request)), codeOf(await w.gateway.act(request))]).toEqual(['done', 'done'])
    expect(w.finance.writes).toHaveLength(1)
    expect(await all(OLD, NEW)).toEqual(['done', 'waiting'])
  })

  test('a yes that was given stays one, also when the place is known or unknown by then', async () => {
    use({})
    await payWithYes(OLD)
    const request = pay(await w.newRun(), NEW)
    const { approvalId } = await asked(request)
    await payWithYes(NEW)
    // somebody else made it known meanwhile: whoever was asked about this one still has the last word
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('waiting')
    await answer(approvalId, 'yes')
    expect([codeOf(await w.gateway.act({ ...request, approvalId })), codeOf(await w.gateway.act({ ...request, approvalId }))]).toEqual(['done', 'done'])
    expect(w.finance.writes).toHaveLength(3)
  })
})

describe('what belongs together', () => {
  const voucher = { tool: { kind: 'action', id: 'book-small-refund' } } as const

  test('actions with the same name know the places of each other, and without a name each only its own', async () => {
    await payWithYes(OLD)
    expect((await asked(pay(await w.newRun(), OLD, voucher))).request.elsewhere!.kind).toBe('first')
    use({ name: 'payments' })
    customer += '-named'
    await payWithYes(OLD)
    expect([await payTo(OLD, voucher), await payTo(NEW, voucher)]).toEqual(['done', 'waiting'])
  })

  const nothing = { kind: 'unknown', before: null, withinMs: 366 * DAY }
  test.each([
    ['no account', null, 'iban', () => ({ ...nothing, to: [], for: [customer] }), 'Nobody can tell where this goes, so nobody can say that it went there before.'],
    ['an account without a sign', ' \u200b ', null, () => ({ ...nothing, to: [], for: [customer] }), 'Nobody can tell where this goes'],
    ['no customer', null, 'customer', () => ({ ...nothing, to: [SIGN], for: [] }), 'Nobody can tell for whom this is: [iban 1 '],
  ])('%s: nobody can tell, so a person is asked and reads that, and nothing is known after it', async (_, iban, missing, said, text) => {
    use({ first: 'fine' })
    const request = pay(await w.newRun(), iban ?? OLD)
    if (missing !== null) delete (request.input as Record<string, unknown>)[missing]
    const shown = await asked(request)
    expect(shownText(shown.request)).toContain(text)
    expect(shown.request.elsewhere).toMatchObject(said())
    await answer(shown.approvalId, 'yes')
    expect(codeOf(await w.gateway.act({ ...request, approvalId: shown.approvalId }))).toBe('done')
    const [row] = await w.people.sql<Array<{ count: number }>>`select count(*)::int as count from known_places p join action_attempts a on a.id = p.attempt_id where a.run_id = ${request.scope.runId}`
    expect(row!.count).toBe(0)
  })

  test('runs that only try something know only the places of their case, and never make one known', async () => {
    use({ first: 'fine' })
    const tried = await w.newRun()
    await w.people.sql`update cases set is_try = true where id = ${tried.caseId}`
    await mark(true)
    expect([codeOf(await w.gateway.act(pay(tried, OLD))), codeOf(await w.gateway.act(pay(tried, NEW)))]).toEqual(['done', 'waiting'])
    await mark(false)
    expect(await all(NEW, OLD)).toEqual(['done', 'waiting'])
  })
})

test('a package that says why it may go anywhere asks nobody, and neither does one that says nothing', async () => {
  use({}, (actions) => void ((actions['book-refund']!.approval as NeededApproval).as_before = { to: 'anywhere', reason: 'The bank asks the owner of the account.' }))
  expect(await all(OLD, NEW, THIRD)).toEqual(['done', 'done', 'done'])
  use({}, (actions) => void delete (actions['book-refund']!.approval as NeededApproval).as_before)
  expect(await all(OLD, NEW)).toEqual(['done', 'done'])
})

test('nothing in the database says which account it is, nor that two customers have the same one, and it is still known after the Runtime has a new key', async () => {
  use({ first: 'fine' })
  await all(OLD)
  const first = customer
  customer += '-b'
  await all(OLD)
  const rows = await w.people.sql<Array<{ line: string; place: string }>>`select row_to_json(p)::text as line, place from known_places p order by at desc limit 2`
  expect(new Set(rows.map(({ place }) => place)).size).toBe(2)
  for (const { line } of rows) for (const word of [OLD, OLD.replaceAll(' ', ''), first]) expect(line.toLowerCase()).not.toContain(word.toLowerCase())
  const use1 = (place: string): PlaceUse => ({ belongs: ['refunds/action:book-refund', first], place: [place], withinMs: 30 * DAY, asksFirst: true })
  const own = { runId: 'another', requestKey: 'one' }
  const withKeys = (...keys: Array<[string, Uint8Array]>) => new PostgresLedger({ store: w.people.t.store, keys: { current: 'next', keys: new Map([...keys, ['next', new Uint8Array(32).fill(9)]]) }, now: () => w.people.clock.now() })
  const next = withKeys(...w.keys.keys)
  expect(await next.goesElsewhere('finance', use1(OLD), own)).toBeNull()
  expect(await next.goesElsewhere('finance', use1(NEW), own)).toMatchObject({ kind: 'another', before: { count: 1 } })
  expect(await withKeys().goesElsewhere('finance', use1(OLD), own)).toEqual({ kind: 'first', before: null })
})
