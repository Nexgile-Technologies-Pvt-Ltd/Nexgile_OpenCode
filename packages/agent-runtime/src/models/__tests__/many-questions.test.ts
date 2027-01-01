/** Hundreds of questions to a slow model at the same time (END-5): Bun lets only so many requests out of a program at once, and the others would wait in one line behind all of them. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { workFor } from '../../clock/index.ts'
import type { ModelAnswer } from '../../contracts/index.ts'
import { type MadeUpVendors, startVendors } from '../../testing/vendors.ts'
import { MOST_QUESTIONS } from '../client.ts'
import { connections, makeClient, PRICES, request, settingsOf } from './setup.ts'

const THINKS_MS = 1_200
let vendors: MadeUpVendors
/** Requests that are on their way, the most of them, and all. */
const out = { open: 0, most: 0, all: 0 }
let client: ReturnType<typeof makeClient>['client']

beforeAll(async () => {
  vendors = await startVendors()
  const slow = { ...connections(vendors).anthropic, firstAnswerWithin: 2, nextPieceWithin: 2 }
  client = makeClient(vendors, settingsOf(vendors, { main: { connection: 'slow', model: 'made-up-1', prices: PRICES } }, { slow }), {
    network: {
      async fetch(input, init) {
        out.all++
        out.most = Math.max(out.most, ++out.open)
        try {
          await Bun.sleep(THINKS_MS)
          return await fetch(input, init)
        } finally {
          out.open--
        }
      },
      secrets: [],
    },
  }).client
})
afterAll(() => vendors.close())

const ask = (name: string, signal?: AbortSignal): Promise<ModelAnswer> => workFor(name, () => client.call(request({ tellsWhenCut: true }), signal))

test('one that comes after hundreds goes out at once, and no time in the line counts as silence of the model', async () => {
  const many = Array.from({ length: MOST_QUESTIONS * 3 }, () => ask('finance/invoices'))
  await Bun.sleep(50)
  const from = performance.now()
  const one = ask('support/answer').then((answer) => ({ answer, ms: performance.now() - from }))
  const { answer, ms } = await one
  expect(answer.kind).toBe('answer')
  // some places are for whoever has hardly any. Behind all of them it would be four rounds
  expect(ms).toBeLessThan(1.9 * THINKS_MS)
  const answers = await Promise.all(many)
  // the last third waited for longer than the two seconds that a model has to begin, and nobody took the model for silent
  expect(answers.filter(({ kind }) => kind !== 'answer')).toEqual([])
  expect(answers.every(({ tries }) => tries.length === 1)).toBe(true)
  expect(out.most).toBeWithin(MOST_QUESTIONS * 0.9, MOST_QUESTIONS + 1)
  expect(out.all).toBe(MOST_QUESTIONS * 3 + 1)
}, 30_000)

test('a question that nobody needs any more leaves the line at once, costs nothing and does not go out', async () => {
  out.all = 0
  const many = Array.from({ length: MOST_QUESTIONS }, () => ask('finance/invoices'))
  await Bun.sleep(50)
  const end = new AbortController()
  const waits = ask('finance/invoices', end.signal)
  await Bun.sleep(20)
  const from = performance.now()
  end.abort(new Error('The run is canceled.'))
  expect(await waits).toMatchObject({ kind: 'failed', code: 'canceled', costUsd: '0' })
  expect(performance.now() - from).toBeLessThan(THINKS_MS / 2)
  await Promise.all(many)
  expect(out.all).toBe(MOST_QUESTIONS)
}, 30_000)
