/** What a person has seen of the short tours of the Console (LIB-5, #2080), over HTTP: theirs alone, in every area and every browser. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)

let t: TestInstallation
let program: Program
let ada: TestCaller
let mia: TestCaller
let sam: TestCaller
const at = (area: string, tour = '') => `/api/v1/areas/${area}/my-tours${tour && `/${tour}`}`
const seen = async (who: TestCaller, area = 'finance') => (await call(program, who, 'GET', at(area))).body
const keep = async (who: TestCaller, tour: string, left: object, area = 'finance') => (await call(program, who, 'PUT', at(area, tour), left)).status
beforeAll(async () => {
  // both areas have it; `support` has not
  t = await createInstallation((text) => withFeatures('tours')(text).replace('  sales:\n', '  support:\n    name: Support\n    timeZone: Europe/Berlin\n    roles:\n      administrator: { groups: [support-admins] }\n  sales:\n'), undefined, { off: { support: ['tours'] } })
  program = await t.start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['auditor'] })
  mia = await addPerson(program, 'Mia', { finance: ['employee'] })
  sam = await addPerson(program, 'Sam', { sales: ['administrator'], support: ['administrator'] })
})
beforeEach(async () => {
  await t.owner`delete from person_tours`
})
afterAll(() => t?.drop())

test('a tour is left, goes on, and is over: also for somebody with a role of a package only, and in every area', async () => {
  expect(await seen(mia)).toEqual({ tours: [], quiet: false })
  expect(await keep(mia, 'chat', { step: null, address: null })).toBe(204)
  expect(await keep(mia, 'chat', { step: 'files', address: 'work/finance/chat' })).toBe(204)
  expect(await seen(mia)).toEqual({ tours: [{ tour: 'chat', step: 'files', address: 'work/finance/chat' }], quiet: false })
  expect(await keep(ada, 'budgets', { step: 'new', address: null })).toBe(204)
  expect(await seen(ada, 'sales')).toEqual({ tours: [{ tour: 'budgets', step: 'new', address: null }], quiet: false })
  expect(await keep(ada, 'budgets', { step: null, address: null }, 'sales')).toBe(204)
  expect((await seen(ada)).tours).toEqual([{ tour: 'budgets', step: null, address: null }])
  expect((await seen(sam, 'sales')).tours).toEqual([])
})

test('whoever wants no tour to come by itself is left alone, also when they take one later', async () => {
  expect(await keep(ada, 'quality', { step: null, address: null, quiet: true })).toBe(204)
  expect(await keep(ada, 'quality', { step: 'score', address: null })).toBe(204)
  expect(await seen(ada, 'sales')).toEqual({ tours: [{ tour: 'quality', step: 'score', address: null }], quiet: true })
  expect((await seen(mia)).quiet).toBe(false)
})

test('two windows at the same moment: it stands there once', async () => {
  expect(new Set(await Promise.all(Array.from({ length: 12 }, (_, i) => keep(ada, 'knowledge', { step: `step_${'abcdefghijkl'[i]}`, address: null }))))).toEqual(new Set([204]))
  expect((await seen(ada)).tours).toHaveLength(1)
})

test('only names of ours and pages of the Console are kept', async () => {
  for (const [tour, left] of [
    ['no_such_tour', { step: null, address: null }],
    ...['https://evil.example.test/', '//evil.example.test', '/areas/finance', 'javascript:alert(1)', 'areas?x=<b>', 'areas#x', 'areas//x', '', `a${'x'.repeat(500)}`].map((address) => ['chat', { step: 'files', address }] as const),
    ['chat', { step: 'Files <b>', address: null }],
    ['chat', { step: null, address: 'areas/finance' }],
    ['chat', { step: 'files' }],
  ] as const) expect([left, await keep(ada, tour, left)]).toEqual([left, 400])
  expect((await seen(ada)).tours).toEqual([])
})

test('who has no role there, a program with a key, and an area without the part get nothing', async () => {
  const key = await addKey(program, 'finance', 'operator')
  expect((await call(program, key, 'GET', at('finance'))).status).toBe(403)
  expect(await keep(key, 'chat', { step: null, address: null })).toBe(403)
  expect((await call(program, sam, 'GET', at('finance'))).status).toBe(404)
  expect(await keep(sam, 'chat', { step: null, address: null })).toBe(404)
  expect((await call(program, sam, 'GET', at('support'))).status).toBe(404)
  expect(await keep(sam, 'chat', { step: null, address: null }, 'support')).toBe(404)
})
