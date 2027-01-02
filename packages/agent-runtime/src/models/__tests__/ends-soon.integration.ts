/** The end of a model that an area works with (MDL-4): the operators read it 90 days before, once, and again when it is over. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { causesOf } from '../../alerts/causes.ts'
import { addTrouble, listTroubles, noteTrouble } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { endingModels, type FactsOfArea, modelChoice, modelFacts, type ModelsInUse, tellModelEnds } from '../index.ts'

const connections = {
  claude: { kind: 'anthropic', address: 'https://api.anthropic.com', labels: [] }, house: { kind: 'openai-compatible', address: 'http://10.0.0.7/v1', labels: [] },
} as unknown as ModelsInUse['connections']
const choice = (model: string, more: object = {}) => modelChoice.parse({ connection: 'claude', model, ...more })
const OLD = 'claude-opus-4-5'
const facts = (one: Record<string, object>): FactsOfArea => Object.fromEntries(Object.entries(one).map(([key, value]) => [key, modelFacts.parse(value)]))

let t: TestStore
let sql: SQL
let area: string
let count = 0
const clock = { at: '', now: () => new Date(clock.at) }
const troubles = (withNoted = false) => t.store.inArea(area, (tx) => listTroubles(tx, { withNoted }))
const look = (choices: ModelsInUse['choices'], own: FactsOfArea = {}) => tellModelEnds({ store: t.store, clock }, area, { connections, choices, facts: own })

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  area = `area-${++count}`
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Asia/Tokyo', '{}', now())`
})

test('which ones: each model once, with every role that can reach it, and none that a vendor only promises until a day', () => {
  const choices = {
    main: choice('claude-opus-5-6', { next: [{ connection: 'claude', model: OLD }] }), judge: choice(OLD),
    cheap: choice('claude-opus-5-6', { levels: { on: false, easy: { connection: 'house', model: 'small' }, decides: { connection: 'claude', model: OLD } } }), other: { ...choice('x'), connection: 'gone' },
  }
  const own = facts({ small: { connection: 'house', model: 'small', ends: '2027-01-10', instead: 'large' } })
  const old = { connection: 'claude', model: OLD, day: '2027-01-22', isFixed: true, instead: 'claude-opus-5-6', roles: ['cheap', 'judge', 'main'] }
  expect(endingModels({ connections, choices, facts: own }, '2027-01-11')).toEqual([{ connection: 'house', model: 'small', day: '2027-01-10', isFixed: true, instead: 'large', state: 'over', roles: ['cheap'] }, { ...old, state: 'soon' }])
  expect(endingModels({ connections, choices, facts: own }, '2026-09-01')).toEqual([])
  // the area knows of a later day: its contract says so
  expect(endingModels({ connections, choices, facts: facts({ old: { connection: 'claude', model: OLD, ends: '2028-01-01' } }) }, '2027-01-11')).toEqual([])
})

test('told 90 days before by the clock of the area, once, and once more when it is over; gone with the model', async () => {
  // in Tokyo it is the next day already: exactly 90 days
  clock.at = '2026-10-23T14:59:00Z'
  await look({ main: choice(OLD) })
  expect(await troubles()).toEqual([])
  clock.at = '2026-10-23T15:01:00Z'
  for (let times = 0; times < 3; times++) await look({ main: choice(OLD), judge: choice(OLD) })
  const [found, ...more] = await troubles()
  expect(more).toEqual([])
  expect(found).toMatchObject({ code: 'model.ends_soon', times: 1, about: { connection: 'claude', model: OLD, until: '2027-01-22T14:59:59.999Z' } })
  expect(found!.message).toBe('The model "claude-opus-4-5" of the connection "claude" ends on 2027-01-22. The roles "judge", "main" work with it. In its place: "claude-opus-5-6". Choose another model before that day, and let the tests run with it.')

  // whoever has read it is not told again, until it is over
  await t.store.inArea(area, (tx) => noteTrouble(tx, found!.id, { by: 'otto', times: found!.times, at: clock.now() }))
  await look({ main: choice(OLD), judge: choice(OLD) })
  expect(await troubles()).toEqual([])
  clock.at = '2027-01-22T15:01:00Z'
  await look({ main: choice(OLD), judge: choice(OLD) })
  expect((await troubles())[0]).toMatchObject({ message: expect.stringContaining('ended on 2027-01-22') })
  await look({ main: choice('claude-opus-5-6') })
  expect(await troubles(true)).toEqual([])
})

test('an alert says it too, with the day', async () => {
  clock.at = '2027-01-12T09:00:00Z'
  await look({ main: choice(OLD) })
  const told = await t.store.inArea(area, (tx) => causesOf(tx, { kind: 'ends_soon', days: 14 }, clock.now(), { timeZone: 'Asia/Tokyo', budgets: [], isStopped: () => false } as unknown as Parameters<typeof causesOf>[3]))
  expect(JSON.stringify(told)).toContain('"what":"model"')
  expect(JSON.stringify(told)).toContain('2027-01-22T14:59:59.999Z')
})

test('that another model answers behind a name is told until no role has the name, also in a list or as a level', async () => {
  const told = (model: string) => t.store.inArea(area, (tx) => addTrouble(tx, { code: 'model.other_version', about: { connection: 'claude', model }, message: 'Another model answers.', at: clock.now() }))
  clock.at = '2026-09-01T09:00:00Z'
  await told('newest')
  await told('small')
  await look({ main: choice('newest'), judge: choice('claude-opus-5-6', { next: [{ connection: 'claude', model: 'small' }] }) })
  expect((await troubles()).map(({ about }) => about.model).sort()).toEqual(['newest', 'small'])
  await look({ main: choice('newest-2026-08'), judge: choice('claude-opus-5-6', { next: [{ connection: 'claude', model: 'small' }] }) })
  expect((await troubles(true)).map(({ about }) => about.model)).toEqual(['small'])
  await look({ main: choice('newest-2026-08') })
  expect(await troubles(true)).toEqual([])
})
