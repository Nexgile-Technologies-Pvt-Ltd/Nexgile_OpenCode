/** What a Runtime says about the parts that its settings turn on. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { addKey, addPerson, call, NOBODY } from './callers.ts'
import { SOUND } from './sound-settings.ts'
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
  for (const until = Date.now() + 15_000; changed().length === 0 && Date.now() < until; ) await Bun.sleep(100)
  expect(changed()).toMatchObject([{ level: 'warn', file }])
  expect(await features(program)).toBeUndefined()
  await program.stop()
  const next = await t.start({}, read())
  expect(await features(next)).toEqual(['chat', 'quality'])
  await next.stop()
}, 60_000)
