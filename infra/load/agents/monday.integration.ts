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
import { runMonday } from './monday-run.ts'

const MINUTE = 60_000
const EACH_ONCE: ReadonlyArray<readonly Trouble[]> = [['program'], ['objects'], ['studio', 'boxes'], ['changeover'], ['index', 'model'], ['stands-still'], ['database', 'model-silent']]

let boxes: Awaited<ReturnType<typeof answeringBoxes>>
beforeAll(async () => {
  const programs = new ProcessBoxes()
  boxes = await answeringBoxes((call) => programs.run(call))
})
afterAll(() => boxes?.stop())

it.skipIf(!(await hasDocker()))('nothing is lost or done twice while everything around the Runtime breaks, and each time all is normal again by itself', async () => {
  const result = await runMonday(
    {
      people: 20, pageEveryMs: 3_000, talks: 3, talkPauseMs: 3_000, ordersPerSecond: 5, files: 1, fileBytes: 20 * 2 ** 20, searchers: 1, sums: 1, reports: 1, judged: 5,
      ms: MINUTE, quietMs: 8_000, breaks: EACH_ONCE, awayMs: 8_000,
    },
    { programs: 2, parts: 20_000, boxes: { address: /http:[^']+/.exec(boxes.settings)![0], key: boxes.env.BOXES_KEY! }, log: (line) => console.log(line) },
  )
  // it says what is wrong with its own words
  expect(result.broken.filter(({ normalAfterMs }) => normalAfterMs === null || normalAfterMs > 2 * MINUTE)).toEqual([])
  expect(result.broken.length).toBe(EACH_ONCE.length)
  expect(result.books.examples).toEqual([])
  expect(wrong(result.books)).toBe(0)
  expect(result.books.right).toBe(result.books.cases)
  expect(result.missing).toEqual({ orders: 0, doubled: 0, talks: 0, sums: 0, reports: 0, files: 0, judged: 0, open: 0 })
  expect(result.studio.told).toBe(result.studio.there)
  expect(result.recordIsWhole).toBe(true)
  for (const [what, count] of Object.entries(result.count)) expect([what, count > 0]).toEqual([what, true])
}, 15 * MINUTE)
