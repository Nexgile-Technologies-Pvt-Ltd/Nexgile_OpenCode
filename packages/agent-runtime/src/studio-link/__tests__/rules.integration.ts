/** What the units of the organisation say in Studio, as each part of the Runtime asks for it (ORG-3): with a database and a clock of the test. How they come here is in `link.integration.ts`. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { StudioLinkBudget, StudioLinkLimit, StudioLinkRuleSet } from '@nexgile/agent-spec/studio-link'
import { activateRelease, addStudioCounts, deleteOldStudioDays, getStudioLink, getStudioRules, putStudioRules, type Store } from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { leaveStudio, pairRuntime, StudioRules, type StudioRulesChange } from '../index.ts'
import { MadeUpStudio } from '../testing/index.ts'

const EUROPE = '0190aaaa-0000-7000-8000-000000000001'
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const set = (more: Partial<StudioLinkRuleSet> = {}): StudioLinkRuleSet => ({ unit: null, packages: null, models: null, connections: { only: null, not: [] }, content: [], ...more })
const europe = (more: Partial<StudioLinkRuleSet> = {}): StudioLinkRuleSet => set({ unit: 'Europe', packages: ['refunds'], ...more })
const budget = (more: Partial<StudioLinkBudget> = {}): StudioLinkBudget => ({ id: EUROPE, unit: 'Europe', month: '2027-01', monthUsd: '100', elsewhereUsd: '12.5', packages: ['refunds'], ...more })

let t: TestStore
/** With every right: for what a test does behind the back of the program. */
let owner: SQL
let clock: ManualClock
let changes: StudioRulesChange[] = []
let unknown: unknown[] = []
beforeAll(async () => {
  t = await createTestStore({ connections: 5 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  const id = await addTestRelease(t.store, 'finance')
  await t.store.inArea('finance', (tx) => activateRelease(tx, { releaseId: id, instead: null, by: 'sam', reason: 'Test', at: new Date('2027-01-01T00:00:00Z') }))
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})
beforeEach(async () => {
  clock = new ManualClock('2027-01-04T08:00:00.000Z')
  ;[changes, unknown] = [[], []]
  await leaveStudio(t.store)
  await t.store.asAdministrator((tx) => deleteOldStudioDays(tx, '2100-01-01'))
})

function rules(store: Pick<Store, 'asAdministrator' | 'inArea'> = t.store): StudioRules {
  const one = new StudioRules({ store, clock, areas: ['finance', 'sales'], onUnknown: (content) => unknown.push(content), onUnknownZone: (limit) => unknown.push(limit) })
  one.onChange((change) => changes.push(change))
  return one
}
let codes = 0
async function pair(): Promise<string> {
  const studio = new MadeUpStudio(clock)
  const code = `${String(1000 + ++codes)}-BBBB-CCCC-DDDD`
  studio.codes.set(code, 'Acme GmbH')
  await pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
  return (await t.store.asAdministrator(getStudioLink))!.publicKey
}
let digests = 0
const said = async (key: string, sets: StudioLinkRuleSet[], budgets: StudioLinkBudget[] = [], limits?: unknown[]): Promise<void> => t.store.asAdministrator((tx) => putStudioRules(tx, key, JSON.parse(JSON.stringify({ digest: String(++digests).padStart(64, '0'), sets, budgets, limits }))))
const cost = (area: string, name: string, usd: string, at = '2027-01-03T10:00:00Z') => t.store.inArea(area, (tx) => addStudioCounts(tx, [{ at: new Date(at), package: name, started: 1, ended: 'done', costUsd: usd }]))

test('models and ready connections: the set that names a package counts for it, and the one for all others for the rest', async () => {
  const key = await pair()
  await said(key, [set({ models: ['small', 'Large'], connections: { only: null, not: ['payroll'] } }), europe({ models: ['small'], connections: { only: ['tickets', 'mail'], not: ['mail'] } })])
  const one = rules()
  await one.look()
  // by what the settings call it, or by the model that it is
  expect([['small'], ['house-1', 'small'], ['Large']].map((names) => one.whyNotModel('refunds', names))).toEqual([null, null, 'The rules of "Europe" in Studio do not allow it.'])
  expect([['Large'], ['other']].map((names) => one.whyNotModel('letters', names))).toEqual([null, 'The rules of the organisation in Studio do not allow it.'])
  expect(one.whyNotModel(null, ['other'])).toBe('The rules of the organisation in Studio do not allow it.')
  expect(['tickets', 'mail', 'payroll'].map((app) => one.whyNotApp('refunds', app))).toEqual([null, 'The rules of "Europe" in Studio do not allow the ready connection "mail".', 'The rules of "Europe" in Studio do not allow the ready connection "payroll".'])
  expect(['tickets', 'mail', 'payroll'].map((app) => one.whyNotApp('letters', app))).toEqual([null, null, 'The rules of the organisation in Studio do not allow the ready connection "payroll".'])
  // what works for a whole area follows each package that runs there
  expect(['finance', 'sales'].map((area) => one.whyNotModelIn(area, ['Large']))).toEqual(['The rules of "Europe" in Studio do not allow it.', null])
  expect(['finance', 'sales'].map((area) => one.whyNotModelIn(area, ['other']))).toEqual(Array(2).fill('The rules of the organisation in Studio do not allow it.'))
  expect(['finance', 'sales'].map((area) => one.whyNotModelIn(area, ['small']))).toEqual([null, null])
  // an empty list allows none
  await said(key, [set({ models: [], connections: { only: [], not: [] } })])
  await one.look()
  expect([one.whyNotModel('refunds', ['small']), one.whyNotApp('refunds', 'tickets')]).toEqual(['The rules of the organisation in Studio do not allow it.', 'The rules of the organisation in Studio do not allow the ready connection "tickets".'])
})

test('content checks hold in each area where a package of the unit runs, and whoever asks for them is told once', async () => {
  const key = await pair()
  const email = { kind: 'email', place: 'to_model', rule: 'hide' } as const
  const iban = { kind: 'iban', place: 'to_system', rule: 'refuse' } as const
  await said(key, [set({ content: [email] }), europe({ content: [email, iban, { kind: 'dna', place: 'to_model', rule: 'hide' }, { kind: 'iban', place: 'to_model', rule: 'shred' }] })])
  const one = rules()
  await one.look()
  expect([one.contentOf('finance'), one.contentOf('sales'), one.contentOf('nowhere')]).toEqual([[email, email, iban], [email], []])
  expect(changes).toEqual([{ areaId: 'finance', what: 'content' }, { areaId: 'sales', what: 'content' }])
  // the operators read what this version cannot hold
  expect(unknown).toEqual([{ kind: 'dna', place: 'to_model', rule: 'hide' }, { kind: 'iban', place: 'to_model', rule: 'shred' }])
  const before = one.contentOf('finance')
  await one.look()
  expect(one.contentOf('finance')).toBe(before)
  expect([changes.length, unknown.length]).toEqual([2, 2])
  // a package of the unit begins to run in another area
  const id = await addTestRelease(t.store, 'sales')
  await t.store.inArea('sales', (tx) => activateRelease(tx, { releaseId: id, instead: null, by: 'sam', reason: 'Test', at: clock.now() }))
  await one.look()
  expect(one.contentOf('sales')).toEqual([email, email, iban])
  expect(changes.at(-1)).toEqual({ areaId: 'sales', what: 'content' })
  await owner`delete from active_releases where area_id = 'sales'`
  // the rules go with the connection
  await leaveStudio(t.store)
  await one.look()
  expect([one.contentOf('finance'), one.contentOf('sales')]).toEqual([[], []])
})

test('a budget counts what was used in the other areas here, and what Studio has heard of other Runtimes, for the month that is asked about', async () => {
  const key = await pair()
  await cost('finance', 'refunds', '3')
  await cost('sales', 'refunds', '4.25')
  await cost('sales', 'letters', '50')
  await cost('sales', 'refunds', '1000', '2026-12-31T10:00:00Z')
  await said(key, [], [budget(), budget({ id: 'company', unit: null, packages: null, elsewhereUsd: '0' })])
  const one = rules()
  await one.look()
  expect(changes).toEqual([{ areaId: 'finance', what: 'budgets' }, { areaId: 'sales', what: 'budgets' }])
  const [unit, company] = one.budgets
  expect([one.usedElsewhere('finance', unit!, '2027-01'), one.usedElsewhere('sales', unit!, '2027-01')]).toEqual([16.75, 15.5])
  expect([one.usedElsewhere('finance', company!, '2027-01'), one.usedElsewhere('sales', company!, '2027-01')]).toEqual([54.25, 3])
  // the new month has begun in the time zone of the area: nothing of it is known yet
  expect(one.usedElsewhere('finance', unit!, '2027-02')).toBe(0)
  await cost('sales', 'refunds', '1')
  await one.look()
  expect(one.usedElsewhere('finance', unit!, '2027-01')).toBe(17.75)
  expect(changes).toHaveLength(2)
  // Studio has not said yet what other Runtimes used in the new month
  clock = new ManualClock('2027-02-01T12:00:10.000Z')
  const later = rules()
  await cost('sales', 'refunds', '2', '2027-02-01T12:00:05Z')
  await later.look()
  expect([later.usedElsewhere('finance', unit!, '2027-02'), later.usedElsewhere('finance', unit!, '2027-01')]).toEqual([2, 12.5])
})

test('limits that Studio divides: one of a later version is left out, and one with a time zone that this machine does not know holds by the hours of UTC', async () => {
  const key = await pair()
  const limit = (id: string, more: Partial<StudioLinkLimit> = {}): StudioLinkLimit => ({ id, unit: null, per: 'day', what: 'tokens', amount: 1000, atEnd: 'wait', timeZone: 'Europe/Berlin', packages: null, ...more })
  // a Studio from before them says nothing of limits
  await said(key, [])
  const one = rules()
  await one.look()
  expect(one.limits).toEqual([])
  await said(key, [], [], [limit('company-own-day-tokens'), limit(`${EUROPE}-given-day-tokens`, { unit: 'Europe', timeZone: 'Mars/Olympus' }), { ...limit('company-own-day-runs'), per: 'decade' }, limit('company-own-any-7-days-money', { per: 'any_7_days', what: 'money', timeZone: null })])
  await one.look()
  expect(one.limits.map(({ id, timeZone }) => [id, timeZone])).toEqual([['company-own-day-tokens', 'Europe/Berlin'], [`${EUROPE}-given-day-tokens`, 'UTC'], ['company-own-any-7-days-money', null]])
  expect(unknown).toEqual([{ id: `${EUROPE}-given-day-tokens`, timeZone: 'Mars/Olympus' }])
  expect(changes).toEqual([{ areaId: 'finance', what: 'budgets' }, { areaId: 'sales', what: 'budgets' }])
  // another amount is a change, and the same word again is none
  await one.look()
  expect(changes).toHaveLength(2)
  await said(key, [], [], [limit('company-own-day-tokens', { amount: 2000 })])
  await one.look()
  expect([one.limits.map(({ amount }) => amount), changes.length]).toEqual([[2000], 4])
})

test('while the database is away, what is known holds, and a value of another version is not taken for a rule', async () => {
  const key = await pair()
  await said(key, [set({ models: ['small'] })])
  let isAway = false
  const away = <T>(work: () => Promise<T>): Promise<T> => (isAway ? Promise.reject(new Error('made-up: away')) : work())
  const one = rules({ inArea: (area, work, name) => away(() => t.store.inArea(area, work, name)), asAdministrator: (work, name) => away(() => t.store.asAdministrator(work, name)) })
  await one.look()
  isAway = true
  await expect(one.look()).rejects.toThrow('away')
  expect(one.whyNotModel('refunds', ['large'])).not.toBeNull()
  isAway = false
  await owner`update studio_link set rules_digest = ${'f'.repeat(64)}, rules = '{"sets": "all of them", "budgets": []}'::jsonb`
  await expect(one.look()).rejects.toThrow()
  expect(one.whyNotModel('refunds', ['large'])).not.toBeNull()
  expect(await t.store.asAdministrator((tx) => getStudioRules(tx, 'f'.repeat(64)))).toEqual({ digest: 'f'.repeat(64), rules: null })
})
