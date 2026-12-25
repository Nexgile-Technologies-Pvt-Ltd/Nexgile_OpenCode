/**
 * Reads and actions that a function of an action worker does (ADK-4), through all checks of the gateway: the run waits for a worker and not
 * the other way round, and an action happens once.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type ActionRequest, type ActionResult, type JsonObject, type RunScope, workerSignal } from '../../contracts/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { breaking, failure, output, WorkersWorld } from '../../workers/__tests__/world.ts'
import { type SaidEnd, WorkerConnector, type WorkerExchange, type WorkerKey } from '../../workers/index.ts'
import { READ_WITHIN_MS, WRITE_WITHIN_MS } from '../systems.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

const INVOICE = { name: 'invoice', version: '1', kind: 'read' } as const
const REFUND = { name: 'refund', version: '1', kind: 'read' } as const
const BOOK = { name: 'book', version: '1', kind: 'action' } as const
const CANCEL = { name: 'cancel', version: '1', kind: 'action' } as const
const ALL = [INVOICE, REFUND, BOOK, CANCEL]

let w: GatewayWorld
let workers: WorkersWorld
let exchange: WorkerExchange
let key: WorkerKey
let scope: RunScope
/** What the functions of the customer did, and what they know. */
const did: Array<{ name: string; input: JsonObject; key: string; timeoutMs: number }> = []
const tickets: string[] = []
const refunds = new Map<string, string>()
let next: Array<(work: () => SaidEnd) => Promise<SaidEnd | null> | SaidEnd | null>
let working: Array<ReturnType<WorkersWorld['worker']>> = []

function work(functions: Parameters<WorkersWorld['worker']>[2] = ALL): void {
  working.push(
    workers.worker(exchange, key, functions, (call) => {
      const { name, input } = call
      did.push(call)
      tickets.push(call.ticket)
      const id = String(input.invoiceId ?? input.refundId)
      const ends: Record<string, () => SaidEnd> = {
        invoice: () => output({ invoiceId: id, amount: '20.00' }),
        refund: () => output({ status: refunds.get(id) ?? 'none' }),
        book: () => (refunds.set(id, 'booked'), output({ refundId: id })),
        cancel: () => (refunds.set(id, 'canceled'), output({ refundId: id })),
      }
      return (next.shift() ?? ((end) => end()))(ends[name]!)
    }),
  )
}
const nobodyWorks = async () => void (await Promise.all(working.splice(0).map((one) => one.stop())))

beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  workers = await WorkersWorld.on(w.people.t, 'ledgerly')
  key = await workers.key()
})
afterAll(async () => {
  await nobodyWorks()
  await workers.stop()
  await w.drop()
})
beforeEach(async () => {
  await nobodyWorks()
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  w.package.connections!.connections.ledgerly = { kind: 'worker', access: 'itself' } as never
  const { reads, actions } = w.package
  for (const [tool, { name, version }] of [[reads['get-invoice']!, INVOICE], [reads['get-refund']!, REFUND], [actions['book-refund']!, BOOK], [actions['cancel-refund']!, CANCEL]] as const) tool.call = { function: name, version }
  await openConnections(w.people.t.store, 'finance', w.package)
  await workers.sql`delete from worker_calls`
  await workers.sql`delete from workers`
  workers.stopped.clear()
  exchange = workers.exchange()
  const connector = new WorkerConnector(exchange, 1_000)
  w.parts.connectors = { of: async (_, name) => (name === 'ledgerly' ? connector : null) }
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  next = []
  for (const list of [w.trace, workers.signals, did, tickets]) list.length = 0
})

