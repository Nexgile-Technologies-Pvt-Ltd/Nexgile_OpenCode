/**
 * The same invoice comes twice, once by email and once on paper (END-5). On the one stands `RE-2027-0815`, and an agent reads `RE 2027 0815` from the other. Nobody says
 * that it is done, and it does not go out by itself either: a person says whether it is the same. The real gateway, ledger and approvals with PostgreSQL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, ActionResult, Approval, RunScope } from '../../contracts/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { shownText } from '../../people/shown.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] }), package: refundsPackage(), content: DEFAULT_CONTENT_POLICY })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  // the limit for a day is not what is tried here
  w.package.actions['book-refund']!.limit = { max: 'none', reason: 'A test.' } as never
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  w.finance.writes.length = 0
})

let count = 100
/** A number that no other test has, in each way in which somebody can write it. */
const number = (): { email: string; paper: string; scan: string } => {
  const own = String(++count).replaceAll('0', '9')
  return { email: `RE-2027-0${own}`, paper: `re 2027/0${own}`, scan: `RE-2O27-O${own}` }
}
const act = (request: ActionRequest): Promise<ActionResult> => {
  w.people.clock.forward(1_000)
  return w.gateway.act(request)
}
const receiptOf = (result: ActionResult): string => {
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result.receipt
}
const approvalOf = async (result: ActionResult): Promise<Approval> => {
  if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
  return (await w.people.approvals.get('finance', result.approvalId))!
}
const decide = async (approvalId: string, answer: 'yes' | 'no' = 'yes', person = 'ada'): Promise<void> => {
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'This is the paper of the same invoice.' : null })).kind).toBe('taken')
}

