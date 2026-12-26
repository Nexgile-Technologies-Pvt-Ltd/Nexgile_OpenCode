/** What a connector does with a large answer when three others are in the memory already (#1650): of each kind the same. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolOutcome } from '../../contracts/index.ts'
import { NoRoom, onlyReads, roomForLarge } from '../../engine/large.ts'
import { asStep, Attempt } from '../../engine/step-at-work.ts'
import { callOf as httpCall, connected } from '../http/__tests__/world.ts'
import { GET, openWorld, type World } from '../mcp/__tests__/world.ts'
import { callOf as sqlCall, openShop, type Shop } from '../sql/__tests__/world.ts'

const text = { type: 'string' }
const list: JsonObject = { type: 'array', items: { type: 'object', properties: { id: text, name: text } } }
const items = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `r-${index}`, name: 'Paid by card, sent to Main Street' }))
/** About 1.4 MB. */
const MANY = 20_000

const letGo = Promise.withResolvers<void>()
const system = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(request) {
    const { pathname } = new URL(request.url)
    // the first part of it is large, and the rest never comes
    if (pathname === '/endless') return new Response(new ReadableStream({ start: (stream) => stream.enqueue(JSON.stringify(items(MANY)).slice(0, -1)), cancel: () => letGo.resolve() }), { headers: { 'content-type': 'application/json' } })
    return Response.json(items(pathname === '/many' ? MANY : 10))
  },
})
let mcp: World
let shop: Shop
beforeAll(async () => {
  mcp = await openWorld({ run: (_name, input) => ({ result: { content: [], structuredContent: { items: items(input.id === 'many' ? MANY : 10) } } }) })
  shop = await openShop()
})
afterAll(async () => {
  await shop?.close()
  await mcp?.close()
  await system.stop(true)
})

const http = connected({ url: system.url.origin }).connector
const reads: Record<string, (isLarge: boolean) => Promise<ToolOutcome>> = {
  http: (isLarge) => http.read(httpCall({ method: 'GET', path: isLarge ? '/many' : '/few' }, {}, { outputSchema: list })),
  mcp: async (isLarge) => mcp.connector.read(await mcp.call(GET, { id: isLarge ? 'many' : 'few' }, { outputSchema: { type: 'object', properties: { items: list } } })),
  sql: (isLarge) => shop.connector.read(sqlCall({ query: `select n::text as id, repeat('x', 1500) as name from generate_series(1, ${isLarge ? 1_000 : 10}) n`, limit: 1_000 }, {}, { outputSchema: list })),
}
/** Does it as one attempt of a step. */
const inStep = <T>(work: () => T, attempt = new Attempt()): T => asStep({ runId: 'r', key: 's' }, work, attempt)

for (const [kind, read] of Object.entries(reads)) {
  describe(kind, () => {
    test('a large answer without room is given up with NoRoom, and comes when there is some', async () => {
      const others = [new Attempt(), new Attempt(), new Attempt()]
      for (const other of others) inStep(() => (onlyReads(), roomForLarge()), other)
      const mine = () => inStep(() => (onlyReads(), read(true)))
      expect(await mine().then((outcome) => outcome.kind, (error: unknown) => error)).toBeInstanceOf(NoRoom)
      // a small one needs none, and whoever may not be asked twice gets its answer
      expect((await inStep(() => (onlyReads(), read(false)))).kind).toBe('done')
      expect((await inStep(() => read(true))).kind).toBe('done')
      expect((await read(true)).kind).toBe('done')

      others[0]!.end()
      const attempt = new Attempt()
      const outcome = await inStep(() => (onlyReads(), read(true)), attempt)
      expect(outcome.kind).toBe('done')
      expect(JSON.stringify(outcome).length).toBeGreaterThan(1_000_000)
      // it keeps its room until its result is kept
      expect(await mine().then((outcome) => outcome.kind, (error: unknown) => error)).toBeInstanceOf(NoRoom)
      for (const one of [attempt, ...others]) one.end()
    })
  })
}

test('the rest of an answer that is given up is not waited for, and the system hears that nobody reads it', async () => {
  const others = [new Attempt(), new Attempt(), new Attempt()]
  for (const other of others) inStep(() => (onlyReads(), roomForLarge()), other)
  const begun = performance.now()
  const read = inStep(() => (onlyReads(), http.read(httpCall({ method: 'GET', path: '/endless' }, {}, { outputSchema: list }))))
  expect(await read.then((outcome) => outcome.kind, (error: unknown) => error)).toBeInstanceOf(NoRoom)
  await letGo.promise
  expect(performance.now() - begun).toBeLessThan(3_000)
  for (const one of others) one.end()
})
