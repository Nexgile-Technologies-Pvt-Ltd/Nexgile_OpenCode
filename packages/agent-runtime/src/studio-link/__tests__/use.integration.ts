/** What a Runtime tells Studio of the use of its agents (SEE-4), with a database and a made-up Studio: only what an area allows, whole days, and once more when something changed. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { StudioLinkNumber, StudioLinkUseDay, TellsUse } from '@nexgile/agent-spec/studio-link'
import { leaveStudio, pairRuntime, StudioLink } from '../index.ts'
import type { UseOfArea } from '../use.ts'
import { noteUseDays } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { UsageDesk, USUAL_USAGE } from '../../usage/index.ts'
import { MadeUpStudio } from '../testing/index.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

let t: TestStore
let owner: SQL
let clock: ManualClock
let studio: MadeUpStudio
let release: string
let tells: Record<string, TellsUse>
let saves: UseOfArea['saves']
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  release = await addTestRelease(t.store, 'finance')
  await owner`update areas set time_zone = 'UTC'`
  await owner`insert into people (id, issuer, subject, name, email, created_at, last_seen_at) values ('person-1', 'x', 'mia', 'Mia Example', 'mia@acme.test', now(), now())`
})
afterAll(async () => {
  await owner?.end()
  await t?.drop()
})
beforeEach(async () => {
  clock = new ManualClock(new Date(Date.now() - 2 * DAY).toISOString())
  studio = new MadeUpStudio(clock)
  tells = { finance: 'numbers', sales: 'no' }
  saves = []
  await leaveStudio(t.store)
  for (const table of ['studio_use_days', 'studio_use_areas', 'usage_runs', 'usage_days', 'run_events', 'run_uses', 'run_facts', 'runs']) await owner`delete from ${owner(table)}`
  const desk = new UsageDesk({ store: t.store, clock, rulesOf: () => USUAL_USAGE })
  for (const area of ['finance', 'sales']) await desk.ready(area)
})

let events = 0
/** A run of Mia with one call of a model. */
async function run(area = 'finance'): Promise<string> {
  const id = await addTestRun(t.store, area, { ...(area === 'finance' && { releaseId: release }), at: clock.now() })
  await call(id, area)
  return id
}
async function call(id: string, area = 'finance'): Promise<void> {
  const details = { model: { connection: 'house', model: 'm-1' }, usage: { input: 1_000, cacheRead: 200, output: 50 }, costUsd: '0.0123456789' }
  await owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, release_digest, details, previous_digest, digest)
    select ${area}, ${id}, n, ${`k${events++}`}, ${clock.now()}, 'model.called', 1, 'agent', 'clerk', 'x', ${JSON.stringify(details)}::text::jsonb, case when n > 1 then ${'a'.repeat(64)} end, ${'a'.repeat(64)}
      from (select coalesce(max(number), 0) + 1 as n from run_events where run_id = ${id}) next`
  await t.store.inArea(area, (tx) => noteUseDays(tx, { runs: [id], times: [clock.now()] }), 'test')
}
function link(keepsBack: readonly StudioLinkNumber[] = []): StudioLink {
  return new StudioLink({
    store: t.store, clock, keys, address, fetch: studio.fetch, version: '1.2.3', areas: [{ id: 'finance', forTests: false }, { id: 'sales', forTests: false }], takes: ['releases'], agentsOf: async () => [],
    health: async () => ({ ready: true, parts: [] }), say: () => {}, onError: (err) => { throw err }, keepsBack, useOf: (area) => ({ tells: tells[area]!, saves }),
  })
}
let codes = 0
async function pair(): Promise<void> {
  const code = `${String(1000 + ++codes)}-CCCC-DDDD-EEEE`
  studio.codes.set(code, 'Acme GmbH')
  await pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
}
const sent = (): StudioLinkUseDay[][] => studio.seen.filter(({ url }) => url.endsWith('/use')).map(({ body }) => (JSON.parse(body) as { days: StudioLinkUseDay[] }).days)
const today = (): string => clock.now().toISOString().slice(0, 10)
const whole = (day = today(), area = 'finance') => studio.useDays.get(`${day} ${area}`)?.lines.filter(({ of }) => of === 'all')

test('an area that has not said yes tells nothing; one that has tells whole days, and each of them again when it changed', async () => {
  await pair()
  const [one] = [await run(), await run('sales')]
  const runtime = link()
  await runtime.tellNow()
  expect([...studio.areasNow.values()][0]!.areas.map(({ id, use }) => [id, use])).toEqual([['finance', 'numbers'], ['sales', 'no']])
  await runtime.tellUse()
  expect([...studio.useDays.values()].map(({ area }) => area)).not.toContain('sales')
  expect(whole()).toMatchObject([{ package: 'refunds', runs: 1, allRuns: 1, costUsd: '0.0123456789', tokensIn: 1_200, tokensCached: 200, tokensOut: 50, calls: 1 }])
  expect(studio.useDays.get(`${today()} finance`)).toMatchObject({ tells: 'numbers', keptBack: [] })
  expect(new Set(studio.useDays.get(`${today()} finance`)!.lines.map(({ of, name }) => `${of} ${name}`))).toEqual(new Set(['all ', 'agent clerk', 'workflow refund', 'release 1.0.0', 'model m-1']))
  // nobody is in what went out
  expect(JSON.stringify(studio.seen)).not.toMatch(/Mia Example|mia@|person-1/)

  const before = sent().length
  await runtime.tellUse()
  expect(sent()).toHaveLength(before)
  await call(one)
  await runtime.tellUse()
  expect(sent().slice(before).map((days) => days.map(({ day }) => day))).toEqual([[today()]])
  expect(whole()).toMatchObject([{ runs: 1, costUsd: '0.0246913578', calls: 2 }])
})

test('people only when the area allows them; less again, and every day comes without them', async () => {
  await pair()
  await run()
  tells.finance = 'people'
  await link().tellUse()
  expect(whole()!.map(({ who }) => who)).toEqual([{ kind: 'person', id: 'person-1', name: 'Mia Example', email: 'mia@acme.test' }])
  expect(studio.useDays.get(`${today()} finance`)!.tells).toBe('people')
  tells.finance = 'numbers'
  await link().tellUse()
  expect(whole()!.map((line) => 'who' in line)).toEqual([false])
  tells.finance = 'no'
  const before = sent().length
  await run()
  await link().tellUse()
  expect(sent()).toHaveLength(before)
})

test('what the settings keep back stays: not the cost, not the tokens from which it could be worked out, and no agent', async () => {
  await pair()
  await run()
  await link(['cost', 'agents', 'quality']).tellUse()
  const { lines, keptBack } = studio.useDays.get(`${today()} finance`)!
  expect(keptBack).toEqual(['cost', 'quality', 'agents'])
  expect(lines.some(({ of }) => of === 'agent')).toBe(false)
  for (const line of lines) expect(line).toMatchObject({ costUsd: null, tokensIn: null, tokensCached: null, tokensOut: null, calls: null, judged: null, scoreSum: null, allRuns: 1 })
  // they may go out again: every day is told once more
  await link().tellUse()
  expect(whole()).toMatchObject([{ costUsd: '0.0123456789', tokensIn: 1_200 }])
  await link(['runs', 'failed', 'waiting']).tellUse()
  expect(whole()).toMatchObject([{ runs: null, allRuns: null, talks: null, worked: null, firstWord: null, savedMinutes: null, failed: null, waited: null, costUsd: '0.0123456789' }])
})

test('an older Studio is asked again after an hour; one that is away gets the days later; another pairing gets all of them', async () => {
  await pair()
  await run()
  studio.knowsUse = false
  const runtime = link()
  await runtime.tellUse()
  await runtime.tellUse()
  expect(studio.seen.filter(({ url }) => url.endsWith('/use'))).toHaveLength(1)
  studio.knowsUse = true
  await clock.advance(HOUR)
  await runtime.tellUse()
  expect(whole(studio.useDays.keys().next().value!.slice(0, 10))).toBeDefined()

  studio.does = 'away'
  await clock.advance(DAY)
  await run()
  expect(await runtime.tellUse().catch((err: Error) => err.name)).toBe('StudioAway')
  expect(whole()).toEqual([])
  studio.does = 'work'
  await runtime.tellUse()
  expect(whole()).toHaveLength(1)

  // months of a program that was not connected come at once, in messages that are not too long
  const days = studio.useDays.size
  studio.useDays.clear()
  await leaveStudio(t.store)
  await pair()
  await link().tellUse()
  expect(studio.useDays.size).toBe(days)
})

test('how much time runs save can be said later: then the days that are over have it too', async () => {
  await pair()
  const id = await run()
  await owner`update run_facts set state = 'done', worked_ms = 1234 where run_id = ${id}`
  const runtime = link()
  await runtime.tellUse()
  expect(whole()).toMatchObject([{ savedMinutes: null, worked: null }].map(({ savedMinutes }) => ({ savedMinutes })))
  saves = [{ package: 'refunds', workflow: 'refund', minutes: 7.5 }]
  await runtime.tellUse()
  expect(whole()).toMatchObject([{ savedMinutes: '7.5', worked: { sum: 1_234, steps: [[1_240, 1]] } }])
})
