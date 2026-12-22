/**
 * The page's side of the contracts worker (DSI-1): one task at a time and the newest of each lane, a task that throws,
 * a worker that does not start or does not answer; and the tasks themselves (`contract-tasks.ts`): the findings, the
 * routes, one route, and which other files a contract refers to.
 */
import { describe, expect, test } from 'bun:test'
import { runContractTask } from '../contract-tasks'
import { ContractWorkFailed, createContractClient, type ContractReply, type ContractRequest, type ContractTask, type ContractWorkerLike } from '../worker-client'

type Behaviour = (request: ContractRequest) => ContractReply | 'silent' | 'crash'

export function fakeWorkers(behave: Behaviour = ({ id, task }) => ({ id, ok: true, result: runContractTask(task) })) {
  const made: Array<ContractWorkerLike & { terminated: boolean; asked: ContractTask[] }> = []
  const createWorker = () => {
    const worker = {
      onmessage: null as ContractWorkerLike['onmessage'],
      onerror: null as ContractWorkerLike['onerror'],
      terminated: false,
      asked: [] as ContractTask[],
      postMessage(request: ContractRequest) {
        worker.asked.push(request.task)
        queueMicrotask(() => {
          if (worker.terminated) return
          const answer = behave(request)
          if (answer === 'crash') worker.onerror?.({})
          else if (answer !== 'silent') worker.onmessage?.({ data: answer })
        })
      },
      terminate() {
        worker.terminated = true
      },
    }
    made.push(worker)
    return worker
  }
  return { createWorker, made }
}

const TEXT = `openapi: 3.1.0
info: { title: Orders, version: "1" }
paths:
  /orders:
    get:
      operationId: listOrders
      summary: List the orders
      responses:
        "200":
          description: The orders
          content:
            application/json:
              schema: { $ref: "./items.yaml#/components/schemas/Orders" }
`
const ITEMS = `openapi: 3.1.0
info: { title: Items, version: "1" }
paths: {}
components:
  schemas:
    Orders:
      type: array
      items: { $ref: "../../stock/api/stock.yaml#/components/schemas/Item" }
`
const STOCK = `openapi: 3.1.0
info: { title: Stock, version: "1" }
paths: {}
components:
  schemas:
    Item: { type: object, required: [sku], properties: { sku: { type: string } } }
`
const PATH = 'orders/api/orders.yaml'
const task = (name: 'check' | 'outline', others: Array<[string, string]> = [], text = TEXT) => (name === 'check' ? { task: name, name: 'orders.yaml', path: PATH, text, others } : { task: name, path: PATH, text, others })
const outline = (text = TEXT) => ({ task: 'outline' as const, path: PATH, text, others: [] })
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error)

describe('the client', () => {
  test('one task at a time; a newer one of the same lane takes the place of the one that waits', async () => {
    const { createWorker, made } = fakeWorkers()
    const client = createContractClient({ createWorker })
    const results = await Promise.all([client.run(outline('a: 1'), 'x'), client.run(outline('a: 2'), 'x'), client.run(outline('a: 3'), 'x'), client.run(outline('b: 1'), 'y')])
    expect(results.map((r) => r !== undefined)).toEqual([true, false, true, true])
    expect(made).toHaveLength(1)
    expect(made[0]!.asked.map((t) => t.text)).toEqual(['a: 1', 'a: 3', 'b: 1'])
    client.dispose()
    expect(made[0]!.terminated).toBe(true)
  })

  test('a task that throws is refused with the name of the error, and the same worker goes on', async () => {
    let bad = true
    const { createWorker, made } = fakeWorkers(({ id, task }) => (bad ? { id, ok: false, error: 'RangeError' } : { id, ok: true, result: runContractTask(task) }))
    const client = createContractClient({ createWorker })
    const error = await failure(client.run(outline()))
    expect(error).toBeInstanceOf(ContractWorkFailed)
    expect(error).toMatchObject({ reason: 'threw', errorName: 'RangeError', code: 'threw' })
    bad = false
    expect(await client.run(outline())).toBeDefined()
    expect(made).toHaveLength(1)
  })

  test('a worker that crashes, does not start or does not answer in time is ended; the next task gets a new one', async () => {
    let behave: Behaviour = () => 'crash'
    const { createWorker, made } = fakeWorkers((request) => behave(request))
    const client = createContractClient({ createWorker, limitMs: 20 })
    expect(await failure(client.run(outline()))).toMatchObject({ reason: 'start' })
    expect(made[0]!.terminated).toBe(true)
    behave = ({ id, task }) => (task.text === 'slow: 1' ? 'silent' : { id, ok: true, result: runContractTask(task) })
    // the one that waits behind a hanging task is not lost with it
    const hanging = failure(client.run(outline('slow: 1'), 'a'))
    const waits = client.run(outline(), 'b')
    expect(await hanging).toMatchObject({ reason: 'timeout' })
    expect(made[1]!.terminated).toBe(true)
    expect(await waits).toBeDefined()
    expect(made).toHaveLength(3)
    for (const createWorker of [() => null, () => { throw new Error('blocked by the policy') }]) expect(await failure(createContractClient({ createWorker }).run(outline()))).toMatchObject({ reason: 'start' })
  })

  test('after the page has left nothing is refused: what runs and what waits answer undefined', async () => {
    const { createWorker } = fakeWorkers(() => 'silent')
    const client = createContractClient({ createWorker })
    const both = Promise.all([client.run(outline(), 'a'), client.run(outline(), 'b')])
    client.dispose()
    expect(await both).toEqual([undefined, undefined])
  })
})

describe('the tasks', () => {
  test('a contract says which files it refers to, those of the files it got too, until none is missing', () => {
    const first = runContractTask(task('outline')) as { missing: string[] }
    expect(first.missing).toEqual(['orders/api/items.yaml'])
    const second = runContractTask(task('outline', [['orders/api/items.yaml', ITEMS]])) as { missing: string[] }
    expect(second.missing).toEqual(['stock/api/stock.yaml'])
    const all: Array<[string, string]> = [['orders/api/items.yaml', ITEMS], ['stock/api/stock.yaml', STOCK]]
    const done = runContractTask(task('outline', all)) as { missing: string[]; outline: { title: string; routes: Array<{ id: string }> } }
    expect(done.missing).toEqual([])
    expect(done.outline.title).toBe('Orders')
    expect(done.outline.routes.map((r) => r.id)).toEqual(['GET /orders'])
    // one route is written out with the fields of the other files
    const route = runContractTask({ task: 'route', route: 'GET /orders', path: PATH, text: TEXT, others: all })
    expect(JSON.stringify(route)).toContain('"name":"sku"')
    expect(runContractTask({ task: 'route', route: 'GET /nowhere', path: PATH, text: TEXT, others: all })).toBeNull()
  })

  test('the findings name the line; a text that is no contract has no routes', () => {
    const found = runContractTask(task('check', [], TEXT.replace('      responses:', '      answers:'))) as { findings: Array<{ line: number; file: string; document?: string }> }
    expect(found.findings.length).toBeGreaterThan(0)
    expect(found.findings[0]).toMatchObject({ file: 'contract', document: 'orders.yaml' })
    expect(found.findings[0]!.line).toBeGreaterThan(3)
    expect((runContractTask(task('outline', [], 'just words')) as { outline: unknown }).outline).toBeNull()
    expect((runContractTask(task('outline', [], '')) as { outline: unknown }).outline).toBeNull()
  })
})
