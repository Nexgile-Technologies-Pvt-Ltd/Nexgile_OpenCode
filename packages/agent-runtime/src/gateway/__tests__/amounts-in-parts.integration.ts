/**
 * A person is asked from 500 euros on, and the money goes out in five parts of 499 (#2215). The package says what belongs together (`approval.in_parts`): what
 * went out without a yes is added up, and with one that is too much together a person is asked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Action, NeededApproval } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ApprovalRequest, PartUse, RunScope } from '../../contracts/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { putConnection } from '../../store/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const PARTS = { sum_of: '${input.amount}', currency: 'EUR', over: '500.00', within: '30d', same: ['${input.customer}'] }
const DAY = 24 * 3_600_000

let w: GatewayWorld
let count = 0
/** A customer that no other test has. */
let customer: string
beforeAll(async () => void (w = await gatewayWorld()), 60_000)
afterAll(() => w.drop())
beforeEach(async () => {
  customer = `C-${++count}`
  use({})
  Object.assign(w.finance, { next: [], onWrite: () => {} })
  w.broken.clear()
  await w.people.give('otto', 'operator')
  w.people.clock.forward(DAY)
  w.finance.writes.length = 0
  w.trace.length = 0
})

/** The package with this said about what belongs together, for the refund and for another action of the same kind. */
function use(parts: object, others: Partial<Record<string, object>> = {}, change: (actions: Record<string, Action>) => void = () => {}): void {
  const pkg = refundsPackage()
  const { 'book-refund': refund } = pkg.actions
  Object.assign(refund!.input.properties, { customer: { type: 'string' }, currency: { type: 'string' } })
  Object.assign(refund!, { limit: { sum_of: '${input.amount}', currency: 'EUR', max: '500000.00', per: 'day', for: 'area' } })
  Object.assign(refund!.approval, { in_parts: { ...PARTS, ...parts } })
  const voucher = structuredClone({ ...refund!, id: 'book-small-refund', title: 'Give a voucher' })
  Object.assign(voucher.approval, { in_parts: { ...PARTS, ...parts, ...others.voucher } })
  pkg.actions['book-small-refund'] = voucher
  change(pkg.actions)
  w.package = pkg
  w.active = () => pkg
  w.restart()
}

const pay = (scope: RunScope, amount: string, change: Partial<ActionRequest> & { input?: object } = {}): ActionRequest => {
  const request = book(scope, { amount })
  return { ...request, ...change, input: { ...request.input, customer, ...change.input } } as ActionRequest
}
const payOnce = async (amount: string, change: Parameters<typeof pay>[2] = {}): Promise<string> => codeOf(await w.gateway.act(pay(await w.newRun(), amount, change)))
const paid = async (...amounts: string[]): Promise<string[]> => {
  const said: string[] = []
  for (const amount of amounts) said.push(await payOnce(amount))
  return said
}
const mark = (forTests: boolean) => w.people.t.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, secret: null, forTests, by: 'test', at: new Date('2027-01-04T09:00:00Z') }))
/** What a person is asked, for a request that waits. */
async function asked(request: ActionRequest): Promise<{ approvalId: string; request: ApprovalRequest }> {
  const result = await w.gateway.act(request)
  if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
  return { approvalId: result.approvalId, request: (await w.people.approvals.get('finance', result.approvalId))!.request }
}
const answer = async (approvalId: string, says: 'yes' | 'no', person = 'ben'): Promise<void> =>
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: says, reason: says === 'no' ? 'This is one refund in five parts.' : null })).kind).toBe('taken')

