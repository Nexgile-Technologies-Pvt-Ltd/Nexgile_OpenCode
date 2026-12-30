/**
 * Many facts in a Neo4j (KNW-4): all of them get there, a path of four links over them takes less than half a second for 95 of 100 questions with the
 * same answers as here, a thing with very many relations is gone over too, and all of it is taken away again. In a real database there are 200,000 of them
 * (`bun run test:indexes neo4j --facts`), in the made-up one a few.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { listFactGraphs } from '../../../store/index.ts'
import { runPath } from '../../ask.ts'
import { REAL } from '../../__tests__/graph-world.ts'
import { forward, manyFacts, map, path, thingsFor, timed, who } from '../../__tests__/many.ts'
import { AREA, type FactsWorld, factsWorld } from '../../__tests__/world.ts'
import { PATH_LIMITS } from '../../path.ts'
import type { Ran } from '../../walk.ts'

const FACTS = Number(process.env.FACTS ?? (REAL ? 200_000 : 1_200))
const HUB = REAL ? 50_000 : 400
const THINGS = thingsFor(FACTS)

let w: FactsWorld
const g = () => w.graph!
const { signal } = new AbortController()
const graph = async () => (await w.t.store.inArea(AREA, (tx) => listFactGraphs(tx, 'big')))[0]!
const thereAre = async (): Promise<number[]> => { const [found] = await g().sees(`MATCH (n:${g().prefix}Thing) OPTIONAL MATCH (n)-[r]->() RETURN count(DISTINCT n) AS nodes, count(r) AS relations`); return [Number(found!.nodes), Number(found!.relations)] }
beforeAll(async () => {
  w = await factsWorld({ facts: 'in Neo4j' })
  await manyFacts(w, { facts: FACTS, hub: HUB })
}, 300_000)
afterAll(() => w.drop())

let wanted = 0
test(`${FACTS + HUB} facts get there, each of them once`, async () => {
  g().connect('big')
  const begun = performance.now()
  const writer = g().writer()
  for (let round = 0; round < 1_000 && (round === 0 || (await graph()).state !== 'ready'); round++) await writer.round(AREA, signal)
  const [{ facts, things }] = (await w.sql`
    select count(*)::int as facts, (select count(*)::int from (select from_id from knowledge_facts where base_id = 'big' union select to_id from knowledge_facts where base_id = 'big') x) as things from knowledge_facts where base_id = 'big'`) as [{ facts: number; things: number }]
  wanted = facts
  console.log(`${facts} facts and ${things} things got there in ${Math.round((performance.now() - begun) / 1_000)} s`)
  expect((await graph()).state).toBe('ready')
  expect(await thereAre()).toEqual([things, facts])
}, 600_000)

const over = (start: number, links: Array<[string, boolean]>, answer: string): Promise<Ran | null> => g().search.ours({ areaId: AREA, who, signal }, map, path(start, links, answer), PATH_LIMITS.answers)
const here = (start: number, links: Array<[string, boolean]>, answer: string): Promise<Ran> => w.t.store.inArea(AREA, (tx) => runPath(tx, who, map, path(start, links, answer), PATH_LIMITS.answers))
const names = (got: Ran | null): unknown => got && ('answers' in got ? [got.count, got.answers.map(({ thing }) => thing.name)] : got.cannot)

test('a path of four links takes less than half a second, and leads to the same answers as here', async () => {
  const starts = Array.from({ length: 60 }, () => 2 + Math.floor(Math.random() * (THINGS - 2)))
  const got: Array<Ran | null> = []
  const ms = await timed(starts.length, async () => void got.push(await over(starts[got.length]!, forward.slice(0, 4), 'k4')))
  console.log(`Four links over ${wanted} facts in Neo4j: p95 ${Math.round(ms)} ms, ${Math.round(got.reduce((sum, one) => sum + (one && 'count' in one ? one.count : 0), 0) / got.length)} answers on average`)
  for (const [at, one] of got.entries()) expect(names(one)).toEqual(names(await here(starts[at]!, forward.slice(0, 4), 'k4')))
  expect(got.filter((one) => one && 'answers' in one).length).toBeGreaterThan(30)
  expect(ms).toBeLessThan(500)
}, 120_000)

test(`a thing with ${HUB} relations is gone over, and over all of them to the next kind`, async () => {
  const one = await timed(5, () => over(1, [['l0', false]], 'k1'))
  const next = await timed(5, () => over(1, [['l0', false], ['l1', false]], 'k2'))
  console.log(`One thing with ${HUB} relations: p95 ${Math.round(one)} ms, one link further ${Math.round(next)} ms`)
  expect(names(await over(1, [['l0', false]], 'k1'))).toEqual(names(await here(1, [['l0', false]], 'k1')))
  expect(Math.max(one, next)).toBeLessThan(PATH_LIMITS.ms)
  expect(g().problems).toEqual([])
}, 60_000)

test('all of it goes away again, and nothing of ours is left', async () => {
  const begun = performance.now()
  expect(await g().writer().takeAway(AREA, 'big', { by: 'ada', reason: 'We move.', replaces: 1 })).toBe(true)
  const writer = g().writer()
  for (let round = 0; round < 1_000 && g().taken.length === 0; round++) await writer.round(AREA, signal)
  console.log(`All of it was taken away in ${Math.round((performance.now() - begun) / 1_000)} s`)
  expect([await thereAre(), g().settings.has('big')]).toEqual([[0, 0], false])
}, 300_000)
