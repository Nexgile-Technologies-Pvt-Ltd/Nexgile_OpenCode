/**
 * The made-up business systems of the agent stack (AFD-5, #1357): each fault of `POST /_dev/faults`, the true state of
 * `GET /_dev/state`, and Ledgerly with its sign-ins, its two refund routes and its description. The server runs alone,
 * on 127.0.0.1, and calls nothing. No test waits for a fixed time: a `late` call is settled by a command.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { connect } from 'node:net'
import { join } from 'node:path'
import { DEV_LEDGERLY, FAKE_BUSINESS_PORT, FAULT_KINDS, FAULTS, LEDGERLY_OPERATIONS, parseArgs, startFakeBusiness, type FakeBusiness } from '../fake-business.ts'
import { cents, FaultQueue, money, readFaultOrder, toJson } from '../fake-business/core.ts'
import { LEDGERLY_SCHEMAS } from '../fake-business/ledgerly.ts'

const ROOT = join(import.meta.dir, '..', '..', '..')
const CLERK = { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk }
const READ_ONLY = { 'x-api-key': DEV_LEDGERLY.apiKeys.readOnly }

let business: FakeBusiness
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
})
afterAll(() => business.stop())
beforeEach(() => business.reset())

interface Got { status: number; headers: Headers; body: any; text: string }

async function ask(url: string, method: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<Got> {
  const answer = await fetch(url, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), signal })
  const text = await answer.text()
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {
    /* not JSON: the text stays */
  }
  return { status: answer.status, headers: answer.headers, body: parsed, text }
}
const ledger = (method: string, path: string, body?: unknown, headers: Record<string, string> = CLERK, signal?: AbortSignal) => ask(`${business.urls.ledgerly}${path}`, method, body, headers, signal)
const dev = (method: string, path: string, body?: unknown) => ask(`${business.url}${path}`, method, body)

/** A call whose path is sent as it is written here: `fetch` resolves `..` before it sends. */
function raw(method: string, path: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const socket = connect(business.port, '127.0.0.1', () => socket.write(`${method} ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Api-Key: ${DEV_LEDGERLY.apiKeys.clerk}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`))
    let text = ''
    socket.on('data', part => (text += part.toString()))
    socket.on('error', reject)
    socket.on('close', () => resolve({ status: Number(text.split(' ')[1]), body: JSON.parse(text.slice(text.indexOf('\r\n\r\n') + 4)) }))
  })
}

let keys = 0
const refund = (amount = '120.00', invoiceId = 'inv-1001', more: Record<string, string> = {}) => ledger('POST', '/refunds', { invoiceId, amount, currency: 'EUR' }, { ...CLERK, 'idempotency-key': `test-${++keys}`, ...more })
const oldRefund = (amount = '120.00', invoiceId = 'inv-1001') => ledger('POST', `/invoices/${invoiceId}/refund`, { amount })
/** The true state: the refunds of an invoice that are booked, apart from the two it starts with. */
const booked = (invoiceId = 'inv-1001') => (business.state().ledgerly as any).refunds.filter((r: any) => r.invoiceId === invoiceId && r.status === 'booked' && r.route !== 'seed')
const lastCall = () => business.calls[business.calls.length - 1]!

