/** What a Runtime says about the parts that its settings turn on. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t.drop())

const areaOf = async (program: Program, ...[caller, area]: [Parameters<typeof call>[1], string]) => (await call(program, caller, 'GET', `/api/v1/areas/${area}`)).body

test('with no features in the settings, an answer has no word about them; with one, only the people of its area hear of it', async () => {
  const before = await t.start()
  const [ada, sue] = [await addPerson(before, 'Ada', { finance: ['operator'] }), await addPerson(before, 'Sue', { sales: ['operator'] })]
  expect(Object.keys(await areaOf(before, ada, 'finance'))).toEqual(['id', 'name', 'timeZone', 'content'])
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
})
