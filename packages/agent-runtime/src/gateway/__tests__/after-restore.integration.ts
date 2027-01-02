/** The database came back from a backup, and the business system knows more than it (SHP-2, #1438). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, ActionResult, Json, RunScope } from '../../contracts/index.ts'
import { STALE_CLAIM_MS } from '../../ledger/schedule.ts'
import { sweepArea } from '../../ledger/index.ts'
import { Installation, openArea, Recoveries, recoveryOf } from '../../recovery/index.ts'
import { beginRecoveries, listWaitingActions } from '../../store/index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
let scope: RunScope
let recoveries: Recoveries
let installation: Installation
let id: string
const DAY = 24 * 3_600_000
beforeAll(async () => {
  w = await gatewayWorld()
  const { t, questions, clock } = w.people
  // how long the Runtime looks after a restore is asked with the time of the database
  clock.forward(Math.max(0, Date.now() - clock.now().getTime()))
  installation = new Installation({ store: t.store, clock })
  recoveries = new Recoveries({ store: t.store, questions, clock, lostLists: async () => null })
  w.parts.operators = recoveries
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w.finance, { next: [], readsFail: null, words: {}, version: null, leavesNoTrace: undefined, onWrite: () => {} })
  w.package = refundsPackage()
  w.broken.clear()
  w.people.clock.forward(DAY)
  w.people.engine.told.length = 0
  w.restart()
  scope = await w.newRun()
  await w.people.sql`delete from recovery_questions`
  await w.people.sql`delete from recoveries`
  id = `restore-${crypto.randomUUID()}`
  await w.people.t.store.asAdministrator((tx) => beginRecoveries(tx, { id, why: 'older', at: w.people.clock.now(), backTo: null }))
  w.trace.length = 0
  w.finance.writes.length = 0
  w.finance.reads.length = 0
})

const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
const open = async () => {
  const opened = await openArea({ store: w.people.t.store, installation, clock: w.people.clock }, 'finance', { by: { kind: 'person', id: 'otto' }, reason: 'Compared the list of refunds.' })
  await recoveries.wake('finance')
  return opened
}
const how = () => recoveryOf({ store: w.people.t.store, installation }, 'finance')
const waiting = () => w.people.t.store.inArea('finance', (tx) => listWaitingActions(tx))
const booked = (request: ActionRequest, more: Json = {}) => w.finance.refunds.set(String(request.input.invoiceId), { refundId: `rf-${String(request.input.invoiceId)}`, status: 'booked', howOften: 1, ...(more as object) })
/** The question for which the run waits. */
async function asked(request: ActionRequest): Promise<string> {
  const result = await act(request)
  if (result.kind !== 'needs_access') throw new Error(JSON.stringify(result))
  return result.questionId
}
const answer = (questionId: string, said: 'do_it' | 'it_happened' | 'leave_it', person = 'otto') => w.people.questions.answer({ areaId: 'finance', questionId, person, answer: { answer: said, where: 'The list of refunds in Ledgerly' } })
const used = async () => (await w.ledger.used('finance', { counter: 'refunds/book-refund/sum-EUR/day/agent:refund-agent', per: 'day', timeZone: 'Europe/Berlin' })).spent

