/** One pace for a system that knows us by no account, in one program without a database (APP-3). With the database: `paces.integration.ts`. */
import { expect, test } from 'bun:test'
import { pacesHere, SharedPaces } from '../paces.ts'
import { HttpWay } from '../way.ts'
import { HttpSettingsSchema } from '../settings.ts'
import { asked, inOneLine, saysWhy } from './paces-world.ts'

test('one call at a time, and a pause between two of them', () => inOneLine([pacesHere()], 'arxiv/0'))
test('whoever cannot wait for their turn has asked nothing, and hears why', () => saysWhy([pacesHere()], 'arxiv/1'))

test('a limit for an hour: no more than its number, and who comes too late hears it at once', async () => {
  const { seen, refused } = await asked([pacesHere()], { of: 'hacker-news/0', perHour: 5 }, 8, { mayWaitMs: 2_000 })
  expect([seen.length, refused.length]).toEqual([5, 3])
  expect(refused[0]!.message).toBe('The system "arxiv" was not called: it takes 5 calls in an hour from all areas of this Runtime together. Its turn did not come within 2 seconds.')
})

test('who is stopped while they wait leaves the line, and the others go on', async () => {
  const paces = new SharedPaces(pacesHere())
  const pace = { of: 'arxiv/2', everyMs: 50 }
  const first = await paces.enter(pace, 'the system "arxiv"', { signal: new AbortController().signal, mayWaitMs: 1_000 })
  const stop = new AbortController()
  const second = paces.enter(pace, 'the system "arxiv"', { signal: stop.signal, mayWaitMs: 60_000 })
  stop.abort(new Error('stopped'))
  await expect(second).rejects.toThrow('stopped')
  await first()
  await (await paces.enter(pace, 'the system "arxiv"', { signal: new AbortController().signal, mayWaitMs: 1_000 }))()
})

test('two connections of two areas ask in one line, and a call that failed counts too', async () => {
  const calls: number[] = []
  const way = new HttpWay(HttpSettingsSchema, {
    paces: pacesHere(),
    connectionOf: async () => ({ settings: { url: 'https://papers.acme.test', sign_in: 'none' }, secret: null }),
    fetch: async () => {
      calls.push(performance.now())
      if (calls.length === 2) throw new Error('The line broke.')
      return new Response('{}')
    },
  })
  const read = (areaId: string) => way.run('read', { areaId, connection: 'papers', forPerson: null, timeoutMs: 5_000 }, async (system) => {
    await system.send({ method: 'GET', url: 'https://papers.acme.test/', headers: new Headers(), body: null }, async () => null, { together: { of: 'papers/0', everyMs: 80 } })
    return { kind: 'done' as const, at: new Date().toISOString(), output: null, version: null, more: false, notes: [] }
  })
  const kinds = (await Promise.all(['finance', 'sales', 'finance', 'service'].map(read))).map(({ kind }) => kind)
  expect(kinds.toSorted()).toEqual(['done', 'done', 'done', 'not_known'])
  expect(Math.min(...calls.slice(1).map((at, before) => at - calls[before]!))).toBeGreaterThanOrEqual(80)
})
