/** What a Runtime tells Studio for the rules of the sets for standards (GRD-1): how the settings, the people and the keys stand, and what the record held on each day, with a database and a made-up Studio on a clock that only the test moves. */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { AREA_FACT_IDS, PROOF_IDS } from '@nexgile/agent-spec/content-rules'
import { StudioLinkNow, type StudioLinkNumber, StudioLinkProofDays } from '@nexgile/agent-spec/studio-link'
import { leaveStudio, pairRuntime, StudioLink, type StudioLinkOptions } from '../index.ts'
import { AreaProofs, factsAsked, type SettingFacts, typesAsked } from '../proofs.ts'
import type { Store } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock, turn } from '../../testing/manual-clock.ts'
import { MadeUpStudio } from '../testing/index.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const DAY = '2027-01-04'
const D = 'a'.repeat(64)

let t: TestStore
let owner: SQL
let clock: ManualClock
let studio: MadeUpStudio
let programs: StudioLink[] = []
let busy = 0
let settings: SettingFacts
let tellsNames = false
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  await addTestRelease(t.store, 'finance')
  await addTestRun(t.store, 'finance', { id: 'run-1' })
  await owner`update areas set time_zone = 'UTC'`
})
afterAll(async () => {
  await owner?.end()
  await t?.drop()
})
beforeEach(async () => {
  clock = new ManualClock(`${DAY}T08:00:00.000Z`)
  studio = new MadeUpStudio(clock)
  tellsNames = false
  settings = { session_hours: 12, idle_minutes: 15, plain_lines: 0, record_copies: 1, record_stream: 1, alerts_on: 2, budgets_on: 1, files_unscanned: 0, network_limited: 1, class_rules: 2 }
  await leaveStudio(t.store)
  for (const table of ['run_events', 'area_events', 'person_requests', 'proof_days', 'area_roles', 'people']) await owner`delete from ${owner(table)}`
})
afterEach(async () => {
  const ending = Promise.all(programs.map((program) => program.stop(clock.now())))
  programs = []
  await ending
})

