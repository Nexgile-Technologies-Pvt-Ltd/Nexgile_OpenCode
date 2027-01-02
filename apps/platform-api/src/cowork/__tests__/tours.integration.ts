/**
 * LST-6 (#2406) on PostgreSQL through platform-api: what somebody has seen of the short tour of Cowork is theirs, also for a Viewer, and stands beside what they have seen in Studio and in
 * the company map. Run by `bun run test:platform cowork/__tests__/tours` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioToursSeen, type StudioTourLeft } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cowork_tours')
}, 120_000)
beforeEach(async () => { await w.t.admin`delete from user_tours` })
afterAll(async () => { await w?.close() }, 60_000)

const url = (rest = ''): string => `/api/v1/orgs/${c.orgA.id}/cowork/tours${rest}`
const seen = async (who: Person) => StudioToursSeen.parse((await w.call(who, 'GET', url())).body)
const keep = async (who: Person, tour: string, left: StudioTourLeft | object) => (await w.call(who, 'PUT', url(`/${tour}`), left)).status
const AT_TALK = { step: 'talk', address: 'o/acme/agents/open' }

test('each person has their own, also somebody who may only read, and it goes on where they left it', async () => {
  const { viewer, owner } = c.members.A
  expect(await seen(viewer)).toEqual({ tours: [], quiet: false })
  expect(await keep(viewer, 'cowork_places', { step: null, address: null })).toBe(204)
  expect(await keep(viewer, 'cowork_places', AT_TALK)).toBe(204)
  expect(await seen(viewer)).toEqual({ tours: [{ tour: 'cowork_places', ...AT_TALK }], quiet: false })
  expect(await seen(owner)).toEqual({ tours: [], quiet: false })
})

test('whoever wants no tour to come by itself said so for Cowork too, and it hears of no other tour', async () => {
  await w.t.admin`insert into user_tours (user_id, tour, step, quiet) values (${c.members.A.editor.userId}, 'chat', 'write', true)`
  expect(await seen(c.members.A.editor)).toEqual({ tours: [], quiet: true })
})

test('only this tour and pages of the app are kept, and nothing for another organisation', async () => {
  for (const [tour, left] of [['chat', { step: null, address: null }], ['map_graph', { step: null, address: null }], ['cowork_places', { step: 'box', address: 'https://evil.example.test/' }], ['cowork_places', { step: 'Ask <b>', address: null }]] as const) {
    expect([tour, await keep(c.members.A.editor, tour, left)]).toEqual([tour, 400])
  }
  const stranger = c.members.B.owner
  expect((await w.call(stranger, 'GET', url())).status).toBe(404)
  expect((await w.call(stranger, 'PUT', url('/cowork_places'), { step: null, address: null })).status).toBe(404)
  expect(await w.t.admin`select 1 from user_tours`).toHaveLength(0)
})