const act = (request: ActionRequest, signal?: AbortSignal): Promise<ActionResult> => w.gateway.act(request, signal)
const invoice = (): ActionRequest => ({ scope, requestKey: `read/${crypto.randomUUID()}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const typesOf = async () => (await w.events(scope.runId)).map(({ type }) => type)
const namesOf = () => did.map(({ name }) => name)
/** The worker is there when the exchange has heard from it once. */
async function comes(): Promise<void> {
  const until = performance.now() + 5_000
  while ((await exchange.here('finance', 'ledgerly')).length === 0) {
    if (performance.now() > until) throw new Error('no worker came')
    await Bun.sleep(10)
  }
}
/** Waits until the run hears that it may ask again. */
async function invited(result: ActionResult): Promise<void> {
  if (result.kind !== 'needs_worker') throw new Error(JSON.stringify(result))
  const until = performance.now() + 5_000
  while (!workers.signals.some(({ name, runId }) => runId === scope.runId && name === workerSignal(result.waitId))) {
    if (performance.now() > until) throw new Error('the run hears nothing')
    await Bun.sleep(10)
  }
}

test('a read and an action are done by functions of the customer, and the action is looked at by one too', async () => {
  work()
  await comes()
  const read = invoice()
  expect(await act(read)).toMatchObject({ kind: 'done', output: { invoiceId: 'inv-1', amount: '20.00' } })
  const request = book(scope)
  const done = await act(request)
  expect(done).toMatchObject({ kind: 'done', output: { refundId: String(request.input.invoiceId) } })
  expect(namesOf()).toEqual(['invoice', 'book', 'refund'])
  // the wait for a worker takes nothing of the time that a function has
  expect(did.map(({ timeoutMs }) => timeoutMs >= READ_WITHIN_MS)).toEqual([true, true, true])
  expect(did[1]!.timeoutMs).toBeGreaterThanOrEqual(WRITE_WITHIN_MS)
  // the function gets the key of the action, whatever the package says about headers
  expect(did[1]!.key).toMatch(/^[\w:.-]{20,}$/)
  expect(did[1]!.input).toEqual({ invoiceId: request.input.invoiceId!, amount: '100.00' })
  // the same request again: no second call
  expect(await act(request)).toEqual(done)
  expect(namesOf()).toHaveLength(3)
})

test('our own database breaks at any question of the call, of the look or of both: done, and booked once', async () => {
  work()
  await comes()
  const connectorOver = (at: number, times: number, isDone: boolean) => {
    const broken = breaking(exchange, at, { times, isDone })
    const connector = new WorkerConnector(broken.exchange, 1_000)
    w.parts.connectors = { of: async () => connector }
    w.restart()
    return broken.asked
  }
  const asked = connectorOver(-1, 0, false)
  expect((await act(book(scope))).kind).toBe('done')
  // is a worker there, the call, what became of it, and the read of the check
  expect(asked.filter((name) => name !== 'isThere')).toEqual(['ask', 'wait', 'became', 'ask', 'wait', 'forget'])
  did.length = 0
  let count = 0
  for (const [times, isDone] of [[1, false], [1, true], [4, false]] as const) for (const at of asked.keys()) {
    connectorOver(at, times, isDone)
    const request = book(scope, { amount: '1.00' })
    let result = await act(request)
    // before anything has left, whoever asks hears "not now"
    for (let tries = 0; result.kind === 'refused' && result.code === 'unavailable' && tries < 5; tries++) {
      expect(namesOf().filter((name) => name === 'book')).toHaveLength(count)
      result = await act(request)
    }
    expect([asked[at], times, isDone, result]).toEqual([asked[at], times, isDone, expect.objectContaining({ kind: 'done' })])
    expect(namesOf().filter((name) => name === 'book')).toHaveLength(++count)
  }
}, 60_000)

test('without a worker, the run waits before anybody is asked for an approval and before anything is claimed', async () => {
  const request = book(scope, { amount: '600.00' })
  const waits = await act(request)
  expect(waits).toEqual({ kind: 'needs_worker', waitId: expect.any(String) })
  expect(w.trace.filter((part) => /^(approvals\.request|ledger\.claim)/.test(part))).toEqual([])
  expect(await w.attempts(scope)).toEqual([])
  expect(await typesOf()).toEqual(['action.asked'])
  // it does not lose its place when it asks again
  expect(await act(request)).toEqual(waits)
  work()
  await invited(waits)
  const asked = await act(request)
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  // the worker is gone by the time that the person has said yes
  await nobodyWorks()
  await workers.sql`delete from workers`
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: asked.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
  const approved = { ...request, approvalId: asked.approvalId }
  workers.signals.length = 0
  const again = await act(approved)
  expect(again.kind).toBe('needs_worker')
  expect(did).toEqual([])
  work()
  await invited(again)
  expect(codeOf(await act(approved))).toBe('done')
  expect(namesOf()).toEqual(['book', 'refund'])
  expect(await w.attempts(scope)).toMatchObject([{ state: 'done' }])
})

test('a worker that offers another version, or that takes another input, is not there for this tool', async () => {
  work([{ ...BOOK, version: '2' }, { ...INVOICE, input: { type: 'object', properties: { number: { type: 'string' } }, required: ['number'] } }])
  await comes()
  for (const request of [book(scope), invoice()]) expect(await act(request)).toMatchObject({ kind: 'needs_worker' })
  expect(did).toEqual([])
})

test('nobody has a place for it for a long time: nothing happened, and the approval holds for the next attempt', async () => {
  work([BOOK, REFUND])
  await comes()
  await nobodyWorks()
  const request = book(scope, { amount: '600.00' })
  const asked = await act(request)
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  await w.people.approvals.decide({ areaId: 'finance', approvalId: asked.approvalId, person: 'ben', answer: 'yes', reason: null })
  const approved = { ...request, approvalId: asked.approvalId }
  // it is known, and takes nothing in time
  const waits = await act(approved)
  expect(waits.kind).toBe('needs_worker')
  expect(did).toEqual([])
  expect(await w.attempts(scope)).toMatchObject([{ state: 'failed' }])
  work()
  await invited(waits)
  expect(codeOf(await act(approved))).toBe('done')
  expect(await w.attempts(scope)).toMatchObject([{ state: 'failed' }, { state: 'done' }])
  expect(namesOf()).toEqual(['book', 'refund'])
})

test.each([[false], [true]])('nobody took it, and the first try to ask ended without a word (taken back: %p): the run waits for a worker too, and does not end', async (isDone) => {
  work()
  await comes()
  await nobodyWorks()
  const cut = (at: number) => {
    const broken = breaking(exchange, at, { isDone, error: new Error('cut') })
    const connector = new WorkerConnector(broken.exchange, 200)
    w.parts.connectors = { of: async () => connector }
    w.restart()
    return broken.asked
  }
  const asked = cut(-1)
  expect((await act(book(scope))).kind).toBe('needs_worker')
  await workers.sql`delete from worker_calls`
  const askedNow = cut(asked.indexOf('withdraw'))
  const request = book(scope)
  const waits = await act(request)
  // the second try for the same attempt says what holds for both
  expect(askedNow.filter((name) => name === 'ask')).toHaveLength(2)
  expect(waits.kind).toBe('needs_worker')
  expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['failed', 'failed'])
  expect(did).toEqual([])
  work()
  await invited(waits)
  expect(codeOf(await act(request))).toBe('done')
  expect(namesOf()).toEqual(['book', 'refund'])
})

test('a read that nobody takes waits in the same way, and one that fails says so', async () => {
  work([INVOICE])
  await comes()
  next = [() => failure('no_number', { again: false }), () => failure('down')]
  expect(await act(invoice())).toMatchObject({ kind: 'refused', code: 'no_number' })
  expect(await act(invoice())).toMatchObject({ kind: 'failed', code: 'down' })
  await nobodyWorks()
  const request = invoice()
  const waits = await act(request)
  expect(waits.kind).toBe('needs_worker')
  work()
  await invited(waits)
  expect(codeOf(await act(request))).toBe('done')
})

test('the function books and its worker is lost: the look at the refund says that it happened', async () => {
  work()
  await comes()
  next = [(end) => (end(), null)]
  const silent = act(book(scope))
  while (did.length === 0) await Bun.sleep(10)
  workers.forward(130_000)
  await exchange.round()
  workers.forward(130_000)
  await exchange.round()
  expect(await silent).toMatchObject({ kind: 'done' })
  expect(namesOf()).toEqual(['book', 'refund'])
})

test('the worker was only cut off: its answer counts when it is back, and the look shows what it says', async () => {
  work()
  await comes()
  // the first look finds nothing yet
  next = [() => null, async () => (await exchange.result(key, tickets[0]!, output({ refundId: 'late' })), output({ status: 'none' })), (end) => (refunds.set(String(did[0]!.input.invoiceId), 'booked'), end())]
  const silent = act(book(scope))
  while (did.length === 0) await Bun.sleep(10)
  workers.forward(130_000)
  await exchange.round()
  workers.forward(130_000)
  await exchange.round()
  expect(await silent).toMatchObject({ kind: 'done', output: { refundId: 'late' } })
  expect(namesOf()).toEqual(['book', 'refund', 'refund'])
})

test('the worker was only cut off and says that it did it, and nothing ever shows it: a person decides, and the key does not go to another attempt', async () => {
  work()
  await comes()
  next = [() => null, async () => (await exchange.result(key, tickets[0]!, output({ refundId: 'late' })), output({ status: 'none' }))]
  const request = book(scope)
  const silent = act(request)
  while (did.length === 0) await Bun.sleep(10)
  workers.forward(130_000)
  await exchange.round()
  workers.forward(130_000)
  await exchange.round()
  expect(await silent).toMatchObject({ kind: 'unknown' })
  expect(await w.attempts(scope)).toMatchObject([{ state: 'unknown' }])
  expect(await act(request)).toMatchObject({ kind: 'unknown' })
  expect(namesOf().filter((name) => name === 'book')).toHaveLength(1)
})

test('a stop in the last moment: the call is held back before it begins, and leaves when the stop is over', async () => {
  const request = book(scope)
  work([])
  await comes()
  await nobodyWorks()
  // a worker that is known offers it
  expect(await workers.next(exchange, key, ALL)).toBeNull()
  const result = act(request)
  let given = null
  while (given === null) given = await workers.next(exchange, key, [BOOK], { waitMs: 500 })
  workers.stopped.add('ledgerly')
  w.stop = () => STOP
  expect(await exchange.alive(key, given.ticket)).toBe('canceled')
  expect(await result).toMatchObject({ kind: 'refused', code: 'stopped' })
  expect(did).toEqual([])
  workers.stopped.clear()
  w.stop = () => null
  work()
  expect(codeOf(await act(request))).toBe('done')
  expect(namesOf()).toEqual(['book', 'refund'])
})

test('data that a function read is read again before an action rests on it, and the run waits when no worker can', async () => {
  work()
  await comes()
  const seen = await act(invoice())
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  const request = book(scope, { observationIds: [seen.receipt] })
  await nobodyWorks()
  await workers.sql`delete from workers`
  work([BOOK])
  await comes()
  const waits = await act(request)
  expect(waits.kind).toBe('needs_worker')
  expect(namesOf()).toEqual(['invoice'])
  // it heard that before it gave out a call that nobody takes
  expect((await workers.sql`select state from worker_calls`) as unknown).toEqual([{ state: 'wanted' }])
  // both have one name, so one at a time
  await nobodyWorks()
  work()
  await invited(waits)
  // the one that reads is known, and takes nothing in time
  await nobodyWorks()
  workers.signals.length = 0
  const again = await act(request)
  expect(again.kind).toBe('needs_worker')
  expect(namesOf()).toEqual(['invoice'])
  work()
  await invited(again)
  expect(codeOf(await act(request))).toBe('done')
  expect(namesOf()).toEqual(['invoice', 'invoice', 'book', 'refund'])
})

test('an operator takes it back when a worker is there, and hears it when none is', async () => {
  work()
  await comes()
  const request = book(scope)
  const booked = await act(request)
  if (booked.kind !== 'done') throw new Error(JSON.stringify(booked))
  await nobodyWorks()
  await workers.sql`delete from workers`
  await workers.sql`update runs set state = 'done', ended_at = now() where id = ${scope.runId}`
  const undo = () => w.gateway.undo({ areaId: 'finance', attemptId: booked.receipt, person: 'otto' })
  expect(await undo()).toMatchObject({ kind: 'refused', code: 'unavailable', message: 'No action worker is there now that can take this back. Try it again when one is.' })
  work()
  await comes()
  expect(codeOf((await undo()) as ActionResult)).toBe('done')
  expect(refunds.get(String(request.input.invoiceId))).toBe('canceled')
})

test('whoever decides about an approval looks at the data again with the function, and hears it when no worker can read it', async () => {
  work()
  await comes()
  const seen = await act(invoice())
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  const request = book(scope, { amount: '600.00', observationIds: [seen.receipt] })
  const asked = await act(request)
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  const look = () => w.gateway.lookAgain({ areaId: 'finance', approvalId: asked.approvalId })
  expect(await look()).toEqual({ kind: 'same' })
  await nobodyWorks()
  await workers.sql`delete from workers`
  expect(await look()).toEqual({ kind: 'refused', code: 'unavailable', message: 'No action worker is there now that can read it again. Look once more when one is.' })
  // that says nothing to the approval, and the run gets what it needs after the yes
  await w.people.approvals.decide({ areaId: 'finance', approvalId: asked.approvalId, person: 'ben', answer: 'yes', reason: null })
  const waits = await act({ ...request, approvalId: asked.approvalId })
  expect(waits.kind).toBe('needs_worker')
  work()
  await invited(waits)
  expect(codeOf(await act({ ...request, approvalId: asked.approvalId }))).toBe('done')
})

test('after a restore the exchange does not know what a worker had: the function is not asked once more for the same attempt', async () => {
  work()
  await comes()
  const request = book(scope)
  const closing = new AbortController()
  next = [() => null]
  const cut = w.restart({ closing: closing.signal }).act(request).catch(() => null)
  while (did.length === 0) await Bun.sleep(10)
  closing.abort(new Error('the program ends'))
  await cut
  expect(await w.attempts(scope)).toMatchObject([{ state: 'sent' }])
  await workers.sql`delete from worker_calls`
  await workers.sql`insert into recoveries (area_id, id, why, began_at, opened_at, opened_by, look_until) values ('finance', 'restore-1', 'older', now(), now(), 'otto', ${new Date(w.people.clock.now().getTime() + 24 * 3_600_000)})`
  try {
    w.restart()
    expect(await act(request)).toMatchObject({ kind: 'refused', code: 'unavailable' })
    expect(namesOf().filter((name) => name === 'book')).toHaveLength(1)
    // the look found nothing, and the area is open: now it is a new attempt
    expect(codeOf(await act(request))).toBe('done')
    expect(namesOf().filter((name) => name === 'book')).toHaveLength(2)
  } finally {
    await workers.sql`delete from recoveries`
  }
})
