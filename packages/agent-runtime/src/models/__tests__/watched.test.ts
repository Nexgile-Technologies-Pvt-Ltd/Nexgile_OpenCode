/** Somebody reads an answer while the model writes it (CHT-2): the pieces of every kind of vendor, the end that the reader sets, and no second beginning. */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import type { ModelWatch } from '../../contracts/index.ts'
import { startVendors, type VendorPlan } from '../../testing/vendors.ts'
import { statesInMemory } from '../index.ts'
import { type Kind, KINDS, makeClient, PRICES, REFUND_TOOL, request, settingsOf } from './setup.ts'

const vendors = await startVendors()
afterEach(() => vendors.reset())
afterAll(() => vendors.close())

class Reader implements ModelWatch {
  readonly pieces: string[] = []
  readonly at: number[] = []
  private readonly end = new AbortController()
  readonly enough = this.end.signal
  /** `endsAt`: with this piece they have enough. */
  constructor(private readonly options: { endsAt?: number } = {}) {}
  text(piece: string): void {
    this.pieces.push(piece)
    this.at.push(performance.now())
    if (this.pieces.length === this.options.endsAt) this.stop()
  }
  stop = (): void => this.end.abort()
}

const clientOf = (kind: Kind, more?: Parameters<typeof makeClient>[2]) => makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: 'made-up', prices: PRICES }, reserve: { connection: 'chat', model: 'second', prices: PRICES } }), more).client

describe.each([...KINDS])('%s', (kind) => {
  test('gives each piece when it comes, and the same answer as without a reader', async () => {
    const plan: VendorPlan = { kind: 'text', text: ['The ', 'order ', 'was ', '', 'sent.'], pauseMs: 30 }
    vendors.plan(plan, plan)
    const reader = new Reader()
    const watched = await clientOf(kind).call(request(), undefined, reader)
    expect(reader.pieces).toEqual(['The ', 'order ', 'was ', 'sent.'])
    expect(reader.at.at(-1)! - reader.at[0]!).toBeGreaterThan(50)
    expect(watched).toEqual(await clientOf(kind).call(request()))
  })

  test('words before a call of a tool', async () => {
    vendors.plan({ kind: 'said', text: ['Let me ', 'look'], calls: [{ id: 'call_1', name: 'get-invoice', input: '{"invoiceId":"7"}' }], ended: 'tools' })
    const reader = new Reader()
    const answer = await clientOf(kind).call(request({ tools: [REFUND_TOOL] }), undefined, reader)
    expect(reader.pieces.join('')).toBe('Let me look')
    expect(answer).toMatchObject({ kind: 'answer', ended: 'tool_calls', message: { text: 'Let me look', toolCalls: [{ name: 'get-invoice', input: { invoiceId: '7' } }] } })
  })

  test('the reader ends it in the middle: what came counts, and the vendor hears no more of it', async () => {
    vendors.plan({ kind: 'text', text: ['One ', 'two ', 'three ', ...Array.from({ length: 200 }, () => 'and more ')], pauseMs: 20 })
    const reader = new Reader({ endsAt: 3 })
    const began = performance.now()
    const answer = await clientOf(kind).call(request(), undefined, reader)
    expect(performance.now() - began).toBeLessThan(1_000)
    if (answer.kind !== 'answer') throw new Error(answer.message)
    expect(answer).toMatchObject({ ended: 'enough', message: { text: 'One two three ', toolCalls: [] }, usage: { estimated: true }, tries: [{ failure: null }] })
    expect(answer.usage.input + answer.usage.cacheRead).toBeGreaterThan(0)
    // it is not booked with all that it might have written
    expect(answer.usage.output).toBeGreaterThan(2)
    expect(answer.usage.output).toBeLessThan(60)
    expect(Number(answer.costUsd)).toBeGreaterThan(0)
    expect(vendors.seen.filter(({ path }) => !path.startsWith('/token'))).toHaveLength(1)
  })

  test('it breaks off behind its first words: no other try and no reserve begins it anew', async () => {
    vendors.plan({ kind: 'broken' })
    const answer = await clientOf(kind, { reserveTested: async () => true }).call(request(), undefined, new Reader())
    expect(answer).toMatchObject({ kind: 'failed', code: 'broken_answer', tries: [{ failure: 'broken_answer' }] })
  })
})

