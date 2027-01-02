/**
 * What an area begins with when it is made (RDY-2, #2128; docs/agents/new-parts.md#on-from-the-start), with the whole program and in both directions: the line
 * that turns the first step on is there, or not. An area of before keeps exactly what it had, whichever version starts. Which parts are in a step, and
 * that none comes too early, is in packages/agent-spec/src/parts/__tests__/by-default.test.ts.
 */
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { partsFromStart } from '@nexgile/agent-spec/parts'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import { main } from '../main.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

/** As the one line would be with a release in its first step, and with one in both. */
const FIRST: ProgramOptions = { partsFromStart: () => partsFromStart({ 1: '9.8.7', 2: null }) }
const BOTH: ProgramOptions = { partsFromStart: () => partsFromStart({ 1: '9.8.7', 2: '9.9.0' }) }
const TODAY: ProgramOptions = {}
const STEP_1: AreaFeature[] = ['budgets', 'changes_overview', 'runs', 'schedules', 'settings', 'start_lists', 'tours', 'usage']

const installed: TestInstallation[] = []
const install = async (change?: (text: string) => string): Promise<TestInstallation> => {
  const t = await createInstallation(change, undefined, { off: 'as-written' })
  installed.push(t)
  return t
}
afterEach(async () => {
  for (const t of installed.splice(0)) await t.drop()
})

/** One more area behind those of the settings, with these lines of its own. */
const withArea = (id: string, ...lines: string[]) => (text: string): string =>
  text.replace(/^areas:\n/m, `areas:\n  ${id}:\n    name: ${id[0]!.toUpperCase()}${id.slice(1)}\n    timeZone: Europe/Berlin\n${lines.map((line) => `    ${line}\n`).join('')}    roles:\n      administrator: { people: [owner@acme.test] }\n`)
const featuresOf = (program: Program, id: string): readonly string[] => program.runtime.settings.areas.find((area) => area.id === id)!.features
const list = async (program: Program, who: TestCaller, area: string): Promise<any> => (await call(program, who, 'GET', `/api/v1/areas/${area}/new-parts`)).body
const partOf = async (program: Program, who: TestCaller, area: string, name: string): Promise<any> => (await list(program, who, area)).parts.find((one: { name: string }) => one.name === name)
const turn = async (program: Program, who: TestCaller, area: string, part: string, on: boolean) =>
  call(program, who, 'POST', `/api/v1/areas/${area}/new-parts`, { parts: [{ part, on, replaces: (await partOf(program, who, area, part)).change?.number ?? null }], reason: 'We want to see it.' })
const began = async (t: TestInstallation) => Object.fromEntries((await t.owner`select id, to_json(parts_from_start) as parts from areas order by id`).map(({ id, parts }: { id: string; parts: string[] }) => [id, parts]))

test('today no area begins with a part, on an empty database and on one that is there', async () => {
  const t = await install()
  for (const _ of [1, 2]) {
    const program = await t.start(TODAY)
    expect([featuresOf(program, 'finance'), featuresOf(program, 'sales')]).toEqual([[], []])
    await program.stop()
  }
  expect(await began(t)).toEqual({ finance: [], sales: [] })
  expect(t.lines.filter(({ event }) => event === 'area_made')).toEqual([])
})

