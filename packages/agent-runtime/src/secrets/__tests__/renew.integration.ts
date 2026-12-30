/** The day by which a named secret should be renewed (TOL-1): who hears of it, how often, and when it is over. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { listAreaEvents, listTroubles } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { daysUntil, noticeOf, type SecretSettings, tellSecretsToRenew } from '../index.ts'

const DAY = 86_400_000
let t: TestStore
let sql: SQL
let clock: ManualClock
let all: SecretSettings
beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
}, 60_000)
afterAll(async () => {
  await sql.close()
  await t.drop()
})
beforeEach(async () => {
  clock = new ManualClock(new Date('2027-03-01T09:00:00Z'))
  all = { 'shop-key': { title: 'Supplier key', owner: 'operator', place: 'stored', renewBy: '2027-04-15' }, 'no-day': { place: 'stored' } }
  await sql.unsafe("delete from area_events; delete from troubles; update areas set time_zone = 'Europe/Berlin'")
})

const at = (time: string): void => void (clock = new ManualClock(time))
const look = () => tellSecretsToRenew({ store: t.store, clock, settingsOf: (area) => (area === 'finance' ? all : {}) }, 'finance')
const open = async (area = 'finance'): Promise<unknown[][]> => (await t.store.inArea(area, (tx) => listTroubles(tx))).map(({ about, message }) => [about, message])
const told = async (): Promise<unknown[][]> => (await t.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type }) => type === 'secret.renew_soon').reverse().map(({ actor, details }) => [actor, details])
/** Hour by hour, as the program does it. */
async function hours(count: number): Promise<void> {
  for (let hour = 0; hour < count; hour++) {
    clock.advance(DAY / 24)
    await look()
  }
}

test('the operators hear of it 30, 7 and 1 days before, and when the day is over, once each', async () => {
  await look()
  expect(await open()).toEqual([])
  await hours(24 * 48)
  const says = (days: number) => [{ kind: 'system' }, { named: 'shop-key', days, until: '2027-04-15' }]
  expect(await told()).toEqual([says(30), says(7), says(1), says(0)])
  expect(await open()).toEqual([[
    { named: 'shop-key', days: '0', until: '2027-04-15T21:00:00.000Z', owner: 'operator' },
    'The secret "Supplier key" should have been renewed by 2027-04-15. The role "operator" looks after it. Its page under "Secrets" shows who uses it, and tests the new value with each of them before it holds.',
  ]])
}, 60_000)

test('only one entry stands on the page Problems at a time, and it goes with another day, with no day and with the secret', async () => {
  at('2027-04-09T09:00:00Z')
  await look()
  expect((await open()).map(([about]) => about)).toEqual([{ named: 'shop-key', days: '7', until: '2027-04-15T21:00:00.000Z', owner: 'operator' }])
  all = { 'shop-key': { place: 'stored', renewBy: '2027-04-10' } }
  await look()
  expect(await open()).toEqual([[{ named: 'shop-key', days: '1', until: '2027-04-10T21:00:00.000Z' }, expect.stringMatching(/^The secret "shop-key" should be renewed by 2027-04-10\. Its page/)]])
  all = { 'shop-key': { place: 'stored', renewBy: '2028-04-10' } }
  await look()
  expect(await open()).toEqual([])
  all = { 'shop-key': { place: 'stored', renewBy: '2027-04-10' } }
  await look()
  expect(await open()).toHaveLength(1)
  all = {}
  await look()
  expect(await open()).toEqual([])
})

test('two copies that look at the same moment say it once, and another area hears nothing', async () => {
  at('2027-04-09T09:00:00Z')
  await Promise.all(Array.from({ length: 6 }, look))
  expect(await told()).toHaveLength(1)
  expect(await open()).toHaveLength(1)
  expect(await open('people')).toEqual([])
})

test('the days are those of the area', () => {
  // 23:30 in Berlin on the 8th, and the 9th has begun in Tokyo
  const late = new Date('2027-04-08T21:30:00Z')
  expect([daysUntil('2027-04-09', late, 'Europe/Berlin'), daysUntil('2027-04-09', late, 'Asia/Tokyo'), daysUntil('2027-04-08', late, 'Asia/Tokyo')]).toEqual([1, 0, -1])
  // a day with 23 hours is a day too
  expect(daysUntil('2027-03-29', new Date('2027-03-27T12:00:00Z'), 'Europe/Berlin')).toBe(2)
  expect([31, 30, 8, 7, 2, 1, 0, -1, -400].map(noticeOf)).toEqual([null, 30, 30, 7, 7, 1, 1, 0, 0])
})
