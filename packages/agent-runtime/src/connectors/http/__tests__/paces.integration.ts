/** One pace for all copies of the program, with the real database (APP-3). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { openStore, type Store } from '../../../store/index.ts'
import { createTestStore, type TestStore } from '../../../store/testing/index.ts'
import { pacesHere, SharedPaces, storedPaces } from '../paces.ts'
import { asked, inOneLine, leastPause, saysWhy } from './paces-world.ts'

let t: TestStore
let other: Store
beforeAll(async () => {
  t = await createTestStore()
  other = await openStore({ url: t.ownerUrl, objects: t.store.objects, allowOwner: true, connections: 4 })
}, 120_000)
afterAll(async () => {
  await other?.close()
  await t?.drop()
})
const both = () => [storedPaces(t.store), storedPaces(other)]

test('two copies ask one call at a time, and keep the pause', () => inOneLine(both(), 'arxiv/0'))
test('two that keep it for themselves alone do not: the test sees that', async () => {
  const { seen } = await asked([pacesHere(), pacesHere()], { of: 'arxiv/0', everyMs: 60 }, 12)
  expect(leastPause(seen)).toBeLessThan(60)
})
test('whoever cannot wait for their turn has asked nothing, and hears why', () => saysWhy(both(), 'arxiv/1'))

test('a limit for an hour holds for both together: a tenth at once, the others at an even pace', async () => {
  const { seen, refused } = await asked(both(), { of: 'hacker-news/0', perHour: 100 }, 40, { mayWaitMs: 200 })
  expect([seen.length, refused.length]).toEqual([10, 30])
  expect(refused[0]!.code).toBe('too_many_calls')
  // 90 in an hour after those ten, so 100 in any hour: the next one comes 40 seconds after the first
  const wait = await storedPaces(other).count({ name: 'hacker-news/0', perHour: 100 })
  expect(wait).toBeGreaterThan(30_000)
  expect(wait).toBeLessThanOrEqual(40_000)
})

test('a program that was killed holds the line no longer than its time, and then takes it from nobody', async () => {
  const [mine, theirs] = both()
  const pace = { name: 'arxiv/2', everyMs: 50 }
  expect(await mine!.begin({ ...pace, holder: 'killed', openMs: 300 })).toBeNull()
  expect(await theirs!.begin({ ...pace, holder: 'next', openMs: 300 })).toBe(50)
  await Bun.sleep(360)
  expect(await theirs!.begin({ ...pace, holder: 'next', openMs: 5_000 })).toBeNull()
  // it was only slow, and says now that it is over: the other one is still at it
  await mine!.end({ ...pace, holder: 'killed' })
  expect(await mine!.begin({ ...pace, holder: 'third', openMs: 300 })).toBe(50)
})

test('while the database is away nothing is asked, and nobody stands in the line for ever', async () => {
  const away = new SharedPaces({ begin: async () => { throw new Error('away') }, end: async () => { throw new Error('away') }, count: async () => 0 })
  await expect(away.enter({ of: 'arxiv/3', everyMs: 50 }, 'the system "arxiv"', { signal: new AbortController().signal, mayWaitMs: 1_000 })).rejects.toThrow('away')
})
