/**
 * What a person has taken back is not done any more. Whoever asks for it again is not told that it is, and does not do it again by themselves:
 * a person says whether it is done once more. The real gateway, ledger and approvals with PostgreSQL, and a made-up business system.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, ActionResult, Approval, RunScope } from '../../contracts/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { listActionsOfRun } from '../../store/index.ts'
import { Gateway, type UndoResult } from '../index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld, work } from './world.ts'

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

let count = 0
const newInvoice = (): string => `inv-tb-${++count}`
const act = (request: ActionRequest): Promise<ActionResult> => {
  // the claims of one invoice stand after each other
  w.people.clock.forward(1_000)
  return w.gateway.act(request)
}
const receiptOf = (result: ActionResult | UndoResult): string => {
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result.receipt
}
const undo = (attemptId: string): Promise<UndoResult> => {
  w.people.clock.forward(1_000)
  return w.gateway.undo({ areaId: 'finance', attemptId, person: 'otto' })
}
const codeOf = (result: UndoResult | ActionResult): string => ('code' in result ? `${result.kind} ${result.code}` : result.kind)
const approvalOf = async (result: ActionResult): Promise<Approval> => {
  if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
  return (await w.people.approvals.get('finance', result.approvalId))!
}
const decide = async (approvalId: string, answer: 'yes' | 'no' = 'yes', person = 'ada'): Promise<void> => {
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'The customer has the money.' : null })).kind).toBe('taken')
}
/** Booked, and taken back by Otto. The receipts of both. */
const takenBack = async (invoiceId: string, change: Partial<ActionRequest> = {}): Promise<{ booked: string; canceled: string }> => {
  const booked = receiptOf(await act(book(scope, { invoiceId, ...change })))
  const canceled = receiptOf(await undo(booked))
  expect(w.finance.refunds.get(invoiceId)!.status).toBe('canceled')
  return { booked, canceled }
}

