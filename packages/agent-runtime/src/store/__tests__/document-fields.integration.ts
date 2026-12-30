/** Which documents a search takes (KBS-4): PostgreSQL decides it in one step with the search, and has to say the same as the package format does. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { comparableConditions, comparableFields, fitsAll, type FixedCondition } from '@nexgile/agent-spec/documents'
import { CONDITION_KINDS } from '@nexgile/agent-spec/schema'
import { documentsWithVectors, takeShelf } from '../index.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let sql: SQL
beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await sql.close()
  await t.drop()
})

/** Always the same ones, so that a failure comes back. */
function numbers(seed: number): (below: number) => number {
  return (below) => {
    seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5) | 0
    return ((seed ^ (seed >>> 14)) >>> 0) % below
  }
}
const NAMES = ['country', 'Country', 'valid from', 'version', 'constructor', 'übergabe', '国']
const VALUES = [
  'DE', 'de', 'De ', 'AT', 'D', 'de-AT', 'Straße', 'STRASSE', 'İ', 'ﬁ', '%', '_', 'd%', '\\', "o'neill", '"', '{}', 'true', 'null', '', ' ',
  '0', '-0', '10', '9', '010', '10.0', '10.5', '-3', '.5', '1e3', '٣', '99999999999999999999999999999.1', '99999999999999999999999999999.2', '1'.repeat(31),
  '2027-01-31', '2027-01-31T08:00:00Z', '2027-01-31 08:00', '2027-02-01', '2026-12-31', '2027-1-31', '2027-01-31x', '20270131',
]

test('PostgreSQL and the package format say the same of 200 made-up documents and 200 lists of conditions', async () => {
  const below = numbers(42)
  const some = <T>(all: readonly T[], most: number): T[] => Array.from({ length: below(most + 1) }, () => all[below(all.length)]!)
  const documents = new Map(Array.from({ length: 200 }, () => [Bun.randomUUIDv7(), comparableFields(Object.fromEntries(some(NAMES, 4).map((name) => [name, some(VALUES, 3)])))] as const))
  const shelf = await t.store.inArea('finance', (tx) => takeShelf(tx, 'base', 'made-up', { id: Bun.randomUUIDv7(), at: new Date() }))
  await sql`
    insert into search_documents (area_id, id, shelf_id, name, title, digest, parts, words, fields, editions) select 'finance', x.id, ${shelf!.id}::uuid, x.id::text, 'Text', x.id::text, 1, 1, x.fields, '{[1,)}'
    from jsonb_to_recordset(${JSON.stringify([...documents].map(([id, fields]) => ({ id, fields })))}::text::jsonb) as x (id uuid, fields jsonb)`
  let fits = 0
  for (let i = 0; i < 200; i++) {
    const where = comparableConditions(some(NAMES, 3).map((field): FixedCondition => {
      const is = CONDITION_KINDS[below(CONDITION_KINDS.length)]!
      return { field, is, values: is.endsWith('empty') ? [] : [VALUES[below(VALUES.length)]!, ...some(VALUES, 2)], orEmpty: below(4) === 0 }
    }))
    const said = await t.store.inArea('finance', (tx) => documentsWithVectors(tx, { shelf: shelf!.id, edition: 1, model: 'none', where }))
    expect(said).toHaveLength(200)
    expect(said.flatMap(({ id, mayRead }) => (mayRead === fitsAll(documents.get(id)!, where) ? [] : [{ fields: documents.get(id), where, postgres: mayRead }]))).toEqual([])
    fits += said.filter(({ mayRead }) => mayRead).length
  }
  // both answers came often enough to say something
  expect(fits).toBeGreaterThan(4_000)
  expect(fits).toBeLessThan(36_000)
})

test('a condition that this program does not know lets nothing through', async () => {
  const shelf = await t.store.inArea('finance', (tx) => takeShelf(tx, 'base', 'made-up'))
  expect((await t.store.inArea('finance', (tx) => documentsWithVectors(tx, { shelf: shelf!.id, edition: 1, model: 'none', where: [{ field: 'country', is: 'looks_like', values: ['de'], orEmpty: true }] }))).filter(({ mayRead }) => mayRead)).toEqual([])
})

test('the function that looks for words among documents finds none of another area, even when somebody names them', async () => {
  const shelf = await t.store.inArea('sales', (tx) => takeShelf(tx, 'base', 'theirs', { id: Bun.randomUUIDv7(), at: new Date() }))
  const document = Bun.randomUUIDv7()
  await sql`insert into search_documents (area_id, id, shelf_id, name, title, digest, parts, words) values ('sales', ${document}::uuid, ${shelf!.id}::uuid, 'price', 'Price', 'x', 1, 1)`
  await sql`insert into search_parts (area_id, document_id, number, shelf_id, length, place, text, words) values ('sales', ${document}::uuid, 1, ${shelf!.id}::uuid, 1, '', 'secret', 'secret'::tsvector)`
  const foundIn = (area: string) => sql.begin(async (tx) => {
    await tx`select set_config('agent_runtime.area_id', ${area}, true)`
    return Array.from(await tx`select number from parts_with_words_among(array[${document}::uuid], array['secret'], 10)`)
  })
  expect([await foundIn('sales'), await foundIn('finance')]).toEqual([[{ number: 1 }], []])
  // and the one that came after it, whether it asks the index or reads each part, for rare words, frequent ones, several at once and codes
  const bestIn = (area: string, [few, often, together, some, whole]: [string[], string[], string | null, string[], string[]], oneByOne: boolean) => sql.begin(async (tx) => {
    await tx`select set_config('agent_runtime.area_id', ${area}, true)`
    const texts = (all: string[]) => sql`array(select jsonb_array_elements_text(${JSON.stringify(all)}::text::jsonb))`
    return Array.from(await tx`select number from best_parts_with_words(array[${document}::uuid], ${texts(few)}, 10, 1, ${texts(often)}, array_fill(1::float8, array[${often.length}::int]), ${together}::text, ${texts(some)}, 10, ${texts(whole)}, 10, 10, ${oneByOne}::boolean)`)
  })
  const asked: Array<Parameters<typeof bestIn>[1]> = [[['secret'], [], null, [], []], [[], ['secret'], 'secret', ['secret'], []], [['secret'], ['secret'], 'secret', [], []], [[], [], null, [], ['secret']]]
  for (const one of asked) for (const oneByOne of [false, true]) expect([one, await bestIn('sales', one, oneByOne), await bestIn('finance', one, oneByOne)]).toEqual([one, [{ number: 1 }], []])
})
