/**
 * Right after a reading has filled the tables, PostgreSQL has not counted them yet and makes its plans as if they were empty (KBS-9). Everything that a person does then with a
 * long document has to be as fast as an hour later: a list of a thousand facts took three seconds.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runPath } from '../ask.ts'
import { PATH_LIMITS } from '../path.ts'
import { ADA, AREA, EDDIE, type FactsWorld, factsWorld, OLGA, RULES } from './world.ts'

const FACTS = 2_000
const DOCUMENT = '00000000-0000-7000-8000-000000000001'
const kinds = ['part', 'unit', 'order'].map((id) => ({ id, title: id, about: '' }))
const links = [{ id: 'in', title: 'is built into', back: '', from: 'part', to: 'unit', one: 'to' as const, about: '' }, { id: 'waits', title: 'waits for', back: '', from: 'order', to: 'unit', one: null, about: '' }]

let w: FactsWorld
beforeAll(async () => {
  w = await factsWorld()
  const { sql } = w
  for (const table of ['knowledge_things', 'knowledge_facts', 'knowledge_thing_pairs', 'search_documents']) await sql.unsafe(`alter table ${table} set (autovacuum_enabled = false)`)
  await w.bases.make(AREA, ADA, { id: 'fresh', ...RULES })
  await w.bases.change(AREA, EDDIE, 'fresh', { put: [{ key: 'first', text: '# First\n\nNothing.' }] })
  await w.read()
  await w.facts.setMap(AREA, OLGA, 'fresh', { kinds, links, trusted: [], version: 0 })
  const [{ shelf }] = (await sql`select shelf_id::text as shelf from knowledge_bases where id = 'fresh'`) as [{ shelf: string }]
  await sql`insert into search_documents (area_id, id, shelf_id, name, title, digest, about, parts, words) values (${AREA}, ${DOCUMENT}::uuid, ${shelf}::uuid, 'long', 'A long list', 'd', '{"version": "1", "notes": []}'::jsonb, 1, 10)`
  // unit 1 has every part and every order, and part n and n + 1 are written nearly the same
  await sql`insert into knowledge_things (area_id, base_id, id, kind, name, key, loose, root_id, made_at) overriding system value
    select ${AREA}, 'fresh', n, case when n = 1 then 'unit' when n % 2 = 0 then 'part' else 'order' end, 'Thing ' || n, 'thing ' || n, 'thing' || n, n, now() from generate_series(1, ${FACTS}::int + 1) n`
  await sql`insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, made_at)
    select ${AREA}, 'fresh', ${DOCUMENT}::uuid, n, case when n % 2 = 0 then 'in' else 'waits' end, 1, 'The words of fact ' || n, n, '', 'draft', now() from generate_series(2, ${FACTS}::int + 1) n`
  await sql`insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why, state) select ${AREA}, 'fresh', n, n + 2, 'spelling', 'open' from generate_series(2, ${FACTS}::int - 1) n`
}, 60_000)
afterAll(() => w.drop())

test(`a document with ${FACTS} facts that was read a moment ago: each step of a person takes less than half a second`, async () => {
  const slow: Record<string, number> = {}
  const timed = async <T>(name: string, one: () => Promise<T>): Promise<T> => {
    const begun = performance.now()
    const got = await one()
    slow[name] = Math.round(performance.now() - begun)
    return got
  }
  const at = [AREA, EDDIE, 'fresh'] as const
  expect((await timed('the page', () => w.facts.view(...at))).counts.draft).toBe(FACTS)
  expect((await timed('what waits', () => w.facts.waiting(...at))).groups).toMatchObject([{ count: FACTS }])
  const first = await timed('the first facts of the document', () => w.facts.ofDocument(...at, DOCUMENT))
  expect(first.facts.map(({ part }) => part)).toEqual(Array.from({ length: 50 }, (_, i) => i + 2))
  const next = await timed('the next ones', () => w.facts.ofDocument(...at, DOCUMENT, { after: first.next }))
  expect(next.facts[0]!.part).toBe(52)
  // a list that ends with its page says so, and does not lead to an empty one
  expect((await w.facts.ofDocument(...at, DOCUMENT, { limit: FACTS })).next).toBeNull()
  expect((await w.facts.ofDocument(...at, DOCUMENT, { limit: FACTS - 1 })).next).not.toBeNull()
  expect([(await w.facts.waiting(...at, { limit: 1 })).next, (await w.facts.pairs(...at, { limit: FACTS - 2 })).next, (await w.facts.pairs(...at, { limit: FACTS - 3 })).next]).toEqual([null, null, expect.any(Object)])
  expect((await timed('the names', () => w.facts.pairs(...at))).pairs.length).toBeGreaterThan(0)
  await w.sql`update knowledge_facts set state = 'approved', decided_by = 'eddie', decided_at = now()`
  expect((await timed('a thing with all of them', () => w.facts.around(...at, '1'))).counts.map(({ count }) => count)).toEqual([FACTS / 2, FACTS / 2])
  expect((await timed('a search by name', () => w.facts.things(...at, { find: 'thing 19' }))).things.length).toBeGreaterThan(0)
  expect((await timed('taking 50 back', () => w.facts.decide(...at, first.facts.map(({ id }) => id), { was: 'approved', is: 'refused' }))).changed).toBe(50)
  await timed('joining two names', () => w.facts.decidePair(...at, ['100', '102'], { was: 'open', is: 'same' }))
  const who = { base: 'fresh', edition: 1, reader: null }
  const got = await timed('a question', () => w.t.store.inArea(AREA, (tx) => runPath(tx, who, { kinds, links }, { start: { id: '500', kind: 'part', name: 'x' }, steps: [{ link: 'in', isBack: false }, { link: 'waits', isBack: true }], answer: 'order', end: null }, PATH_LIMITS.answers)))
  expect('answers' in got && got.count).toBeGreaterThan(900)
  console.log(`Right after a reading with ${FACTS} facts, in ms: ${Object.entries(slow).map(([name, ms]) => `${name} ${ms}`).join(', ')}`)
  expect(Object.entries(slow).filter(([, ms]) => ms >= 500)).toEqual([])
}, 60_000)
