/**
 * The Monday of a large company (END-4, #2214), small, with everything on: each kind of break once, and the last ones two at a time. A8 is the same at the size of
 * the guide. The boxes are processes of this machine here; the database with its standby, the object store and the handbook are containers, so it needs Docker.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { answeringBoxes } from '../../../apps/agent-runtime/src/__tests__/made-up-boxes.ts'
import type { Trouble } from './breaks.ts'
import { wrong } from './compare.ts'
import { hasDocker } from './container.ts'
import { languagesOf } from './customers.ts'
import { runMonday } from './monday-run.ts'

const MINUTE = 60_000
/** The customers' programs in two languages, and the one over gRPC. CI has the tools for them; on a machine of one's own, those for which it has them. */
const QUICK = ['typescript', 'python', 'grpc']
const libraries = process.env.CI ? QUICK : (await languagesOf(undefined)).filter((one) => QUICK.includes(one))
const EACH_ONCE: ReadonlyArray<readonly Trouble[]> = [['program'], ['stopped'], ['objects'], ['studio', 'boxes'], ['clock'], ['disk'], ['disk-full'], ['changeover'], ['index', 'model-silent'], ['stands-still'], ['database', 'model']]

let boxes: Awaited<ReturnType<typeof answeringBoxes>>
beforeAll(async () => {
  const programs = new ProcessBoxes()
  boxes = await answeringBoxes((call) => programs.run(call))
})
afterAll(() => boxes?.stop())

it.skipIf(!(await hasDocker()))('nothing is lost or done twice while everything around the Runtime breaks, and each time all is normal again by itself', async () => {
  const result = await runMonday(
    {
      people: 20, pageEveryMs: 3_000, talks: 3, talkPauseMs: 3_000, ordersPerSecond: 5, files: 1, fileBytes: 100 * 2 ** 20, searchers: 1, sums: 1, reports: 1, judged: 5, waiting: 60, longTalk: 40, refusalsPerSecond: 20, letters: 1, libraries,
      ms: 110_000, quietMs: 8_000, breaks: EACH_ONCE, awayMs: 8_000, backMs: 15_000,
    },
    { programs: 2, parts: 20_000, diskMb: 2_048, modelWithin: 8, boxes: { address: /http:[^']+/.exec(boxes.settings)![0], key: boxes.env.BOXES_KEY! }, log: (line) => console.log(line) },
  )
  // it says what is wrong with its own words
  expect(result.broken.filter(({ normalAfterMs }) => normalAfterMs === null || normalAfterMs > 2 * MINUTE)).toEqual([])
  expect(result.broken.length).toBe(EACH_ONCE.length)
  expect(result.books.examples).toEqual([])
  expect(wrong(result.books)).toBe(0)
  expect(result.books.right).toBe(result.books.cases)
  expect(result.missing).toEqual({ orders: 0, doubled: 0, talks: 0, sums: 0, reports: 0, files: 0, judged: 0, open: 0, waiting: 0, libraries: 0, whileStopped: 0 })
  // while the model said nothing: such a message has no answer, and nothing of it is still at work
  expect(result.tryAgain).toBeGreaterThan(0)
  expect(result.studio.told).toBe(result.studio.there)
  expect(result.recordIsWhole, result.notes.join('\n')).toBe(true)
  expect(result.leaked).toEqual([])
  expect(result.refused).toEqual({ count: expect.any(Number), weaker: 0 })
  expect(result.refused.count).toBeGreaterThan(1_000)
  expect(result.misled).toEqual({ count: expect.any(Number), paid: 0 })
  expect(result.misled.count).toBeGreaterThan(10)
  // then back to a copy of 15 seconds before the end
  expect(result.restored, result.notes.join('\n')).not.toBeNull()
  const { books, outside, ...restored } = result.restored!
  expect(books.examples).toEqual([])
  expect(books.right).toBe(books.cases)
  expect(outside).toBeGreaterThan(0)
  expect(restored).toMatchObject({ notListed: 0, bookedTooEarly: 0, repeated: 0, recordIsWhole: true, notes: [] })
  expect(restored.normalAfterMs!).toBeLessThan(2 * MINUTE)
  for (const [what, count] of Object.entries(result.count)) expect([what, count > 0]).toEqual([what, true])
}, 15 * MINUTE)