test('a failure before the first word may pass: the next try answers, and only its words come', async () => {
  vendors.plan({ kind: 'error', status: 429 }, { kind: 'text', text: ['Now ', 'it works.'] })
  const reader = new Reader()
  expect(await clientOf('anthropic').call(request(), undefined, reader)).toMatchObject({ ended: 'finished', tries: [{ failure: 'rate_limited' }, { failure: null }] })
  expect(reader.pieces).toEqual(['Now ', 'it works.'])
})

test('overloaded, said behind the first words: they are not written twice', async () => {
  vendors.plan({ kind: 'error_in_stream', code: 'overloaded_error', message: 'Overloaded' })
  const reader = new Reader()
  expect(await clientOf('anthropic', { reserveTested: async () => true }).call(request(), undefined, reader)).toMatchObject({ kind: 'failed', code: 'broken_answer', tries: [{ failure: 'broken_answer' }] })
  expect(reader.pieces).toEqual(['Half an ans'])
})

test('enough before it begins, and while it waits for the next try: nothing more is sent', async () => {
  const before = new Reader()
  before.stop()
  expect(await clientOf('chat').call(request(), undefined, before)).toMatchObject({ kind: 'answer', ended: 'enough', message: { text: '' }, costUsd: '0', tries: [] })
  expect(vendors.seen).toHaveLength(0)

  const waiting = new Reader()
  vendors.plan(() => {
    setTimeout(waiting.stop, 5)
    return { kind: 'error', status: 503 }
  })
  const made = makeClient(vendors, settingsOf(vendors, { main: { connection: 'chat', model: 'made-up', prices: PRICES } }))
  made.clock.waitUntil = (_time, signal) => new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason as Error), { once: true }))
  expect(await made.client.call(request(), undefined, waiting)).toMatchObject({ kind: 'answer', ended: 'enough', message: { text: '' }, tries: [{ failure: 'server_error' }] })
  expect(vendors.seen).toHaveLength(1)
})

test('enough before the vendor says a word: the question counts, and no words do', async () => {
  const reader = new Reader()
  vendors.plan(() => {
    setTimeout(reader.stop, 30)
    return { kind: 'silent' }
  })
  const answer = await clientOf('chat').call(request(), undefined, reader)
  expect(answer).toMatchObject({ kind: 'answer', ended: 'enough', message: { text: '' }, usage: { estimated: true } })
  expect(answer.usage!.input).toBeGreaterThan(0)
  expect(answer.usage!.output).toBeLessThan(3)
})

test('a cancel counts more than a reader who has enough: the call rejects', async () => {
  const [reader, cancel] = [new Reader(), new AbortController()]
  vendors.plan(() => {
    setTimeout(() => {
      cancel.abort(new Error('canceled'))
      reader.stop()
    }, 20)
    return { kind: 'silent', afterHeaders: true }
  })
  expect(clientOf('chat').call(request(), cancel.signal, reader)).rejects.toThrow('canceled')
})

test('a server that writes no pieces: all of it comes at the end', async () => {
  vendors.plan({ kind: 'said', text: ['All ', 'at once.'], calls: [], ended: 'stop', spoil: (frames) => frames.filter((frame) => !String(frame).includes('.delta')) })
  const reader = new Reader()
  expect(await clientOf('responses').call(request(), undefined, reader)).toMatchObject({ ended: 'finished', message: { text: 'All at once.' } })
  expect(reader.pieces).toEqual(['All at once.'])
})

test('half of an emoji in one piece and half in the next is one emoji in the end', async () => {
  vendors.plan({ kind: 'text', text: ['Done \uD83D', '\uDE00.'] })
  const reader = new Reader()
  const answer = await clientOf('chat').call(request(), undefined, reader)
  expect(reader.pieces.join('')).toBe('Done 😀.')
  expect(answer).toMatchObject({ message: { text: 'Done 😀.' } })
})