describe('what went out without a yes is added up', () => {
  test('five of 499 for one customer: only the first one goes out, whichever case asks', async () => {
    const one = await w.newRun()
    const said: string[] = []
    for (let n = 0; n < 5; n++) said.push(codeOf(await w.gateway.act(pay(n < 3 ? one : await w.newRun(), '499.00'))))
    expect(said).toEqual(['done', 'waiting', 'waiting', 'waiting', 'waiting'])
    expect(w.finance.writes).toHaveLength(1)
  })

  test('up to the amount itself nobody is asked, and one cent more waits', async () => {
    expect(await paid('200.00', '200.00', '100.00', '0.01')).toEqual(['done', 'done', 'done', 'waiting'])
  })

  test('another customer has a sum of their own, and one customer has one however the number is written', async () => {
    expect(await paid('300.00')).toEqual(['done'])
    expect(await payOnce('300.00', { input: { customer: `${customer}-b` } })).toBe('done')
    for (const spelled of [customer.toLowerCase(), ` ${customer} `, customer.normalize('NFD').replace('C', 'Ｃ')]) expect([spelled, await payOnce('300.00', { input: { customer: spelled } })]).toEqual([spelled, 'waiting'])
  })

  test('whoever is asked is whom the package names, and reads what went out before', async () => {
    const at = w.people.clock.now().toISOString()
    await paid('200.00', '199.50')
    w.people.clock.forward(DAY)
    const { request } = await asked(pay(await w.newRun(), '120.50'))
    expect(request).toMatchObject({ askedBy: 'action:book-refund', because: null, together: null, people: { role: 'role:finance-lead' }, inParts: { before: { sum: '399.5', count: 2 }, over: '500.00', currency: 'EUR', withinMs: 30 * DAY, same: [customer] } })
    expect(Date.parse(request.inParts!.before!.since!) - Date.parse(at)).toBeLessThan(60_000)
  })

  test('what a person has said yes to is not added up, and after a yes it goes out once', async () => {
    await paid('400.00')
    const run = await w.newRun()
    const request = pay(run, '450.00')
    const { approvalId } = await asked(request)
    await answer(approvalId, 'yes')
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
    expect(w.finance.writes).toHaveLength(2)
    // 400 without a yes, and 450 with one: another 100 is fine, and one more cent is not
    expect(await paid('100.00', '0.01')).toEqual(['done', 'waiting'])
  })

  test('a large one that a person has said yes to is not added up either', async () => {
    const request = pay(await w.newRun(), '900.00')
    const { approvalId, request: shown } = await asked(request)
    expect(shown.because).toBe('${input.amount} >= 500')
    expect(shown.inParts).toBeUndefined()
    await answer(approvalId, 'yes')
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
    expect(await paid('499.00')).toEqual(['done'])
  })

  test('a no stays a no, also when the ones of before are out of the window by then', async () => {
    await paid('499.00')
    w.people.clock.forward(29.9 * DAY)
    const request = pay(await w.newRun(), '300.00')
    const { approvalId } = await asked(request)
    await answer(approvalId, 'no')
    w.people.clock.forward(DAY)
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('refused approval_refused')
    // it is open there, and nobody has said anything: it waits although it is small by now
    w.people.clock.forward(-DAY)
    const second = pay(await w.newRun(), '300.00')
    const open = await asked(second)
    w.people.clock.forward(DAY)
    expect(codeOf(await w.gateway.act({ ...second, approvalId: open.approvalId }))).toBe('waiting')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('after the time of the package it is not added up any more', async () => {
    use({ within: '2d' })
    await paid('499.00')
    w.people.clock.forward(2 * DAY - 60_000)
    expect(await paid('100.00')).toEqual(['waiting'])
    w.people.clock.forward(120_000)
    expect(await paid('100.00')).toEqual(['done'])
  })
})

describe('what counts', () => {
  test('what has failed or was refused does not count', async () => {
    w.finance.next = ['refuses', 'not_reached']
    expect(await paid('400.00')).toEqual(['refused invoice_closed'])
    await paid('400.00')
    w.finance.next = []
    expect(await paid('400.00', '100.00', '1.00')).toEqual(['done', 'done', 'waiting'])
  })

  test('what nobody knows yet counts, because it may have happened', async () => {
    w.finance.next = ['loses_answer']
    await paid('400.00')
    expect(await paid('101.00')).toEqual(['waiting'])
  })

  test('what was taken back does not count any more, and the undo itself never does', async () => {
    const result = await w.gateway.act(pay(await w.newRun(), '400.00'))
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    expect(await paid('101.00')).toEqual(['waiting'])
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: result.receipt, person: 'otto' })).kind).toBe('done')
    expect(await paid('101.00', '399.00', '0.01')).toEqual(['done', 'done', 'waiting'])
  })

  test('what the system has booked twice counts twice', async () => {
    use({}, {}, (actions) => void (actions['book-refund']!.check.times = '${output.howOften}'))
    w.finance.next = ['twice']
    const result = await w.gateway.act(pay(await w.newRun(), '240.00'))
    const [attempt] = await w.people.sql<Array<{ times: string | null }>>`select contradiction ->> 'times' as times from action_attempts order by claimed_at desc limit 1`
    expect([result.kind, attempt!.times]).toEqual([result.kind, '2'])
    expect(await paid('30.00')).toEqual(['waiting'])
  })

  test('the same request again gets its answer, and nobody is asked for what is done', async () => {
    const request = pay(await w.newRun(), '400.00')
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    w.restart()
    expect(codeOf(await w.gateway.act({ ...request, requestKey: 'work/again' }))).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('a claim of this request that did not leave is not one of before', async () => {
    const request = pay(await w.newRun(), '400.00')
    w.broken.add('ledger.send')
    await w.gateway.act(request).catch(() => null)
    w.broken.clear()
    w.restart()
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
    expect(await paid('101.00')).toEqual(['waiting'])
  })
})