async function until(holds: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 5000
  while (!holds()) {
    if (Date.now() > end) throw new Error(`did not happen in 5 seconds: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe('each fault does what the table says', () => {
  it('the table names the seven faults of the issue', () => {
    expect([...FAULT_KINDS]).toEqual(['slow', 'lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'])
    expect(Object.keys(FAULTS)).toEqual([...FAULT_KINDS])
  })

  it('lost_answer: the caller gets no answer, and the refund is booked', async () => {
    business.fault({ fault: 'lost_answer' })
    let failure: unknown = null
    const got = await refund().catch((error: unknown) => {
      failure = error
      return null
    })
    expect(got).toBeNull()
    expect(failure).toBeInstanceOf(Error)
    expect(booked()).toEqual([expect.objectContaining({ amount: '120.00', route: 'refunds', idempotencyKey: `test-${keys}` })])
    expect(lastCall()).toMatchObject({ fault: 'lost_answer', worked: 1, status: 0, key: `test-${keys}`, signIn: 'key' })
    // The next call is answered as usual: the order was for one call
    expect((await ledger('GET', '/invoices/inv-1001')).body).toMatchObject({ refunded: '120.00', refundable: '360.00' })
  })

  it('late: 504 at once, nothing booked yet, and the refund is booked when the time is over', async () => {
    business.fault({ fault: 'late', after_ms: 600_000 })
    const got = await refund()
    expect(got.status).toBe(504)
    expect(got.body.error.code).toBe('gateway_timeout')
    expect(booked()).toEqual([])
    expect(business.state().waiting.late).toBe(1)
    expect(lastCall()).toMatchObject({ fault: 'late', worked: 0, status: 504 })
    expect(business.settle()).toBe(1)
    expect(booked()).toHaveLength(1)
    expect(business.state().waiting.late).toBe(0)
    expect(business.calls.find(c => c.fault === 'late')).toMatchObject({ worked: 1, status: 504 })
    expect(business.settle()).toBe(0)
  })

  it('late: a command can let only some time go by, and the rest of the wait is shorter by it', async () => {
    const { ordered } = (await dev('POST', '/_dev/faults', { fault: 'late', after_ms: 600_000 })).body
    expect(ordered.after_ms).toBe(600_000)
    business.fault({ fault: 'late', after_ms: 60_000 })
    await refund('10.00', 'inv-1001')
    await refund('20.00', 'inv-1001')
    const amounts = () => booked().map((r: any) => r.amount)
    expect((await dev('POST', '/_dev/settle', { within_ms: 30_000 })).body).toEqual({ done: 0 })
    // the second one waits 30 seconds from here on
    expect((await dev('POST', '/_dev/settle', { within_ms: 30_000 })).body).toEqual({ done: 1 })
    expect([amounts(), business.state().waiting.late]).toEqual([['20.00'], 1])
    expect(business.settle(540_000)).toBe(1)
    expect(amounts()).toEqual(['20.00', '10.00'])
    for (const wrong of [{ within_ms: -1 }, { within_ms: '5' }, { within: 5 }, [], '{']) expect((await dev('POST', '/_dev/settle', wrong)).status).toBe(400)
  })

  it('late: without a command the work is done by itself after after_ms, and the default is 5 seconds', async () => {
    expect(business.fault({ fault: 'late' }).after_ms).toBe(5000)
    business.clearFaults()
    business.fault({ fault: 'late', after_ms: 10 })
    expect((await refund()).status).toBe(504)
    await until(() => booked().length === 1, 'the late refund')
    expect(business.state().waiting.late).toBe(0)
  })

  it('late: the work is refused later as it would be now, and a reset drops work that still waits', async () => {
    business.fault({ fault: 'late', after_ms: 600_000, times: 2 })
    expect((await refund('480.00')).status).toBe(504)
    expect((await refund('480.00')).status).toBe(504)
    business.settle()
    // The second one came too late: the invoice was refunded in full by the first
    expect(booked().map((r: any) => r.amount)).toEqual(['480.00'])
    business.fault({ fault: 'late', after_ms: 600_000 })
    await refund('1.00', 'inv-1002')
    business.reset()
    expect(business.settle()).toBe(0)
    expect(booked('inv-1002')).toEqual([])
  })

  it('twice: a route with a key books once, the old route without a key books twice', async () => {
    business.fault({ fault: 'twice', times: 2 })
    const keyed = await refund('100.00')
    expect(keyed.status).toBe(201)
    expect(keyed.headers.get('idempotent-replayed')).toBeNull()
    expect(booked()).toHaveLength(1)
    expect(lastCall()).toMatchObject({ fault: 'twice', worked: 2, status: 201 })

    const old = await oldRefund('100.00')
    expect(old.body).toMatchObject({ ok: true, refund: { amount: '100.00' } })
    expect(booked().map((r: any) => [r.route, r.amount])).toEqual([['refunds', '100.00'], ['invoice_refund', '100.00'], ['invoice_refund', '100.00']])
    expect((await ledger('GET', '/invoices/inv-1001')).body.refunded).toBe('300.00')
  })

  it('slow: the work is done when the call arrives, the answer comes after ms; a caller that gives up changes nothing', async () => {
    business.fault({ fault: 'slow', ms: 600_000 })
    const gaveUp = new AbortController()
    const pending = refund('50.00', 'inv-1001', {}).catch(() => 'gave up')
    const waited = ledger('POST', '/refunds', { invoiceId: 'inv-1002', amount: '1.00', currency: 'EUR' }, { ...CLERK, 'idempotency-key': 'not-slow' }, gaveUp.signal)
    await until(() => booked().length === 1, 'the slow refund')
    expect((await waited).status).toBe(201)
    expect(await Promise.race([pending, Promise.resolve('no answer yet')])).toBe('no answer yet')
    expect(lastCall().fault).toBeNull()
    expect(business.calls.find(c => c.fault === 'slow')).toMatchObject({ worked: 1, status: 0 })
    await business.stop()
    expect(await pending).toBe('gave up')
    business = await startFakeBusiness({ port: 0 })

    business.fault({ fault: 'slow', ms: 30 })
    const started = performance.now()
    expect((await refund('50.00')).status).toBe(201)
    expect(performance.now() - started).toBeGreaterThanOrEqual(25)
  })

  it('error_500 and limit_429: the work is not done, and 429 says how long to wait', async () => {
    business.fault({ fault: 'error_500' })
    const failed = await refund()
    expect(failed.status).toBe(500)
    expect(failed.body.error.code).toBe('internal_error')
    expect(lastCall()).toMatchObject({ fault: 'error_500', worked: 0, status: 500 })

    business.fault({ fault: 'limit_429' })
    business.fault({ fault: 'limit_429', retry_after: 120 })
    const first = await refund()
    expect([first.status, first.headers.get('retry-after'), first.body.error.code]).toEqual([429, '2', 'too_many_requests'])
    expect((await refund()).headers.get('retry-after')).toBe('120')
    expect(booked()).toEqual([])
    expect((await refund()).status).toBe(201)
  })

  it('wrong_shape: the work is done, and the body is not what the description promises', async () => {
    business.fault({ fault: 'wrong_shape' })
    business.fault({ fault: 'wrong_shape', as: 'text' })
    business.fault({ fault: 'wrong_shape', as: 'broken_json' })
    const json = await refund('10.00')
    expect([json.status, json.headers.get('content-type')]).toEqual([200, 'application/json; charset=utf-8'])
    expect(json.body).toEqual({ unexpected: { shape: true }, items: 'not a list' })
    const text = await refund('10.00')
    expect([text.status, text.headers.get('content-type')]).toEqual([200, 'text/html; charset=utf-8'])
    expect(text.text).toStartWith('<html>')
    const broken = await refund('10.00')
    expect(broken.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(() => JSON.parse(broken.text)).toThrow()
    expect(booked()).toHaveLength(3)
  })

  it('a fault on a read does no work that changes anything', async () => {
    const before = toJson(business.state().ledgerly)
    for (const fault of ['twice', 'wrong_shape', 'lost_answer', 'late'] as const) {
      business.fault(fault === 'late' ? { fault, after_ms: 600_000 } : { fault })
      await ledger('GET', '/invoices/inv-1001').catch(() => null)
    }
    business.settle()
    expect(toJson(business.state().ledgerly)).toBe(before)
  })
})

describe('ordering faults', () => {
  it('an order is for the next n calls that match, in the order of the orders', async () => {
    const order = await dev('POST', '/_dev/faults', { fault: 'error_500', times: 2, system: 'ledgerly', method: 'post', path: '/refunds' })
    expect(order.status).toBe(201)
    // The number of an order goes on after a reset, so that two orders never share one
    const id = order.body.ordered.id as number
    expect(order.body.ordered).toEqual({ id, fault: 'error_500', times: 2, left: 2, system: 'ledgerly', method: 'POST', path: '/refunds' })
    await dev('POST', '/_dev/faults', { fault: 'limit_429' })
    expect((await dev('GET', '/_dev/faults')).body.waiting.map((o: any) => [o.id, o.fault, o.left])).toEqual([[id, 'error_500', 2], [id + 1, 'limit_429', 1]])

    // A read does not match the first order, so it uses the second
    expect((await ledger('GET', '/customers')).status).toBe(429)
    expect((await ledger('GET', '/customers')).status).toBe(200)
    expect((await oldRefund()).status).toBe(200)
    expect((await refund()).status).toBe(500)
    expect((await dev('GET', '/_dev/faults')).body.waiting).toEqual([expect.objectContaining({ id, left: 1 })])
    expect((await refund()).status).toBe(500)
    expect((await refund()).status).toBe(201)
    expect((await dev('GET', '/_dev/faults')).body.waiting).toEqual([])
  })

  it('the server\'s own pages never get a fault, and DELETE takes every order back', async () => {
    business.fault({ fault: 'error_500', times: 100_000 })
    for (const path of ['/healthz', '/_dev', '/_dev/state', '/_dev/calls', '/_dev/faults']) expect((await dev('GET', path)).status).toBe(200)
    expect(business.state().waiting.faults).toEqual([expect.objectContaining({ left: 100_000 })])
    expect((await dev('DELETE', '/_dev/faults')).body).toEqual({ cleared: 1 })
    expect((await ledger('GET', '/customers')).status).toBe(200)
  })

  it('an order that is not right is refused with the reason, and orders nothing', async () => {
    const refused: Array<[unknown, string]> = [
      [{ fault: 'explode' }, 'fault is one of slow, lost_answer, late, twice, error_500, limit_429, wrong_shape'],
      [{}, 'fault is one of slow, lost_answer, late, twice, error_500, limit_429, wrong_shape'],
      [{ fault: 'late', time: 3 }, 'unknown field "time": the fields are fault, times, system, method, path, pattern, ms, after_ms, retry_after, as'],
      [{ fault: 'late', times: 0 }, 'times is a whole number from 1 to 100000'],
      [{ fault: 'late', times: 100_001 }, 'times is a whole number from 1 to 100000'],
      [{ fault: 'late', times: 1.5 }, 'times is a whole number from 1 to 100000'],
      [{ fault: 'late', times: '2' }, 'times is a whole number from 1 to 100000'],
      [{ fault: 'slow' }, 'ms (how long the answer of the fault slow waits) is a whole number from 0 to 600000'],
      [{ fault: 'slow', ms: 600_001 }, 'ms (how long the answer of the fault slow waits) is a whole number from 0 to 600000'],
      [{ fault: 'late', ms: 5 }, 'ms goes with the fault slow only'],
      [{ fault: 'slow', ms: 5, after_ms: 5 }, 'after_ms goes with the fault late only'],
      [{ fault: 'error_500', retry_after: 5 }, 'retry_after goes with the fault limit_429 only'],
      [{ fault: 'twice', as: 'text' }, 'as goes with the fault wrong_shape only'],
      [{ fault: 'wrong_shape', as: 'xml' }, 'as is one of json, text, broken_json'],
      [{ fault: 'late', system: 'sap' }, 'system is one of ledgerly, servicely, yardly, filely'],
      [{ fault: 'late', method: 'POST /refunds' }, 'method is a method of HTTP such as POST'],
      [{ fault: 'late', path: '' }, 'path is a part of a path such as /refunds, at most 200 characters'],
      [{ fault: 'late', pattern: 'refunds' }, 'pattern is a whole path such as /invoices/{id}, at most 500 characters'],
      [{ fault: 'late', pattern: '/refunds?limit=1' }, 'pattern is a whole path such as /invoices/{id}, at most 500 characters'],
      [[{ fault: 'late' }], 'the body is a JSON object such as { "fault": "lost_answer", "times": 1 }'],
      ['{"fault":', 'the body is a JSON object such as { "fault": "lost_answer", "times": 1 }'],
    ]
    for (const [body, message] of refused) {
      const got = await dev('POST', '/_dev/faults', body)
      expect([got.status, got.body.error]).toEqual([400, message])
    }
    expect(business.state().waiting.faults).toEqual([])
    // The largest values are taken
    expect(readFaultOrder({ fault: 'slow', ms: 600_000, times: 100_000 }, 7)).toEqual({ id: 7, fault: 'slow', times: 100_000, left: 100_000, ms: 600_000 })
    expect(readFaultOrder({ fault: 'limit_429', retry_after: 0 }, 8).retry_after).toBe(0)
  })

  it('an order for one whole path, in which {name} stands for any one part', () => {
    const queue = new FaultQueue()
    queue.order({ fault: 'late', pattern: '/invoices/{id}', times: 9 })
    const at = (path: string) => queue.take({ system: 'ledgerly', method: 'GET', path })?.fault ?? null
    expect(['/invoices/inv-1', '/invoices/inv%201', '/invoices', '/invoices/', '/invoices/inv-1/refund', '/old/invoices/inv-1'].map(at)).toEqual(['late', 'late', null, null, null, null])
    // what stands around the name is text and no expression
    queue.clear()
    queue.order({ fault: 'late', pattern: '/a.c', times: 9 })
    expect(['/abc', '/a.c'].map(at)).toEqual([null, 'late'])
  })

  it('a queue gives each order to as many calls as it was ordered for', () => {
    const queue = new FaultQueue()
    queue.order({ fault: 'twice', times: 2, path: '/refunds' })
    queue.order({ fault: 'late' })
    const refundCall = { system: 'ledgerly', method: 'POST', path: '/refunds' } as const
    expect([queue.take(refundCall)?.fault, queue.take({ ...refundCall, path: '/customers' })?.fault, queue.take(refundCall)?.fault, queue.take(refundCall)]).toEqual(['twice', 'late', 'twice', null])
    expect(queue.waiting()).toEqual([])
  })
})

describe('for the program that starts the systems', () => {
  it('a function chooses the fault of each call, and an ordered fault goes before it', async () => {
    const seen: string[] = []
    const own = await startFakeBusiness({
      port: 0,
      faultOf: ({ method, path, body }) => {
        seen.push(`${method} ${path} ${body.byteLength > 0 ? (JSON.parse(Buffer.from(body).toString()) as { amount: string }).amount : ''}`)
        return method === 'POST' ? { fault: 'twice' } : null
      },
    })
    try {
      const world = own.openWorld()
      const pay = (url: string) => fetch(`${url}/invoices/inv-1001/refund`, { method: 'POST', headers: { ...CLERK, 'content-type': 'application/json' }, body: '{"amount":"1.00"}' })
      expect((await pay(world.urls.ledgerly)).status).toBe(200)
      expect(world.state().calls).toEqual({ total: 1, worked: 2 })
      expect((await fetch(`${world.urls.ledgerly}/refunds`, { headers: CLERK })).status).toBe(200)
      own.fault({ fault: 'error_500' })
      expect((await pay(own.urls.ledgerly)).status).toBe(500)
      expect(seen).toEqual(['POST /invoices/inv-1001/refund 1.00', 'GET /refunds '])
    } finally {
      await own.stop()
    }
  })

  it('a pause is a machine that is off: nobody answers, late work is done, and nothing is lost', async () => {
    const own = await startFakeBusiness({ port: 0 })
    try {
      const refunds = () => (own.state().ledgerly as { refunds: unknown[] }).refunds.length
      const pay = () => fetch(`${own.urls.ledgerly}/invoices/inv-1001/refund`, { method: 'POST', headers: { ...CLERK, 'content-type': 'application/json' }, body: '{"amount":"1.00"}' })
      const before = refunds()
      await pay()
      own.fault({ fault: 'late', after_ms: 20 })
      await pay()
      await own.pause()
      expect(await pay().then(() => 'an answer', () => 'none')).toBe('none')
      await until(() => refunds() === before + 2, 'the late work')
      await own.resume()
      expect((await pay()).status).toBe(200)
      expect(refunds()).toBe(before + 3)
      await own.pause()
    } finally {
      // also while it is paused
      await own.stop()
    }
  })
})

describe('the true state', () => {
  it('shows what is in the systems, also what no answer said', async () => {
    const start = (await dev('GET', '/_dev/state')).body
    expect(Object.keys(start)).toEqual(['ledgerly', 'servicely', 'yardly', 'filely', 'calls', 'waiting'])
    expect([start.ledgerly.customers.length, start.ledgerly.invoices.length, start.ledgerly.refunds.length, start.ledgerly.suppliers.length]).toEqual([6, 12, 2, 4])
    expect(start.calls).toEqual({ total: 0, worked: 0 })

    business.fault({ fault: 'lost_answer' })
    await refund('30.00').catch(() => null)
    await oldRefund('5.00')
    const after = (await dev('GET', '/_dev/state')).body
    expect(after.ledgerly.refunds.slice(2).map((r: any) => [r.id, r.amount, r.route, r.idempotencyKey])).toEqual([['ref-000003', '30.00', 'refunds', `test-${keys}`], ['ref-000004', '5.00', 'invoice_refund', null]])
    expect(after.ledgerly.invoices[0]).toMatchObject({ id: 'inv-1001', total: '480.00', refunded: '35.00', refundable: '445.00' })
    expect(after.calls).toEqual({ total: 2, worked: 2 })

    const calls = (await dev('GET', '/_dev/calls')).body
    expect(calls.total).toBe(2)
    expect(calls.calls.map((c: any) => [c.seq, c.method, c.path, c.fault, c.worked, c.status])).toEqual([[1, 'POST', '/refunds', 'lost_answer', 1, 0], [2, 'POST', '/invoices/inv-1001/refund', null, 1, 200]])
    // No credential is kept
    expect(JSON.stringify(calls)).not.toContain(DEV_LEDGERLY.apiKeys.clerk)

    expect((await dev('POST', '/_dev/reset')).body).toEqual({ ok: true })
    expect((await dev('GET', '/_dev/state')).body).toEqual(start)
  })

  it('the help page names the systems, the made-up sign-ins, the faults and the commands', async () => {
    const { body } = await dev('GET', '/_dev')
    expect(body.systems.ledgerly).toMatchObject({ url: business.urls.ledgerly, description: `${business.urls.ledgerly}/openapi.json`, signIn: { 'X-Api-Key': DEV_LEDGERLY.apiKeys, basic: DEV_LEDGERLY.basic } })
    expect(body.faults).toEqual(FAULTS)
    expect(Object.keys(body.commands)).toEqual(['POST /_dev/faults', 'GET /_dev/faults', 'DELETE /_dev/faults', 'GET /_dev/state', 'GET /_dev/calls', 'POST /_dev/settle', 'POST /_dev/expire_tokens', 'POST /_dev/accounts', 'GET /_dev/yardly/keys', 'POST /_dev/reset', 'POST /_dev/worlds', 'GET /_dev/worlds', 'DELETE /_dev/worlds/<id>'])
    expect((await dev('GET', '/_dev/nothing')).status).toBe(404)
    expect([(await dev('POST', '/_dev/state')).status, (await dev('GET', '/_dev/reset')).status, (await dev('GET', '/_dev/settle')).status]).toEqual([405, 405, 405])
    expect((await dev('GET', '/sap/orders')).body.error).toContain('no system answers at /sap/orders')
    expect((await dev('GET', '/healthz')).body).toEqual({ ok: true, name: 'fake-business', pid: process.pid })
  })
})

describe('worlds: all systems once more, for one test alone', () => {
  const START = { ledgerly: { customers: [{ id: 'cus-1' }], invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '480.00' }, { id: 'inv-2', customerId: 'cus-1', total: '20.00', status: 'open', currency: 'USD', description: 'Lamp' }], refunds: [{ id: 'ref-000002', invoiceId: 'inv-1', amount: '80.00' }] } }
  const open = async (start?: unknown): Promise<{ id: string; url: string; urls: { ledgerly: string } }> => {
    const { status, body } = await dev('POST', '/_dev/worlds', start === undefined ? undefined : { start })
    expect(status).toBe(201)
    return body
  }
  const bookIn = (world: { urls: { ledgerly: string } }, key = 'k', amount = '100.00') => ask(`${world.urls.ledgerly}/refunds`, 'POST', { invoiceId: 'inv-1', amount, currency: 'EUR' }, { ...CLERK, 'idempotency-key': key })
  const stateOf = async (world: { url: string }) => (await ask(`${world.url}/_dev/state`, 'GET')).body

  it('begins with the rows that the test names, and with nothing else', async () => {
    const world = await open(START)
    const { ledgerly } = await stateOf(world)
    expect(ledgerly.customers).toEqual([{ id: 'cus-1', name: 'Customer cus-1', email: 'customer@example.test', country: 'DE', segment: 'standard', createdAt: '2026-11-02T09:00:00.000Z' }])
    expect(ledgerly.invoices.map((i: any) => [i.id, i.total, i.currency, i.status, i.refunded, i.refundable])).toEqual([['inv-1', '480.00', 'EUR', 'paid', '80.00', '400.00'], ['inv-2', '20.00', 'USD', 'open', '0.00', '0.00']])
    expect([ledgerly.suppliers, ledgerly.tokensIssued]).toEqual([[], 0])
    // without a start it is the company of the guide
    expect((await stateOf(await open())).ledgerly.invoices).toHaveLength(12)
    expect((await stateOf(await open({ ledgerly: {} }))).ledgerly).toEqual({ customers: [], invoices: [], refunds: [], suppliers: [], turnover: [], tokensIssued: 0 })
  })

  it('20 at the same time do not see each other: not the state, not the faults, not the calls, not a key that was used', async () => {
    const worlds = await Promise.all(Array.from({ length: 20 }, () => open(START)))
    // every second one loses its answer
    await Promise.all(worlds.map((world, i) => (i % 2 ? ask(`${world.url}/_dev/faults`, 'POST', { fault: 'error_500' }) : null)))
    const answers = await Promise.all(worlds.map((world) => bookIn(world, 'the same key')))
    expect(answers.map(({ status }) => status)).toEqual(worlds.map((_, i) => (i % 2 ? 500 : 201)))
    // the number of a row that the test named is not given away twice
    expect(answers[0]!.body.id).toBe('ref-000003')
    expect(answers[0]!.headers.get('location')).toBe(`${worlds[0]!.urls.ledgerly}/refunds/ref-000003`)
    const states = await Promise.all(worlds.map(stateOf))
    expect(states.map((state) => [state.ledgerly.refunds.length, state.calls])).toEqual(worlds.map((_, i) => (i % 2 ? [1, { total: 1, worked: 0 }] : [2, { total: 1, worked: 1 }])))
    expect([business.calls, (business.state().ledgerly as any).refunds.length]).toEqual([[], 2])
    // back to its own start, and not to that of the server
    await ask(`${worlds[0]!.url}/_dev/reset`, 'POST')
    expect((await stateOf(worlds[0]!)).ledgerly.refunds.map((r: any) => r.id)).toEqual(['ref-000002'])
  })

  it('what is late is done by the command of its own world, and never after the world was taken away', async () => {
    const [one, two] = [await open(START), await open(START)]
    for (const world of [one, two]) {
      await ask(`${world.url}/_dev/faults`, 'POST', { fault: 'late', after_ms: 600_000 })
      expect((await bookIn(world)).status).toBe(504)
    }
    expect((await ask(`${one.url}/_dev/settle`, 'POST')).body).toEqual({ done: 1 })
    expect([(await stateOf(one)).ledgerly.refunds.length, (await stateOf(two)).ledgerly.refunds.length]).toEqual([2, 1])
    expect((await dev('GET', '/_dev/worlds')).body.worlds.map(({ id }: any) => id)).toContain(one.id)
    expect((await dev('DELETE', `/_dev/worlds/${one.id}`)).status).toBe(200)
    expect((await dev('DELETE', `/_dev/worlds/${one.id}`)).status).toBe(404)
    expect((await bookIn(one)).status).toBe(404)
    expect((await dev('GET', '/_dev/worlds')).body.worlds.map(({ id }: any) => id)).not.toContain(one.id)
    // `..` leaves neither the world nor the system
    expect((await raw('GET', `/_worlds/${two.id}/../../_dev/state`)).status).toBe(404)
    // a reset of the server leaves the tests that are at work alone
    await dev('POST', '/_dev/reset')
    expect((await stateOf(two)).waiting.late).toBe(1)
  })

  it('nothing waits for its time in a world that was taken away', async () => {
    const world = business.openWorld(START)
    await ask(`${world.url}/_dev/faults`, 'POST', { fault: 'late', after_ms: 600_000 })
    await bookIn(world)
    expect(world.state().waiting.late).toBe(1)
    world.close()
    expect(world.state().waiting.late).toBe(0)
  })

  it('its description and its help name the addresses of this world', async () => {
    const world = await open(START)
    expect((await ask(`${world.urls.ledgerly}/openapi.json`, 'GET')).body.servers).toEqual([{ url: world.urls.ledgerly }])
    const { body } = await ask(`${world.url}/_dev`, 'GET')
    expect(body.systems.ledgerly.url).toBe(world.urls.ledgerly)
    expect(Object.keys(body.commands).filter((name) => name.includes('worlds'))).toEqual([])
  })

  it.each([
    ['a system that nobody knows', { ledger: {} }, 'no system is called "ledger"'],
    ['a list that nobody knows', { ledgerly: { bills: [] } }, 'The field "bills" is not known here'],
    ['no list', { ledgerly: { invoices: {} } }, 'invoices is a list'],
    ['a field that nobody knows', { ledgerly: { customers: [{ id: 'c', nmae: 'x' }] } }, 'The field "nmae" is not known here'],
    ['a row without its id', { ledgerly: { customers: [{}] } }, 'The field id is missing'],
    ['the same id twice', { ledgerly: { customers: [{ id: 'c' }, { id: 'c' }] } }, 'customers has "c" twice'],
    ['a customer who is not there', { ledgerly: { invoices: [{ id: 'i', customerId: 'c', total: '1.00' }] } }, 'who is not in customers'],
    ['an amount as a number', { ledgerly: { customers: [{ id: 'c' }], invoices: [{ id: 'i', customerId: 'c', total: 1 }] } }, 'is text with two decimals'],
    ['more paid back than was paid', { ledgerly: { customers: [{ id: 'c' }], invoices: [{ id: 'i', customerId: 'c', total: '1.00' }], refunds: [{ id: 'r', invoiceId: 'i', amount: '1.01' }] } }, 'are more than its total'],
    ['a line of the turnover in no month', { ledgerly: { turnover: [{ month: '2026-13', product: 'Lamps', amount: '1.00' }] } }, 'month is a month such as 2026-05'],
    ['a line of the turnover twice', { ledgerly: { turnover: [{ month: '2026-01', product: 'Lamps', amount: '1.00' }, { month: '2026-01', product: 'Lamps', amount: '2.00' }] } }, 'turnover has "Lamps" twice in 2026-01'],
    ['a line of the turnover without its product', { ledgerly: { turnover: [{ month: '2026-01', amount: '1.00' }] } }, 'The field product is missing'],
    ['a turnover as a number', { ledgerly: { turnover: [{ month: '2026-01', product: 'Lamps', amount: 1 }] } }, 'is text with two decimals'],
    ['a turnover with a thousands separator', { ledgerly: { turnover: [{ month: '2026-01', product: 'Lamps', amount: '1,000.00' }] } }, 'is an amount such as "120.00" or "-310.25"'],
    ['no object', [], 'start is a JSON object'],
  ])('refuses %s, and makes no world', async (_, start, message) => {
    const before = (await dev('GET', '/_dev/worlds')).body.worlds.length
    const { status, body } = await dev('POST', '/_dev/worlds', { start })
    expect([status, body.error]).toEqual([400, expect.stringContaining(message)])
    expect((await dev('GET', '/_dev/worlds')).body.worlds).toHaveLength(before)
  })
})

describe('Ledgerly: sign-in', () => {
  it('needs a sign-in, except to say that it answers and to describe itself', async () => {
    expect((await ledger('GET', '/status', undefined, {})).body).toMatchObject({ name: 'Ledgerly', version: '1.0.0' })
    expect((await ledger('GET', '/openapi.json', undefined, {})).body.openapi).toBe('3.1.0')
    const none = await ledger('GET', '/customers', undefined, {})
    expect([none.status, none.body.error.code, none.headers.get('www-authenticate')]).toEqual([401, 'sign_in_missing', 'Bearer'])
    expect((await ledger('GET', '/customers', undefined, { 'x-api-key': 'another' })).body.error.code).toBe('sign_in_failed')
    expect((await ledger('GET', '/customers', undefined, { authorization: 'Bearer another' })).body.error.code).toBe('sign_in_failed')
  })

  it('a key that only reads cannot write', async () => {
    expect((await ledger('GET', '/invoices/inv-1001', undefined, READ_ONLY)).status).toBe(200)
    for (const [method, path, body] of [['POST', '/refunds', { invoiceId: 'inv-1001', amount: '1.00', currency: 'EUR' }], ['POST', '/invoices/inv-1001/refund', { amount: '1.00' }], ['POST', '/refunds/ref-000001/cancel', undefined], ['POST', '/customers', {}], ['POST', '/invoices', {}], ['POST', '/suppliers', {}], ['PATCH', '/suppliers/sup-1001', { status: 'blocked' }]] as const) {
      const got = await ledger(method, path, body, { ...READ_ONLY, 'idempotency-key': 'k' })
      expect([path, got.status, got.body.error.code]).toEqual([path, 403, 'read_only'])
    }
    expect(business.state().calls.worked).toBe(8)
    expect(booked()).toEqual([])
  })

  it('user and password', async () => {
    const basic = (user: string, password: string) => ({ authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` })
    expect((await ledger('GET', '/suppliers', undefined, basic(DEV_LEDGERLY.basic.user, DEV_LEDGERLY.basic.password))).status).toBe(200)
    expect((await ledger('GET', '/suppliers', undefined, basic(DEV_LEDGERLY.basic.user, 'wrong'))).body.error.code).toBe('sign_in_failed')
    expect((await ledger('GET', '/suppliers', undefined, basic('', ''))).status).toBe(401)
    expect(lastCall().signIn).toBe('basic')
  })

  it('a user of the service desk gets their access without the page, for a test that has no browser', async () => {
    const given = await dev('POST', '/_dev/accounts', { system: 'servicely', account: 'mia.member' })
    expect([given.status, given.body.expires_in, given.headers.get('cache-control')]).toEqual([200, 1799, 'no-store'])
    const seen = await fetch(`${business.urls.servicely}/api/now/table/incident?sysparm_fields=number`, { headers: { authorization: `Bearer ${given.body.access_token}` } })
    const all = await fetch(`${business.urls.servicely}/api/now/table/incident?sysparm_fields=number`, { headers: { authorization: `Bearer ${(await dev('POST', '/_dev/accounts', { system: 'servicely', account: 'eddie.editor' })).body.access_token}` } })
    const [own, whole] = [((await seen.json()) as any).result.length, ((await all.json()) as any).result.length]
    expect([seen.status, own > 0, own < whole]).toEqual([200, true, true])
    for (const [body, says] of [[{ system: 'servicely', account: 'nora' }, 'servicely has no user "nora". It has adam.admin'], [{ system: 'ledgerly', account: 'mia.member' }, '"ledgerly" has no accounts of people'], [{ account: 'mia.member' }, 'the body is { "system"'], [{ system: 'servicely', account: 'mia.member', more: 1 }, 'the body is { "system"']] as const) {
      const refused = await dev('POST', '/_dev/accounts', body)
      expect([refused.status, refused.body.error]).toEqual([400, expect.stringContaining(says)])
    }
    expect((await dev('GET', '/_dev/accounts')).status).toBe(405)
  })

  it('client credentials: a token works until it ends, and then a new one is needed', async () => {
    const { clientId, clientSecret, tokenPath } = DEV_LEDGERLY.oauth
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    const token = await ledger('POST', tokenPath, `grant_type=client_credentials&client_id=${clientId}&client_secret=${clientSecret}`, form)
    expect(token.body).toEqual({ access_token: 'made-up-ledgerly-token-1', token_type: 'Bearer', expires_in: 300, scope: 'ledger' })
    expect(token.headers.get('cache-control')).toBe('no-store')
    const bearer = { authorization: `Bearer ${token.body.access_token}` }
    expect((await ledger('GET', '/customers', undefined, bearer)).status).toBe(200)
    expect(lastCall().signIn).toBe('bearer')

    expect((await dev('POST', '/_dev/expire_tokens')).body).toEqual({ ended: 1 })
    const ended = await ledger('GET', '/customers', undefined, bearer)
    expect([ended.status, ended.body.error.code, ended.headers.get('www-authenticate')]).toEqual([401, 'token_expired', 'Bearer error="invalid_token"'])

    // The client in the header, as OAuth also allows
    const again = await ledger('POST', tokenPath, 'grant_type=client_credentials', { ...form, authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}` })
    expect(again.body.access_token).toBe('made-up-ledgerly-token-2')
    expect((await ledger('POST', '/refunds', { invoiceId: 'inv-1001', amount: '1.00', currency: 'EUR' }, { authorization: `Bearer ${again.body.access_token}`, 'idempotency-key': 'by-token' })).status).toBe(201)
    expect((business.state().ledgerly as any).tokensIssued).toBe(2)

    expect(await ledger('POST', tokenPath, 'grant_type=password&username=a&password=b', form)).toMatchObject({ status: 400, body: { error: 'unsupported_grant_type' } })
    expect(await ledger('POST', tokenPath, `grant_type=client_credentials&client_id=${clientId}&client_secret=wrong`, form)).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
    expect(await ledger('POST', tokenPath, '', form)).toMatchObject({ status: 400, body: { error: 'unsupported_grant_type' } })
  })

  it('a token ends by itself after 300 seconds', async () => {
    let time = Date.parse('2027-01-04T08:00:00Z')
    const timed = await startFakeBusiness({ port: 0, now: () => new Date(time) })
    try {
      const { clientId, clientSecret, tokenPath } = DEV_LEDGERLY.oauth
      const token = await ask(`${timed.urls.ledgerly}${tokenPath}`, 'POST', `grant_type=client_credentials&client_id=${clientId}&client_secret=${clientSecret}`)
      const read = () => ask(`${timed.urls.ledgerly}/customers`, 'GET', undefined, { authorization: `Bearer ${token.body.access_token}` })
      time += 299_999
      expect((await read()).status).toBe(200)
      time += 1
      expect((await read()).body.error.code).toBe('token_expired')
    } finally {
      await timed.stop()
    }
  })
})

describe('Ledgerly: the refund route with a key', () => {
  it('books a refund, and says where it is', async () => {
    const got = await refund('120.00')
    expect(got.status).toBe(201)
    expect(got.body).toEqual({ id: 'ref-000003', invoiceId: 'inv-1001', customerId: 'cus-1001', amount: '120.00', currency: 'EUR', reason: '', status: 'booked', bookedAt: expect.any(String), cancelledAt: null, journalNumber: expect.any(Number) })
    expect(got.headers.get('location')).toBe(`${business.urls.ledgerly}/refunds/ref-000003`)
    expect((await ledger('GET', '/refunds/ref-000003')).body).toEqual(got.body)
    expect((await ledger('GET', '/refunds?invoiceId=inv-1001')).body).toEqual({ items: [got.body], nextCursor: null })
    expect((await ledger('GET', '/invoices/inv-1001')).body).toMatchObject({ total: '480.00', refunded: '120.00', refundable: '360.00' })
  })

  it('the same key and body books nothing again; the same key with another body is refused', async () => {
    const headers = { ...CLERK, 'idempotency-key': 'case-7/inv-1001' }
    const body = { invoiceId: 'inv-1001', amount: '120.00', currency: 'EUR', reason: 'Two chairs were broken' }
    const first = await ledger('POST', '/refunds', body, headers)
    const second = await ledger('POST', '/refunds', body, headers)
    expect([first.status, first.headers.get('idempotent-replayed')]).toEqual([201, null])
    expect([second.status, second.headers.get('idempotent-replayed'), second.headers.get('location')]).toEqual([201, 'true', first.headers.get('location')])
    expect(second.body).toEqual(first.body)
    expect(booked()).toHaveLength(1)

    for (const other of [{ ...body, amount: '120.01' }, { ...body, invoiceId: 'inv-1002' }, { ...body, reason: '' }, { ...body, currency: 'USD' }]) {
      const got = await ledger('POST', '/refunds', other, headers)
      expect([got.status, got.body.error.code]).toEqual([409, 'idempotency_key_reused'])
    }
    expect(booked()).toHaveLength(1)
    expect(booked('inv-1002')).toEqual([])
    // The order of the fields does not make another body
    expect((await ledger('POST', '/refunds', { reason: body.reason, currency: 'EUR', amount: '120.00', invoiceId: 'inv-1001' }, headers)).headers.get('idempotent-replayed')).toBe('true')
  })

  it('needs the key, and only a booked refund is kept under it', async () => {
    const body = { invoiceId: 'inv-1004', amount: '10.00', currency: 'EUR' }
    expect((await ledger('POST', '/refunds', body)).body.error.code).toBe('idempotency_key_missing')
    expect((await ledger('POST', '/refunds', body, { ...CLERK, 'idempotency-key': '' })).body.error.code).toBe('idempotency_key_missing')
    expect((await ledger('POST', '/refunds', body, { ...CLERK, 'idempotency-key': 'k'.repeat(256) })).body.error.code).toBe('idempotency_key_invalid')
    const headers = { ...CLERK, 'idempotency-key': 'k'.repeat(255) }
    // The invoice is open: refused, and the key stays free for a call that can be booked
    expect((await ledger('POST', '/refunds', body, headers)).body.error.code).toBe('invoice_not_paid')
    expect((await ledger('POST', '/refunds', { ...body, invoiceId: 'inv-1001' }, headers)).status).toBe(201)
  })

  it('the business refuses what its rules do not allow', async () => {
    const refused = async (body: unknown, status: number, code: string) => {
      const got = await ledger('POST', '/refunds', body, { ...CLERK, 'idempotency-key': `refused-${++keys}` })
      expect([JSON.stringify(body), got.status, got.body.error?.code]).toEqual([JSON.stringify(body), status, code])
      return got
    }
    await refused({ invoiceId: 'inv-1004', amount: '1.00', currency: 'EUR' }, 422, 'invoice_not_paid')
    await refused({ invoiceId: 'inv-1008', amount: '1.00', currency: 'EUR' }, 422, 'invoice_not_paid')
    await refused({ invoiceId: 'inv-1005', amount: '1.00', currency: 'EUR' }, 422, 'currency_mismatch')
    await refused({ invoiceId: 'inv-9999', amount: '1.00', currency: 'EUR' }, 404, 'invoice_not_found')
    await refused({ invoiceId: 'inv-1009', amount: '0.01', currency: 'EUR' }, 422, 'refund_exceeds_invoice')
    const over = await refused({ invoiceId: 'inv-1003', amount: '39.91', currency: 'EUR' }, 422, 'refund_exceeds_invoice')
    expect(over.body.error.refundable).toBe('39.90')
    expect(business.state().calls).toEqual({ total: 6, worked: 6 })
    expect((business.state().ledgerly as any).refunds).toHaveLength(2)
  })

  it('amounts: text with two decimals, from one cent to the largest, and exactly what is left', async () => {
    const bad = async (amount: unknown, code: string) => {
      const got = await ledger('POST', '/refunds', { invoiceId: 'inv-1001', amount, currency: 'EUR' }, { ...CLERK, 'idempotency-key': `bad-${++keys}` })
      expect([JSON.stringify(amount), got.status, got.body.error.code]).toEqual([JSON.stringify(amount), 400, code])
      return got.body.error.message as string
    }
    expect(await bad(0.1, 'amount_must_be_a_string')).toBe('The field amount is text with two decimals, not a number: write "0.10".')
    expect(await bad(120, 'amount_must_be_a_string')).toContain('write "120.00"')
    for (const amount of ['0.00', '1.5', '1', '1.234', '-1.00', '+1.00', '01.00', '1,00', '1e2', ' 1.00', '', '1000000000.00', 'NaN', '١٢٠.٠٠', null, true, ['1.00']]) await bad(amount, amount === null ? 'field_missing' : 'amount_invalid')

    expect((await refund('0.01', 'inv-1006')).status).toBe(201)
    expect((await refund('0.01', 'inv-1006')).body.error.code).toBe('refund_exceeds_invoice')
    expect((await refund('999999999.99', 'inv-1010')).body.amount).toBe('999999999.99')
    // inv-1003 has 59.90 and a refund of 20.00 from the start
    expect((await refund('39.90', 'inv-1003')).status).toBe(201)
    expect((await ledger('GET', '/invoices/inv-1003')).body).toMatchObject({ refunded: '59.90', refundable: '0.00' })
    expect([cents('0.01'), cents('999999999.99'), cents('1000000000.00'), cents(1), money(1), money(99999999999), money(0)]).toEqual([1, 99999999999, null, null, '0.01', '999999999.99', '0.00'])
  })

  it('the journal number has more digits than a JavaScript number holds', async () => {
    const got = await refund()
    expect(got.text).toContain('"journalNumber":1234567890123456003}')
    // Read as a number, the last digits are lost: a connector has to keep such a number as text
    expect(String(got.body.journalNumber)).not.toBe('1234567890123456003')
    expect(toJson({ a: 12n, b: [-3n], c: 'text 12', d: undefined })).toBe('{"a":12,"b":[-3],"c":"text 12"}')
  })

  it('a refund is taken back once, and the invoice can be refunded again', async () => {
    const got = await refund('480.00')
    expect((await ledger('GET', '/invoices/inv-1001')).body.refundable).toBe('0.00')
    const cancelled = await ledger('POST', `/refunds/${got.body.id}/cancel`)
    expect(cancelled.body).toMatchObject({ id: got.body.id, status: 'cancelled', cancelledAt: expect.any(String) })
    expect((await ledger('POST', `/refunds/${got.body.id}/cancel`)).body).toEqual(cancelled.body)
    expect((await ledger('GET', '/invoices/inv-1001')).body).toMatchObject({ refunded: '0.00', refundable: '480.00' })
    expect((await ledger('GET', '/refunds?status=cancelled')).body.items).toEqual([cancelled.body])
    expect((await ledger('POST', '/refunds/ref-999999/cancel')).status).toBe(404)
    expect((await refund('480.00')).status).toBe(201)
  })
})

describe('Ledgerly: the old refund route without a key', () => {
  it('books at each call, also with the same key in the header', async () => {
    const headers = { ...CLERK, 'idempotency-key': 'same' }
    const first = await ledger('POST', '/invoices/inv-1001/refund', { amount: '100.00', reason: 'Late delivery' }, headers)
    const second = await ledger('POST', '/invoices/inv-1001/refund', { amount: '100.00', reason: 'Late delivery' }, headers)
    expect(first.body).toMatchObject({ ok: true, refund: { id: 'ref-000003', currency: 'EUR', reason: 'Late delivery' } })
    expect(second.body.refund.id).toBe('ref-000004')
    expect(booked().map((r: any) => r.idempotencyKey)).toEqual([null, null])
  })

  it('says a refusal of the business in a 200', async () => {
    expect(await oldRefund('480.01')).toMatchObject({ status: 200, body: { ok: false, error: 'refund_exceeds_invoice', message: 'The invoice inv-1001 can still be refunded 480.00 EUR.' } })
    expect(await oldRefund('1.00', 'inv-1004')).toMatchObject({ status: 200, body: { ok: false, error: 'invoice_not_paid' } })
    expect(await oldRefund('1.00', 'inv-404')).toMatchObject({ status: 200, body: { ok: false, error: 'invoice_not_found' } })
    // A request that is not right is still a 400
    expect((await ledger('POST', '/invoices/inv-1001/refund', { amount: 5 })).status).toBe(400)
    expect((await ledger('POST', '/invoices/inv-1001/refund', { amount: '5.00', currency: 'EUR' })).body.error.code).toBe('unknown_field')
    expect((await oldRefund('5.00', 'inv-1005')).body.refund.currency).toBe('USD')
  })
})

describe('Ledgerly: customers, invoices and supplier records', () => {
  it('lists in pages, in the same order, without a gap or a repeat', async () => {
    const ids: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const got: Got = await ledger('GET', `/customers?limit=4${cursor ? `&cursor=${cursor}` : ''}`)
      ids.push(...got.body.items.map((c: any) => c.id))
      cursor = got.body.nextCursor
      pages++
    } while (cursor)
    expect([pages, ids]).toEqual([2, ['cus-1001', 'cus-1002', 'cus-1003', 'cus-1004', 'cus-1005', 'cus-1006']])
    expect((await ledger('GET', '/customers?limit=6')).body.nextCursor).toBeNull()
    expect((await ledger('GET', '/customers?limit=100')).body.items).toHaveLength(6)
    for (const query of ['limit=0', 'limit=101', 'limit=abc', 'limit=1.5', 'limit=']) expect([query, (await ledger('GET', `/customers?${query}`)).body.error?.code]).toEqual([query, 'limit_invalid'])
    for (const query of ['cursor=abc', 'cursor=', `cursor=${Buffer.from('at:-1').toString('base64url')}`, `cursor=${Buffer.from('at:1; drop').toString('base64url')}`]) expect([query, (await ledger('GET', `/customers?${query}`)).body.error?.code]).toEqual([query, 'cursor_invalid'])
    // A cursor behind the end gives an empty last page
    expect((await ledger('GET', `/customers?cursor=${Buffer.from('at:999').toString('base64url')}`)).body).toEqual({ items: [], nextCursor: null })
    expect((await ledger('GET', '/customers?q=example')).body.items.map((c: any) => c.name)).toEqual(['Example Café ☕'])
    expect((await ledger('GET', `/customers?q=${encodeURIComponent('المثال')}`)).body.items).toHaveLength(1)
  })

  it('a path with a slash at the end is the list: an empty id reads everything', async () => {
    expect((await ledger('GET', '/customers/')).body.items).toHaveLength(6)
    expect((await ledger('GET', '/invoices//')).body.items).toHaveLength(12)
  })

  it('an id cannot change the path', async () => {
    expect((await ledger('GET', `/customers/${encodeURIComponent('../suppliers')}`)).body.error).toMatchObject({ code: 'customer_not_found', message: 'There is no customer "../suppliers".' })
    // The server takes a path as it was sent and resolves no `..`
    expect(await raw('GET', '/ledgerly/customers/../suppliers')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await raw('POST', '/ledgerly/../_dev/reset')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await raw('GET', '/ledgerly/customers/%2e%2e/suppliers')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await raw('GET', '/ledgerly/customers/%2e%2e')).toMatchObject({ status: 404, body: { error: { code: 'customer_not_found', message: 'There is no customer "..".' } } })
    // But the caller's own URL library resolves it before the call leaves: an id that is not encoded reads another list
    expect((await ledger('GET', '/customers/../suppliers')).body.items.map((s: any) => s.id)).toEqual(['sup-1001', 'sup-1002', 'sup-1003', 'sup-1004'])
    expect((await ledger('GET', '/customers/%zz')).body.error.code).toBe('path_invalid')
    expect((await ledger('GET', '/customers/cus-1001/invoices')).status).toBe(404)
    const wrongMethod = await ledger('PATCH', '/customers/cus-1001', {})
    expect([wrongMethod.status, wrongMethod.headers.get('allow')]).toEqual([405, 'GET'])
    expect((await ledger('GET', '/refunds/ref-000001/cancel')).headers.get('allow')).toBe('POST')
    expect((await ledger('GET', '/')).status).toBe(404)
  })

  it('adds a customer with any writing, and refuses what is too long, empty or not known', async () => {
    for (const name of ['شركة جديدة', '新客户有限公司', 'Zoë\'s Bäckerei 🥨', 'x'.repeat(200)]) {
      const got = await ledger('POST', '/customers', { name, email: 'office@new.test', country: 'DE' })
      expect([got.status, got.body.name, got.body.segment]).toEqual([201, name, 'standard'])
      expect((await ledger('GET', `/customers/${got.body.id}`)).body).toEqual(got.body)
    }
    const refused: Array<[unknown, string]> = [
      [{ name: 'x'.repeat(201), email: 'a@b.test', country: 'DE' }, 'too_long'],
      [{ name: '   ', email: 'a@b.test', country: 'DE' }, 'field_empty'],
      [{ name: 'a\u0000b', email: 'a@b.test', country: 'DE' }, 'field_not_text'],
      [{ name: 7, email: 'a@b.test', country: 'DE' }, 'field_not_text'],
      [{ name: 'A', email: 'not an address', country: 'DE' }, 'field_invalid'],
      [{ name: 'A', email: 'a@b.test', country: 'de' }, 'field_invalid'],
      [{ name: 'A', email: 'a@b.test', country: 'DE', segment: 'vip' }, 'field_invalid'],
      [{ name: 'A', email: 'a@b.test' }, 'field_missing'],
      [{ name: 'A', email: 'a@b.test', country: 'DE', __proto__: { x: 1 }, constructor: 1 }, 'unknown_field'],
      [{ name: 'A', email: 'a@b.test', country: 'DE', vat: 'DE1' }, 'unknown_field'],
      [['A'], 'body_not_an_object'],
      ['{"name":', 'body_not_json'],
      ['', 'body_not_an_object'],
    ]
    for (const [body, code] of refused) {
      const got = await ledger('POST', '/customers', body)
      expect([JSON.stringify(body).slice(0, 60), got.status, got.body.error.code]).toEqual([JSON.stringify(body).slice(0, 60), 400, code])
    }
    expect((business.state().ledgerly as any).customers).toHaveLength(10)
  })

  it('adds an invoice and filters the list', async () => {
    const made = await ledger('POST', '/invoices', { customerId: 'cus-1002', total: '75.50', currency: 'GBP', status: 'open', description: 'Test' })
    expect(made.status).toBe(201)
    expect(made.body).toMatchObject({ id: 'inv-1013', customerId: 'cus-1002', total: '75.50', currency: 'GBP', status: 'open', paidOn: null, refunded: '0.00', refundable: '0.00' })
    expect((await ledger('POST', '/invoices', { customerId: 'cus-1002', total: '1.00', currency: 'EUR' })).body).toMatchObject({ status: 'paid', refundable: '1.00' })
    expect((await ledger('GET', '/invoices?customerId=cus-1002')).body.items.map((i: any) => i.id)).toEqual(['inv-1003', 'inv-1004', 'inv-1013', 'inv-1014'])
    expect((await ledger('GET', '/invoices?customerId=cus-1002&status=open')).body.items.map((i: any) => i.id)).toEqual(['inv-1004', 'inv-1013'])
    expect((await ledger('GET', '/invoices?status=cancelled')).body.items.map((i: any) => i.id)).toEqual(['inv-1008'])
    expect((await ledger('GET', '/invoices?status=lost')).body.error.code).toBe('field_invalid')
    expect((await ledger('POST', '/invoices', { customerId: 'cus-9', total: '1.00', currency: 'EUR' })).body.error.code).toBe('customer_not_found')
    expect((await ledger('POST', '/invoices', { customerId: 'cus-1001', total: '1.00', currency: 'JPY' })).body.error.code).toBe('field_invalid')
    expect((await ledger('POST', '/invoices', { customerId: 'cus-1001', total: 1, currency: 'EUR' })).body.error.code).toBe('amount_must_be_a_string')
    expect((await ledger('POST', '/invoices', { customerId: 'cus-1001', total: '1.00', currency: 'EUR', status: 'cancelled' })).body.error.code).toBe('field_invalid')
  })

  it('a supplier record changes only when it still has the version that was read', async () => {
    const read = await ledger('GET', '/suppliers/sup-1001')
    expect([read.headers.get('etag'), read.body.version, read.body.iban]).toEqual(['"1"', 1, 'DE00 0000 0000 0000 0000 01'])
    const changed = await ledger('PATCH', '/suppliers/sup-1001', { iban: 'DE00 0000 0000 0000 0000 99' }, { ...CLERK, 'if-match': '"1"' })
    expect([changed.status, changed.headers.get('etag'), changed.body.version, changed.body.iban, changed.body.name]).toEqual([200, '"2"', 2, 'DE00 0000 0000 0000 0000 99', 'Beispiel Papier GmbH'])
    const stale = await ledger('PATCH', '/suppliers/sup-1001', { status: 'blocked' }, { ...CLERK, 'if-match': '"1"' })
    expect([stale.status, stale.body.error.code, stale.body.error.version]).toEqual([412, 'version_mismatch', 2])
    expect((await ledger('GET', '/suppliers/sup-1001')).body.status).toBe('active')
    // Without If-Match the last writer wins
    expect((await ledger('PATCH', '/suppliers/sup-1001', { status: 'blocked', paymentTermsDays: 0 })).body).toMatchObject({ status: 'blocked', paymentTermsDays: 0, version: 3 })
    expect((await ledger('GET', '/suppliers?status=blocked')).body.items.map((s: any) => s.id)).toEqual(['sup-1001', 'sup-1003'])
    for (const [body, code] of [[{}, 'field_missing'], [{ id: 'sup-1' }, 'unknown_field'], [{ version: 9 }, 'unknown_field'], [{ paymentTermsDays: 366 }, 'field_invalid'], [{ paymentTermsDays: '30' }, 'field_invalid'], [{ status: 'gone' }, 'field_invalid'], [{ iban: '' }, 'field_empty'], [{ iban: 'D'.repeat(43) }, 'too_long']] as const) {
      expect([JSON.stringify(body), (await ledger('PATCH', '/suppliers/sup-1002', body)).body.error.code]).toEqual([JSON.stringify(body), code])
    }
    expect((await ledger('PATCH', '/suppliers/sup-404', { status: 'blocked' })).status).toBe(404)
    const added = await ledger('POST', '/suppliers', { name: 'Neu GmbH', iban: 'DE00 0000 0000 0000 0000 05', email: 'neu@neu.test' })
    expect(added.body).toMatchObject({ id: 'sup-1005', paymentTermsDays: 30, status: 'active', version: 1 })
  })

  it('a body over one megabyte is refused before a system sees it', async () => {
    const got = await ledger('POST', '/customers', { name: 'x'.repeat(1024 * 1024), email: 'a@b.test', country: 'DE' }).catch(() => ({ status: 413 }))
    expect(got.status).toBe(413)
    expect(business.state().calls.total).toBe(0)
  })
})

// A small reader of the JSON Schema that the description uses: enough to hold an answer against what is promised.
function mismatch(value: unknown, schema: any, at = '$'): string | null {
  if (schema.$ref) return mismatch(value, LEDGERLY_SCHEMAS[(schema.$ref as string).replace('#/components/schemas/', '')], at)
  if (schema.oneOf) return (schema.oneOf as any[]).filter(s => mismatch(value, s, at) === null).length === 1 ? null : `${at}: not exactly one of the shapes`
  if ('const' in schema) return value === schema.const ? null : `${at}: is not ${JSON.stringify(schema.const)}`
  const types: string[] = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type]
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value
  if (types.length > 0 && !types.includes(type) && !(type === 'integer' && types.includes('number'))) return `${at}: is ${type}, not ${types.join(' or ')}`
  if (schema.enum && !schema.enum.includes(value)) return `${at}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${at}: does not match ${schema.pattern}`
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${at}: shorter than ${schema.minLength}`
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${at}: longer than ${schema.maxLength}`
  }
  if (Array.isArray(value)) for (const [i, item] of value.entries()) {
    const found = mismatch(item, schema.items, `${at}[${i}]`)
    if (found) return found
  }
  if (type === 'object' && schema.properties) {
    const record = value as Record<string, unknown>
    for (const name of schema.required ?? []) if (!(name in record)) return `${at}: ${name} is missing`
    for (const [name, inner] of Object.entries(record)) {
      if (!(name in schema.properties)) {
        if (schema.additionalProperties === false) return `${at}: ${name} is not described`
        continue
      }
      const found = mismatch(inner, schema.properties[name], `${at}.${name}`)
      if (found) return found
    }
  }
  return null
}

describe('Ledgerly: the report of what was sold', () => {
  const report = (query: string, who: Record<string, string> = CLERK) => ledger('GET', `/turnover${query}`, undefined, who)
  const refused = async (query: string) => {
    const { status, body } = await report(query)
    return [status, body.error?.code]
  }

  it('gives a line for each month and product, both named months with it, the oldest first', async () => {
    const { status, body } = await report('?from=2025-12&to=2026-02')
    expect([status, body.map(({ month, product }: any) => `${month} ${product}`)]).toEqual([200, ['2025-12', '2026-01', '2026-02'].flatMap((month) => ['Lamps', 'Bulbs', 'Cables'].map((product) => `${month} ${product}`))])
    for (const line of body) expect(line.amount).toMatch(/^\d+\.\d{2}$/)
    // one that is below zero, as a month in which more came back than was sold
    expect((await report('?from=2026-06&to=2026-06')).body).toContainEqual({ month: '2026-06', product: 'Bulbs', amount: '-310.25' })
    // the same numbers each time, also after a reset
    business.reset()
    expect((await report('?from=2025-12&to=2026-02')).body).toEqual(body)
    expect((await report('?from=2025-01&to=2026-12')).body).toHaveLength(72)
  })

  it('has no line for a time in which nothing was sold, and that is no mistake', async () => {
    expect(await report('?from=2020-01&to=2020-12')).toMatchObject({ status: 200, body: [] })
    expect((await report('?from=2026-12&to=2027-03')).body).toHaveLength(3)
  })

  it('refuses what is no time', async () => {
    for (const query of ['', '?from=2026-01', '?to=2026-01', '?from=&to=2026-01', '?from=2026-1&to=2026-02', '?from=2026-13&to=2027-01', '?from=2026-00&to=2026-01', '?from=2026-01-01&to=2026-02-01', '?from=January&to=2026-02', '?from=1999-01&to=2026-01']) {
      expect([query, await refused(query)]).toEqual([query, [400, 'month_invalid']])
    }
    expect(await refused('?from=2026-03&to=2026-02')).toEqual([400, 'months_invalid'])
    expect((await report('?from=2022-01&to=2026-12')).status).toBe(200)
    expect(await refused('?from=2021-12&to=2026-12')).toEqual([400, 'months_invalid'])
    expect(await refused('?from=2026-01&to=2026-02&product=Lamps')).toEqual([400, 'query_unknown'])
  })

  it('needs a sign-in, also one that only reads, and books nothing', async () => {
    expect((await report('?from=2026-01&to=2026-02', {})).status).toBe(401)
    expect((await report('?from=2026-01&to=2026-02', READ_ONLY)).status).toBe(200)
    expect((await ledger('POST', '/turnover', { month: '2026-01' })).status).toBe(405)
  })

  it('a world of its own holds the lines of its start, and no other ones', async () => {
    const turnover = [{ month: '2026-02', product: 'Lamps', amount: '48300.50' }, { month: '2026-01', product: 'Lamps', amount: '-0.01' }, { month: '2026-01', product: 'Bulbs', amount: '0.00' }]
    const { body: world } = await dev('POST', '/_dev/worlds', { start: { ledgerly: { turnover } } })
    const at = async (url: string) => (await ask(`${url}/turnover?from=2026-01&to=2026-12`, 'GET', undefined, CLERK)).body
    expect(await at(world.urls.ledgerly)).toEqual([turnover[1], turnover[2], turnover[0]])
    const empty = (await dev('POST', '/_dev/worlds', { start: { ledgerly: {} } })).body
    expect(await at(empty.urls.ledgerly)).toEqual([])
  })
})

describe('Ledgerly: the description', () => {
  it('is OpenAPI 3.1, names every route once, and every reference leads somewhere', async () => {
    const { body: description, headers } = await ledger('GET', '/openapi.json', undefined, {})
    expect(headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(description).toMatchObject({ openapi: '3.1.0', info: { title: 'Ledgerly', version: '1.0.0' }, jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema', servers: [{ url: business.urls.ledgerly }] })
    expect(description.components.securitySchemes.oauth.flows.clientCredentials.tokenUrl).toBe(`${business.urls.ledgerly}/oauth/token`)
    const described = Object.entries(description.paths as Record<string, Record<string, any>>).flatMap(([path, methods]) => Object.entries(methods).map(([method, operation]) => `${method.toUpperCase()} ${path} ${operation.operationId}`))
    expect(described).toEqual(LEDGERLY_OPERATIONS.map(o => `${o.method} ${o.path} ${o.operationId}`))
    expect(new Set(LEDGERLY_OPERATIONS.map(o => o.operationId)).size).toBe(LEDGERLY_OPERATIONS.length)
    expect(LEDGERLY_OPERATIONS).toHaveLength(18)
    const references = [...JSON.stringify(description).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map(m => m[1]!)
    expect(references.length).toBeGreaterThan(30)
    for (const name of references) expect(Object.keys(description.components.schemas)).toContain(name)
    // Every path parameter of a route is described, and required
    for (const [path, methods] of Object.entries(description.paths as Record<string, Record<string, any>>)) {
      for (const operation of Object.values(methods)) expect((operation.parameters ?? []).filter((p: any) => p.in === 'path').map((p: any) => `{${p.name}}:${p.required}`)).toEqual([...path.matchAll(/\{\w+\}/g)].map(m => `${m[0]}:true`))
    }
    expect(description.paths['/turnover'].get.parameters).toEqual(['from', 'to'].map((name) => ({ name, in: 'query', required: true, description: expect.any(String), schema: { $ref: '#/components/schemas/Month' } })))
    expect(description.paths['/refunds'].post.parameters).toEqual([{ name: 'Idempotency-Key', in: 'header', required: true, description: expect.any(String), schema: { type: 'string', maxLength: 255 } }])
    // The old route says nothing about a key or a repeat: that gap is on purpose
    expect(JSON.stringify(description.paths['/invoices/{invoiceId}/refund'])).not.toMatch(/idempot|repeat|twice/i)
  })

  it('every route answers what its description promises, for a good call and for refused ones', async () => {
    const good: Record<string, [string, unknown?, Record<string, string>?]> = {
      getStatus: ['/status'],
      createToken: ['/oauth/token', `grant_type=client_credentials&client_id=${DEV_LEDGERLY.oauth.clientId}&client_secret=${DEV_LEDGERLY.oauth.clientSecret}`],
      listCustomers: ['/customers?limit=2'],
      createCustomer: ['/customers', { name: 'Neu', email: 'neu@neu.test', country: 'DE', segment: 'key_account' }],
      getCustomer: ['/customers/cus-1001'],
      listInvoices: ['/invoices'],
      createInvoice: ['/invoices', { customerId: 'cus-1001', total: '10.00', currency: 'EUR' }],
      getInvoice: ['/invoices/inv-1001'],
      refundInvoice: ['/invoices/inv-1001/refund', { amount: '1.00' }],
      listRefunds: ['/refunds'],
      createRefund: ['/refunds', { invoiceId: 'inv-1001', amount: '1.00', currency: 'EUR' }, { 'idempotency-key': 'described' }],
      getRefund: ['/refunds/ref-000001'],
      cancelRefund: ['/refunds/ref-000001/cancel'],
      listSuppliers: ['/suppliers'],
      createSupplier: ['/suppliers', { name: 'Neu', iban: 'XX00 1', email: 'neu@neu.test' }],
      getSupplier: ['/suppliers/sup-1001'],
      changeSupplier: ['/suppliers/sup-1001', { status: 'blocked' }],
      listTurnover: ['/turnover?from=2026-05&to=2026-07'],
    }
    expect(Object.keys(good)).toEqual(LEDGERLY_OPERATIONS.map(o => o.operationId))
    const { body: description } = await ledger('GET', '/openapi.json', undefined, {})
    const holds = (operation: (typeof LEDGERLY_OPERATIONS)[number], got: Got, what: string) => {
      const promised = description.paths[operation.path][operation.method.toLowerCase()].responses[String(got.status)]
      expect([what, operation.operationId, got.status, promised === undefined ? 'this status is not described' : 'described']).toEqual([what, operation.operationId, got.status, 'described'])
      const schema = promised.content?.['application/json']?.schema
      if (schema) expect([what, operation.operationId, mismatch(got.body, schema)]).toEqual([what, operation.operationId, null])
      for (const header of Object.keys(promised.headers ?? {})) if (header !== 'Idempotent-Replayed' && header !== 'Retry-After') expect([operation.operationId, header, got.headers.has(header)]).toEqual([operation.operationId, header, true])
    }
    for (const operation of LEDGERLY_OPERATIONS) {
      const [path, body, headers] = good[operation.operationId]!
      const first = await ledger(operation.method, path, body, { ...CLERK, ...headers })
      expect([operation.operationId, first.status < 300]).toEqual([operation.operationId, true])
      holds(operation, first, 'a good call')
      if (operation.access !== 'none') holds(operation, await ledger(operation.method, path, body, {}), 'without a sign-in')
      if (operation.access === 'write') holds(operation, await ledger(operation.method, path, body, READ_ONLY), 'a key that only reads')
      if (operation.path.includes('{')) holds(operation, await ledger(operation.method, path.replace(/(cus|inv|ref|sup)-\d+/, '$1-0'), body, { ...CLERK, ...headers }), 'an id that does not exist')
      if (operation.body) holds(operation, await ledger(operation.method, path, { other: true }, { ...CLERK, ...headers }), 'a body that is not right')
      if (operation.access !== 'none') {
        business.fault({ fault: 'limit_429' })
        holds(operation, await ledger(operation.method, path, body, { ...CLERK, ...headers }), 'the fault limit_429')
      }
    }
    // What the business refuses on the route with a key
    const refunds = LEDGERLY_OPERATIONS.find(o => o.operationId === 'createRefund')!
    holds(refunds, await ledger('POST', '/refunds', { invoiceId: 'inv-1004', amount: '1.00', currency: 'EUR' }, { ...CLERK, 'idempotency-key': 'a' }), 'an open invoice')
    holds(refunds, await ledger('POST', '/refunds', { invoiceId: 'inv-1001', amount: '2.00', currency: 'EUR' }, { ...CLERK, 'idempotency-key': 'described' }), 'a key with another body')
    holds(LEDGERLY_OPERATIONS.find(o => o.operationId === 'refundInvoice')!, await oldRefund('1.00', 'inv-1004'), 'the old route, refused')
    holds(LEDGERLY_OPERATIONS.find(o => o.operationId === 'listTurnover')!, await ledger('GET', '/turnover'), 'a report without its months')
    holds(LEDGERLY_OPERATIONS.find(o => o.operationId === 'changeSupplier')!, await ledger('PATCH', '/suppliers/sup-1002', { status: 'blocked' }, { ...CLERK, 'if-match': '"7"' }), 'another version')
  })

  it('the small schema reader of this test finds what is wrong', () => {
    const refundSchema = { $ref: '#/components/schemas/Refund' }
    const right = { id: 'r', invoiceId: 'i', customerId: 'c', amount: '1.00', currency: 'EUR', reason: '', status: 'booked', bookedAt: 't', cancelledAt: null, journalNumber: 1 }
    expect(mismatch(right, refundSchema)).toBeNull()
    expect(mismatch({ ...right, amount: 1 }, refundSchema)).toBe('$.amount: is integer, not string')
    expect(mismatch({ ...right, amount: '1.0' }, refundSchema)).toContain('$.amount: does not match')
    expect(mismatch({ ...right, status: 'lost' }, refundSchema)).toContain('is not one of booked, cancelled')
    expect(mismatch({ ...right, route: 'x' }, refundSchema)).toBe('$: route is not described')
    expect(mismatch((({ reason: _reason, ...rest }) => rest)(right), refundSchema)).toBe('$: reason is missing')
    expect(mismatch({ items: [right, { ...right, cancelledAt: 5 }], nextCursor: null }, { $ref: '#/components/schemas/RefundPage' })).toBe('$.items[1].cancelledAt: is integer, not string or null')
    expect(mismatch({ ok: true, refund: right }, { $ref: '#/components/schemas/OldRefundResult' })).toBeNull()
    expect(mismatch({ ok: false, refund: right }, { $ref: '#/components/schemas/OldRefundResult' })).toBe('$: not exactly one of the shapes')
  })
})

describe('the program', () => {
  it('reads its port from the option, then from the variable, and takes no other host than this machine', () => {
    expect(parseArgs([], {})).toEqual({ port: FAKE_BUSINESS_PORT, hostname: '127.0.0.1', json: false })
    expect(FAKE_BUSINESS_PORT).toBe(4151)
    expect(parseArgs([], { NEXGILE_DEV_BUSINESS_PORT: '4999' }).port).toBe(4999)
    expect(parseArgs(['--port', '0', '--json', '--host', '::1'], { NEXGILE_DEV_BUSINESS_PORT: '4999' })).toEqual({ port: 0, hostname: '::1', json: true })
    expect(() => parseArgs(['--port', '70000'], {})).toThrow('--port 70000 is not a port number')
    expect(() => parseArgs(['--port'], {})).toThrow('is not a port number')
    expect(parseArgs(['--tls-port', '4157'], {})).toEqual({ port: FAKE_BUSINESS_PORT, tlsPort: 4157, hostname: '127.0.0.1', json: false })
    expect(() => parseArgs(['--tls-port', 'x'], {})).toThrow('--tls-port NaN is not a port number')
    expect(() => parseArgs(['--host', '0.0.0.0'], {})).toThrow('--host 0.0.0.0 is not this machine: the made-up systems listen on 127.0.0.1 or ::1 only')
    expect(() => parseArgs(['--verbose'], {})).toThrow('unknown option --verbose')
    expect(business.url).toBe(`http://127.0.0.1:${business.port}`)
  })

  it('refuses to start with NEXGILE_ENV set to production or staging', () => {
    for (const value of ['production', 'staging']) {
      const run = Bun.spawnSync([process.execPath, 'infra/dev/fake-business.ts', '--port', '0'], { cwd: ROOT, env: { ...process.env, NEXGILE_ENV: value }, stdout: 'pipe', stderr: 'pipe' })
      expect([value, run.exitCode, run.stderr.toString().trim(), run.stdout.toString()]).toEqual([value, 1, `fake-business is for development and test only: refusing to start with NEXGILE_ENV=${value}.`, ''])
    }
  })

  it('starts on a free port, says where in one JSON line, answers, and stops when it is told to', async () => {
    const child = Bun.spawn([process.execPath, 'infra/dev/fake-business.ts', '--port', '0', '--json'], { cwd: ROOT, env: { ...process.env, NEXGILE_ENV: 'development' }, stdout: 'pipe', stderr: 'pipe' })
    try {
      const reader = child.stdout.getReader()
      let printed = ''
      while (!printed.includes('\n')) {
        const { value, done } = await reader.read()
        if (done) break
        printed += Buffer.from(value).toString()
      }
      reader.releaseLock()
      const first = JSON.parse(printed.split('\n')[0]!) as { url: string; pid: number }
      expect(first).toEqual({ url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/), pid: child.pid })
      expect((await ask(`${first.url}/healthz`, 'GET')).body).toEqual({ ok: true, name: 'fake-business', pid: child.pid })
      expect((await ask(`${first.url}/ledgerly/invoices/inv-1001`, 'GET', undefined, CLERK)).body.total).toBe('480.00')
    } finally {
      child.kill('SIGTERM')
    }
    // on Windows a signal ends a program at once, without a word
    expect(await child.exited).toBe(process.platform === 'win32' ? 143 : 0)
  })

  it('on IPv6 the address has brackets', async () => {
    let six: FakeBusiness
    try {
      six = await startFakeBusiness({ port: 0, hostname: '::1' })
    } catch {
      return // this machine has no IPv6 loopback
    }
    try {
      expect(six.url).toBe(`http://[::1]:${six.port}`)
      expect((await ask(`${six.urls.ledgerly}/status`, 'GET')).status).toBe(200)
    } finally {
      await six.stop()
    }
  })
})
