/** Work that needs several calls, when a crowd of it stands before a system that takes few of them. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type HttpSettings, HttpSettingsSchema } from '../settings.ts'
import { HttpWay } from '../way.ts'

const calls: string[] = []
let server: ReturnType<typeof Bun.serve>
beforeAll(() => {
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      calls.push(new URL(request.url).pathname.slice(1))
      await Bun.sleep(20)
      return Response.json({})
    },
  })
})
afterAll(() => server.stop(true))
beforeEach(() => void calls.splice(0))

/** One change with so many calls, one after the other. */
const change = (way: HttpWay<HttpSettings>, name: string, count: number, timeoutMs: number) =>
  way.run('write', { areaId: 'finance', connection: 'ledger', forPerson: null, timeoutMs }, async (system) => {
    for (let call = 1; call <= count; call++) await system.send({ method: call < count ? 'GET' : 'POST', url: `${server.url.origin}/${name}${call}`, headers: new Headers(), body: null }, async () => null, { isRead: call < count })
    return { kind: 'done', output: null, at: '2027-03-31T09:00:00.000Z', version: null, more: false, notes: [] }
  })
const oneAtATime = () => new HttpWay(HttpSettingsSchema, { connectionOf: async () => ({ settings: { url: server.url.origin, sign_in: 'none', at_once: 1 }, secret: null }) })

test('changes with several calls get done in the order in which they began', async () => {
  const way = oneAtATime()
  const outcomes = await Promise.all(['a', 'b', 'c'].map((name) => change(way, name, 3, 10_000)))
  expect(outcomes.map(({ kind }) => kind)).toEqual(['done', 'done', 'done'])
  // the place of the first one stands empty until it knows its next call, so the second one has begun meanwhile. The third one waits for them
  expect(calls).toEqual(['a1', 'b1', 'a2', 'b2', 'a3', 'b3', 'c1', 'c2', 'c3'])
})

test('of a crowd that is too large, those that began get done, and the others have asked nothing', async () => {
  const way = oneAtATime()
  // 24 changes with 5 calls of 20 ms are 2.4 seconds of work, and each may stand in the line for 500 ms
  const outcomes = await Promise.all(Array.from({ length: 24 }, (_, at) => change(way, `n${at}-`, 5, 1_000)))
  const done = outcomes.filter(({ kind }) => kind === 'done').length
  expect(done).toBeGreaterThanOrEqual(3)
  expect(outcomes.filter(({ kind }) => kind !== 'done')).toEqual(Array.from({ length: 24 - done }, () => expect.objectContaining({ kind: 'not_sent', code: 'too_many_calls' })))
  // at most the two that were at work when their time in the line was over
  expect(calls.length).toBeLessThanOrEqual(5 * (done + 2))
})