describe('a refund that a person has taken back', () => {
  const ways: Array<[string, (invoiceId: string) => Promise<ActionRequest>]> = [
    ['another run asks for the same', async (invoiceId) => book(await w.newRun(), { invoiceId })],
    ['another run asks for another amount', async (invoiceId) => book(await w.newRun(), { invoiceId, amount: '80.00' })],
    ['the same run asks once more', async (invoiceId) => book(scope, { invoiceId, requestKey: 'work/again' })],
    ['the same request comes again, as an agent from outside sends it', async (invoiceId) => book(scope, { invoiceId })],
  ]
  for (const [name, asking] of ways)
    test(`${name}: a person is asked, and after their yes it is booked once more`, async () => {
      const invoiceId = newInvoice()
      const { booked, canceled } = await takenBack(invoiceId)
      const request = await asking(invoiceId)
      const waiting = await act(request)
      const { approvalId, request: asked } = await approvalOf(waiting)
      expect(asked).toMatchObject({ askedBy: 'taken-back-check', takenBack: { attemptId: canceled, person: 'otto' }, together: null, because: null, people: { role: 'role:finance-lead', standInRole: 'role:finance-head' } })
      expect(asked.takenBack!.at).toBe((await w.ledger.get('finance', canceled))!.changedAt)
      // nothing happens before the yes, however often it asks
      expect(await act(request)).toEqual(waiting)
      expect(w.finance.writes).toHaveLength(2)

      await decide(approvalId)
      const again = receiptOf(await act({ ...request, approvalId }))
      expect([booked, canceled]).not.toContain(again)
      expect(w.finance.refunds.get(invoiceId)!.status).toBe('booked')
      expect(w.finance.writes).toHaveLength(3)
      expect(w.finance.writes[2]!.input).toEqual({ invoiceId, amount: request.input.amount! })
      // the system may know the first one by its key, and would answer with the one that is canceled
      const [first, second] = [(await w.ledger.get('finance', booked))!, (await w.ledger.get('finance', again))!]
      expect(second.sentKey).not.toBe(first.sentKey)
      expect((await w.ledger.undoOf('finance', booked))!.attemptId).toBe(canceled)

      // and now it is done: for this request, and for whoever asks for the same
      expect(receiptOf(await act({ ...request, approvalId }))).toBe(again)
      expect(receiptOf(await act(book(await w.newRun(), { invoiceId, amount: String(request.input.amount) })))).toBe(again)
      expect(codeOf(await act(book(await w.newRun(), { invoiceId, amount: '1.00' })))).toBe('refused key_reused')
      expect(w.finance.writes).toHaveLength(3)
    })

  test('the package asks a person anyway: one question, which says both', async () => {
    const invoiceId = newInvoice()
    const { canceled } = await takenBack(invoiceId)
    const waiting = await approvalOf(await act(book(await w.newRun(), { invoiceId, amount: '700.00' })))
    expect(waiting.request).toMatchObject({ askedBy: 'action:book-refund', because: '${input.amount} >= 500', takenBack: { attemptId: canceled, person: 'otto' }, people: { role: 'role:finance-lead' } })
  })

  test('the package asks nobody for it: the owner of the action is asked, and an operator when they do not answer', async () => {
    const invoiceId = newInvoice()
    const small = { invoiceId, tool: { kind: 'action', id: 'book-small-refund' } } as const
    await takenBack(invoiceId, small)
    const request = book(await w.newRun(), small)
    const { approvalId, request: asked } = await approvalOf(await act(request))
    expect(asked).toMatchObject({ askedBy: 'taken-back-check', takenBack: { person: 'otto' }, people: { role: 'role:finance-head', standInRole: 'operator' } })
    await decide(approvalId, 'yes', 'cora')
    receiptOf(await act({ ...request, approvalId }))
    expect(w.finance.writes).toHaveLength(3)
  })

  test('without an undo nothing changes: no question, and no word of one', async () => {
    const invoiceId = newInvoice()
    const receipt = receiptOf(await act(book(scope, { invoiceId })))
    expect(receiptOf(await act(book(await w.newRun(), { invoiceId })))).toBe(receipt)
    const waiting = await approvalOf(await act(book(scope, { amount: '700.00' })))
    expect(waiting.request).not.toHaveProperty('takenBack')
  })

  test('a no, no answer, and a run that is over: nothing is booked', async () => {
    const invoiceId = newInvoice()
    await takenBack(invoiceId)
    const ends: Array<[string, (approvalId: string, runId: string) => Promise<unknown>]> = [
      ['no', (approvalId) => decide(approvalId, 'no')],
      ['no answer', (approvalId) => w.people.sql`update approvals set state = 'over', next_at = null, ended_at = now() where id = ${approvalId}`],
      ['the run is over', (_, runId) => w.people.approvals.withdraw('finance', runId, 'The run is over.')],
    ]
    for (const [name, end] of ends) {
      const run = await w.newRun()
      const request = book(run, { invoiceId })
      const { approvalId } = await approvalOf(await act(request))
      await end(approvalId, run.runId)
      expect([name, codeOf(await act({ ...request, approvalId }))]).toEqual([name, 'refused approval_refused'])
    }
    expect(w.finance.writes).toHaveLength(2)
    expect(w.finance.refunds.get(invoiceId)!.status).toBe('canceled')
  })

  test('two steps of one run ask for it at the same time: one question, and it is booked once', async () => {
    const invoiceId = newInvoice()
    await takenBack(invoiceId)
    const requests = ['one', 'two', 'three'].map((step) => book(scope, { invoiceId, requestKey: `work/${step}` }))
    const waiting = await Promise.all(requests.map(act))
    const ids = new Set(await Promise.all(waiting.map(async (each) => (await approvalOf(each)).approvalId)))
    expect(ids.size).toBe(1)
    const [approvalId] = [...ids] as [string]
    await decide(approvalId)
    const results = await Promise.all(requests.map((request) => w.gateway.act({ ...request, approvalId })))
    expect(new Set(results.map(receiptOf)).size).toBe(1)
    expect(w.finance.writes).toHaveLength(3)
  })

  test('a yes is for one time: taken back once more, it needs a new one, and an older yes of another run books nothing', async () => {
    const invoiceId = newInvoice()
    await takenBack(invoiceId)
    const [one, two] = [book(await w.newRun(), { invoiceId }), book(await w.newRun(), { invoiceId, amount: '55.00' })]
    const [first, second] = [await approvalOf(await act(one)), await approvalOf(await act(two))]
    await decide(first.approvalId)
    await decide(second.approvalId)
    const again = receiptOf(await act({ ...one, approvalId: first.approvalId }))
    // the other yes was for the same time, and somebody was faster
    expect(codeOf(await act({ ...two, approvalId: second.approvalId }))).toBe('refused key_reused')

    // the undo of the second one has the key of the undo of the first one: the number of the refund
    const undone = receiptOf(await undo(again))
    expect(w.finance.refunds.get(invoiceId)!.status).toBe('canceled')
    expect((await w.ledger.undoOf('finance', again))!.attemptId).toBe(undone)
    expect(await undo(again)).toEqual({ kind: 'undone_before', attemptId: undone })
    expect(w.finance.writes).toHaveLength(4)

    expect(await act({ ...two, approvalId: second.approvalId })).toMatchObject({ kind: 'refused', code: 'approval_refused' })
    const third = await approvalOf(await act(book(await w.newRun(), { invoiceId })))
    expect(third.request.takenBack!.attemptId).toBe(undone)
    expect(w.finance.writes).toHaveLength(4)
    await decide(third.approvalId)
    receiptOf(await act({ ...book(third.request.scope, { invoiceId }), approvalId: third.approvalId }))
    expect(w.finance.writes).toHaveLength(5)
    expect(w.finance.refunds.get(invoiceId)!.status).toBe('booked')
  })

  test('ten runs at once, on two workers, each with a yes of its own: it is booked once', async () => {
    const invoiceId = newInvoice()
    await takenBack(invoiceId)
    const requests = await Promise.all(Array.from({ length: 10 }, async () => book(await w.newRun(), { invoiceId })))
    const allowed: ActionRequest[] = []
    for (const request of requests) {
      const { approvalId } = await approvalOf(await act(request))
      await decide(approvalId)
      allowed.push({ ...request, approvalId })
    }
    const second = new Gateway(w.parts)
    const results = await Promise.all(allowed.flatMap((request) => [w.gateway.act(request), second.act(request)]))
    expect(new Set(results.map(receiptOf)).size).toBe(1)
    expect(w.finance.writes).toHaveLength(3)
  })
})