describe('at the same moment', () => {
  test('of ten at once exactly as many go out as fit without a yes, and the others wait', async () => {
    // no limit that all of them count in, which would let them in one by one
    use({}, {}, (actions) => void Object.assign(actions['book-refund']!, { limit: { max: 'none', reason: 'A test.' } }))
    const runs = await Promise.all(Array.from({ length: 10 }, () => w.newRun()))
    const said = (await Promise.all(runs.map((run) => w.gateway.act(pay(run, '120.00'))))).map(codeOf)
    expect(said.toSorted()).toEqual([...Array<string>(4).fill('done'), ...Array<string>(6).fill('waiting')])
    expect(w.finance.writes).toHaveLength(4)
    const waiting = await w.people.sql<Array<{ sum: string }>>`select request -> 'inParts' -> 'before' ->> 'sum' as sum from approvals where run_id = any (array(select jsonb_array_elements_text(${JSON.stringify(runs.map(({ runId }) => runId))}::text::jsonb)))`
    expect(waiting).toHaveLength(6)
    for (const { sum } of waiting) expect(Number(sum) + 120).toBeGreaterThan(500)
  })

  test('two actions with one name, and two customers, get not in each other\'s way', async () => {
    use({ name: 'refunds' })
    const all = await Promise.all(Array.from({ length: 8 }, async (_, n) => payOnce('300.00', { tool: { kind: 'action', id: n % 2 ? 'book-refund' : 'book-small-refund' }, input: { customer: `${customer}/${n % 4 < 2 ? 'a' : 'b'}` } })))
    expect(all.filter((one) => one === 'done')).toHaveLength(2)
    expect(all.filter((one) => one === 'waiting')).toHaveLength(6)
  })
})

