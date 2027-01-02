/** What the client of the models does while a maker takes only so many questions in a minute (#2215). The line itself: `pace.test.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelRequest } from '../../contracts/index.ts'
import { startVendors, type MadeUpVendors, type VendorPlan } from '../../testing/vendors.ts'
import { callInItsTurn, statesInMemory } from '../index.ts'
import { makeClient, PRICES, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

type Failed = Extract<ModelAnswer, { kind: 'failed' }>
const main = { connection: 'anthropic', model: 'made-up-main', prices: PRICES }
const reserve = { connection: 'chat', model: 'made-up-reserve', prices: PRICES }
const [SECOND, MINUTE] = [1_000, 60_000]
/** `seconds`: how long it asks to wait. */
const tooMany = (seconds?: number): VendorPlan => ({ kind: 'error', status: 429, ...(seconds !== undefined && { headers: { 'retry-after': String(seconds) } }) })
const TAKEN: VendorPlan = { kind: 'text', text: ['Good.'] }
const inArea = (more: Partial<ModelRequest> = {}) => request({ runId: 'run-5', ...more })
const askedOf = () => vendors.seen.map(({ body }) => String(body.model).replace('made-up-', ''))

/** A client whose maker has taken a question, and refused the next one. It takes some, so there is a line. */
async function withLine(seconds: number, models: Parameters<typeof settingsOf>[1] = { main }, more: Parameters<typeof makeClient>[2] = {}) {
  const made = makeClient(vendors, settingsOf(vendors, models), more)
  vendors.plan(TAKEN, tooMany(seconds))
  expect((await made.client.call(inArea({ runId: 'run-1' }))).kind).toBe('answer')
  const second = await made.client.call(inArea({ runId: 'run-2' }))
  const passes = (ms: number) => made.clock.waitUntil(new Date(made.clock.now().getTime() + ms))
  return { ...made, second, passes }
}