describe('taking back that is not over', () => {
  test('nobody knows whether it was taken back: nothing is booked, and nothing is told as done. It fails: the refund stands', async () => {
    const invoiceId = newInvoice()
    const receipt = receiptOf(await act(book(scope, { invoiceId })))
    w.finance.next = ['loses_call']
    w.finance.onWrite = () => void (w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' })
    const lost = await undo(receipt)
    if (lost.kind !== 'unknown') throw new Error(JSON.stringify(lost))
    for (const request of [book(await w.newRun(), { invoiceId }), book(await w.newRun(), { invoiceId, amount: '80.00' }), book(scope, { invoiceId })])
      expect(await act(request)).toMatchObject({ kind: 'refused', code: 'unavailable', message: 'A person is taking this back, and nobody knows yet whether that has happened. Ask again later.' })
    expect(w.finance.writes).toHaveLength(2)

    // a person looked, and it did not happen
    Object.assign(w.finance, { readsFail: null, onWrite: () => {} })
    await w.ledger.settle('finance', lost.attemptId, { state: 'failed', problem: { code: 'not_there', message: 'The refund is still booked.' } }, { actor: { kind: 'person', id: 'otto' }, saw: 'The refund is still booked.' })
    expect(receiptOf(await act(book(scope, { invoiceId })))).toBe(receipt)
    expect(receiptOf(await act(book(await w.newRun(), { invoiceId })))).toBe(receipt)
    expect(codeOf(await act(book(await w.newRun(), { invoiceId, amount: '80.00' })))).toBe('refused key_reused')
    expect(w.finance.writes).toHaveLength(2)
  })

  test('the call that takes it back is under way: who asks waits for its end, and then for a person', async () => {
    const invoiceId = newInvoice()
    const receipt = receiptOf(await act(book(scope, { invoiceId })))
    w.finance.next = ['held']
    const sent = Promise.withResolvers<void>()
    w.finance.onWrite = () => sent.resolve()
    const undoing = undo(receipt)
    await sent.promise
    const request = book(await w.newRun(), { invoiceId })
    const asking = w.gateway.act(request)
    await Bun.sleep(100)
    w.finance.release()
    const canceled = receiptOf(await undoing)
    expect((await approvalOf(await asking)).request.takenBack!.attemptId).toBe(canceled)
    expect(w.finance.writes).toHaveLength(2)
  })
})

describe('the key of an undo', () => {
  test('an agent canceled a refund, and a person takes that back: it is booked again, and not told as done because of the first booking', async () => {
    w.package.agents['refund-agent']!.tools.push('action:cancel-refund')
    // what the undo needs besides the number of the invoice
    w.package.actions['cancel-refund']!.input = { type: 'object', properties: { refundId: { type: 'string', maxLength: 99 }, invoiceId: { type: 'string', maxLength: 99 }, amount: { type: 'string', format: 'decimal', currency: 'EUR' } }, required: ['refundId', 'invoiceId'] } as never
    w.restart()
    const invoiceId = newInvoice()
    receiptOf(await act(book(scope, { invoiceId })))
    const canceled = receiptOf(await act(book(scope, { requestKey: 'cancel', tool: { kind: 'action', id: 'cancel-refund' }, input: { refundId: `rf-${invoiceId}`, invoiceId, amount: '100.00' } })))
    expect(w.finance.refunds.get(invoiceId)!.status).toBe('canceled')
    const undone = receiptOf(await undo(canceled))
    expect((await w.ledger.get('finance', undone))!.undoes).toBe(canceled)
    expect(w.finance.refunds.get(invoiceId)!.status).toBe('booked')
    expect(await undo(canceled)).toEqual({ kind: 'undone_before', attemptId: undone })
    expect(w.finance.writes).toHaveLength(3)
  })
})

describe('what the package takes back itself', () => {
  const cancelInput = (invoiceId: string) => ({ tool: { kind: 'action', id: 'cancel-refund' } as const, input: { refundId: `rf-${invoiceId}`, invoiceId, amount: '100.00' } })
  const leftOf = (runId = scope.runId) => w.people.t.store.inArea('finance', (tx) => listActionsOfRun(tx, runId))
  const takesBack = async (receipt: string): Promise<string | null> => {
    const owner = new SQL(w.people.t.ownerUrl, { max: 1 })
    try {
      const [row] = (await owner`select makes_up_for from action_attempts where id = ${receipt}`) as [{ makes_up_for: string | null }]
      return row.makes_up_for
    } finally {
      await owner.close()
    }
  }

  beforeEach(() => {
    w.package.agents['refund-agent']!.tools.push('action:cancel-refund')
    // the amount is there for whoever takes the cancellation back
    Object.assign(w.package.actions['cancel-refund']!.input.properties, { amount: { type: 'string', format: 'decimal', currency: 'EUR' } })
    w.restart()
  })

  test('a step that cancels the booking is known as what takes it back, and the run has left nothing', async () => {
    const [one, other] = [newInvoice(), newInvoice()]
    const first = receiptOf(await act(book(scope, { invoiceId: one })))
    const second = receiptOf(await act(book(scope, { invoiceId: other })))
    expect((await leftOf()).numbers).toEqual({ stand: 2, unknown: 0, atWork: 0, takenBack: 0 })
    const canceled = receiptOf(await act(book(scope, { requestKey: 'cancel', ...cancelInput(one) })))
    expect(await takesBack(canceled)).toBe(first)
    const { actions, numbers } = await leftOf()
    expect(numbers).toEqual({ stand: 1, unknown: 0, atWork: 0, takenBack: 1 })
    expect(actions.map(({ id, takenBack }) => [id, takenBack])).toEqual([[second, null], [first, { id: canceled, action: 'cancel-refund', state: 'done', by: 'run', person: work.isTalk ? 'sam' : null, at: expect.any(Date) }]])
    // an undo of a person for the same booking finds that it was done
    expect(await undo(first)).toMatchObject({ kind: 'undone_before', attemptId: canceled })

    // a person takes the cancellation back: the booking stands again
    const again = receiptOf(await undo(canceled))
    expect(await takesBack(again)).toBeNull()
    expect((await leftOf()).numbers).toEqual({ stand: 2, unknown: 0, atWork: 0, takenBack: 0 })
  })

  test('something else with the same action, or the same in another case, takes nothing back', async () => {
    const mine = newInvoice()
    const first = receiptOf(await act(book(scope, { invoiceId: mine })))
    const others = receiptOf(await act(book(scope, { requestKey: 'cancel other', ...cancelInput(newInvoice()) })))
    expect(await takesBack(others)).toBeNull()
    const elsewhere = await w.newRun()
    const late = receiptOf(await act(book(elsewhere, { requestKey: 'cancel', ...cancelInput(mine) })))
    expect(await takesBack(late)).toBeNull()
    expect((await leftOf()).actions.find(({ id }) => id === first)!.takenBack).toBeNull()
  })

  test('the ledger does not answer while it looks for it: the action waits, and is not done without a word about it', async () => {
    const invoiceId = newInvoice()
    receiptOf(await act(book(scope, { invoiceId })))
    const { requestAndBefore } = w.ledger
    w.ledger.requestAndBefore = async () => {
      throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' })
    }
    const writes = w.finance.writes.length
    expect(codeOf(await w.gateway.act(book(scope, { requestKey: 'cancel', ...cancelInput(invoiceId) })))).toBe('refused unavailable')
    expect(w.finance.writes).toHaveLength(writes)
    w.ledger.requestAndBefore = requestAndBefore
    receiptOf(await act(book(scope, { requestKey: 'cancel', ...cancelInput(invoiceId) })))
  })
})
