/**
 * PRV-5 (#2480) on PostgreSQL through platform-api: what somebody has seen of the short tours of the company map is theirs, beside what they have seen in Studio. Run by
 * `bun run test:platform company-map/__tests__/tours` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { COMPANY_MAP_TOURS, StudioToursSeen, type StudioTourLeft } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { companyWorld, type CompanyWorld } from './company-world.ts'

setDefaultTimeout(120_000)

let m: CompanyWorld
beforeAll(async () => { m = await companyWorld('map_tours') }, 120_000)
beforeEach(async () => { await m.w.t.admin`delete from user_tours` })
afterAll(async () => { await m?.w.close() }, 60_000)

const seen = async (who: Person) => StudioToursSeen.parse((await m.w.call(who, 'GET', m.url('/tours'))).body)
const keep = async (who: Person, tour: string, left: StudioTourLeft | object) => (await m.w.call(who, 'PUT', m.url(`/tours/${tour}`), left)).status
const GRAPH = { step: 'find', address: 'o/acme/map/graph' }

test('each person has their own, also somebody who may only read, and it goes on where they left it', async () => {
  expect(await seen(m.viewer)).toEqual({ tours: [], quiet: false })
  for (const tour of COMPANY_MAP_TOURS) expect(await keep(m.viewer, tour, { step: null, address: null })).toBe(204)
  expect(await keep(m.viewer, 'map_graph', GRAPH)).toBe(204)
  expect(await seen(m.viewer)).toEqual({ tours: [{ tour: 'map_ask', step: null, address: null }, { tour: 'map_graph', ...GRAPH }], quiet: false })
  expect(await seen(m.owner)).toEqual({ tours: [], quiet: false })
})

test('whoever wants no tour to come by itself said so for Studio and for the map, and neither hears of the other one’s tours', async () => {
  await m.w.t.admin`insert into user_tours (user_id, tour, step, quiet) values (${m.editor.userId}, 'chat', 'write', true)`
  expect(await seen(m.editor)).toEqual({ tours: [], quiet: true })
  expect((await seen(m.admin)).quiet).toBe(false)
})

test('only the two tours and pages of the app are kept, nothing of it with a token, and nothing for another organisation', async () => {
  for (const [tour, left] of [['chat', { step: null, address: null }], ['no_such_tour', { step: null, address: null }], ['map_ask', { step: 'line', address: 'https://evil.example.test/' }], ['map_ask', { step: 'Ask <b>', address: null }]] as const) {
    expect([tour, await keep(m.editor, tour, left)]).toEqual([tour, 400])
  }
  const stranger = m.c.members.B.owner
  for (const [method, path, body] of [['GET', '/tours', undefined], ['PUT', '/tours/map_ask', { step: null, address: null }]] as const) expect((await m.w.call(stranger, method, m.url(path), body)).status).toBe(404)
  expect(await m.w.t.admin`select 1 from user_tours`).toHaveLength(0)
})
