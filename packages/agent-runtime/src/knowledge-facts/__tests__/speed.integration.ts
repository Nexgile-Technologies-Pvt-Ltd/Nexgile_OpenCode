/**
 * Half a million facts in one base (KBS-9): a path of six links in under a second for 95 of 100 questions, also over a thing with 50,000 links, and the page
 * with its numbers. `FACTS` makes it larger.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { countPairs, listPairs } from '../../store/index.ts'
import { runPath } from '../ask.ts'
import { type FactPath, PATH_LIMITS } from '../path.ts'
import { ADA, AREA, EDDIE, type FactsWorld, factsWorld, OLGA, RULES } from './world.ts'

const FACTS = Number(process.env.FACTS ?? 500_000)
const DOCUMENTS = FACTS / 100
const LINKS = 6
const THINGS = Math.round(FACTS / LINKS / 5.5)
const HUB = 50_000
const kinds = Array.from({ length: LINKS + 1 }, (_, at) => ({ id: `k${at}`, title: `Kind ${at}`, about: '' }))
const links = Array.from({ length: LINKS }, (_, at) => ({ id: `l${at}`, title: `leads to ${at}`, back: '', from: `k${at}`, to: `k${at + 1}`, one: null, about: '' }))
const map = { kinds, links }

let w: FactsWorld
beforeAll(async () => {
  w = await factsWorld()
  await w.bases.make(AREA, ADA, { id: 'big', ...RULES })
  await w.bases.change(AREA, EDDIE, 'big', { put: [{ key: 'first', text: '# First\n\nNothing.' }] })
  await w.read()
  await w.facts.setMap(AREA, OLGA, 'big', { kinds, links, trusted: [], version: 0 })
  const { sql } = w
  const begun = performance.now()
  const [{ shelf }] = (await sql`select shelf_id::text as shelf from knowledge_bases where id = 'big'`) as [{ shelf: string }]
  await sql`
    insert into search_documents (area_id, id, shelf_id, name, title, digest, about, parts, words)
    select ${AREA}, ('00000000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid, ${shelf}::uuid, 'doc-' || n, 'Document ' || n, 'd' || n, '{"version": "1", "notes": []}'::jsonb, 1, 10 from generate_series(1, ${DOCUMENTS}::int) n`
  // thing 1 of the kind 0 is number 1, and the kinds follow each other. The last one has many links
  await sql`
    insert into knowledge_things (area_id, base_id, id, kind, name, key, loose, root_id, made_at) overriding system value
    select ${AREA}, 'big', k * ${THINGS}::int + n, 'k' || k, 'Thing ' || k || '-' || n, 'thing ' || k || '-' || n, 'thing' || k || 'x' || n, k * ${THINGS}::int + n, now() from generate_series(0, ${LINKS}::int) k, generate_series(1, ${THINGS}::int) n`
  await sql`
    insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, decided_by, decided_at, made_at)
    select ${AREA}, 'big', ('00000000-0000-7000-8000-' || lpad((1 + n % ${DOCUMENTS}::int)::text, 12, '0'))::uuid, (n % ${LINKS}::int) * ${THINGS}::int + 1 + floor(random() * ${THINGS}::int), 'l' || (n % ${LINKS}::int),
      (n % ${LINKS}::int + 1) * ${THINGS}::int + 1 + floor(random() * ${THINGS}::int), 'The words of fact ' || n || ', as they stand in the document.', 1, 'Page ' || (n % 40), 'approved', 'eddie', now(), now()
    from generate_series(1, ${FACTS}::int) n on conflict do nothing`
  // one supplier of everything
  await sql`
    insert into knowledge_things (area_id, base_id, id, kind, name, key, loose, root_id, made_at) overriding system value
    select ${AREA}, 'big', 100000000 + n, 'k1', 'Hub ' || n, 'hub ' || n, 'hub' || n, 100000000 + n, now() from generate_series(1, ${HUB}::int) n`
  await sql`
    insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, decided_by, decided_at, made_at)
    select ${AREA}, 'big', '00000000-0000-7000-8000-000000000001'::uuid, 1, 'l0', 100000000 + n, 'One of many.', 1, 'Page 1', 'approved', 'eddie', now(), now() from generate_series(1, ${HUB}::int) n`
  console.log(`Made in ${Math.round((performance.now() - begun) / 1000)} s`)
  await sql`analyze knowledge_facts, knowledge_things, search_documents`
}, 300_000)
afterAll(() => w.drop())

const p95 = (times: number[]): number => times.toSorted((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
const path = (start: number, steps: Array<[link: string, isBack: boolean]>, answer: string): FactPath => ({ start: { id: String(start), kind: 'k0', name: 'x' }, steps: steps.map(([link, isBack]) => ({ link, isBack })), answer, end: null })
const who = { base: 'big', edition: 1, reader: ['role:clerk', 'person:sven'] }
const forward = links.map(({ id }): [string, boolean] => [id, false])
async function timed(times: number, one: () => Promise<unknown>): Promise<number> {
  const all: number[] = []
  for (let i = 0; i < times; i++) {
    const begun = performance.now()
    await one()
    all.push(performance.now() - begun)
  }
  return p95(all)
}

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
