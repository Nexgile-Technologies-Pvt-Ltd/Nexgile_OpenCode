/** A person takes back what an action did, through the same checks. And reading: what is seen, kept and refused. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Read } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, RunEvent, RunScope } from '../../contracts/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { Gateway, type UndoResult } from '../index.ts'
import { refundsPackage } from './package.ts'
import { book, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] }), package: refundsPackage(), content: DEFAULT_CONTENT_POLICY })
  Object.assign(w.finance, { next: [], readsFail: null, words: {}, version: null, saysNothing: false, onWrite: () => {} })
  w.broken.clear()
  await w.people.sql`delete from entry_states`
  await w.people.give('otto', 'operator')
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  w.trace.length = 0
  w.finance.writes.length = 0
  w.finance.reads.length = 0
})

const receiptOf = async (request: ActionRequest): Promise<string> => {
  const result = await w.gateway.act(request)
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result.receipt
}
const undo = (attemptId: string, person = 'otto'): Promise<UndoResult> => w.gateway.undo({ areaId: 'finance', attemptId, person })
const codeOf = (result: UndoResult | ActionResult): string => ('code' in result ? `${result.kind} ${result.code}` : result.kind)
const eventsOf = async (key: string): Promise<RunEvent[]> => (await w.events(scope.runId)).filter((event) => 'requestKey' in event && event.requestKey === key)
const change = (edit: (pkg: GatewayWorld['package']) => void): void => {
  edit(w.package)
  w.restart()
}

describe('undo', () => {
  test('a reversible action is taken back once, and both attempts know each other', async () => {
    const request = book(scope)
    const receipt = await receiptOf(request)
    const invoiceId = String(request.input.invoiceId)
    const result = await undo(receipt)
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    expect(w.finance.refunds.get(invoiceId)!.status).toBe('canceled')
    // the number of the refund is from the answer, the number of the invoice from the input
    expect(w.finance.writes[1]).toMatchObject({ operation: { path: '/refunds/{refundId}/cancel' }, input: { refundId: `rf-${invoiceId}`, invoiceId } })
    expect((await w.ledger.get('finance', result.receipt))!.undoes).toBe(receipt)
    expect((await w.ledger.undoOf('finance', receipt))!.attemptId).toBe(result.receipt)
    expect(await w.events(scope.runId)).toMatchObject([
      { type: 'action.asked', undoes: null },
      { type: 'action.done', receipt },
      { type: 'action.asked', undoes: receipt, forPerson: 'otto', agentId: null, tool: { kind: 'action', id: 'cancel-refund' } },
      { type: 'action.done', receipt: result.receipt },
    ])
    const [last] = (await w.record.read({ areaId: 'finance', runId: scope.runId, after: 3, limit: 1 }))
    expect(last!.actor).toEqual({ kind: 'person', id: 'otto' })

    expect(await undo(receipt)).toEqual({ kind: 'undone_before', attemptId: result.receipt })
    w.restart()
    expect(await undo(receipt)).toEqual({ kind: 'undone_before', attemptId: result.receipt })
    expect(w.finance.writes).toHaveLength(2)
  })

  test('a field of the answer that says nothing is left out, where the undo does not need it. One that it needs is refused', async () => {
    const note = { type: 'string', nullable: true } as const
    change(({ actions }) => {
      Object.assign(actions['book-refund']!.output!, { properties: { refundId: { type: 'string' }, note } })
      Object.assign(actions['cancel-refund']!.input.properties, { note: { type: 'string' } })
    })
    w.finance.words = { note: null }
    expect((await undo(await receiptOf(book(scope)))).kind).toBe('done')
    expect(Object.keys(w.finance.writes[1]!.input).sort()).toEqual(['invoiceId', 'refundId'])
    // the undo takes "nothing", so it is told
    change(({ actions }) => Object.assign(actions['cancel-refund']!.input.properties, { note }))
    expect((await undo(await receiptOf(book(scope)))).kind).toBe('done')
    expect(w.finance.writes[3]!.input).toMatchObject({ note: null })
    change(({ actions }) => Object.assign(actions['cancel-refund']!.input, { properties: { refundId: { type: 'string' }, invoiceId: { type: 'string' }, note: { type: 'string' } }, required: ['refundId', 'invoiceId', 'note'] }))
    expect(codeOf(await undo(await receiptOf(book(scope))))).toBe('refused bad_input')
    expect(w.finance.writes).toHaveLength(5)
  })

  test('a double click, on two workers: it is taken back once', async () => {
    const receipt = await receiptOf(book(scope))
    const second = new Gateway(w.parts)
    const results = await Promise.all([undo(receipt), second.undo({ areaId: 'finance', attemptId: receipt, person: 'otto' }), undo(receipt)])
    for (const result of results) expect(['done', 'undone_before']).toContain(result.kind)
    expect(w.finance.writes).toHaveLength(2)
  })

  test('a final action is refused, and so are one that did not happen, one that nobody knows about, an undo and a number that is none', async () => {
    const letter = await receiptOf(book(scope, { tool: { kind: 'action', id: 'send-letter' }, input: { invoiceId: 'inv-letter' } }))
    expect(await undo(letter)).toEqual({ kind: 'refused', code: 'cannot_undo', message: 'This action is final. It cannot be taken back.' })

    w.finance.next = ['refuses']
    const failed = book(scope)
    await w.gateway.act(failed)
    const idOf = async (key: string) => ((await w.people.sql`select id from action_attempts where run_id = ${scope.runId} and request_key = ${key}`) as Array<{ id: string }>)[0]!.id
    expect(await undo(await idOf(failed.requestKey))).toMatchObject({ code: 'cannot_undo', message: 'This action did not happen, so there is nothing to take back.' })

    w.finance.next = ['says_yes']
    const unknown = book(scope)
    expect((await w.gateway.act(unknown)).kind).toBe('unknown')
    expect(await undo(await idOf(unknown.requestKey))).toMatchObject({ code: 'cannot_undo', message: 'Nobody knows yet whether this action happened. Say first what became of it.' })

    const undone = await undo(await receiptOf(book(scope)))
    if (undone.kind !== 'done') throw new Error(JSON.stringify(undone))
    expect(codeOf(await undo(undone.receipt))).toBe('refused cannot_undo')
    expect(codeOf(await undo('attempt-none'))).toBe('refused cannot_undo')
    // the attempt of another area is none
    expect(codeOf(await w.gateway.undo({ areaId: 'sales', attemptId: letter, person: 'otto' }))).toBe('refused cannot_undo')
  })

  test('looking at it says what would take it back or why nothing can, and asks nobody', async () => {
    const look = (attemptId: string, areaId = 'finance') => w.gateway.lookAtUndo({ areaId, attemptId })
    const why = async (attemptId: string) => (await look(attemptId))?.why?.reason
    const idOf = async (key: string) => ((await w.people.sql`select id from action_attempts where run_id = ${scope.runId} and request_key = ${key}`) as Array<{ id: string }>)[0]!.id
    const request = book(scope)
    const receipt = await receiptOf(request)
    const { invoiceId } = request.input
    w.trace.length = 0
    expect(await look(receipt)).toMatchObject({ attempt: { attemptId: receipt }, undo: { actionId: 'cancel-refund', input: { refundId: `rf-${invoiceId}`, invoiceId } }, why: null, undoneBy: null })
    expect(w.trace.filter((name) => /^(policy|stops|approvals|system|record)/.test(name))).toEqual([])
    expect(w.finance.writes).toHaveLength(1)
    expect(await look('attempt-none')).toBeNull()
    expect(await look(receipt, 'sales')).toBeNull()

    expect(await why(await receiptOf(book(scope, { tool: { kind: 'action', id: 'send-letter' }, input: { invoiceId: 'inv-letter-2' } })))).toBe('final')
    for (const [next, reason] of [['refuses', 'did_not_happen'], ['says_yes', 'unknown']] as const) {
      w.finance.next = [next]
      const other = book(scope)
      await w.gateway.act(other)
      expect(await why(await idOf(other.requestKey))).toBe(reason)
    }
    const undone = await undo(receipt)
    if (undone.kind !== 'done') throw new Error(JSON.stringify(undone))
    expect((await look(receipt))!.undoneBy).toMatchObject({ attemptId: undone.receipt, state: 'done' })
    expect(await why(undone.receipt)).toBe('is_undo')

    const second = await receiptOf(book(scope))
    change((pkg) => {
      const { input } = pkg.actions['cancel-refund']! as unknown as { input: { properties: object; required: string[] } }
      Object.assign(input, { properties: { ...input.properties, reason: { type: 'string' } }, required: [...input.required, 'reason'] })
    })
    expect(await why(second)).toBe('missing_field')
    change((pkg) => delete pkg.actions['cancel-refund'])
    expect(await why(second)).toBe('not_in_release')
    const { packages } = w.parts
    w.parts.packages = { load: async () => null, active: async () => null }
    w.restart()
    expect(await why(second)).toBe('no_release')
    // what cannot be asked is an error, and no "it cannot be taken back"
    w.parts.packages = packages
    w.broken.add('facts')
    w.restart()
    await expect(look(second)).rejects.toThrow('facts does not answer')
  })

  test('only an operator of this area may, as they are now', async () => {
    const receipt = await receiptOf(book(scope))
    for (const person of ['ada', 'nils', 'nobody']) expect(codeOf(await undo(receipt, person))).toBe('refused not_allowed')
    await w.people.take('otto', 'operator')
    expect(codeOf(await undo(receipt))).toBe('refused not_allowed')
    expect(w.finance.writes).toHaveLength(1)
    // it is in the record who tried
    expect((await eventsOf(`undo:${receipt}`)).map(({ type }) => type)).toEqual(['action.asked', 'action.refused'])
  })

  test('the policy, the state of the entry and the system are asked as for any action', async () => {
    const receipt = await receiptOf(book(scope))
    w.policy = ({ principal, tool }) => ({ allowed: !(principal.kind === 'person' && tool.id === 'cancel-refund'), decidedBy: [], errors: [] })
    expect(await undo(receipt)).toEqual({ kind: 'refused', code: 'not_allowed', message: 'No policy lets you do this.' })
    w.policy = () => ({ allowed: true, decidedBy: [], errors: [] })
    change((pkg) => (pkg.actions['cancel-refund']!.state = 'draft'))
    expect(codeOf(await undo(receipt))).toBe('refused not_approved')
    change((pkg) => (pkg.actions['cancel-refund']!.state = 'approved'))
    w.finance.next = ['refuses']
    expect(codeOf(await undo(receipt))).toBe('refused invoice_closed')
    for (const part of ['policy', 'ledger', 'stops', 'facts', 'record', 'content']) {
      w.broken.add(part)
      expect([part, codeOf(await undo(receipt))]).toEqual([part, 'refused unavailable'])
      w.broken.clear()
    }
    expect(w.finance.writes).toHaveLength(2)
    // it failed before, so it can be tried again
    expect(codeOf(await undo(receipt))).toBe('done')
  })

  test('a stop of the workflow does not keep a person from taking back what it did; one of the area does', async () => {
    const receipt = await receiptOf(book(scope))
    w.stop = (question) => (question.workflowId || question.runId ? { ...STOP, covers: 'workflow', id: 'refund' } : null)
    expect(codeOf(await w.gateway.act(book(scope)))).toBe('refused stopped')
    const all = w.stop
    w.stop = () => STOP
    expect(codeOf(await undo(receipt))).toBe('refused stopped')
    w.stop = all
    expect(codeOf(await undo(receipt))).toBe('done')
  })

  test('after the run is over, and with a release that was taken back, whose runs are stopped until an operator lets them go on', async () => {
    const receipt = await receiptOf(book(scope))
    await w.people.sql`update runs set state = 'done', started_at = now(), ended_at = now() where id = ${scope.runId}`
    await w.people.sql`update releases set state = 'revoked' where area_id = 'finance'`
    try {
      // what the program sets when a key is revoked. The stop is the whole answer, so nothing else may hold the run back after it
      w.stop = (question) => (question.runId ? { ...STOP, covers: 'release', id: 'release-1' } : null)
      const next = book(scope, { requestKey: 'again' })
      expect(codeOf(await w.gateway.act(next))).toBe('refused stopped')
      expect(codeOf(await undo(receipt))).toBe('done')
      w.stop = () => null
      expect(codeOf(await w.gateway.act(next))).toBe('done')
    } finally {
      w.stop = () => null
      await w.people.sql`update releases set state = 'installed' where area_id = 'finance'`
    }
  })

  test('an undo that needs a yes: another person gives it, also after the run, and the operator asks again', async () => {
    change((pkg) => (pkg.actions['cancel-refund']!.approval = { when: 'always', by: 'role:operator', deadline: '24h' } as never))
    await w.people.give('ben', 'operator')
    const receipt = await receiptOf(book(scope))
    await w.people.sql`update runs set state = 'done', started_at = now(), ended_at = now() where id = ${scope.runId}`
    const waiting = await undo(receipt)
    if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
    expect(await undo(receipt)).toEqual(waiting)
    // the end of the run takes back what the run asked for, and not this
    await w.people.approvals.withdraw('finance', scope.runId, 'The run is over.')
    expect(await undo(receipt)).toEqual(waiting)
    const decide = (person: string) => w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person, answer: 'yes', reason: null })
    expect((await decide('otto')).kind).not.toBe('taken')
    expect((await decide('ben')).kind).toBe('taken')
    expect(codeOf(await undo(receipt))).toBe('done')
    expect(codeOf(await undo(receipt))).toBe('undone_before')
    await w.people.take('ben', 'operator')
  })

  test('nobody answered in time: the operator can ask once more. A no holds, however often they ask', async () => {
    change((pkg) => (pkg.actions['cancel-refund']!.approval = { when: 'always', by: 'role:operator', deadline: '24h' } as never))
    await w.people.give('ben', 'operator')
    const receipt = await receiptOf(book(scope))
    const asked = async () => {
      const waiting = await undo(receipt)
      if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
      return waiting.approvalId
    }
    const first = await asked()
    await w.people.sql`update approvals set state = 'over', next_at = null, ended_at = now() where id = ${first}`
    const second = await asked()
    expect(second).not.toBe(first)
    expect(await asked()).toBe(second)
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: second, person: 'ben', answer: 'no', reason: 'The customer has the money.' })).kind).toBe('taken')
    for (let time = 0; time < 2; time++) expect(await undo(receipt)).toMatchObject({ kind: 'refused', code: 'approval_refused', message: 'A person said no: "The customer has the money.".', said: { by: 'person' } })
    expect(w.finance.writes).toHaveLength(1)
    await w.people.take('ben', 'operator')
  })

  test('the answer of the action was lost: what the undo needs is said, and nothing is guessed', async () => {
    w.finance.words = { refundId: 7 }
    const receipt = await receiptOf(book(scope))
    expect(await undo(receipt)).toEqual({ kind: 'refused', code: 'cannot_undo', message: 'To take it back, "cancel-refund" needs "refundId", and neither the input nor the answer of the action has it.' })
    expect(w.finance.writes).toHaveLength(1)
  })

  test('somebody canceled it by the same action already: it was done before', async () => {
    change((pkg) => pkg.agents['refund-agent']!.tools.push('action:cancel-refund'))
    const request = book(scope)
    const receipt = await receiptOf(request)
    const input = { refundId: `rf-${request.input.invoiceId}`, invoiceId: request.input.invoiceId! }
    const canceled = await receiptOf(book(scope, { requestKey: 'cancel', tool: { kind: 'action', id: 'cancel-refund' }, input }))
    expect(await undo(receipt)).toEqual({ kind: 'undone_before', attemptId: canceled })
    expect(w.finance.writes).toHaveLength(2)
  })

  test('somebody has it open there: whoever presses the button hears it at once, and can press it again when it is closed', async () => {
    const receipt = await receiptOf(book(scope))
    w.finance.next = ['is_open', 'is_open']
    for (let time = 0; time < 2; time++) expect(await undo(receipt)).toEqual({ kind: 'failed', code: 'in_use', message: expect.stringContaining('Opened by') })
    expect(await undo(receipt)).toMatchObject({ kind: 'done' })
    expect(w.finance.writes).toHaveLength(4)
  })

  test('a call of an undo that is lost is unknown, and a second one does not send it again', async () => {
    const receipt = await receiptOf(book(scope))
    w.finance.next = ['loses_call']
    w.finance.onWrite = () => void (w.finance.readsFail = { kind: 'not_known', code: 'timeout', message: 'No answer.' })
    const first = await undo(receipt)
    expect(first.kind).toBe('unknown')
    expect(await undo(receipt)).toEqual(first)
    expect(w.finance.writes).toHaveLength(2)
  })

  test('hidden values go to the system as they are, and are shown to nobody', async () => {
    const iban = 'DE89370400440532013000'
    const receipt = await receiptOf(book(scope, { invoiceId: iban, requestKey: 'work/hidden' }))
    expect(codeOf(await undo(receipt))).toBe('done')
    expect(w.finance.writes[1]!.input).toEqual({ refundId: `rf-${iban}`, invoiceId: iban })
    expect(JSON.stringify(await w.events(scope.runId))).not.toContain(iban)
  })

  test('a run cannot ask for an undo with a key of its own making', async () => {
    await expect(w.gateway.act(book(scope, { requestKey: 'undo:attempt-1' }))).rejects.toThrow('`undo`')
  })
})

describe('reading', () => {
  const read = (invoiceId: string, change: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `read/${invoiceId}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'reader', forPerson: null, observationIds: [], ...change })

  test('what was seen is kept and has a receipt; hidden values are signs', async () => {
    w.finance.version = 'v7'
    w.finance.invoices.set('inv-r1', { invoiceId: 'inv-r1', amount: '12.00', iban: 'DE89370400440532013000', extra: 'not in the schema' })
    const result = await w.gateway.act(read('inv-r1'))
    expect(result).toMatchObject({ kind: 'done', output: { invoiceId: 'inv-r1', amount: '12.00', iban: expect.stringMatching(/^\[iban 1 /) } })
    expect(JSON.stringify(result)).not.toContain('not in the schema')
    expect((await eventsOf('read/inv-r1')).map(({ type }) => type)).toEqual(['action.asked', 'content.checked', 'action.done'])
    // the ledger has nothing to do with it
    expect(w.trace.filter((name) => name.startsWith('ledger.') || name.startsWith('approvals.'))).toEqual([])
  })

  test('the system says no, does not answer, or answers in another shape', async () => {
    expect(await w.gateway.act(read('inv-none'))).toEqual({ kind: 'refused', code: 'not_there', message: 'There is no invoice inv-none.', said: { by: 'system', words: 'There is no invoice inv-none.' } })
    w.finance.invoices.set('inv-r2', { invoiceId: 'inv-r2', amount: 'a lot' })
    expect(codeOf(await w.gateway.act(read('inv-r2')))).toBe('failed wrong_shape')
    w.finance.readsFail = { kind: 'not_sent', code: 'no_connection', message: 'No connection.' }
    expect(codeOf(await w.gateway.act(read('inv-r2')))).toBe('failed no_connection')
  })

  test('a read of rows that finds none is an answer, and a service that says "null" gives another shape', async () => {
    w.finance.saysNothing = true
    expect(codeOf(await w.gateway.act(read('inv-r4')))).toBe('failed wrong_shape')
    const calls: Read['call'][] = [{ table: 'finance.invoices', columns: { invoiceId: 'id' }, limit: 1 }, { query: 'select id as "invoiceId" from finance.invoices where id = :invoiceId', limit: 1 }]
    for (const [i, call] of calls.entries()) {
      w.package.reads['get-invoice']!.call = call
      w.restart()
      expect(await w.gateway.act(read('inv-r4', { requestKey: `read/rows-${i}` }))).toMatchObject({ kind: 'done', output: null })
    }
    // "query" is also what stands behind "?" in an address
    w.package.reads['get-invoice']!.call = { method: 'GET', path: '/invoices', query: { id: '${input.invoiceId}' } }
    w.restart()
    expect(codeOf(await w.gateway.act(read('inv-r4', { requestKey: 'read/address' })))).toBe('failed wrong_shape')
  })

  test('steps 1 to 6 refuse a read too, and the system is not asked', async () => {
    w.finance.invoices.set('inv-r3', { invoiceId: 'inv-r3', amount: '1.00' })
    w.stop = () => STOP
    expect(codeOf(await w.gateway.act(read('inv-r3')))).toBe('refused stopped')
    w.stop = () => null
    expect(codeOf(await w.gateway.act(read('inv-r3', { agentId: 'second-agent' })))).toBe('refused not_named')
    expect(codeOf(await w.gateway.act(read('inv-r3', { forPerson: 'nils' })))).toBe('refused not_valid')
    expect(codeOf(await w.gateway.act(read('inv-r3', { input: { invoiceId: 'inv-r3', all: true } })))).toBe('refused bad_input')
    w.policy = () => ({ allowed: false, decidedBy: [], errors: [] })
    expect(codeOf(await w.gateway.act(read('inv-r3')))).toBe('refused not_allowed')
    change((pkg) => (pkg.reads['get-invoice']!.state = 'draft'))
    expect(codeOf(await w.gateway.act(read('inv-r3')))).toBe('refused not_approved')
    expect(w.finance.reads).toHaveLength(0)
  })

  test('what was seen cannot be kept: nobody gets it, because no decision could rest on it', async () => {
    w.finance.invoices.set('inv-r4', { invoiceId: 'inv-r4', amount: '1.00' })
    w.broken.add('observations.keep')
    expect(codeOf(await w.gateway.act(read('inv-r4')))).toBe('refused unavailable')
  })

  test('a check of the content that refuses the answer: it is not shown', async () => {
    w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, from_outside: { ...DEFAULT_CONTENT_POLICY.places.from_outside, iban: 'refuse' } } }
    w.finance.invoices.set('inv-r5', { invoiceId: 'inv-r5', amount: '1.00', iban: 'DE89370400440532013000' })
    const result = await w.gateway.act(read('inv-r5'))
    expect(codeOf(result)).toBe('refused content')
    expect(JSON.stringify([result, await w.events(scope.runId)])).not.toContain('DE89')
  })
})