describe('while the area waits', () => {
  test('what was done before is written down as done, and nothing is called', async () => {
    const request = book(scope)
    booked(request)
    const result = await act(request)
    expect(result).toMatchObject({ kind: 'done', output: { refundId: `rf-${String(request.input.invoiceId)}` } })
    expect(w.finance.writes).toEqual([])
    expect(await w.attempts(scope)).toEqual([{ requestKey: request.requestKey, action: 'book-refund', state: 'done' }])
    expect(await w.events(scope.runId)).toMatchObject([{ type: 'action.asked' }, { type: 'action.done', receipt: (result as { receipt: string }).receipt, saw: expect.stringContaining('came back from a backup') }])
    // and from now on the ledger knows it, for this run and for every other one
    w.finance.reads.length = 0
    expect(await act(request)).toEqual(result)
    expect(w.finance.reads).toEqual([])
    // for another run it is looked whether it still stands there, and nothing else
    expect(await act({ ...book(await w.newRun()), input: request.input })).toEqual(result)
    expect(w.finance.reads).toMatchObject([{ input: { invoiceId: request.input.invoiceId } }])
    expect(w.finance.writes).toEqual([])
    expect(await waiting()).toEqual([])
  })

  test('it counts in its limit, also above it, and then the limit is used up', async () => {
    const [small, first] = [book(scope, { amount: '900.00' }), book(scope, { amount: '900.00' })]
    booked(small)
    booked(first)
    expect((await act(small)).kind).toBe('done')
    expect((await act(first)).kind).toBe('done')
    expect(await used()).toBe('1800')
    await open()
    expect(codeOf(await act(book(scope, { amount: '10.00' })))).toBe('refused over_limit')
  })

  test('a system that shows nobody what was done there: an operator is asked, whatever the check would say', async () => {
    w.finance.leavesNoTrace = () => true
    const request = book(scope)
    booked(request)
    const questionId = await asked(request)
    expect([w.finance.reads, w.finance.writes]).toEqual([[], []])
    await answer(questionId, 'it_happened')
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toEqual([])
  })

  test('nobody is asked for an approval of what was done', async () => {
    const request = book(scope, { amount: '800.00' })
    booked(request)
    expect((await act(request)).kind).toBe('done')
    expect(w.trace).not.toContain('approvals.ask')
  })

  test('what the system did twice is a loud entry for the operators', async () => {
    w.package.actions['book-refund']!.check = { read: 'get-refund', expect: "${output.status} == 'booked'", times: '${output.howOften}', late: '4s' } as never
    w.restart()
    const request = book(scope)
    booked(request, { howOften: 2 })
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toEqual([])
    expect((await w.ledger.loud('finance')).some(({ requestKey, contradiction }) => requestKey === request.requestKey && contradiction?.kind === 'more_than_once')).toBe(true)
  })

  test('what is not there waits for an operator, and is done once when the area is opened', async () => {
    const request = book(scope)
    const questionId = await asked(request)
    expect(await asked(request)).toBe(questionId)
    expect(w.finance.writes).toEqual([])
    expect(await w.attempts(scope)).toEqual([])
    expect(await waiting()).toMatchObject([{ questionId, saw: 'not_there', action: 'book-refund', runId: scope.runId }])
    expect((await w.people.questions.get('finance', questionId))!.request).toMatchObject({ people: { role: 'operator' }, text: expect.stringContaining(String(request.input.invoiceId)) })
    expect(await how()).toMatchObject({ last: { id, openedAt: null }, waiting: { not_there: 1, unclear: 0 }, otherRuns: 'no' })

    expect(await open()).toEqual({ kind: 'opened' })
    expect(await open()).toEqual({ kind: 'not_waiting' })
    expect(w.people.engine.told.map(({ runId, name }) => [runId, name])).toEqual([[scope.runId, `question:${questionId}`]])
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
    expect(await waiting()).toEqual([])
    expect(await how()).toMatchObject({ last: { id, openedBy: 'otto', reason: 'Compared the list of refunds.' }, waiting: { not_there: 0, unclear: 0 } })
  })

  test('an area that was opened on the server: the next round of a program tells the runs, also when nothing was told to the operators yet', async () => {
    const request = book(scope)
    const questionId = await asked(request)
    await recoveries.round()
    expect(w.people.engine.told).toEqual([])
    expect(await openArea({ store: w.people.t.store, installation, clock: w.people.clock }, 'finance', { by: { kind: 'server', name: 'mia' }, reason: 'Compared it.' })).toEqual({ kind: 'opened' })
    expect(w.people.engine.told).toEqual([])
    await recoveries.round()
    expect(w.people.engine.told.map(({ name }) => name)).toEqual([`question:${questionId}`])
    expect((await act(request)).kind).toBe('done')
  })

  test('an approval comes after the word of the operator, and both are needed', async () => {
    const request = book(scope, { amount: '800.00' })
    await asked(request)
    await open()
    const result = await act(request)
    expect(result.kind).toBe('waiting')
    expect(w.finance.writes).toEqual([])
    const { approvalId } = result as { approvalId: string }
    await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'ada', answer: 'yes', reason: null })
    // it happened while they decided, by the hand of somebody else
    booked(request)
    expect((await act({ ...request, approvalId })).kind).toBe('done')
    expect(w.finance.writes).toEqual([])
  })

  test('an operator lets one action go before the others', async () => {
    const [one, other] = [book(scope), book(scope)]
    const questionId = await asked(one)
    await asked(other)
    expect((await answer(questionId, 'do_it', 'ada')).kind).toBe('refused')
    expect((await answer(questionId, 'do_it')).kind).toBe('taken')
    expect((await act(one)).kind).toBe('done')
    expect((await act(other)).kind).toBe('needs_access')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('a read goes on', async () => {
    w.finance.invoices.set('inv-r', { invoiceId: 'inv-r', amount: '10.00' })
    expect((await act({ ...book(scope), tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-r' } })).kind).toBe('done')
  })

  test('without anybody who could be asked, nothing is done', async () => {
    delete w.parts.operators
    try {
      expect(codeOf(await act(book(scope)))).toBe('refused unavailable')
      expect(w.finance.writes).toEqual([])
    } finally {
      w.parts.operators = recoveries
    }
  })
})

const textOf = async (questionId: string) => ((await w.people.questions.get('finance', questionId))!.request as unknown as { text: string }).text

describe('when the business system cannot tell', () => {
  beforeEach(() => {
    w.finance.readsFail = { kind: 'not_sent', code: 'no_connection', message: 'No connection.' }
  })

  test('operators read what it said, and only the code when it was asked with the own access of a person', async () => {
    expect(await textOf(await asked(book(scope)))).toEndWith('\n\nThe read "get-refund" gave no answer: No connection.')
    w.package.reads['get-refund'] = { ...w.package.reads['get-refund']!, connection: 'own-access' }
    w.restart()
    const text = await textOf(await asked(book(await w.newRun(), { amount: '10.00', tool: { kind: 'action', id: 'personal-refund' }, forPerson: 'sam' })))
    expect(text).toEndWith('\nThe read "get-refund" does not show whether it happened (no_connection). It asked with the own access of a person, so nothing more is told here.')
    expect(text).not.toContain('No connection.')
  })

  test('a person has to say it for each action, also when the area is open again', async () => {
    const request = book(scope)
    const questionId = await asked(request)
    expect(await waiting()).toMatchObject([{ questionId, saw: 'unclear' }])
    await open()
    expect(w.people.engine.told).toEqual([])
    expect(await asked(request)).toBe(questionId)
    const later = book(scope)
    await asked(later)
    expect(w.finance.writes).toEqual([])
    await answer(questionId, 'do_it')
    // it leaves, and nobody can see what became of it
    expect((await act(request)).kind).toBe('unknown')
    expect(w.finance.writes).toHaveLength(1)
    // the system answers again: then nobody needs to say it
    w.finance.readsFail = null
    booked(later)
    expect((await act(later)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('it happened: it is written down with the words of the operator, and not called', async () => {
    const request = book(scope)
    await answer(await asked(request), 'it_happened')
    const result = await act(request)
    expect(result).toMatchObject({ kind: 'done', output: null })
    expect(w.finance.writes).toEqual([])
    expect((await w.ledger.get('finance', (result as { receipt: string }).receipt))!.settledBy).toEqual({ actor: { kind: 'person', id: 'otto' }, saw: 'The list of refunds in Ledgerly' })
    expect(await w.events(scope.runId)).toContainEqual(expect.objectContaining({ type: 'action.done', saw: 'The list of refunds in Ledgerly' }))
  })

  test('it is not to be done: a refusal, and nothing leaves', async () => {
    const request = book(scope)
    await answer(await asked(request), 'leave_it')
    expect(codeOf(await act(request))).toBe('refused approval_refused')
    expect(codeOf(await act(request))).toBe('refused approval_refused')
    expect(w.finance.writes).toEqual([])
    expect(await w.attempts(scope)).toEqual([])
  })
})

describe('when the area is open again', () => {
  test('each action is still looked for, for the time that an approval may take', async () => {
    await open()
    const [there, notThere] = [book(scope), book(scope)]
    booked(there)
    expect((await act(there)).kind).toBe('done')
    expect((await act(notThere)).kind).toBe('done')
    expect(w.finance.writes.map(({ input }) => input.invoiceId)).toEqual([notThere.input.invoiceId as string])
    expect(await waiting()).toEqual([])
  })

  test('after that, an action costs no look', async () => {
    await open()
    await w.people.sql`update recoveries set look_until = now() - interval '1 second' where opened_at is not null`
    expect((await act(book(scope))).kind).toBe('done')
    expect(w.trace.filter((what) => what.startsWith('system.'))).toEqual(['system.write', 'system.read'])
    await w.people.sql`delete from recoveries`
    w.trace.length = 0
    expect((await act(book(scope))).kind).toBe('done')
    expect(w.trace.filter((what) => what.startsWith('system.'))).toEqual(['system.write', 'system.read'])
  })

  test('another restore after it holds the area again, with questions of its own', async () => {
    const request = book(scope)
    const first = await asked(request)
    await answer(first, 'do_it')
    await open()
    await w.people.t.store.asAdministrator((tx) => beginRecoveries(tx, { id: 'second', why: 'by_hand', at: w.people.clock.now(), backTo: null }))
    expect(await asked(request)).not.toBe(first)
    expect(await how()).toMatchObject({ last: { id: 'second', openedAt: null } })
  })
})

describe('another restore while the area still waits', () => {
  /** To a moment in which people had answered already. */
  async function again(): Promise<void> {
    w.people.clock.forward(60_000)
    await w.people.t.store.asAdministrator((tx) => beginRecoveries(tx, { id: 'again', why: 'older', at: w.people.clock.now(), backTo: w.people.clock.now() }))
  }

  test.each(['do_it', 'it_happened', 'leave_it'] as const)('"%s" was said for the restore before it: the operators are asked once more', async (said) => {
    const request = book(scope)
    const first = await asked(request)
    await answer(first, said)
    await again()
    const second = await asked(request)
    expect(second).not.toBe(first)
    expect(w.finance.writes).toEqual([])
    expect(await asked(request)).toBe(second)
    await answer(second, 'do_it')
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('an open question from before it ends, the run asks anew, and only the new question waits', async () => {
    const request = book(scope)
    const first = await asked(request)
    await again()
    await recoveries.round()
    expect(await w.people.questions.get('finance', first)).toMatchObject({ state: 'over' })
    expect(await waiting()).toEqual([])
    const second = await asked(request)
    // no round takes that one away
    await recoveries.round()
    expect(await waiting()).toMatchObject([{ questionId: second }])
    await open()
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('so does a question of which nobody could tell, also when the area was opened in between', async () => {
    w.finance.readsFail = { kind: 'refused', code: 'no_permission', message: 'Not allowed.' }
    const request = book(scope)
    const first = await asked(request)
    await open()
    expect(await waiting()).toMatchObject([{ questionId: first, saw: 'unclear' }])
    await again()
    await recoveries.round()
    expect(await waiting()).toEqual([])
    expect(await asked(request)).not.toBe(first)
  })
})

describe('what was at work when the backup was made', () => {
  /** An attempt that the database knows as claimed. The program went on after the backup. */
  async function claimed(request: ActionRequest): Promise<string> {
    w.finance.onWrite = () => Promise.reject(new Error('unreachable'))
    const stopped = new AbortController()
    const ledger = w.parts.ledger
    w.parts.ledger = Object.assign(Object.create(ledger) as typeof ledger, { send: () => (stopped.abort(new Error('the program ends')), Promise.reject(new Error('the database is gone'))) })
    await w.people.sql`update recoveries set opened_at = now(), opened_by = 'x', look_until = now() - interval '1 day'`
    const gone = w.restart({ closing: stopped.signal })
    await gone.act(request).catch(() => {})
    w.parts.ledger = ledger
    w.finance.onWrite = () => {}
    await w.people.sql`update recoveries set opened_at = null, opened_by = null, look_until = null`
    w.restart()
    const [attempt] = await w.ledger.open('finance').then((open) => open.filter(({ requestKey }) => requestKey === request.requestKey))
    expect(attempt).toMatchObject({ state: 'claimed' })
    return attempt!.attemptId
  }

  test('a claim that left after the backup is done, and is not sent again', async () => {
    const request = book(scope)
    const attemptId = await claimed(request)
    booked(request)
    expect(await act(request)).toMatchObject({ kind: 'done', receipt: attemptId })
    expect(w.finance.writes).toEqual([])
  })

  test('a claim that did not leave waits as any other action, and is sent once', async () => {
    const request = book(scope)
    const attemptId = await claimed(request)
    await asked(request)
    expect(w.finance.writes).toEqual([])
    await open()
    expect(await act(request)).toMatchObject({ kind: 'done', receipt: attemptId })
    expect(w.finance.writes).toHaveLength(1)
  })

  test('a claim whose run asks no more is looked for, and does not count as never sent', async () => {
    const [there, notThere] = [book(scope), book(scope)]
    const ids = [await claimed(there), await claimed(notThere)]
    booked(there)
    w.people.clock.forward(STALE_CLAIM_MS + 1000)
    const sweep = (isRestored: boolean) => sweepArea(w.ledger, 'finance', (attempt) => w.gateway.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 1000, isRestored })
    expect(await sweep(true)).toMatchObject({ failed: 0 })
    expect((await w.ledger.get('finance', ids[0]!))!.state).toBe('done')
    w.people.clock.forward(10 * 60_000)
    await sweep(true)
    expect((await w.ledger.get('finance', ids[1]!))!).toMatchObject({ state: 'failed', settledBy: null })
    expect(w.finance.writes).toEqual([])
  })

  test('a call that was out is not repeated while the area waits, although the system takes its key', async () => {
    w.finance.next = ['loses_call']
    w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    // the way of the check too: both go through the account of the person
    w.package.connections!.connections['own-access'] = { kind: 'http', access: 'itself' } as never
    w.restart()
    const request = book(scope, { tool: { kind: 'action', id: 'personal-refund' }, forPerson: 'sam', amount: '10.00' })
    const closing = new AbortController()
    await w.people.sql`update recoveries set opened_at = now(), opened_by = 'x', look_until = now() - interval '1 day'`
    w.finance.onWrite = () => closing.abort(new Error('the program ends'))
    await w.restart({ closing: closing.signal }).act(request).catch(() => {})
    w.finance.onWrite = () => {}
    expect(await w.attempts(scope)).toMatchObject([{ state: 'sent' }])
    expect(w.finance.writes).toHaveLength(1)

    await w.people.sql`update recoveries set opened_at = null, opened_by = null, look_until = null`
    w.finance.readsFail = null
    w.restart()
    // it is looked for until no late answer can come, and then the request waits for an operator
    expect(codeOf(await act(request))).toBe('refused unavailable')
    await asked(request)
    expect(w.finance.writes).toHaveLength(1)
    await open()
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(2)
  })
})

describe('taking something back', () => {
  const undo = (attemptId: string) => w.gateway.undo({ areaId: 'finance', attemptId, person: 'otto' })
  async function receiptOf(request: ActionRequest): Promise<string> {
    booked(request)
    return ((await act(request)) as { receipt: string }).receipt
  }

  test('an operator does it with their own hand, also while the area waits', async () => {
    const request = book(scope)
    const receipt = await receiptOf(request)
    expect((await undo(receipt)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
    expect(w.finance.refunds.get(String(request.input.invoiceId))!.status).toBe('canceled')
  })

  test('what was taken back after the backup is not taken back again', async () => {
    const request = book(scope)
    const receipt = await receiptOf(request)
    booked(request, { status: 'canceled' })
    expect((await undo(receipt)).kind).toBe('undone_before')
    expect((await undo(receipt)).kind).toBe('undone_before')
    expect(w.finance.writes).toEqual([])
  })

  test('when nobody can tell, it is refused, and nobody is asked', async () => {
    const receipt = await receiptOf(book(scope))
    w.finance.readsFail = { kind: 'not_sent', code: 'no_connection', message: 'No connection.' }
    expect(await undo(receipt)).toMatchObject({ kind: 'refused', code: 'unavailable', message: expect.stringContaining('came back from a backup') })
    expect(await waiting()).toEqual([])
    expect(w.finance.writes).toEqual([])
  })
})

describe('what a person took back', () => {
  const undo = (attemptId: string) => {
    w.people.clock.forward(1_000)
    return w.gateway.undo({ areaId: 'finance', attemptId, person: 'otto' })
  }
  const again = async ({ input }: ActionRequest): Promise<ActionRequest> => ({ ...book(await w.newRun()), input })
  const yes = async (result: ActionResult): Promise<string> => {
    if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
    expect((await w.people.approvals.get('finance', result.approvalId))!.request.takenBack).toMatchObject({ person: 'otto' })
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: result.approvalId, person: 'ada', answer: 'yes', reason: null })).kind).toBe('taken')
    return result.approvalId
  }

  test('after the backup, and the action was done before it: an operator says so with the same button, and then nobody is told that it is done', async () => {
    const request = book(scope)
    booked(request)
    const { receipt } = (await act(request)) as { receipt: string }
    booked(request, { status: 'canceled' })
    // the ledger is as old as the backup
    expect((await act(await again(request))).kind).toBe('done')
    expect((await undo(receipt)).kind).toBe('undone_before')
    await open()
    expect((await act(await again(request))).kind).toBe('waiting')
    expect(w.finance.writes).toEqual([])
  })

  test('before the backup, and it was done once more after it, with a yes that is gone: it is written down as done, and nobody is asked again', async () => {
    const request = book(scope)
    booked(request)
    const first = (await act(request)) as { receipt: string }
    expect((await undo(first.receipt)).kind).toBe('done')
    w.finance.writes.length = 0
    booked(request)
    const once = await again(request)
    const result = (await act(once)) as { kind: string; receipt: string }
    expect(result.kind).toBe('done')
    expect(result.receipt).not.toBe(first.receipt)
    expect(await act(await again(request))).toMatchObject({ kind: 'done', receipt: result.receipt })
    expect(w.finance.writes).toEqual([])
    expect(await waiting()).toEqual([])
  })

  test('before the backup, and nothing happened since: it waits for the operator and for a yes, and is done once', async () => {
    const request = book(scope)
    booked(request)
    expect((await undo(((await act(request)) as { receipt: string }).receipt)).kind).toBe('done')
    w.finance.writes.length = 0
    const once = await again(request)
    await asked(once)
    // the canceled refund is the one that the ledger knows
    expect((await waiting()).map(({ saw }) => saw)).toEqual(['not_there'])
    await open()
    const result = await act(once)
    expect(w.finance.writes).toEqual([])
    expect((await act({ ...once, approvalId: await yes(result) })).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('before the backup, then done once more and taken back once more after it: the read has another number, so it waits for a word of its own', async () => {
    const request = book(scope)
    booked(request)
    expect((await undo(((await act(request)) as { receipt: string }).receipt)).kind).toBe('done')
    w.finance.writes.length = 0
    booked(request, { status: 'canceled', refundId: 'rf-second' })
    const once = await again(request)
    const questionId = await asked(once)
    expect((await waiting()).map(({ saw }) => saw)).toEqual(['unclear'])
    await open()
    expect(await asked(once)).toBe(questionId)
    expect(w.finance.writes).toEqual([])
  })

  describe('and both are missing in the backup', () => {
    test('the read shows the number of the refund: it waits for a word of its own, also when the area is open', async () => {
      const request = book(scope)
      booked(request, { status: 'canceled' })
      const questionId = await asked(request)
      expect(await waiting()).toMatchObject([{ questionId, saw: 'unclear' }])
      expect(await textOf(questionId)).toContain('it shows "refundId", which comes with the answer of the action. So it may have been done, and taken back since then')
      await open()
      expect(await asked(request)).toBe(questionId)
      // who asks for the first time after that waits too
      expect(await asked(await again(request))).not.toBe(questionId)
      expect((await answer(questionId, 'leave_it')).kind).toBe('taken')
      expect(codeOf(await act(request))).toBe('refused approval_refused')
      expect(w.finance.writes).toEqual([])
      expect(await w.attempts(scope)).toEqual([])
    })

    test('the operator can still say that it is done once more', async () => {
      const request = book(scope)
      booked(request, { status: 'canceled' })
      expect((await answer(await asked(request), 'do_it')).kind).toBe('taken')
      expect((await act(request)).kind).toBe('done')
      expect(w.finance.writes).toHaveLength(1)
    })

    for (const [name, more] of [['nothing', null], ['an empty number', { status: 'none', refundId: '' }]] as const)
      test(`what was never done, and the read gives ${name}: it goes out when the area is opened, without a word of its own`, async () => {
        const request = book(scope)
        if (more) booked(request, more)
        expect(await textOf(await asked(request))).not.toContain('back since')
        expect((await waiting()).map(({ saw }) => saw)).toEqual(['not_there'])
        await open()
        expect((await act(request)).kind).toBe('done')
        expect(w.finance.writes).toHaveLength(1)
      })

    test('the read shows the number of the invoice under that name: this is no trace, and it goes out when the area is opened', async () => {
      const request = book(scope)
      booked(request, { status: 'none', refundId: request.input.invoiceId! })
      expect(await textOf(await asked(request))).toContain('This also looks so when')
      expect((await waiting()).map(({ saw }) => saw)).toEqual(['not_there'])
      await open()
      expect((await act(request)).kind).toBe('done')
      expect(w.finance.writes).toHaveLength(1)
    })

    test('the read has no such number: nobody can tell, and the question says so', async () => {
      const read = w.package.reads['get-refund']! as unknown as { output: { properties: Record<string, unknown> } }
      delete read.output.properties.refundId
      w.restart()
      const request = book(scope)
      booked(request, { status: 'canceled' })
      const text = await textOf(await asked(request))
      expect(text).toContain('This also looks so when it was done since then and somebody took it back.')
      expect((await waiting()).map(({ saw }) => saw)).toEqual(['not_there'])
    })

    test('an action that nobody can take back has no word of it', async () => {
      const request: ActionRequest = { ...book(scope), tool: { kind: 'action', id: 'send-letter' }, input: { invoiceId: `inv-${crypto.randomUUID().slice(0, 8)}` } }
      expect(await textOf(await asked(request))).not.toContain('took it back')
    })
  })
})
