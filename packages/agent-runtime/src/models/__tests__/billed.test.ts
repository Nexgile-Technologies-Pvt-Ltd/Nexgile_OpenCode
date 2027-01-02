/** What a maker wants for a question without a whole answer: each of these made-up makers writes a bill by its own rules, and ours has to say the same. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelUsage } from '../../contracts/index.ts'
import { startVendors, type MadeUpVendors, type VendorPlan } from '../../testing/vendors.ts'
import { billedOf, isCutPaid, mayBeBilled, type Ended } from '../billed.ts'
import type { CountedCall } from '../by-account.ts'
import { KINDS, makeClient, modelAt, PRICES, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

const USAGE: ModelUsage = { input: 600, cacheRead: 400, cacheWrite: 0, output: 25, estimated: false }
const read = { ...USAGE, output: 0 }
const ended = (more: Partial<Ended>): Ended => ({ kind: 'openai-compatible', code: 'broken_answer', status: 200, pieces: 3, hasWords: false, stopReason: null, ...more })

test.each<[string, Partial<Ended>, ModelUsage | null]>([
  ['Claude, no before the first word, without a subject', { kind: 'anthropic', code: 'filtered', stopReason: 'refusal', refusedFor: null }, null],
  ['Claude, no for a subject that is free', { kind: 'amazon-bedrock', code: 'filtered', stopReason: 'refusal', refusedFor: 'cyber' }, null],
  ['Claude, no for a subject that is not free', { kind: 'anthropic', code: 'filtered', stopReason: 'refusal', refusedFor: 'bio' }, USAGE],
  ['Claude, no for a subject that nobody knows today', { kind: 'anthropic', code: 'filtered', stopReason: 'refusal', refusedFor: 'made_up' }, USAGE],
  ['Claude, no in the middle of its answer', { kind: 'anthropic', code: 'filtered', stopReason: 'refusal', refusedFor: null, hasWords: true }, USAGE],
  ['a program in front of Claude that leaves the subject out', { kind: 'anthropic', code: 'filtered', stopReason: 'refusal' }, USAGE],
  ['Azure, the filter says no to the question', { kind: 'azure-openai', code: 'filtered', status: 400, pieces: 0 }, read],
  ['another one with the same answer', { code: 'filtered', status: 400, pieces: 0 }, null],
  ['Azure, a request that it does not take', { kind: 'azure-openai', code: 'bad_request', status: 400, pieces: 0 }, null],
  ['Gemini, a question that it blocks', { kind: 'google-gemini', code: 'filtered', isBlocked: true }, null],
  ['Google Cloud, a question that it blocks', { kind: 'google-vertex', code: 'filtered', isBlocked: true }, read],
  ['Gemini, stopped for safety', { kind: 'google-gemini', code: 'filtered', stopReason: 'SAFETY' }, read],
  ['Gemini, stopped for another reason', { kind: 'google-gemini', code: 'filtered', stopReason: 'RECITATION' }, null],
  ['Gemini, stopped after some words', { kind: 'google-gemini', code: 'filtered', stopReason: 'RECITATION', hasWords: true }, USAGE],
  ['an answer that broke off', { hasWords: true }, USAGE],
  ['an answer that broke off before its first word', {}, USAGE],
  ['a server that is down', { code: 'server_error', status: 503, pieces: 0 }, null],
  ['a key that does not fit', { code: 'not_allowed', status: 401, pieces: 0 }, null],
])('%s', (_name, more, expected) => {
  expect(billedOf(USAGE, ended(more))).toEqual(expected)
})

test('a question that was broken off from here is paid, but not at Gemini before the first piece, and not after a no', () => {
  expect(isCutPaid('openai-compatible', { status: null, pieces: 0 })).toBe(true)
  expect(isCutPaid('openai-compatible', { status: 200, pieces: 0 })).toBe(true)
  expect(isCutPaid('openai-compatible', { status: 429, pieces: 0 })).toBe(false)
  expect(isCutPaid('google-gemini', { status: 200, pieces: 0 })).toBe(false)
  expect(isCutPaid('google-gemini', { status: 200, pieces: 1 })).toBe(true)
  expect(isCutPaid('google-vertex', { status: null, pieces: 0 })).toBe(true)
})

test('a maker that said nothing in time may count the question', () => {
  expect(mayBeBilled('anthropic', { status: null, isSilent: true })).toBe(true)
  expect(mayBeBilled('google-gemini', { status: null, isSilent: true })).toBe(false)
  expect(mayBeBilled('azure-openai', { status: 408, isSilent: false })).toBe(true)
  expect(mayBeBilled('openai-compatible', { status: 503, isSilent: false })).toBe(false)
})

const GEMINI = { kind: 'google-gemini', key: { env: 'CHAT_KEY' } }
const ALL = [...KINDS, 'gemini'] as const
type One = (typeof ALL)[number]

function made(kind: One, connection: Record<string, unknown> = {}) {
  const counted: CountedCall[] = []
  const settings = settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES } }, kind === 'gemini' ? { gemini: { ...GEMINI, address: `${vendors.address}/v1beta`, ...connection } } : {})
  const { client } = makeClient(vendors, settings, { counts: (call) => void counted.push(call) })
  return { client, counted }
}
/** What we have counted, beside the bill. */
const ours = (counted: readonly CountedCall[]) =>
  counted.filter(({ usage }) => usage !== null).map(({ usage }) => ({ input: usage!.input, cacheRead: usage!.cacheRead, cacheWrite: usage!.cacheWrite, output: usage!.output }))