describe('one model', () => {
  test('a short wait is waited for here: nobody hears of it', async () => {
    const { client, clock } = makeClient(vendors, settingsOf(vendors, { main }))
    vendors.plan(TAKEN, tooMany(3), TAKEN)
    await client.call(inArea())
    const from = clock.now().getTime()
    const answer = await client.call(inArea())
    expect([answer.kind, answer.tries.map(({ failure }) => failure)]).toEqual(['answer', ['rate_limited', null]])
    expect(clock.now().getTime() - from).toBe(3 * SECOND)
  })

  test('for a long one, whoever can wait comes back, and nothing is sent until then', async () => {
    const { client, second, passes } = await withLine(90)
    expect(second).toMatchObject({ kind: 'failed', code: 'rate_limited', inLine: true, costUsd: '0', tries: [{ failure: 'rate_limited' }] })
    expect((second as Failed).retryAfterMs).toBeWithin(SECOND, 21 * SECOND)
    for (const _ of [1, 2, 3]) {
      expect(await client.comesBackIn!(inArea({ runId: 'run-2' }))).toBeWithin(SECOND, 21 * SECOND)
      expect(await client.call(inArea({ runId: 'run-3' }))).toMatchObject({ inLine: true, tries: [] })
    }
    expect(vendors.seen).toHaveLength(2)
    await passes(85 * SECOND)
    expect(await client.comesBackIn!(inArea({ runId: 'run-2' }))).toBeNull()
    expect((await client.call(inArea({ runId: 'run-2' }))).kind).toBe('answer')
    expect(vendors.seen).toHaveLength(3)
  })

  test('another model of the same account, and the same one of another area with its own account, have no line', async () => {
    const { client } = await withLine(90, { main, judge: { ...main, model: 'made-up-judge' } })
    expect(await client.comesBackIn!(inArea({ role: 'judge' }))).toBeNull()
    expect((await client.call(inArea({ role: 'judge' }))).kind).toBe('answer')
    expect(await client.comesBackIn!(inArea())).not.toBeNull()
  })

  test('before the first no, and for a role without a model, nobody is told to come back', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main }))
    expect(await client.comesBackIn!(inArea())).toBeNull()
    const line = await withLine(90)
    expect(await line.client.comesBackIn!(inArea({ role: 'nobody' }))).toBeNull()
  })

  test('a question that is too much for the account by itself ends after some tries, while others are taken', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main }))
    vendors.plan(TAKEN, ...Array.from({ length: 8 }, () => tooMany(1)))
    await client.call(inArea())
    const answer = (await client.call(inArea())) as Failed
    // it has waited its seconds here, and whoever can wait longer comes back with it. How often, the step knows
    expect(answer).toMatchObject({ kind: 'failed', code: 'rate_limited', inLine: true })
    expect(answer.tries.length).toBeWithin(3, 7)
  })

  test('a question with more tokens than the account has in a minute is not tried again', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main: { connection: 'chat', model: 'made-up-main', prices: PRICES } }))
    vendors.plan({ kind: 'error', status: 429, message: 'Request too large for made-up-main in organization org-1 on tokens per min (TPM): Limit 30000, Requested 51000. The input or output tokens must be reduced in order to run successfully.' })
    expect(await client.call(inArea())).toMatchObject({ kind: 'failed', code: 'too_long', message: expect.stringContaining('Limit 30000, Requested 51000') })
    expect(vendors.seen).toHaveLength(1)
    expect(await client.comesBackIn!(inArea())).toBeNull()
  })

  test('a stop that comes while it stands in the line holds it', async () => {
    let isStopped = false
    const { client } = makeClient(vendors, settingsOf(vendors, { main }), { stop: () => (isStopped ? { stopId: 's', by: 'Otto', reason: 'Wait.', allowsReserve: false } as never : null) })
    vendors.plan(TAKEN, tooMany(5))
    await client.call(inArea())
    const answer = client.call(inArea(), undefined, undefined, (isWaiting) => void (isStopped ||= isWaiting))
    expect(await answer).toMatchObject({ code: 'stopped' })
    expect(vendors.seen).toHaveLength(2)
  })

  test('whoever asks hears when it waits and when it goes on', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main }))
    vendors.plan(TAKEN, tooMany(2), tooMany(2))
    const told: boolean[] = []
    await client.call(inArea(), undefined, undefined, (isWaiting) => void told.push(isWaiting))
    expect(told).toEqual([])
    await client.call(inArea(), undefined, undefined, (isWaiting) => void told.push(isWaiting))
    expect(told).toEqual([true, false, true, false])
  })
})

test('a run that is canceled in the line sent nothing', async () => {
  const { client, clock } = makeClient(vendors, settingsOf(vendors, { main }))
  vendors.plan(TAKEN, tooMany(10))
  await client.call(inArea())
  const [stop, stands, goesOn] = [new AbortController(), Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const { waitUntil } = clock
  clock.waitUntil = (time, signal) => Promise.race([goesOn.promise.then(() => waitUntil(time)), new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true }))])
  const first = client.call(inArea({ runId: 'run-2' }), undefined, undefined, (isWaiting) => void (isWaiting && stands.resolve()))
  await stands.promise
  const others = [client.call(inArea({ runId: 'run-3', tellsWhenCut: true }), stop.signal), client.call(inArea({ runId: 'run-4' }), stop.signal)]
  setTimeout(() => stop.abort(new Error('The run was canceled.')), 20)
  const [second, third] = await Promise.allSettled(others)
  expect(second).toMatchObject({ status: 'fulfilled', value: { kind: 'failed', code: 'canceled', tries: [], usage: null } })
  expect(third).toMatchObject({ status: 'rejected', reason: { message: 'The run was canceled.' } })
  goesOn.resolve()
  expect((await first).kind).toBe('answer')
  expect(vendors.seen).toHaveLength(3)
})