test('with the line on, a new area begins with the first step, and an area of before keeps exactly the parts that it had', async () => {
  const t = await install((text) => text.replace('    name: Sales\n', '    name: Sales\n    features: [files]\n'))
  const before = await t.start(TODAY)
  const ada = await addPerson(before, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  expect((await turn(before, ada, 'finance', 'chat', true)).status).toBe(200)
  const [finance, sales] = [await list(before, ada, 'finance'), await list(before, ada, 'sales')]
  await before.stop()

  // the version that has the line, with one more area in the settings
  const after = await t.start(FIRST, t.settings(withArea('legal')))
  const eva = await addPerson(after, 'Eva', { finance: ['administrator'], sales: ['administrator'], legal: ['administrator'] })
  expect([featuresOf(after, 'finance'), featuresOf(after, 'sales'), featuresOf(after, 'legal')]).toEqual([['chat'], ['files'], STEP_1])
  // to the last field, with who turned it and why
  expect([await list(after, eva, 'finance'), await list(after, eva, 'sales')]).toEqual([finance, sales])
  expect(t.lines.filter(({ event }) => event === 'area_made').map(({ area, parts_from_start: parts }) => [area, parts])).toEqual([['legal', STEP_1.join(', ')]])

  const legal = await list(after, eva, 'legal')
  expect(legal.began).toEqual(STEP_1)
  expect(legal.parts.filter(({ state }: { state: string }) => state === 'on').map(({ name, from, fixed, change }: Record<string, unknown>) => ({ name, from, fixed, change }))).toEqual(STEP_1.map((name) => ({ name, from: 'start', fixed: null, change: null })))
  // their pages answer, and those of the others do not
  const answers = async (path: string): Promise<number> => (await call(after, eva, 'GET', `/api/v1/areas/legal/${path}`)).status
  expect([await answers('settings'), await answers('usage'), await answers('conversations')]).toEqual([200, 200, 404])
})

test('whoever does not want one turns it off, and it stays off through a start of any version, until somebody turns it on', async () => {
  const t = await install(withArea('legal'))
  let program = await t.start(FIRST)
  const eva = await addPerson(program, 'Eva', { legal: ['administrator'], sales: ['administrator'] })
  expect((await turn(program, eva, 'legal', 'usage', false)).status).toBe(200)
  await until('it is off', async () => !featuresOf(program, 'legal').includes('usage'))
  expect(await partOf(program, eva, 'legal', 'usage')).toMatchObject({ state: 'off', from: 'page', fixed: null, change: { on: false } })
  // what it did not begin with goes on beside it, as everywhere
  expect((await turn(program, eva, 'legal', 'chat', true)).status).toBe(200)
  const now = [...STEP_1.filter((name) => name !== 'usage'), 'chat'].sort()
  for (const options of [FIRST, TODAY, BOTH]) {
    await program.stop()
    program = await t.start(options)
    expect(featuresOf(program, 'legal')).toEqual(now)
    // and the area that was made with the same start is not touched by it
    expect(featuresOf(program, 'sales')).toEqual(STEP_1)
  }
  expect((await turn(program, eva, 'legal', 'usage', true)).status).toBe(200)
  await until('it is on', async () => featuresOf(program, 'legal').includes('usage'))
})

test('the other direction: without the line an area keeps what it began with, and only the next one begins with nothing', async () => {
  const t = await install()
  await (await t.start(FIRST)).stop()
  const program = await t.start(TODAY, t.settings(withArea('legal')))
  expect([featuresOf(program, 'finance'), featuresOf(program, 'legal')]).toEqual([STEP_1, []])
  expect(await began(t)).toEqual({ finance: STEP_1, legal: [], sales: STEP_1 })
})

test('an area that was closed and comes back is none that is new', async () => {
  const t = await install(withArea('legal'))
  await (await t.start(TODAY)).stop()
  await (await t.start(FIRST, createWithout(t))).stop()
  const program = await t.start(FIRST)
  expect(featuresOf(program, 'legal')).toEqual([])
})
/** The settings of this installation without the area that `withArea` has put in front. */
const createWithout = (t: TestInstallation) => t.settings((text) => text.replace(/^ {2}legal:\n(?: {4}.*\n)+/m, ''))

test('the settings file has the last word: what it names stays with it, and what it lets no page turn does not begin by itself', async () => {
  const t = await install((text) => withArea('legal', 'features: [runs, web]', 'locked: [parts.usage]')(withArea('tax', 'locked: [parts]')(text)))
  const program = await t.start(BOTH)
  const eva = await addPerson(program, 'Eva', { legal: ['administrator'], tax: ['administrator'] })
  const { parts, began: with_ } = await list(program, eva, 'legal')
  const of = (name: string) => parts.find((one: { name: string }) => one.name === name)
  expect([of('runs'), of('budgets'), of('usage')].map(({ state, from, fixed }) => [state, from, fixed])).toEqual([['on', 'file', 'in_file'], ['on', 'start', null], ['off', 'nobody', 'locked']])
  expect(with_).not.toContain('runs')
  expect(with_).toEqual(expect.arrayContaining(['chat', 'files', 'settings']))
  expect(featuresOf(program, 'tax')).toEqual([])
  expect((await call(program, eva, 'POST', '/api/v1/areas/legal/new-parts', { parts: [{ part: 'runs', on: false, replaces: null }], reason: 'Not here.' })).status).toBe(403)
})

test('"settings write" puts what an area began with into the file, so that the file alone says the same', async () => {
  const change = withArea('legal', 'features: [web]')
  const t = await install(change)
  const program = await t.start(FIRST)
  const eva = await addPerson(program, 'Eva', { legal: ['administrator'] })
  expect((await turn(program, eva, 'legal', 'tours', false)).status).toBe(200)
  await program.stop()
  const [path, to] = [join(t.folder, 'whole.yaml'), join(t.folder, 'written.yaml')]
  writeFileSync(path, `${change(SOUND)}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
  const said: string[] = []
  const say = (line: string): void => void said.push(line)
  expect(await main(['settings', 'write', '--settings', path, '--to', to], { out: say, err: say }, t.env), said.join('\n')).toBe(0)
  const written = t.settings(() => readFileSync(to, 'utf8'))
  const parts = [...STEP_1.filter((name) => name !== 'tours'), 'web']
  expect(Object.fromEntries(written.areas.map(({ id, features }) => [id, features.toSorted()]))).toEqual({ finance: STEP_1, legal: parts.sort() as AreaFeature[], sales: STEP_1 })
})

test('a name that this version does not know does nothing, and two copies that start at once make the same area', async () => {
  const t = await install()
  const copy: ProgramOptions = { parts: ({ areaSettingsPart }) => [areaSettingsPart] }
  const newer = { partsFromStart: () => ['runs', 'a_part_of_next_year'] as AreaFeature[] }
  const programs = await Promise.all([t.start({ ...newer, ...copy }), t.start({ ...newer, ...copy })])
  for (const program of programs) expect(featuresOf(program, 'finance')).toEqual(['runs'])
  expect(AREA_FEATURES).not.toContain('a_part_of_next_year' as never)
  expect(await began(t)).toMatchObject({ finance: ['runs', 'a_part_of_next_year'] })
})