const counted = async <T>(work: () => Promise<T>): Promise<T> => {
  busy++
  try {
    return await work()
  } finally {
    busy--
  }
}
const store = (): Store => ({ ...t.store, inArea: (area, work, name) => counted(() => t.store.inArea(area, work, name)), asAdministrator: (work, name) => counted(() => t.store.asAdministrator(work, name)) })
async function settle(): Promise<void> {
  for (let quiet = 0; quiet < 12; quiet++) {
    await turn()
    if (busy > 0) quiet = 0
  }
}
async function pass(ms: number): Promise<void> {
  const end = clock.now().getTime() + ms
  for (;;) {
    await settle()
    const next = clock.next?.getTime() ?? Number.POSITIVE_INFINITY
    const now = clock.now().getTime()
    if (next > end) return clock.advance(end - now)
    await clock.advance(next - now)
  }
}
const rulesWith = (...ids: string[]) => {
  const of = { number: 3, sets: ids.map((id) => ({ id, edition: 1 })) }
  const contentRules = {
    now: { get held() { return { version: { number: of.number, digest: 'd'.repeat(64), sets: of.sets } } }, taken: null, takes: true, isLocked: false, choice: null, offered: null },
    notHeldIn: () => [], take: async () => ({ ok: true }), offer: () => {}, onChange: () => () => {},
  } as unknown as NonNullable<StudioLinkOptions['contentRules']>
  return { of, contentRules }
}
/** `looks`: how often it has asked the database and the settings. */
function program({ rules = rulesWith('soc2'), keepsBack = [] as readonly StudioLinkNumber[], isTaken = true, isOn = (_area: string): boolean => true } = {}) {
  const errors: unknown[] = []
  const s = store()
  const proofs = new AreaProofs({ store: s, clock, keys, isOn, settingsOf: (area) => (area === 'finance' ? settings : { ...settings, session_hours: 8 }), tellsWhoChanged: () => tellsNames })
  const link = new StudioLink({
    store: s, clock, keys, address, fetch: studio.fetch, version: '1.2.3', areas: [{ id: 'finance', forTests: false }, { id: 'sales', forTests: true }], takes: ['releases'], agentsOf: async () => [],
    health: async () => ({ ready: true, parts: [] }), say: () => {}, onError: (err) => errors.push(err), keepsBack, contentRules: rules.contentRules, proofs,
  })
  programs.push(link)
  const teller = { isTaken }
  link.start(teller)
  return { link, errors, teller }
}
let codes = 0
async function pair() {
  const code = `${String(1000 + ++codes)}-CCCC-DDDD-EEEE`
  studio.codes.set(code, 'Acme GmbH')
  return pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
}
const requests = (path: string) => studio.seen.filter(({ url }) => url.endsWith(path)).map(({ body }) => JSON.parse(body))
const factsNow = (area = 'finance') => [...studio.areasNow.values()].at(-1)?.areas.find(({ id }) => id === area)?.facts
const factNow = (fact: string, area?: string) => factsNow(area)?.find((one) => one.fact === fact)
const day = (of = DAY, area = 'finance') => studio.proofDays.get(`${of} ${area}`)
const areaEvent = async (type: string, at: string, details: object = {}, by: { kind: string; id: string | null } = { kind: 'system', id: null }) => {
  const [{ n }] = await owner`select coalesce(max(number), 0) + 1 as n from area_events where area_id = 'finance'`
  await owner`insert into area_events (area_id, number, type, v, actor_kind, actor_id, at, details, previous_digest, digest)
    values ('finance', ${n}, ${type}, 1, ${by.kind}, ${by.id}, ${new Date(at)}, ${JSON.stringify(details)}::text::jsonb, ${n > 1 ? D : null}, ${D})`
  return Number(n)
}
let events = 0
const runEvent = async (type: string, at: string, details: object = {}) => {
  events++
  await owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
    values ('finance', 'run-1', (select coalesce(max(number), 0) + 1 from run_events), ${`k${events}`}, ${new Date(at)}, ${type}, 1, 'system', 'x', ${JSON.stringify(details)}::text::jsonb, case when exists (select from run_events) then ${D} end, ${D})`
}
const administrator = (name = 'Ada Example') => owner`with p as (insert into people (id, issuer, subject, name, created_at, last_seen_at) values ('ada', 'x', 'ada', ${name}, ${clock.now()}, ${clock.now()}) returning id)
  insert into area_roles (area_id, person_id, role, source, given_at) select 'finance', id, 'administrator', 'hand', ${clock.now()} from p`

test('what a version asks for is told of each area, and nothing else', async () => {
  await pair()
  const rules = rulesWith('soc2')
  const one = program({ rules })
  await pass(MINUTE)
  const asked = factsAsked([{ id: 'soc2' }])
  expect(asked.length).toBeGreaterThan(5)
  expect(factsNow()!.map(({ fact }) => fact).sort()).toEqual([...asked, 'rules_version'].sort())
  expect(factNow('rules_version')).toEqual({ fact: 'rules_version', value: 3, changed: null })
  expect([factNow('session_hours')?.value, factNow('session_hours', 'sales')?.value, factNow('mixed_duties')?.value]).toEqual([12, 8, 0])
  // of a set for a law alone only what its rules ask for
  rules.of.sets = [{ id: 'gdpr', edition: 1 }]
  await pass(5 * MINUTE)
  expect(factsNow()!.map(({ fact }) => fact)).toEqual([...factsAsked([{ id: 'gdpr' }]), 'rules_version'])
  // and of a set that only a newer Studio knows, nothing but the version
  rules.of.sets = [{ id: 'of-a-newer-studio', edition: 1 }]
  await pass(5 * MINUTE)
  expect(factsNow()!.map(({ fact }) => fact)).toEqual(['rules_version'])
  rules.of.sets = []
  await pass(5 * MINUTE)
  expect(factsNow()).toBeUndefined()
  for (const body of requests('/now')) expect(StudioLinkNow.safeParse(body).success).toBe(true)
  for (const fact of factsAsked([{ id: 'soc2' }, { id: 'iso-27001' }, { id: 'pci-dss' }])) expect(AREA_FACT_IDS).toContain(fact)
  expect(typesAsked([{ id: 'nobody-knows' }])).toEqual([])
  expect(one.errors).toEqual([])
}, 60_000)

test('a setting that breaks a rule stands in Studio within a minute, with the way in which it was changed, and again when it is repaired', async () => {
  await pair()
  const one = program()
  await pass(2 * MINUTE)
  const told = requests('/now').length
  await pass(3 * MINUTE)
  settings = { ...settings, session_hours: 72 }
  const event = await areaEvent('settings_file.changed', clock.now().toISOString(), { changed: ['session_hours'] })
  await pass(20 * SECOND)
  expect(factNow('session_hours')).toEqual({ fact: 'session_hours', value: 72, changed: { at: `${DAY}T08:05:00.000Z`, how: 'file', event, by: null } })
  // the day has the least and the most
  settings = { ...settings, session_hours: 12 }
  await pass(20 * SECOND)
  expect(factNow('session_hours')?.value).toBe(12)
  await pass(5 * MINUTE)
  expect(day()?.facts?.session_hours).toEqual([12, 72])
  // nothing new, nothing said until the record is counted again
  const now = requests('/now').length
  expect(now).toBeLessThanOrEqual(told + 4)
  await pass(45 * MINUTE)
  expect(requests('/now')).toHaveLength(now)
  expect(one.errors).toEqual([])
}, 60_000)

test('a setting that was wrong for a moment between two messages is in the numbers of its day', async () => {
  await pair()
  program()
  await pass(2 * MINUTE)
  studio.does = 'away'
  settings = { ...settings, alerts_on: 0 }
  await pass(MINUTE)
  settings = { ...settings, alerts_on: 2 }
  await pass(MINUTE)
  studio.does = 'work'
  await pass(HOUR)
  expect(day()?.facts?.alerts_on).toEqual([0, 2])
  expect(factNow('alerts_on')?.value).toBe(2)
}, 60_000)

/** `changed`: when somebody touched it last. */
const request = (number: number, { came = DAY, due = '2027-02-18', changed = `${DAY}T08:00:30Z`, answered = null as string | null, done = null as string | null } = {}) => owner`
  insert into person_requests (area_id, number, key, what, laws, came_on, came_by, who, key_id, due_on, state, answer, answered_on, done_on, places, words, noted_by, noted_at, changed_at)
  values ('finance', ${number}, gen_random_uuid(), 'delete', '["ccpa"]'::jsonb, ${came}::text::date, 'email', ${done ? null : new Uint8Array([1, 2, 3])}, ${done ? null : 'test'}, ${due}::text::date, ${done ? 'over' : answered ? 'answered' : 'open'},
    ${answered ? 'done' : null}, ${answered}::text::date, ${done}::text::date, '{}'::jsonb, 'Words that stay here', 'ada', ${new Date(changed)}, ${new Date(changed)})`

test('what people asked about their own data is told with its days, and never who it was, by whom it was noted or what was written to it', async () => {
  await pair()
  const one = program({ rules: rulesWith('ccpa') })
  await pass(2 * MINUTE)
  expect([day()?.requests ?? null, factNow('requests_late')?.value]).toEqual([null, 0])
  await request(1, { came: '2026-11-20', due: '2027-01-03' })
  await request(2, { came: '2027-01-02', answered: DAY, done: DAY })
  await request(3, { came: '2026-12-01', changed: '2026-12-01T10:00:00Z' })
  await areaEvent('request.received', clock.now().toISOString(), { request: 1 }, { kind: 'person', id: 'ada' })
  await pass(HOUR + 6 * MINUTE)
  expect(day()?.requests).toEqual({
    list: [
      { number: 1, what: 'delete', laws: ['ccpa'], came: '2026-11-20', due: '2027-01-03', answered: null, answer: null, done: null },
      { number: 2, what: 'delete', laws: ['ccpa'], came: '2027-01-02', due: '2027-02-18', answered: DAY, answer: 'done', done: DAY },
    ],
    left: 0,
  })
  expect(day()?.counts?.requests).toEqual([1, null])
  expect(factNow('requests_late')).toMatchObject({ value: 1, changed: { how: 'other', by: null } })
  // answered: the number of late ones falls, and its day says it
  await owner`update person_requests set state = 'answered', answer = 'refused', why = 'legal_case', answered_on = ${DAY}::text::date, changed_at = ${clock.now()}, version = 2 where number = 1`
  await areaEvent('request.answered', clock.now().toISOString(), { request: 1 }, { kind: 'person', id: 'ada' })
  await pass(HOUR + 6 * MINUTE)
  expect(factNow('requests_late')?.value).toBe(0)
  expect(day()?.requests?.list[0]).toMatchObject({ number: 1, answered: DAY, answer: 'refused', done: null })
  for (const { body } of studio.seen) for (const secret of ['Words that stay here', 'legal_case', 'ada', 'email']) expect(body.includes(secret), secret).toBe(false)
  expect(one.errors).toEqual([])
}, 60_000)

test('many requests go in several messages, each day once, and of one day no more than 500 with the number of the others', async () => {
  await pair()
  program({ rules: rulesWith('ccpa') })
  await owner`
    insert into person_requests (area_id, number, key, what, laws, came_on, came_by, who, key_id, due_on, places, noted_by, noted_at, changed_at)
    select 'finance', n, gen_random_uuid(), 'copy', '["gdpr", "ccpa"]'::jsonb, ${DAY}::text::date, 'letter', '\\x01'::bytea, 'test', '2027-02-18'::date, '{}'::jsonb, 'ada', ${new Date(`${DAY}T07:00:00Z`)}, ${new Date(`${DAY}T07:00:00Z`)} from generate_series(1, 730) n`
  await areaEvent('request.received', `${DAY}T07:00:00Z`)
  await pass(6 * MINUTE)
  const { list, left } = day()!.requests!
  expect([list.length, list.at(-1)!.number, left]).toEqual([500, 500, 230])
  studio.proofDays.clear()
  const before = requests('/proofs').length
  await owner`insert into proof_days (area_id, day, counts, requests, is_whole) select 'finance', ${DAY}::text::date - n, '{}'::jsonb, ${JSON.stringify({ list, left })}::text::jsonb, true from generate_series(1, 11) n`
  await pass(HOUR + 10 * MINUTE)
  const told = requests('/proofs').slice(before).map(({ days }) => (days as Array<{ day: string; requests?: { list: unknown[] } | null }>).filter(({ requests: of }) => of).map((of) => of.day))
  expect(told.flat().sort()).toEqual(Array.from({ length: 11 }, (_, n) => new Date(Date.parse(DAY) - (n + 1) * 86_400_000).toISOString().slice(0, 10)).sort())
  expect(Math.max(...told.map(({ length }) => length))).toBe(5)
  for (const { url, body } of studio.seen) if (url.endsWith('/proofs')) expect(body.length).toBeLessThan(1_000_000)
  expect(day('2027-01-03')?.requests?.left).toBe(230)
}, 60_000)

test('the name of whoever changed something goes out only when the area says so', async () => {
  await pair()
  await administrator()
  const event = await areaEvent('role.given', `${DAY}T07:00:00Z`, { person: 'max' }, { kind: 'person', id: 'ada' })
  program({ rules: rulesWith('iso-27001') })
  await pass(MINUTE)
  expect(factNow('administrators')).toEqual({ fact: 'administrators', value: 1, changed: { at: `${DAY}T07:00:00.000Z`, how: 'roles', event, by: null } })
  expect(studio.seen.some(({ body }) => body.includes('Ada'))).toBe(false)
  tellsNames = true
  await pass(6 * MINUTE)
  expect(factNow('administrators')?.changed?.by).toBe('Ada Example')
  tellsNames = false
  await pass(6 * MINUTE)
  expect(factNow('administrators')?.changed?.by).toBeNull()
  // a program did it: there is no name
  tellsNames = true
  const later = await areaEvent('role.taken', clock.now().toISOString(), {})
  await pass(6 * MINUTE)
  expect(factNow('administrators')?.changed).toMatchObject({ event: later, by: null })
}, 60_000)

test('each day goes out once an hour while it changes, once more when it is over, and never again', async () => {
  await clock.advance(13 * HOUR)
  await pair()
  await runEvent('run.started', `${DAY}T07:00:00Z`)
  const one = program()
  await pass(MINUTE)
  expect(day()).toMatchObject({ whole: false, counts: { runs: [1, null], faults: [0, 0] } })
  expect(Object.keys(day()!.counts!).sort()).toEqual([...PROOF_IDS].sort())
  expect(day(DAY, 'sales')).toMatchObject({ counts: { runs: [0, null] } })
  await runEvent('action.unknown', `${DAY}T21:10:00Z`, { requestKey: 'secret of a case' })
  await pass(30 * MINUTE)
  expect(day()!.counts!.faults).toEqual([0, 0])
  await pass(40 * MINUTE)
  expect(day()!.counts!.faults).toEqual([1, 1])
  await pass(3 * HOUR)
  expect([day()?.whole, day('2027-01-05')?.whole]).toEqual([true, false])
  const told = requests('/proofs').filter(({ days }) => days.some((x: { day: string }) => x.day === DAY)).length
  await runEvent('action.unknown', `${DAY}T21:10:00Z`, {})
  await pass(3 * HOUR)
  expect(requests('/proofs').filter(({ days }) => days.some((x: { day: string }) => x.day === DAY))).toHaveLength(told)
  for (const body of requests('/proofs')) expect(StudioLinkProofDays.safeParse(body).success).toBe(true)
  expect(studio.seen.some(({ body }) => body.includes('secret of a case') || body.includes('run-1'))).toBe(false)
  expect(one.errors).toEqual([])
}, 120_000)

test('which version of the rules held on a day, also when another one came in the middle of it', async () => {
  await pair()
  const rules = rulesWith('gdpr')
  program({ rules })
  await pass(MINUTE)
  rules.of.number = 4
  await pass(MINUTE)
  expect(factNow('rules_version')?.value).toBe(4)
  await pass(5 * MINUTE)
  expect(day()?.facts?.rules_version).toEqual([3, 4])
}, 60_000)

test('an area without the part "organization_rules" tells nothing of it, and what it told before stays as it was', async () => {
  await pair()
  program({ isOn: (area) => area === 'finance' })
  await pass(HOUR)
  expect([factsNow('finance')?.length, factsNow('sales')]).toEqual([expect.any(Number), undefined])
  expect([...studio.proofDays.keys()]).toEqual([`${DAY} finance`])
  // the numbers of before (SAF-8) are told of each area all the same
  expect([...studio.areasNow.values()].at(-1)!.areas.map(({ proofs }) => proofs !== undefined)).toEqual([true, true])
  expect(await owner`select from proof_days where area_id = 'sales'`).toHaveLength(0)
}, 60_000)

test('kept back: neither the numbers of the settings nor the days leave, and none is noted', async () => {
  await pair()
  program({ keepsBack: ['proofs'] })
  await pass(3 * HOUR)
  expect(factsNow()).toBeUndefined()
  expect(requests('/proofs')).toEqual([])
  expect(await owner`select from proof_days`).toHaveLength(0)
}, 60_000)

test('a Studio that is older than the message of the days: the rest goes on, it is asked again after an hour, and then gets every day', async () => {
  studio.knowsProofs = false
  await clock.advance(13 * HOUR)
  await pair()
  const one = program()
  await pass(6 * HOUR)
  expect(factNow('session_hours')?.value).toBe(12)
  const asked = requests('/proofs').length
  expect([asked >= 5, asked <= 7, studio.proofDays.size]).toEqual([true, true, 0])
  studio.knowsProofs = true
  await pass(66 * MINUTE)
  expect([...studio.proofDays.keys()].sort()).toEqual([`${DAY} finance`, `${DAY} sales`, '2027-01-05 finance', '2027-01-05 sales'])
  expect(one.errors).toEqual([])
}, 120_000)

test('a Runtime that is paired anew tells every day again, and with nobody paired no day is noted', async () => {
  await clock.advance(13 * HOUR)
  const one = program()
  await pass(HOUR)
  expect(await owner`select from proof_days`).toHaveLength(0)
  await pair()
  await pass(4 * HOUR)
  expect(day()?.whole).toBe(true)
  await leaveStudio(t.store)
  studio.proofDays.clear()
  await pass(MINUTE)
  await pair()
  await pass(6 * MINUTE)
  expect([...studio.proofDays.keys()]).toContain(`${DAY} finance`)
  expect(one.errors).toEqual([])
}, 120_000)

test('of two programs one tells, and the other takes over', async () => {
  await pair()
  const [first, second] = [program(), program({ isTaken: false })]
  await pass(10 * MINUTE)
  const told = requests('/now').length
  settings = { ...settings, session_hours: 24 }
  await pass(MINUTE)
  expect(requests('/now').length).toBe(told + 1)
  first.teller.isTaken = false
  second.teller.isTaken = true
  settings = { ...settings, session_hours: 48 }
  await pass(MINUTE)
  expect(factNow('session_hours')?.value).toBe(48)
  await pass(5 * MINUTE)
  expect(day()?.facts?.session_hours).toEqual([12, 48])
  expect([...first.errors, ...second.errors]).toEqual([])
}, 60_000)