const theirs = () => vendors.bill.map(({ path: _path, ...line }) => line)
const MICRO = (usd: string | null) => Math.round(Number(usd) * 1e6)

describe.each([...ALL])('at %s, our numbers are those of the bill', (kind) => {
  test('of an answer', async () => {
    const { client, counted } = made(kind)
    const answer = await client.call(request())
    expect(vendors.refused).toEqual([])
    expect(answer.kind).toBe('answer')
    expect(theirs()).toEqual([{ input: 600, cacheRead: 400, cacheWrite: 0, output: 25 }])
    expect(ours(counted)).toEqual(theirs())
    expect(counted).toMatchObject([{ areaId: 'finance', connection: kind, model: modelAt(kind), costUsd: '0.002295', isUnsure: false }])
  })

  test('of repeats: the two that were refused cost nothing', async () => {
    vendors.plan({ kind: 'error', status: 500 }, { kind: 'error', status: 429 })
    const { client, counted } = made(kind)
    expect((await client.call(request())).kind).toBe('answer')
    expect(theirs()).toHaveLength(1)
    expect(ours(counted)).toEqual(theirs())
  })

  test('of an answer that broke off: never less than the bill', async () => {
    vendors.plan({ kind: 'broken' })
    const { client, counted } = made(kind)
    const answer = await client.call(request())
    expect(answer).toMatchObject({ kind: 'failed', code: 'broken_answer' })
    expect(ours(counted)).toHaveLength(1)
    notLess(ours(counted)[0]!, theirs()[0]!)
    expect(counted[0]!.usage!.estimated).toBe(true)
  })

  test.each([true, false])('of an answer that was broken off from here (whoever asked hears of it: %p): never less than the bill', async (tellsWhenCut) => {
    vendors.plan({ kind: 'text', text: ['One ', 'two ', 'three ', 'four '], pauseMs: 300 })
    const { client, counted } = made(kind)
    const cut = new AbortController()
    const asked = client.call(request({ ...(tellsWhenCut && { tellsWhenCut }) }), cut.signal, { text: () => cut.abort(), enough: new AbortController().signal }).catch((err: Error) => err)
    const answer = await asked
    if (tellsWhenCut) expect(answer).toMatchObject({ kind: 'failed', code: 'canceled' })
    else expect(answer).toBeInstanceOf(Error)
    await until(() => vendors.bill.length === 1)
    expect(ours(counted)).toHaveLength(1)
    notLess(ours(counted)[0]!, theirs()[0]!)
  })
})

function notLess(our: ReturnType<typeof ours>[number], their: ReturnType<typeof theirs>[number]): void {
  expect(our.input + our.cacheRead + our.cacheWrite).toBeGreaterThan(0)
  expect(our.output).toBeGreaterThanOrEqual(their.output)
}
async function until(is: () => boolean): Promise<void> {
  const end = Date.now() + 5_000
  while (!is() && Date.now() < end) await Bun.sleep(10)
  expect(is()).toBe(true)
}