describe('a number that reads like one that was done', () => {
  test('a person is asked, reads what was done before, and after their yes it goes out', async () => {
    const { email, paper } = number()
    const first = receiptOf(await act(book(scope, { invoiceId: email, amount: '120.50' })))
    const request = book(await w.newRun(), { invoiceId: paper, amount: '120.50' })
    const waiting = await act(request)
    const { approvalId, request: asked } = await approvalOf(waiting)
    const { claimedAt } = (await w.ledger.get('finance', first))!
    expect(asked).toMatchObject({ askedBy: 'reads-alike-check', readsAlike: { attemptId: first, runId: scope.runId, at: claimedAt, key: email, amount: { value: '120.50', currency: 'EUR' }, isDone: true }, together: null, because: null, people: { role: 'role:finance-lead', standInRole: 'role:finance-head' } })
    expect(shownText(asked)).toContain(`The same was done for a number that reads like this one: ${email}, 120.50 EUR, at ${claimedAt}.`)
    // nothing goes out before the yes, however often it asks
    expect(await act(request)).toEqual(waiting)
    expect(await act({ ...request, approvalId })).toEqual(waiting)
    expect(w.finance.writes).toHaveLength(1)

    await decide(approvalId)
    const second = receiptOf(await act({ ...request, approvalId }))
    expect(second).not.toBe(first)
    expect(w.finance.writes.map(({ input }) => (input as { invoiceId: string }).invoiceId)).toEqual([email, paper])
    // and now each of the two numbers is done, without a question
    for (const [invoiceId, receipt] of [[email, first], [paper, second]] as const) expect(receiptOf(await act(book(await w.newRun(), { invoiceId, amount: '120.50' })))).toBe(receipt)
  })

  test('with another amount too, in the same run, and for an action that the package lets go out without a question', async () => {
    const { email, paper, scan } = number()
    receiptOf(await act(book(scope, { invoiceId: email })))
    for (const request of [book(scope, { invoiceId: paper, amount: '80.00' }), book(scope, { invoiceId: scan })]) expect((await approvalOf(await act(request))).request.readsAlike).toMatchObject({ key: email, amount: { value: '100.00', currency: 'EUR' } })

    const small = { tool: { kind: 'action', id: 'book-small-refund' } } as const
    const [one, two] = [await w.newRun(), await w.newRun()]
    receiptOf(await act(book(one, { invoiceId: email, ...small })))
    expect((await approvalOf(await act(book(two, { invoiceId: paper, ...small })))).request).toMatchObject({ askedBy: 'reads-alike-check', people: { role: 'role:finance-head', standInRole: 'operator' } })
    expect(w.finance.writes).toHaveLength(2)
  })

  test('a no is a no, also when the first one is taken back afterwards', async () => {
    const { email, paper } = number()
    const first = receiptOf(await act(book(scope, { invoiceId: email })))
    const request = book(await w.newRun(), { invoiceId: paper })
    const { approvalId } = await approvalOf(await act(request))
    await decide(approvalId, 'no')
    const said = await act({ ...request, approvalId })
    expect([codeOf(said), (said as { message: string }).message]).toEqual(['refused approval_refused', 'A person said no: "This is the paper of the same invoice.".'])
    w.people.clock.forward(1_000)
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: first, person: 'otto' })).kind).toBe('done')
    expect(codeOf(await act({ ...request, approvalId }))).toBe('refused approval_refused')
    expect(w.finance.writes).toHaveLength(2)
  })

  test('ten ways to write one number, all in the same moment: one goes out, and nine wait for a person', async () => {
    const own = String(++count).replaceAll('0', '9')
    const ways = [`RE-31-0${own}`, `RE 31 0${own}`, `re-31-0${own}`, `RE/31/0${own}`, `RE_31_0${own}`, `RE-3I-0${own}`, `RE-31-O${own}`, `Re.31.0${own}`, `RE-310${own}`, `RE31-0${own}`]
    const runs = await Promise.all(ways.map(() => w.newRun()))
    const results = await Promise.all(ways.map((invoiceId, at) => w.gateway.act(book(runs[at]!, { invoiceId }))))
    expect(Object.groupBy(results, ({ kind }) => kind)).toMatchObject({ done: { length: 1 }, waiting: { length: 9 } })
    expect(w.finance.writes).toHaveLength(1)
  })

  test('both wait for the yes that the package wants: whoever said yes to the second one is asked once more when the first one is done', async () => {
    const { email, paper } = number()
    const large = [book(await w.newRun(), { invoiceId: email, amount: '700.00' }), book(await w.newRun(), { invoiceId: paper, amount: '700.00' })] as const
    const asked = [await approvalOf(await act(large[0])), await approvalOf(await act(large[1]))] as const
    for (const { approvalId, request } of asked) {
      expect(request).not.toHaveProperty('readsAlike')
      await decide(approvalId)
    }
    const first = receiptOf(await act({ ...large[0], approvalId: asked[0].approvalId }))
    const again = await approvalOf(await act({ ...large[1], approvalId: asked[1].approvalId }))
    expect(again.approvalId).not.toBe(asked[1].approvalId)
    expect(again.request).toMatchObject({ askedBy: 'action:book-refund', because: '${input.amount} >= 500', readsAlike: { attemptId: first, key: email } })
    expect(w.finance.writes).toHaveLength(1)
    await decide(again.approvalId)
    receiptOf(await act({ ...large[1], approvalId: again.approvalId }))
    expect(w.finance.writes).toHaveLength(2)
  })

  test('nobody knows yet whether the first one happened: the question says so', async () => {
    const { email, paper } = number()
    w.finance.next = ['loses_answer']
    w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    const first = await act(book(scope, { invoiceId: email }))
    w.finance.readsFail = null
    expect(first.kind).toBe('unknown')
    const { request } = await approvalOf(await act(book(await w.newRun(), { invoiceId: paper })))
    expect(request.readsAlike).toMatchObject({ key: email, isDone: false })
    expect(shownText(request)).toContain('Nobody knows yet whether it happened.')
  })

  test('the first one is taken back while a person looks, or before: their yes holds, and nobody is asked for nothing', async () => {
    const { email, paper, scan } = number()
    const first = receiptOf(await act(book(scope, { invoiceId: email })))
    const request = book(await w.newRun(), { invoiceId: paper })
    const { approvalId } = await approvalOf(await act(request))
    w.people.clock.forward(1_000)
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: first, person: 'otto' })).kind).toBe('done')
    await decide(approvalId)
    const second = receiptOf(await act({ ...request, approvalId }))
    w.people.clock.forward(1_000)
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: second, person: 'otto' })).kind).toBe('done')
    receiptOf(await act(book(await w.newRun(), { invoiceId: scan })))
  })

  test('the run itself took the first one back: nobody is asked. A person takes that back, so that the first one stands again: a person is asked', async () => {
    w.package.agents['refund-agent']!.tools.push('action:cancel-refund')
    // the amount is there for whoever takes the cancellation back
    Object.assign(w.package.actions['cancel-refund']!.input.properties, { amount: { type: 'string', format: 'decimal', currency: 'EUR' } })
    w.restart()
    const { email, paper } = number()
    receiptOf(await act(book(scope, { invoiceId: email })))
    receiptOf(await act(book(scope, { requestKey: 'cancel', tool: { kind: 'action', id: 'cancel-refund' }, input: { refundId: `rf-${email}`, invoiceId: email, amount: '100.00' } })))
    receiptOf(await act(book(await w.newRun(), { invoiceId: paper })))

    const [one, two] = [await w.newRun(), await w.newRun()]
    const other = number()
    const first = receiptOf(await act(book(one, { invoiceId: other.email })))
    const back = receiptOf(await act(book(one, { requestKey: 'cancel', tool: { kind: 'action', id: 'cancel-refund' }, input: { refundId: `rf-${other.email}`, invoiceId: other.email, amount: '100.00' } })))
    w.people.clock.forward(1_000)
    expect((await w.gateway.undo({ areaId: 'finance', attemptId: back, person: 'otto' })).kind).toBe('done')
    const { request } = await approvalOf(await act(book(two, { invoiceId: other.scan })))
    expect(request.readsAlike).toMatchObject({ attemptId: first, runId: one.runId, isDone: true })
  })

  test('a package tells the work by its case, and the case by the number: the person reads the number once, and no id', async () => {
    w.package.actions['book-refund']!.key = ['${run.caseId}', '${input.invoiceId}']
    w.restart()
    const { email, paper } = number()
    const caseOf = async (key: string): Promise<RunScope> => {
      const run = await w.newRun()
      await w.people.sql`update cases set key = ${key} where id = ${run.caseId}`
      return run
    }
    const first = receiptOf(await act(book(await caseOf(email), { invoiceId: email })))
    const request = book(await caseOf(paper), { invoiceId: paper })
    const asked = await approvalOf(await act(request))
    expect(asked.request.readsAlike).toMatchObject({ attemptId: first, key: email, isDone: true })
    await decide(asked.approvalId)
    receiptOf(await act({ ...request, approvalId: asked.approvalId }))
    receiptOf(await act(book(await w.newRun(), { invoiceId: paper })))
  })

  test('a third one says which was the last', async () => {
    const { email, paper, scan } = number()
    receiptOf(await act(book(scope, { invoiceId: email })))
    const request = book(await w.newRun(), { invoiceId: paper, amount: '90.00' })
    const { approvalId } = await approvalOf(await act(request))
    await decide(approvalId)
    receiptOf(await act({ ...request, approvalId }))
    expect((await approvalOf(await act(book(await w.newRun(), { invoiceId: scan })))).request.readsAlike).toMatchObject({ key: paper, amount: { value: '90.00', currency: 'EUR' } })
  })
})

describe('nobody is asked', () => {
  test.each([
    ['another number', 'RE-2027-4711', 'RE-2027-4712'],
    ['line 1, position 12, and line 11, position 2', '8811-1-12', '8811-11-2'],
    ['two records of a program', '0015g00000abcDE', '0015g00000abcDe'],
  ])('%s', async (_, one, two) => {
    for (const invoiceId of [one, two]) receiptOf(await act(book(await w.newRun(), { invoiceId })))
    expect(w.finance.writes).toHaveLength(2)
  })

  test('for what moves no money', async () => {
    const { email, paper } = number()
    for (const invoiceId of [email, paper]) expect((await act({ ...book(await w.newRun(), { tool: { kind: 'action', id: 'send-letter' } }), input: { invoiceId } })).kind).not.toBe('waiting')
  })

  test('when the first one did not happen', async () => {
    const { email, paper } = number()
    w.finance.next = ['refuses']
    expect((await act(book(scope, { invoiceId: email }))).kind).not.toBe('done')
    receiptOf(await act(book(await w.newRun(), { invoiceId: paper })))
  })
})