describe('with other models', () => {
  const tested = { reserveTested: async () => true }

  test('the reserve answers sooner than a long line, and the model itself is asked again as soon as it takes some', async () => {
    const { second, client, passes } = await withLine(15, { main, reserve }, tested)
    expect(second).toMatchObject({ kind: 'answer', model: { model: 'made-up-reserve' } })
    expect(await client.comesBackIn!(inArea())).toBeNull()
    await passes(20 * SECOND)
    expect(await client.call(inArea())).toMatchObject({ kind: 'answer', model: { model: 'made-up-main' } })
  })

  /** The states that somebody writes down for others. */
  const noted = () => {
    const failed: string[] = []
    const states = statesInMemory(() => true)
    const tells = states.failed.bind(states)
    states.failed = (...args) => (failed.push(args[1].model), tells(...args))
    return { failed, states }
  }

  test('the next one of a list has what the first one does not take, and nobody notes the first one as away', async () => {
    const { failed, states } = noted()
    const list = { ...main, next: [{ ...reserve, when: ['limit'] }] }
    const { second, client, passes } = await withLine(90, { main: list, other: reserve } as never, { ...tested, states })
    expect(second).toMatchObject({ kind: 'answer', model: { model: 'made-up-reserve' } })
    expect(askedOf()).toEqual(['main', 'main', 'reserve'])
    expect(await client.call(inArea())).toMatchObject({ kind: 'answer', model: { model: 'made-up-reserve' } })
    expect(askedOf()).toEqual(['main', 'main', 'reserve', 'reserve'])
    expect(failed).toEqual([])
    await passes(95 * SECOND)
    expect(await client.call(inArea())).toMatchObject({ kind: 'answer', model: { model: 'made-up-main' } })
  })

  test('the next one has a line too: it comes back', async () => {
    const { states } = noted()
    const { client } = makeClient(vendors, settingsOf(vendors, { main: { ...main, next: [{ ...reserve, when: ['limit'] }] }, other: reserve } as never), { ...tested, states })
    vendors.plan(TAKEN, tooMany(90), TAKEN, tooMany(90))
    await client.call(inArea())
    await client.call(inArea())
    const answer = (await client.call(inArea())) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'rate_limited', inLine: true })
    expect(answer.retryAfterMs).toBeWithin(SECOND, 25 * SECOND)
  })
})

test('the operators hear of a line that lasts, once in an hour, and read no more of it when nobody waits', async () => {
  const over: string[][] = []
  const { client, notices, passes } = await withLine(90, { main }, { isOver: async (_area, all) => void over.push(all.map(({ code }) => code)) })
  const comes = () => client.comesBackIn!(inArea({ runId: 'run-9' }))
  for (let minute = 0; minute < 12; minute++) {
    vendors.plan(TAKEN, tooMany(90))
    await passes(MINUTE)
    await client.call(inArea({ runId: 'run-2' }))
    await client.call(inArea({ runId: 'run-3' }))
    await comes()
  }
  expect(notices.map(({ code, about }) => [code, about])).toEqual([['takes_turns', { connection: 'anthropic', model: 'made-up-main' }]])
  expect(notices[0]!.message).toMatch(/^The account of the connection "anthropic" takes about \d+ questions in a minute to the model "made-up-main", and more come\. Since 2027-/)
  // the last answer came while others were in the line, so it is still so
  expect(over.at(-1)).not.toContain('takes_turns')
  await passes(30 * MINUTE)
  expect((await client.call(inArea({ runId: 'run-2' }))).kind).toBe('answer')
  expect(over.at(-1)).toContain('takes_turns')
})

test('where the clock of the work is not that of the maker, it waits until it has its answer', async () => {
  const { client, clock } = await withLine(90)
  const told: boolean[] = []
  const answer = await callInItsTurn(client, [inArea(), undefined, undefined, (isWaiting) => void told.push(isWaiting)], clock)
  expect([answer.kind, answer.tries.length, vendors.seen.length]).toEqual(['answer', 1, 3])
  expect(told.length % 2).toBe(0)
  const again = await withLine(90)
  const stop = new AbortController()
  const standing = { now: () => again.clock.now(), waitUntil: async (_time: Date, signal?: AbortSignal) => (stop.abort(new Error('enough')), Promise.reject(signal!.reason)) }
  expect(await callInItsTurn(again.client, [inArea({ tellsWhenCut: true }), stop.signal], standing)).toMatchObject({ kind: 'failed', code: 'canceled', tries: [] })
  const other = new AbortController()
  await expect(callInItsTurn(again.client, [inArea(), other.signal], { ...standing, waitUntil: async () => (other.abort(new Error('enough')), Promise.reject(other.signal.reason as Error)) })).rejects.toThrow('enough')
})
