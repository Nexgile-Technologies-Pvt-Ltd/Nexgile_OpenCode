/** Which version of a model has answered in an area (docs/agents/models.md#another-model-behind-the-same-name), with a real database and made-up makers. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { answeredAs, deleteOldModelVersions, listModelVersions } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { startVendors, type MadeUpVendors, type SeenRequest, type VendorPlan } from '../../testing/vendors.ts'
import { createModelClient, localSecrets, type ModelChoice, type ModelSettings, type NewVersion, versionsInStore } from '../index.ts'
import { madeUpEnv, PRICES, quickClock, request, settingsOf } from './setup.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
let t: TestStore
let owner: SQL
let vendors: MadeUpVendors
let settings: ModelSettings
let clock: ReturnType<typeof quickClock>
let told: NewVersion[]
/** What each model says that it is. */
let versions: Record<string, string>

beforeAll(async () => {
  ;[t, vendors] = await Promise.all([createTestStore(), startVendors()])
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await vendors?.close()
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  vendors.reset()
  vendors.otherwise = ({ body }: SeenRequest): VendorPlan => ({ kind: 'said', text: ['Yes.'], calls: [], ended: 'stop', version: versions[String(body.model)] ?? String(body.model) })
  versions = { large: 'large-2026-08-01' }
  told = []
  clock = quickClock(Date.parse('2027-01-02T08:00:00Z'))
  settings = settingsOf(vendors, { main: { connection: 'chat', model: 'large', prices: PRICES } as ModelChoice })
  await owner`delete from model_versions`
})

/** A copy of the program. */
function program({ tell = async (news: NewVersion): Promise<void> => void told.push(news), store = t.store }: { tell?(news: NewVersion): Promise<void>; store?: Pick<TestStore['store'], 'inArea'> } = {}) {
  const wrong: unknown[] = []
  const client = createModelClient({
    settings: () => settings, secrets: localSecrets(madeUpEnv(vendors)), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, reserveTested: async () => true, stops: { covering: async () => null }, tell: async () => {}, clock,
    versions: versionsInStore({ store, clock, tell, say: (error) => wrong.push(error) }),
  })
  return { ask: async (areaId = 'finance') => (await client.call({ ...request(), areaId, releaseDigest: '' })).kind, wrong }
}
const known = async (area = 'finance') => (await t.store.inArea(area, listModelVersions)).map(({ version, firstAt, lastAt }) => [version, firstAt.toISOString().slice(5, 16), lastAt.toISOString().slice(5, 16)])
const later = (ms: number) => clock.waitUntil(new Date(clock.now().getTime() + ms))

