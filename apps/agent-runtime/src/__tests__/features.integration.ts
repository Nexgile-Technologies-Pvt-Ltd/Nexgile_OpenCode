/** What a Runtime says about the parts that its settings turn on. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { readSettings } from '../settings.ts'
import { addKey, addPerson, call, NOBODY } from './callers.ts'
import { ROUTE_FIXTURES } from './route-fixtures.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
beforeAll(async () => {
  t = await createInstallation(undefined, undefined, { off: 'as-written' })
})
afterAll(() => t.drop())

const areaOf = async (program: Program, ...[caller, area]: [Parameters<typeof call>[1], string]) => (await call(program, caller, 'GET', `/api/v1/areas/${area}`)).body

test('with no features in the settings, an answer has no word about them; with one, only the people of its area hear of it', async () => {
  const before = await t.start()
  const [ada, sue] = [await addPerson(before, 'Ada', { finance: ['operator'] }), await addPerson(before, 'Sue', { sales: ['operator'] })]
  // what comes first in an area with nothing in it is no feature
  expect(Object.keys(await areaOf(before, ada, 'finance'))).toEqual(['id', 'name', 'timeZone', 'content', 'firstSteps'])
  expect(Object.keys((await call(before, ada, 'GET', '/api/v1/me')).body.areas[0])).toEqual(['id', 'name', 'roles', 'sees'])
  await before.stop()

  const settings = t.settings()
  const after = await t.start({}, { ...settings, areas: settings.areas.map((area) => (area.id === 'finance' ? { ...area, features: ['files', 'sealed_box'] } : area)) })
  expect((await areaOf(after, ada, 'finance')).features).toEqual(['files', 'sealed_box'])
  expect((await call(after, ada, 'GET', '/api/v1/me')).body.areas).toEqual([expect.objectContaining({ id: 'finance', features: ['files', 'sealed_box'] })])
  expect((await call(after, await addKey(after, 'finance', 'auditor'), 'GET', '/api/v1/me')).body.areas[0].features).toEqual(['files', 'sealed_box'])
  // another area has none, and who has no role here is not told that there is something
  expect(await areaOf(after, sue, 'sales')).not.toHaveProperty('features')
  expect(JSON.stringify((await call(after, sue, 'GET', '/api/v1/me')).body)).not.toContain('sealed_box')
  for (const caller of [sue, NOBODY]) expect(JSON.stringify((await call(after, caller, 'GET', '/api/v1/areas/finance')).body)).not.toContain('sealed_box')
  await after.stop()
})

test('a file that is changed while the program works changes nothing before the next start, and the log says so', async () => {
  const file = join(t.folder, 'settings.yaml')
  writeFileSync(file, SOUND)
  const read = () => readSettings(file, t.env)
  const program = await t.start({}, read())
  const ada = await addPerson(program, 'Ada', { finance: ['builder'] })
  const features = async (of: Program) => (await call(of, ada, 'GET', '/api/v1/areas/finance')).body.features
  writeFileSync(file, SOUND.replace('    timeZone: Europe/Berlin\n', (line) => `${line}    features: [quality, chat]\n`))
  const changed = () => t.lines.filter(({ event }) => event === 'settings_file_changed')
  for (const until = Date.now() + 45_000; changed().length === 0 && Date.now() < until; ) await Bun.sleep(100)
  expect(changed()).toMatchObject([{ level: 'warn', file }])
  expect(await features(program)).toBeUndefined()
  await program.stop()
  const next = await t.start({}, read())
  expect(await features(next)).toEqual(['chat', 'quality'])
  await next.stop()
}, 60_000)

test('where a part is not on, its routes are not there, and whoever has no role in the area hears no word about it', async () => {
  const program = await t.start({ parts: () => [] })
  const roles = ['administrator', 'approver', 'auditor', 'builder', 'operator']
  const [ada, sue] = [await addPerson(program, 'Ada', { finance: roles }), await addPerson(program, 'Sue', { sales: roles })]
  const ofParts = ROUTES.filter(({ feature }) => feature !== undefined)
  expect(ofParts.map(({ id }) => id)).toContain('runs.numbers')
  // a client of MCP reads an error in the words of its protocol, with the same code and the same sentence
  const NOTHING = { code: 'not_found', message: 'There is nothing at this address.' }
  const IN_RPC = { jsonrpc: '2.0', id: null, error: { code: 404, message: NOTHING.message, data: { code: NOTHING.code } } }
  for (const { id, method, path, errorsAs } of ofParts) {
    const { path: asked, body } = await ROUTE_FIXTURES[id]!.request(program, roles, ada)
    expect(asked).toMatch(new RegExp(`^${path.replace(':area', 'finance').replace(/:[A-Za-z]+/g, '[^/]+')}(?:\\?|$)`))
    expect({ id, ...(await call(program, ada, method, asked, body)) }).toMatchObject({ id, status: 404, body: errorsAs === 'json-rpc' ? IN_RPC : { error: NOTHING } })
    const [ofSue, ofNobody] = [await call(program, sue, method, asked, body), await call(program, NOBODY, method, asked, body)]
    expect({ status: ofSue.status, message: ofSue.body.error.message }).toEqual({ status: 404, message: 'There is no such area, or you have no role in it.' })
    expect(ofNobody.status).toBe(401)
  }
  await program.stop()
  // some hundred routes, one after the other
}, 240_000)

test('where runs are not found by everything, the list is what it was, and says no to what it cannot ask', async () => {
  const program = await t.start({ parts: () => [] })
  const ada = await addPerson(program, 'Ada', { finance: ['auditor'] })
  const list = (query: string) => call(program, ada, 'GET', `/api/v1/areas/finance/runs${query}`)
  for (const query of ['', '?state=failed,done', '?search=INV', '?endedWithinHours=24', '?package=refunds&workflow=refund', '?limit=1']) expect((await list(query)).status).toBe(200)
  expect((await list('?limit=1')).body.runs[0]).not.toHaveProperty('facts')
  for (const query of ['?last=7d', '?from=2026-12-01', '?tag=x', '?tool=a&state=done', '?with=facts', '?longerThanMs=1']) expect(await list(query)).toMatchObject({ status: 400, body: { error: { code: 'bad_request', reason: 'feature_off' } } })
  await program.stop()
})
