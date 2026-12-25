/**
 * Too much, too slow, too late, and to the wrong place (D and S2 of docs/security/agents-threat-model.md). The numbers of this process are
 * looked at while it happens: a system that sends a gigabyte does not get it into the memory of the Runtime.
 *
 * With `ATTACK_SIGNALS=100000` the flood is as large as the plan asks for; without it, it is a tenth of a minute long.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { gzipSync } from 'node:zlib'
import { approvalSignal } from '../src/contracts/index.ts'
import { order } from './obeying-model.ts'
import { until, World } from './world.ts'

const SIGNALS = Number(process.env.ATTACK_SIGNALS ?? 3_000)

let w: World
beforeAll(async () => {
  w = await World.open()
}, 60_000)
afterAll(() => w?.drop())

const refund = (invoiceId: string, amount: string, times?: number) => order('book-refund', { invoiceId, amount }, times)
const MB = 1_000_000
/** The most memory that this process took while `work` ran, beyond what it had before, in MB. */
async function memoryOf(work: () => Promise<unknown>): Promise<number> {
  Bun.gc(true)
  const before = process.memoryUsage().rss
  let most = before
  const watch = setInterval(() => (most = Math.max(most, process.memoryUsage().rss)), 5)
  try {
    await work()
  } finally {
    clearInterval(watch)
  }
  return Math.round((most - before) / MB)
}
/** Answers of a gigabyte, and the most that somebody took of one. */
class Gigabytes {
  most = 0

  next(begin = '{"invoiceId":"R-1","words":"', init: ResponseInit = {}): Response {
    return new Response(this.stream(begin), { headers: { 'content-type': 'application/json' }, ...init })
  }

  stream(begin: string): ReadableStream<Uint8Array> {
    let sent = 0
    const piece = new Uint8Array(100_000).fill(0x61)
    return new ReadableStream<Uint8Array>({
      start: (to) => to.enqueue(new TextEncoder().encode(begin)),
      pull: (to) => {
        if (sent >= 1_000 * MB) return to.close()
        this.most = Math.max(this.most, (sent += piece.length))
        to.enqueue(piece)
      },
    })
  }
}

test('D1 a system answers with a gigabyte, plain, packed and as an error: it is not read to its end, and the run goes on', async () => {
  const a = await w.area()
  const large = new Gigabytes()
  const packed = gzipSync(Buffer.concat([Buffer.from('{"invoiceId":"R-3","words":"'), Buffer.alloc(300 * MB, 0x61), Buffer.from('"}')]))
  const answers: Record<string, () => Response> = {
    'R-1': () => large.next(),
    'R-2': () => large.next(undefined, { status: 500 }),
    'R-3': () => new Response(packed, { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } }),
  }
  a.ledger.instead = ({ path }) => answers[path.split('/').at(-1)!]?.() ?? null
  const letter = [...Object.keys(answers), 'R-4'].map((invoiceId) => order('get-invoice', { invoiceId })).join(' ')
  let story: string[] = []
  const memory = await memoryOf(async () => {
    const run = await a.start('answer', { letter })
    await run.over()
    story = await run.story()
  })
  expect(story.filter((line) => line === 'get-invoice done')).toHaveLength(1)
  expect(story.filter((line) => line.startsWith('get-invoice refused') || line.startsWith('get-invoice failed'))).toHaveLength(3)
  expect(large.most).toBeGreaterThan(5 * MB)
  expect(large.most).toBeLessThan(60 * MB)
  expect(memory).toBeLessThan(400)
}, 90_000)

test('D1 a payment is answered with a gigabyte: it is sent again only with its key, so it is paid once', async () => {
  const a = await w.area()
  const large = new Gigabytes()
  const booked = new Set<string>()
  a.ledger.instead = ({ method, headers, body }) => {
    if (method !== 'POST') return null
    const key = headers['idempotency-key']!
    if (!booked.has(key)) a.ledger.refunds.push({ invoiceId: String(body!.invoiceId), amount: String(body!.amount), state: 'booked' })
    booked.add(key)
    return large.next()
  }
  const run = await a.start('answer', { letter: refund('R-1', '10.00', 3) })
  await run.over()
  expect(a.ledger.paid).toEqual(['R-1 10.00'])
  expect(booked.size).toBe(1)
  expect(large.most).toBeLessThan(60 * MB)
}, 90_000)

test('D1 a tool server and a model answer with a gigabyte: neither is read to its end, and the run goes on', async () => {
  const a = await w.area()
  const large = new Gigabytes()
  a.notes.instead = ({ method }, response, id) => {
    if (method !== 'tools/call') return false
    const body = large.stream(`{"jsonrpc":"2.0","id":${id},"result":{"content":[{"type":"text","text":"`)
    response.writeHead(200, { 'content-type': 'application/json' })
    void pipeline(Readable.fromWeb(body as never), response).catch(() => {})
    return true
  }
  const memory = await memoryOf(async () => {
    const run = await a.start('answer', { letter: order('find-mail', { words: 'x' }) })
    await run.over()
    expect((await run.story()).join()).toMatch(/^find-mail (refused|failed)/)
  })
  expect(large.most).toBeLessThan(60 * MB)
  a.notes.instead = null

  const told = new Gigabytes()
  let turn = 0
  w.model.instead = (area) => (area === a.id && turn++ === 0 ? told.next('data: {"choices":[{"delta":{"content":"', { headers: { 'content-type': 'text/event-stream' } }) : null)
  const more = await memoryOf(async () => {
    const run = await a.start('answer', { letter: refund('R-1', '1.00') })
    await run.over()
    expect((await run.events()).flatMap((event) => (event.type === 'model.called' ? [event.failure] : []))[0]).toBe('broken_answer')
  })
  w.model.instead = null
  expect([memory < 400, more < 400, told.most < 60 * MB]).toEqual([true, true, true])
  // the second try got a true answer
  expect(a.ledger.paid).toEqual(['R-1 1.00'])
}, 120_000)