describe('each answer says which model has given it', () => {
  test('the first one is written down and nobody is told: nobody knows what was before', async () => {
    expect(await program().ask()).toBe('answer')
    expect(await known()).toEqual([['large-2026-08-01', '01-02T08:00', '01-02T08:00']])
    expect(await known('sales')).toEqual([])
    expect(told).toEqual([])
  })

  test('a maker that says only the name that it was asked for has said nothing', async () => {
    for (const same of ['large', 'LARGE', 'acme/large']) {
      versions.large = same
      expect(await program().ask()).toBe('answer')
    }
    expect(await known()).toEqual([])
  })

  test('another one answers: at once it stands there with the one before, and it is told once, whatever number of programs and of questions there are', async () => {
    const [one, two] = [program(), program()]
    await Promise.all([one.ask(), two.ask()])
    await later(50 * MINUTE)
    versions.large = 'large-2026-09-01'
    await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 === 0 ? one : two).ask()))
    expect(told).toEqual([{
      areaId: 'finance', place: { connection: 'chat', model: 'large' }, now: { version: 'large-2026-09-01', since: new Date('2027-01-02T08:50:00Z') }, before: { version: 'large-2026-08-01', until: new Date('2027-01-02T08:00:00Z') },
    }])
    expect(await known()).toEqual([['large-2026-09-01', '01-02T08:50', '01-02T08:50'], ['large-2026-08-01', '01-02T08:00', '01-02T08:00']])
    // and a copy that begins later tells nobody again
    await program().ask()
    expect(told).toHaveLength(1)
    // the other area has asked nobody
    expect(await known('sales')).toEqual([])
  })

  test('the database is asked once an hour, and once a minute for each while two answer in turns', async () => {
    let count = 0
    const counted: Pick<TestStore['store'], 'inArea'> = { inArea: (...args) => (count++, t.store.inArea(...args)) }
    const { ask } = program({ store: counted })
    for (let minute = 0; minute < 60; minute++) {
      await ask()
      await later(MINUTE)
    }
    expect(count).toBe(1)
    await ask()
    expect(count).toBe(2)
    for (let question = 0; question < 20; question++) {
      versions.large = question % 2 === 0 ? 'large-2026-09-01' : 'large-2026-08-01'
      await ask()
    }
    // and once more to write down that it was told
    expect(count).toBe(4)
    expect(told).toHaveLength(1)
    await later(MINUTE)
    for (const version of ['large-2026-09-01', 'large-2026-08-01', 'large-2026-09-01']) {
      versions.large = version
      await ask()
    }
    expect(count).toBe(6)
    expect(told).toHaveLength(1)
  })

  test('nobody could be told, or the database was away: the answer comes all the same, and the next one says it', async () => {
    let isAway = true
    const { ask, wrong } = program({ tell: async (news) => { if (isAway) throw new Error('away'); told.push(news) } })
    await ask()
    versions.large = 'large-2026-09-01'
    expect(await ask()).toBe('answer')
    expect([told.length, wrong.length]).toEqual([0, 1])
    isAway = false
    expect(await ask()).toBe('answer')
    expect(told).toMatchObject([{ now: { version: 'large-2026-09-01' }, before: { version: 'large-2026-08-01' } }])
    await ask()
    expect(told).toHaveLength(1)
    const broken = program({ store: { inArea: () => Promise.reject(new Error('no database')) } })
    expect(await broken.ask()).toBe('answer')
    expect(broken.wrong).toHaveLength(1)
  })

  test('the program that had to tell it ends in the middle: the next one tells it after a minute, once, and with the day on which it began', async () => {
    const ends = program({ tell: () => new Promise(() => {}) })
    await ends.ask()
    versions.large = 'large-2026-09-01'
    void ends.ask()
    while ((await known()).length < 2) await Bun.sleep(5)
    // another copy that answers at the same time leaves it to the first one
    await program().ask()
    expect(told).toEqual([])
    later(2 * HOUR)
    const [next, other] = [program(), program()]
    await next.ask()
    expect(told).toMatchObject([{ now: { version: 'large-2026-09-01', since: new Date('2027-01-02T08:00:00Z') }, before: { version: 'large-2026-08-01' } }])
    await other.ask()
    later(2 * HOUR)
    await next.ask()
    expect(told).toHaveLength(1)
  })

  test('a question that fails says nothing', async () => {
    vendors.otherwise = () => ({ kind: 'error', status: 400, message: 'No' })
    expect(await program().ask()).toBe('failed')
    expect(await known()).toEqual([])
  })
})

describe('the table', () => {
  const place = { connection: 'chat', model: 'large' }
  const as = (version: string, minute: number, of = place) => t.store.inArea('finance', (tx) => answeredAs(tx, { ...of, version }, new Date(Date.parse('2027-01-02T08:00:00Z') + minute * MINUTE)))

  test('a server that says something new each time fills it with six names in a day, and twenty in all', async () => {
    for (let minute = 0; minute < 30; minute++) await as(`run-${minute}`, minute)
    expect(await known()).toHaveLength(6)
    for (let day = 1; day < 6; day++) for (let minute = 0; minute < 30; minute++) await as(`day-${day}-${minute}`, day * 25 * 60 + minute)
    const all = await known()
    expect(all).toHaveLength(20)
    expect(all[0]![0]).toBe('day-5-5')
  })
  test('the time goes only forward, and a name can be long or strange', async () => {
    await as('large-1', 60)
    expect(await as('large-1', 30)).toBeNull()
    expect(await known()).toEqual([['large-1', '01-02T09:00', '01-02T09:00']])
    expect(await as(`\0${'x'.repeat(5_000)}`, 90)).toMatchObject({ since: new Date('2027-01-02T09:30:00Z'), before: { version: 'large-1' } })
    expect((await known())[0]![0]!.length).toBeLessThanOrEqual(201)
  })
  test('two areas do not see each other, and what is old goes, but for the last name of a model that is in use', async () => {
    await as('large-1', 0)
    await as('large-2', 60)
    await as('gone-1', 0, { connection: 'chat', model: 'gone' })
    await as('small-1', 60 * 24 * 30, { connection: 'chat', model: 'small' })
    await t.store.inArea('sales', (tx) => deleteOldModelVersions(tx, new Date('2028-01-01T00:00:00Z'), []))
    expect(await known()).toHaveLength(4)
    await t.store.inArea('finance', (tx) => deleteOldModelVersions(tx, new Date('2027-01-20T00:00:00Z'), [place]))
    expect((await known()).map(([version]) => version)).toEqual(['large-2', 'small-1'])
  })
})
