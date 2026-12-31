/**
 * Half a million facts in one base (KBS-9): a path of six links in under a second for 95 of 100 questions, also over a thing with 50,000 links, and the page
 * with its numbers. `FACTS` makes it larger.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { countPairs, listPairs } from '../../store/index.ts'
import { runPath } from '../ask.ts'
import { PATH_LIMITS } from '../path.ts'
import { forward, LINKS, manyFacts, map, path, thingsFor, timed, who } from './many.ts'
import { AREA, EDDIE, type FactsWorld, factsWorld } from './world.ts'

const FACTS = Number(process.env.FACTS ?? 500_000)
const THINGS = thingsFor(FACTS)
const HUB = 50_000

let w: FactsWorld
beforeAll(async () => {
  w = await factsWorld()
  await manyFacts(w, { facts: FACTS, hub: HUB })
}, 300_000)
afterAll(() => w.drop())

test(`a path of six links over ${FACTS} facts takes less than a second`, async () => {
  const found: number[] = []
  const ms = await timed(30, async () => {
    const got = await w.t.store.inArea(AREA, (tx) => runPath(tx, who, map, path(2 + Math.floor(Math.random() * (THINGS - 2)), forward, 'k6'), PATH_LIMITS.answers))
    if ('answers' in got) {
      found.push(got.count)
      expect(got.answers).toHaveLength(Math.min(got.count, PATH_LIMITS.answers))
      expect(got.answers.every(({ way }) => way.length === LINKS)).toBe(true)
    }
  })
  console.log(`Six links over ${FACTS} facts: p95 ${Math.round(ms)} ms, ${Math.round(found.reduce((a, b) => a + b, 0) / found.length)} answers on average`)
  expect(found.length).toBeGreaterThan(20)
  expect(ms).toBeLessThan(1_000)
}, 100_000)

test(`one thing with ${HUB} links is answered, counted and gone over`, async () => {
  const run = (steps: Array<[string, boolean]>, answer: string) => w.t.store.inArea(AREA, (tx) => runPath(tx, who, map, path(1, steps, answer), PATH_LIMITS.answers))
  const direct = await timed(5, async () => expect(await run([['l0', false]], 'k1')).toMatchObject({ count: expect.any(Number) as never }))
  const got = await run([['l0', false]], 'k1')
  expect('answers' in got && [got.answers.length, got.count >= HUB]).toEqual([PATH_LIMITS.answers, true])
  // on over all of them to the next kind, and back to the thing itself, which is no answer to a question about it
  const over = await timed(5, () => run([['l0', false], ['l1', false]], 'k2'))
  const back = await timed(3, () => run([['l0', false], ['l0', true]], 'k0'))
  console.log(`One thing with ${HUB} links: p95 ${Math.round(direct)} ms, one link further ${Math.round(over)} ms, there and back ${Math.round(back)} ms`)
  expect(Math.max(direct, over, back)).toBeLessThan(PATH_LIMITS.ms)
}, 100_000)

test('the page with its numbers, a search by name and the picture around a thing stay fast', async () => {
  const view = await timed(10, async () => expect((await w.facts.view(AREA, EDDIE, 'big')).counts.approved).toBeGreaterThan(FACTS * 0.9))
  const names = await timed(10, async () => expect((await w.facts.things(AREA, EDDIE, 'big', { find: 'thing 3-12' })).things.length).toBeGreaterThan(0))
  const seldom = await timed(5, async () => expect((await w.facts.things(AREA, EDDIE, 'big', { find: 'nothing like this' })).things).toEqual([]))
  const around = await timed(10, async () => expect((await w.facts.around(AREA, EDDIE, 'big', '1')).counts[0]!.count).toBeGreaterThanOrEqual(HUB))
  console.log(`Over ${FACTS} facts: the page ${Math.round(view)} ms, names ${Math.round(names)} ms, a name that is not there ${Math.round(seldom)} ms, around a thing with ${HUB} links ${Math.round(around)} ms (p95)`)
  expect(Math.max(view, names, seldom, around)).toBeLessThan(1_000)
}, 100_000)

test(`names that can mean the same: also when one of them stands in ${HUB} facts, and for somebody who may read one document`, async () => {
  const { sql } = w
  await sql`insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why) select ${AREA}, 'big', n, n + 1, 'spelling' from generate_series(12, 6000, 2) n`
  // ten names look like the one that stands everywhere
  await sql`insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why) select ${AREA}, 'big', 1, n, 'spelling' from generate_series(2, 11) n`
  await sql`analyze knowledge_thing_pairs`
  const listed = (limit: number) => w.t.store.inArea(AREA, (tx) => listPairs(tx, who, 'open', { after: null, limit }))
  const [all, count] = [await timed(5, async () => expect(await listed(50)).toHaveLength(50)), await timed(5, async () => expect(await w.t.store.inArea(AREA, (tx) => countPairs(tx, who, 'open'))).toBe(1_000))]
  // the document with the many facts is not among those that this person may read
  await sql`update search_documents set readers = array['role:other'] where area_id = ${AREA} and name <> 'doc-7'`
  const few = await timed(5, async () => expect((await listed(50)).length).toBeLessThan(10))
  await sql`update search_documents set readers = null where area_id = ${AREA}`
  console.log(`Names to decide: 50 of them ${Math.round(all)} ms, how many ${Math.round(count)} ms, for somebody who may read one document ${Math.round(few)} ms (p95)`)
  expect(Math.max(all, count, few)).toBeLessThan(1_000)
}, 100_000)