describe('what belongs together', () => {
  test('actions with the same name are added up with each other, and without a name each by itself', async () => {
    const voucher = { tool: { kind: 'action', id: 'book-small-refund' } } as const
    expect([await payOnce('300.00'), await payOnce('300.00', voucher)]).toEqual(['done', 'done'])
    use({ name: 'refunds' })
    customer += '-named'
    expect([await payOnce('300.00'), await payOnce('300.00', voucher)]).toEqual(['done', 'waiting'])
  })

  test('another currency has a sum of its own, and nothing is converted', async () => {
    use({ name: 'refunds' }, { voucher: { sum_of: '${input.dollars}', currency: 'USD' } }, (actions) => void Object.assign(actions['book-small-refund']!.input.properties, { dollars: { type: 'string', format: 'decimal', currency: 'USD' } }))
    const dollars = (amount: string) => payOnce('1.00', { tool: { kind: 'action', id: 'book-small-refund' }, input: { dollars: amount } })
    expect([await payOnce('300.00'), await dollars('300.00'), await dollars('200.00'), await dollars('0.01')]).toEqual(['done', 'done', 'done', 'waiting'])
  })

  test('pieces are counted as money is', async () => {
    use({ currency: undefined, over: '3', sum_of: '1' })
    expect(await paid('1.00', '1.00', '1.00', '1.00')).toEqual(['done', 'done', 'done', 'waiting'])
  })

  test.each([
    ['no customer', {}, []],
    ['a customer without a word', { customer: '  ' }, []],
    ['an amount below nothing', { amount: '-5.00' }, [expect.stringMatching(/^C-\d+$/)]],
  ])('%s: nobody can tell, so a person is asked and reads that', async (name, input: Record<string, string>, same) => {
    use({}, {}, (actions) => void Object.assign(actions['book-refund']!, { limit: { count_of: 'actions', max: 1000, per: 'day', for: 'area' } }))
    const request = pay(await w.newRun(), '1.00', { input })
    if (name === 'no customer') delete request.input.customer
    const shown = await asked(request)
    expect(shown.request.inParts).toEqual({ before: null, over: '500.00', currency: 'EUR', withinMs: 30 * DAY, same: same as string[] })
    await answer(shown.approvalId, 'yes')
    expect(codeOf(await w.gateway.act({ ...request, approvalId: shown.approvalId }))).toBe('done')
  })

  test('runs that only try something are counted for their case, and never with the real ones', async () => {
    const tried = await w.newRun()
    await w.people.sql`update cases set is_try = true where id = ${tried.caseId}`
    await mark(true)
    expect([codeOf(await w.gateway.act(pay(tried, '300.00'))), codeOf(await w.gateway.act(pay(tried, '300.00')))]).toEqual(['done', 'waiting'])
    await mark(false)
    expect(await paid('300.00')).toEqual(['done'])
  })
})

test('a package that says why several small ones are fine asks nobody, and neither does one that says nothing', async () => {
  use({}, {}, (actions) => void ((actions['book-refund']!.approval as NeededApproval).in_parts = { over: 'none', reason: 'The bank adds them up.' }))
  expect(await paid('499.00', '499.00')).toEqual(['done', 'done'])
  use({}, {}, (actions) => void delete (actions['book-refund']!.approval as NeededApproval).in_parts)
  expect(await paid('499.00', '499.00')).toEqual(['done', 'done'])
})

test('nothing in the database says whose sum it is, and it is still added up after the Runtime has a new key', async () => {
  await paid('300.00')
  const rows = await w.people.sql<Array<{ line: string }>>`select row_to_json(p)::text as line from amounts_in_parts p order by at desc limit 1`
  expect(rows[0]!.line).toContain('300')
  expect(rows[0]!.line.toLowerCase()).not.toContain(customer.toLowerCase())
  const withNext = new PostgresLedger({ store: w.people.t.store, keys: { current: 'next', keys: new Map([...w.keys.keys, ['next', new Uint8Array(32).fill(9)]]) }, now: () => w.people.clock.now() })
  const part: PartUse = { belongs: ['refunds/action:book-refund', customer], amount: '300.00', currency: 'EUR', over: '500.00', withinMs: 30 * DAY }
  expect(await withNext.addsUp('finance', part, { runId: 'another', requestKey: 'one' })).toMatchObject({ sum: '300', count: 1 })
  const unknown = new PostgresLedger({ store: w.people.t.store, keys: { current: 'next', keys: new Map([['next', new Uint8Array(32).fill(9)]]) }, now: () => w.people.clock.now() })
  expect(await unknown.addsUp('finance', part, { runId: 'another', requestKey: 'one' })).toBeNull()
})