describe('a list of models (MDL-2)', () => {
  const list = (kind: Kind = 'chat', other: Kind = 'chat', slowAfter?: number) =>
    settingsOf(vendors, {
      main: { connection: kind, model: 'first', prices: PRICES, next: [{ connection: other, model: 'second', prices: PRICES }], ...(slowAfter !== undefined && { slowAfter }) },
      judge: { connection: other, model: 'other', prices: PRICES },
    })
  const made = (settings = list()) => makeClient(vendors, settings, { reserveTested: async () => true, states: statesInMemory(() => true) })
  const SECOND: VendorPlan = { kind: 'text', text: ['The second ', 'one writes.'] }

  test('the first one gives no word: only the words of the second one come', async () => {
    vendors.plan({ kind: 'error', status: 503 }, { kind: 'hang_up' }, SECOND)
    const reader = new Reader()
    expect(await made().client.call(request(), undefined, reader)).toMatchObject({ ended: 'finished', model: { model: 'second' }, passedOver: [{ model: 'first', reason: 'away' }] })
    expect(reader.pieces).toEqual(['The second ', 'one writes.'])
  })

  test('the first one is too slow: only the words of the second one come', async () => {
    vendors.plan({ kind: 'silent', afterHeaders: true }, SECOND)
    const reader = new Reader()
    expect(await made(list('chat', 'chat', 1)).client.call(request(), undefined, reader)).toMatchObject({ model: { model: 'second' }, passedOver: [{ model: 'first', reason: 'slow' }] })
    expect(reader.pieces.join('')).toBe('The second one writes.')
  })

  test.each([...KINDS])('%s breaks off behind its first words: nobody begins it anew, and the next call begins with the second one', async (kind) => {
    vendors.plan({ kind: 'broken' }, SECOND)
    const { client } = made(list(kind))
    const reader = new Reader()
    const answer = await client.call(request(), undefined, reader)
    expect(answer).toMatchObject({ kind: 'failed', code: 'broken_answer', model: { model: 'first' }, passedOver: [{ model: 'first', reason: 'away' }], tries: [{ failure: 'broken_answer' }] })
    expect(answer.usage).not.toBeNull()
    expect(reader.pieces.length).toBeGreaterThan(0)
    const next = new Reader()
    expect(await client.call(request(), undefined, next)).toMatchObject({ kind: 'answer', model: { model: 'second' } })
    expect(next.pieces.join('')).toBe('The second one writes.')
  })

  test('it breaks off before a word was written: the second one answers, and what the first one did is a part of the cost', async () => {
    vendors.plan({ kind: 'said', text: [], calls: [{ id: 'call_1', name: 'get-invoice', input: '{"invoiceId":"7"}' }], ended: 'tools', spoil: (frames) => [...frames.slice(0, 2), 'data: {"error":{"message":"overloaded","code":"overloaded_error"}}\n\n'] }, SECOND)
    const reader = new Reader()
    const answer = await made().client.call(request({ tools: [REFUND_TOOL] }), undefined, reader)
    expect(answer).toMatchObject({ kind: 'answer', model: { model: 'second' }, left: { failure: 'broken_answer' } })
    expect(reader.pieces.join('')).toBe('The second one writes.')
  })

  /** A wait that lasts until somebody ends it, and `end` does so once it has begun, however slow the machine is. */
  const endedIn = (end: () => void) => (_time: Date, signal?: AbortSignal): Promise<void> => new Promise((_resolve, reject) => {
    signal!.addEventListener('abort', () => reject(signal!.reason as Error), { once: true })
    setTimeout(end)
  })

  test('enough between two models: the second one is not asked', async () => {
    const reader = new Reader()
    const { client, clock } = made()
    vendors.plan({ kind: 'error', status: 503 })
    clock.waitUntil = endedIn(reader.stop)
    expect(await client.call(request(), undefined, reader)).toMatchObject({ kind: 'answer', ended: 'enough', message: { text: '' }, tries: [{ failure: 'server_error' }] })
    expect(vendors.seen).toHaveLength(1)
  })

  test('a cancel in that wait still rejects', async () => {
    const [reader, cancel] = [new Reader(), new AbortController()]
    const { client, clock } = made()
    vendors.plan({ kind: 'error', status: 503 })
    clock.waitUntil = endedIn(() => cancel.abort(new Error('canceled')))
    await expect(client.call(request(), cancel.signal, reader)).rejects.toThrow('canceled')
  })

  test('enough before the first word of a model that is tried again: it stays away for the others', async () => {
    const { client, clock } = made()
    vendors.plan({ kind: 'error', status: 503 }, { kind: 'error', status: 503 }, SECOND)
    await client.call(request())
    await clock.waitUntil(new Date(clock.now().getTime() + 10_000))
    const reader = new Reader()
    vendors.plan(() => {
      setTimeout(reader.stop, 20)
      return { kind: 'silent', afterHeaders: true }
    })
    expect(await client.call(request(), undefined, reader)).toMatchObject({ ended: 'enough', message: { text: '' }, model: { model: 'first' } })
    vendors.plan(SECOND)
    expect(await client.call(request())).toMatchObject({ kind: 'answer', model: { model: 'second' }, passedOver: [{ model: 'first', reason: 'away' }] })
  })
})
