/**
 * LIB-5 (#2080) on PostgreSQL through platform-api: what a person has seen of the tours of Studio is theirs, in every organisation and every browser, and nobody
 * else's. Run by `bun run test:platform studio/tours` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioToursSeen, type StudioTourLeft } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { registryWorld, type RegistryWorld } from '../../registry/__tests__/registry-world.ts'

setDefaultTimeout(120_000)

let r: RegistryWorld
beforeAll(async () => {
  r = await registryWorld('tours')
}, 120_000)
beforeEach(async () => {
  await r.w.t.admin`delete from user_tours`
})
afterAll(async () => {
  await r?.w.close()
}, 60_000)

const at = (org = r.A) => `/api/v1/orgs/${org}/studio/tours`
const seen = async (who: Person, org?: string) => StudioToursSeen.parse((await r.w.call(who, 'GET', at(org))).body)
const keep = async (who: Person, tour: string, left: StudioTourLeft | object, org?: string) => (await r.w.call(who, 'PUT', `${at(org)}/${tour}`, left)).status
const STORE = { step: 'inside', address: 'o/acme/studio/store' }

test('a tour is left, goes on, and is over: each person has their own, and a viewer has one too', async () => {
  expect(await seen(r.viewer)).toEqual({ tours: [], quiet: false })
  expect(await keep(r.viewer, 'first_project', { step: null, address: null })).toBe(204)
  expect(await seen(r.viewer)).toEqual({ tours: [{ tour: 'first_project', step: null, address: null }], quiet: false })
  expect(await keep(r.viewer, 'first_project', STORE)).toBe(204)
  expect(await keep(r.viewer, 'chat', { step: 'write', address: null })).toBe(204)
  expect(await seen(r.viewer)).toEqual({ tours: [{ tour: 'chat', step: 'write', address: null }, { tour: 'first_project', ...STORE }], quiet: false })
  expect(await seen(r.owner)).toEqual({ tours: [], quiet: false })
  expect(await keep(r.viewer, 'first_project', { step: null, address: null })).toBe(204)
  expect((await seen(r.viewer)).tours[1]).toEqual({ tour: 'first_project', step: null, address: null })
})

test('whoever wants no tour to come by itself is left alone, also when they take one later', async () => {
  expect(await keep(r.editor, 'chat', { step: null, address: null, quiet: true })).toBe(204)
  expect(await keep(r.editor, 'chat', { step: 'write', address: null })).toBe(204)
  expect(await seen(r.editor)).toEqual({ tours: [{ tour: 'chat', step: 'write', address: null }], quiet: true })
  expect((await seen(r.admin)).quiet).toBe(false)
})

test('two windows at the same moment: it stands there once, as one of them left it', async () => {
  const steps = Array.from({ length: 12 }, (_, i) => `step_${'abcdefghijkl'[i]}`)
  expect(new Set(await Promise.all(steps.map((step) => keep(r.editor, 'chat', { step, address: null }))))).toEqual(new Set([204]))
  const { tours } = await seen(r.editor)
  expect(tours).toHaveLength(1)
  expect(steps).toContain(tours[0]!.step!)
})

test('it is the person’s in the next organisation too, and no other organisation is reached', async () => {
  const other = r.c.orgB.id
  await r.w.t.admin`insert into memberships (org_id, user_id, role) values (${other}, ${r.editor.userId}, 'viewer')`
  await r.flag(true)
  expect(await keep(r.editor, 'chat', { step: 'write', address: null })).toBe(204)
  expect((await seen(r.editor, other)).tours).toEqual([{ tour: 'chat', step: 'write', address: null }])
  const stranger = r.c.members.B.owner
  for (const [method, path, body] of [['GET', at(), undefined], ['PUT', `${at()}/chat`, { step: null, address: null }]] as const) expect((await r.w.call(stranger, method, path, body)).status).toBe(404)
  expect(await r.w.t.admin`select 1 from user_tours where user_id = ${stranger.userId}`).toHaveLength(0)
})

test('only names of ours and pages of the app are kept', async () => {
  const wrong: Array<[string, object]> = [
    ['no_such_tour', { step: null, address: null }],
    ...['https://evil.example.test/', '//evil.example.test', '/o/acme', 'javascript:alert(1)', 'o/acme/studio?x=<b>', 'o/acme#x', 'o//acme', 'o/ä', '', `o/${'x'.repeat(500)}`].map((address): [string, object] => ['chat', { step: 'write', address }]),
    ['chat', { step: 'Write <b>', address: null }],
    ['chat', { step: 'x'.repeat(41), address: null }],
    ['chat', { step: null, address: 'o/acme/studio' }],
    ['chat', { step: 'write' }],
    ['chat', { step: 'write', address: null, title: 'Mine' }],
  ]
  for (const [tour, left] of wrong) expect([left, await keep(r.editor, tour, left)]).toEqual([left, 400])
  expect((await seen(r.editor)).tours).toEqual([])
})

test('with the switch off nothing of it is there', async () => {
  await r.flag(false)
  for (const [method, path, body] of [['GET', at(), undefined], ['PUT', `${at()}/chat`, { step: null, address: null }]] as const) {
    const answer = await r.w.call(r.owner, method, path, body)
    expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
  }
  await r.flag(true)
  expect(await seen(r.owner)).toEqual({ tours: [], quiet: false })
})
