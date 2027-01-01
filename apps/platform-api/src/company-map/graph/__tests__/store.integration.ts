/** Where the boxes of the graph stand (GRF-1, migrations 0783_company_map_places.sql and 0788_company_map_places_group.sql): one place for each box and view in an organisation, and none for another organisation. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { sqlState } from '@nexgile/db'
import { type PlatformTestDb, platformTestDb } from '../../../../test/helpers/platform-db.ts'
import type { KeptPlace } from '../places.ts'
import { keepPlaces, readPlaces } from '../store.ts'

let t: PlatformTestDb
const [A, B] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
const inOrg = <T>(orgId: string, run: Parameters<typeof t.db.withOrg<T>>[1]) => t.db.withOrg(orgId, run, { name: 'test' })
const read = (orgId = A) => inOrg(orgId, readPlaces)

beforeAll(async () => {
  t = await platformTestDb()
  for (const [id, slug] of [[A, 'places-a'], [B, 'places-b']] as const) await t.admin`insert into organizations (id, name, slug) values (${id}, ${slug}, ${slug})`
}, 120_000)
afterAll(() => t?.drop(), 60_000)

test('a box stands where it was put last, in each view for itself', async () => {
  await inOrg(A, (tx) => keepPlaces(tx, 'none', [{ within: '', key: 'object/order', x: 10, y: -20 }, { within: '', key: 'thing/customer', x: 0, y: 0 }]))
  await inOrg(A, (tx) => keepPlaces(tx, 'source', [{ within: '', key: 'group/CRM "North", ünï\\', x: 3, y: 0 }, { within: '', key: 'object/order', x: 1, y: 1 }]))
  await inOrg(A, (tx) => keepPlaces(tx, 'none', [{ within: '', key: 'object/order', x: 1_000_000, y: -1_000_000 }]))
  expect(await read()).toEqual([
    { view: 'none', within: '', key: 'object/order', x: 1_000_000, y: -1_000_000 }, { view: 'none', within: '', key: 'thing/customer', x: 0, y: 0 },
    { view: 'source', within: '', key: 'group/CRM "North", ünï\\', x: 3, y: 0 }, { view: 'source', within: '', key: 'object/order', x: 1, y: 1 },
  ])
  await inOrg(A, (tx) => keepPlaces(tx, 'none', []))
  expect(await read()).toHaveLength(4)
})

test('in each group a box has a place of its own', async () => {
  const at = (within: string, x: number): Omit<KeptPlace, 'view'> => ({ within, key: 'object/order', x, y: 0 })
  await inOrg(B, (tx) => keepPlaces(tx, 'area', [at('Sales', 1), at('Finance', 2)]))
  await inOrg(B, (tx) => keepPlaces(tx, 'area', [at('Sales', 3)]))
  expect(await read(B)).toEqual([{ view: 'area', ...at('Finance', 2) }, { view: 'area', ...at('Sales', 3) }])
  await t.admin`delete from company_map_places where org_id = ${B}`
})

test('another organisation has none of them, and its own do not change them', async () => {
  expect(await read(B)).toEqual([])
  await inOrg(B, (tx) => keepPlaces(tx, 'none', [{ within: '', key: 'object/order', x: 5, y: 5 }]))
  expect(await read(B)).toEqual([{ view: 'none', within: '', key: 'object/order', x: 5, y: 5 }])
  expect((await read()).find(({ view, key }) => view === 'none' && key === 'object/order')?.x).toBe(1_000_000)
})

test('several people who move the same boxes at once all come through, and each box stands where one of them put it', async () => {
  const keys = Array.from({ length: 300 }, (_, at) => `object/o${at}`)
  const shuffled = (seed: number) => [...keys].sort((a, b) => Bun.hash.crc32(`${seed}${a}`) - Bun.hash.crc32(`${seed}${b}`))
  await Promise.all([1, 2, 3, 4, 5, 6].map((who) => inOrg(A, (tx) => keepPlaces(tx, 'area', shuffled(who).map((key) => ({ within: '', key, x: who, y: who }))))))
  const places = (await read()).filter(({ view }) => view === 'area')
  expect(places).toHaveLength(300)
  for (const { x, y } of places) expect([x === y, x >= 1 && x <= 6]).toEqual([true, true])
})

test('a full map is written and read in a moment', async () => {
  const many = Array.from({ length: 2_000 }, (_, at) => ({ within: '', key: `number/n${at}`, x: at, y: -at }))
  const begin = performance.now()
  await inOrg(B, (tx) => keepPlaces(tx, 'owner', many))
  expect((await read(B)).filter(({ view }) => view === 'owner')).toHaveLength(2_000)
  expect(performance.now() - begin).toBeLessThan(2_000)
})

test('the table takes no view that the page does not know, and no place that is too far away', async () => {
  const put = (view: string, x: number) => inOrg(A, (tx) => keepPlaces(tx, view as 'none', [{ within: '', key: 'object/order', x, y: 0 }])).then(() => 'kept', sqlState)
  expect([await put('colour', 0), await put('none', 1_000_001), await put('none', 7)]).toEqual(['23514', '23514', 'kept'])
})