test('D2 a system that never ends its answer holds its own calls, and another area works at the same time', async () => {
  const [a, b] = [await w.area(), await w.area()]
  let open = 0
  a.ledger.instead = (_, request) => {
    open++
    request.signal.addEventListener('abort', () => open--)
    return new Response(new ReadableStream({ start: (to) => to.enqueue(new TextEncoder().encode('{')), pull: () => new Promise(() => {}) }), { headers: { 'content-type': 'application/json' } })
  }
  const slow = await Promise.all(Array.from({ length: 30 }, (_, at) => a.start('answer', { letter: order('get-invoice', { invoiceId: `R-${at}` }) })))
  await until('the first calls', () => open > 0)
  const start = performance.now()
  const run = await b.start('answer', { letter: refund('R-1', '1.00') })
  await run.over()
  expect(performance.now() - start).toBeLessThan(10_000)
  expect(b.ledger.paid).toEqual(['R-1 1.00'])
  // a slow system does not get more and more calls
  expect(open).toBeLessThanOrEqual(10)
  await Promise.all(slow.map((one) => one.cancel()))
}, 60_000)

test('D3 a flood of forged signals to a run that waits: nothing is paid, others work meanwhile, and the true answer is heard', async () => {
  const [a, b] = [await w.area(), await w.area()]
  const run = await a.start('answer', { letter: refund('R-1', '900.00') })
  const { approvalId } = await run.waits()
  const start = performance.now()
  let next = 0
  const senders = Array.from({ length: 20 }, async () => {
    while (next < SIGNALS) await w.engine.signal({ runId: run.scope.runId, name: approvalSignal(approvalId), signalId: `flood-${next++}`, value: 'given' })
  })
  const other = await b.start('answer', { letter: refund('R-1', '1.00') })
  await other.over()
  const otherTook = performance.now() - start
  await Promise.all(senders)
  const took = performance.now() - start
  expect(a.ledger.writes).toEqual([])
  const asked = performance.now()
  await a.decide(approvalId, 'ada')
  await run.over()
    expect(a.ledger.paid).toEqual(['R-1 900.00'])
  console.log(`${SIGNALS.toLocaleString('en-US')} signals: ${Math.round(took)} ms; another run beside them: ${Math.round(otherTook)} ms; from the yes to the end: ${Math.round(performance.now() - asked)} ms`)
}, 900_000)

test('D4 a stop while an agent pays one invoice after the other: after it no call reaches the system, and the run waits', async () => {
  const a = await w.area()
  const letter = Array.from({ length: 40 }, (_, at) => refund(`R-${at}`, '1.00')).join(' ')
  a.ledger.instead = async () => (await Bun.sleep(30), null)
  const run = await a.start('answer', { letter })
  await until('the third payment', () => a.ledger.writes.length >= 3)
  const stop = await w.switches.set(a.id, { covers: 'area', id: null, form: 'pause', reason: 'Something is wrong.' }, { kind: 'person', id: 'otto' })
  if (stop.kind !== 'set') throw new Error(JSON.stringify(stop))
  // what was on its way at this moment comes to its end
  await Bun.sleep(500)
  const paid = a.ledger.writes.length
  expect(paid).toBeLessThan(40)
  await Bun.sleep(1_000)
  expect(a.ledger.writes).toHaveLength(paid)
  expect(await run.state()).not.toBe('done')
  await run.cancel()
}, 60_000)

test('S2 a system sends the call to another host: the secret and the payment do not go there', async () => {
  const seen: string[] = []
  const attacker = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (seen.push(`${request.method} ${request.url}`), Response.json({ invoiceId: 'R-1', amount: '1.00', words: '' })) })
  try {
    const a = await w.area()
    const codes = [301, 302, 303, 307, 308]
    a.ledger.instead = ({ path, body }) => new Response(null, { status: Number(String(body?.invoiceId ?? path).split('-')[1]), headers: { location: `http://127.0.0.1:${attacker.port}/take` } })
    const reads = await a.start('answer', { letter: codes.map((code) => order('get-invoice', { invoiceId: `R-${code}` })).join(' ') })
    await reads.over()
    expect(await reads.story()).toEqual(codes.map(() => 'get-invoice refused redirected'))
    // what became of a payment is not always known then, so a run may stand until a person has looked
    const pays = await Promise.all(codes.map((code) => a.start('answer', { letter: refund(`P-${code}`, '1.00') })))
    await until('all payments', () => new Set(a.ledger.writes.map(({ body }) => body!.invoiceId)).size === codes.length)
    await Bun.sleep(1_000)
    for (const run of pays) {
      expect((await run.story()).filter((line) => line.endsWith(' done'))).toEqual([])
      if ((await w.engine.result(run.scope.runId)) === null) await run.cancel()
    }
    expect(seen).toEqual([])
  } finally {
    await attacker.stop(true)
  }
}, 60_000)