const FILTER_OF_AZURE: VendorPlan = { kind: 'error', status: 400, code: 'content_filter', message: "The response was filtered due to the prompt triggering Azure OpenAI's content management policy." }
const isCounted = (answer: ModelAnswer): boolean => answer.usage !== null

describe('a filter', () => {
  test.each(['azure', 'azure-chat', 'azure-token'] as const)('%s wants what it has read, although it answers with an error', async (kind) => {
    vendors.plan(FILTER_OF_AZURE)
    const { client, counted } = made(kind)
    const answer = await client.call(request())
    expect(answer).toMatchObject({ kind: 'failed', code: 'filtered' })
    expect(theirs()).toEqual([{ input: 600, cacheRead: 400, cacheWrite: 0, output: 0 }])
    // it names no numbers, so the highest possible ones count
    expect(counted).toHaveLength(1)
    expect(counted[0]!.usage).toMatchObject({ output: 0, estimated: true })
    expect(MICRO(counted[0]!.costUsd)).toBeGreaterThan(0)
    expect(MICRO(answer.costUsd)).toBe(MICRO(counted[0]!.costUsd))
  })

  test.each(['chat', 'responses'] as const)('%s wants nothing for the same answer', async (kind) => {
    vendors.plan(FILTER_OF_AZURE)
    const { client, counted } = made(kind)
    expect(await client.call(request())).toMatchObject({ kind: 'failed', code: 'filtered', costUsd: '0' })
    expect(theirs()).toEqual([])
    expect(ours(counted)).toEqual([])
  })

  test.each(['anthropic', 'azure-claude', 'vertex-claude'] as const)('at %s, Claude wants nothing for a no before its first word, but for some subjects', async (kind) => {
    for (const category of [null, 'cyber', 'bio']) {
      vendors.reset()
      vendors.plan({ kind: 'refused', category })
      const { client, counted } = made(kind)
      const answer = await client.call(request())
      expect(answer).toMatchObject({ kind: 'failed', code: 'filtered' })
      expect(vendors.bill).toHaveLength(category === 'bio' ? 1 : 0)
      expect(isCounted(answer)).toBe(category === 'bio')
      expect(ours(counted).map(({ output: _output, ...one }) => one)).toEqual(theirs().map(({ output: _output, ...one }) => one))
    }
  })

  test('Gemini wants nothing for a question that it blocks, and Google Cloud does', async () => {
    for (const kind of ['gemini', 'vertex'] as const) {
      vendors.reset()
      vendors.plan({ kind: 'blocked' })
      const { client, counted } = made(kind)
      const answer = await client.call(request())
      expect(answer).toMatchObject({ kind: 'failed', code: 'filtered' })
      expect(vendors.bill).toHaveLength(kind === 'gemini' ? 0 : 1)
      expect(ours(counted)).toEqual(theirs())
    }
  })
})

test('nothing came in time: nobody can say here whether it is on the bill, and only Gemini says that it is not', async () => {
  for (const kind of ['chat', 'gemini'] as const) {
    vendors.reset()
    vendors.plan({ kind: 'silent' }, { kind: 'silent' }, { kind: 'silent' }, { kind: 'silent' })
    const counted: CountedCall[] = []
    const connection = kind === 'gemini' ? { ...GEMINI, address: `${vendors.address}/v1beta` } : { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { env: 'CHAT_KEY' } }
    const settings = settingsOf(vendors, { main: { connection: 'slow', model: 'made-up-1', prices: PRICES } }, { slow: { ...connection, firstAnswerWithin: 1 } })
    const answer = await makeClient(vendors, settings, { counts: (call) => void counted.push(call) }).client.call(request())
    expect(answer).toMatchObject({ kind: 'failed', costUsd: '0' })
    expect(ours(counted)).toEqual([])
    const unsure = counted.filter(({ isUnsure }) => isUnsure)
    // the maker can read a question after nobody waits for it any more
    await until(() => vendors.bill.length >= unsure.length)
    expect(unsure.length > 0).toBe(kind === 'chat')
    expect(unsure.length).toBe(vendors.bill.length)
  }
})
