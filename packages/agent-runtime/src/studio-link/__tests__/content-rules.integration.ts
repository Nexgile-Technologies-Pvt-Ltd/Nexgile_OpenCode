/** The rules of the organisation on their way from Studio to a Runtime (SAF-1, #2033), with a database and a made-up Studio, on a clock that only the test moves. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { STUDIO_LINK_LIMITS } from '@nexgile/agent-spec/studio-link'
import { OrganizationRules, type OrganizationRulesOptions } from '../../organization-rules/index.ts'
import { digestOfRules, newRulesKey, type RulesKey, rulesFile } from '../../organization-rules/testing/index.ts'
import { getStudioLink, listTroubles, putPerson, type Store } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock, turn } from '../../testing/manual-clock.ts'
import { leaveStudio, pairRuntime, StudioLink, type StudioSaying } from '../index.ts'
import { MadeUpStudio } from '../testing/index.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

interface Runtime {
  t: TestStore
  sql: SQL
}
let [one, two]: Runtime[] = []
let key: RulesKey
let clock: ManualClock
let studio: MadeUpStudio
let ending: Array<() => Promise<unknown>> = []
let busy = 0
beforeAll(async () => {
  key = await newRulesKey('Acme')
  ;[one, two] = await Promise.all([1, 2].map(async () => {
    const t = await createTestStore({ connections: 8 })
    await t.store.asAdministrator((tx) => putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 'ada', email: null, name: 'Ada', at: new Date() }))
    return { t, sql: new SQL(t.ownerUrl, { max: 1 }) }
  }))
})
afterAll(async () => {
  for (const runtime of [one, two]) {
    await runtime?.sql.close()
    await runtime?.t.drop()
  }
})
beforeEach(async () => {
  clock = new ManualClock('2027-01-04T08:00:00.000Z')
  studio = new MadeUpStudio(clock)
  for (const { t, sql } of [one!, two!]) {
    await leaveStudio(t.store)
    await sql`truncate organization_rules`
    await sql`update areas set organization_rules = 0`
    await sql`delete from troubles`
  }
})
afterEach(async () => {
  const all = ending
  ending = []
  await Promise.all(all.map((end) => end()))
})

const counted = async <T>(work: () => Promise<T>): Promise<T> => {
  busy++
  try {
    return await work()
  } finally {
    busy--
  }
}
const storeOf = ({ t }: Runtime): Store => ({ ...t.store, inArea: (area, work, name) => counted(() => t.store.inArea(area, work, name)), asAdministrator: (work, name) => counted(() => t.store.asAdministrator(work, name)) })
async function settle(): Promise<void> {
  for (let quiet = 0; quiet < 14; quiet++) {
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

let codes = 0
async function pair({ t }: Runtime, organization = 'Acme') {
  const code = `${String(1000 + ++codes)}-BBBB-CCCC-DDDD`
  studio.codes.set(code, organization)
  await pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
}
/** A copy of the program of a Runtime, which looks for changes of the other copies every two seconds as the real one does. */
async function program(runtime: Runtime, more: Partial<OrganizationRulesOptions> = {}, hasRules = true) {
  const said: StudioSaying[] = []
  const errors: unknown[] = []
  const store = storeOf(runtime)
  const rules = new OrganizationRules({ store, clock, keys, trusted: [key.trusted], servers: [], fileTakes: null, hasJudge: () => true, sortsTopics: () => true, holdsSentences: () => true, holdsTopics: () => true, log: { info: () => {}, warn: () => {} }, ...more })
  await rules.look()
  // checking a signature takes a moment of the real clock, and more on a busy machine
  const take = rules.take.bind(rules)
  rules.take = (...given) => counted(() => take(...given))
  const link = new StudioLink({
    store, clock, keys, address, fetch: studio.fetch, version: '1.2.3', areas: [{ id: 'finance', forTests: false }, { id: 'sales', forTests: true }], takes: [], agentsOf: async () => [],
    health: async () => ({ ready: true, parts: [] }), say: (saying) => said.push(saying), onError: (err) => errors.push(err), ...(hasRules && { contentRules: rules }),
  })
  link.start({ isTaken: false })
  ending.push(() => link.stop(clock.now()))
  return { rules, link, said, errors, number: () => rules.held?.version.number ?? null }
}
async function offer(number: number, more: Parameters<typeof rulesFile>[3] = {}, by = key): Promise<void> {
  const file = await rulesFile(by.signer, number, undefined, more)
  studio.offerRules(number, await digestOfRules(file), file)
}
const lastSaid = () => studio.asked.at(-1)!.contentRules
const troubles = async ({ t }: Runtime, rules: OrganizationRules) => {
  await rules.tell('finance')
  return (await t.store.inArea('finance', (tx) => listTroubles(tx, {}))).map(({ code, message }) => [code, message])
}

test('an approved version works in every connected Runtime within a minute, and Studio hears that it does', async () => {
  await Promise.all([pair(one!), pair(two!)])
  const [a, b] = [await program(one!, { fileTakes: true }), await program(two!, { fileTakes: true })]
  await pass(30 * SECOND)
  expect([a.number(), b.number()]).toEqual([null, null])
  await offer(8)
  await pass(SECOND)
  expect([a.number(), b.number()]).toEqual([8, 8])
  expect(a.rules.now.taken).toMatchObject({ by: 'studio' })
  await pass(SECOND)
  expect(studio.asked.slice(-2).map(({ contentRules }) => contentRules)).toEqual([1, 2].map(() => ({ holds: { number: 8, digest: studio.contentRules!.digest }, heard: studio.contentRules!.digest, takes: true, problem: null, notHeld: [] })))
  // two within a minute: the newer one holds
  await offer(9)
  await offer(10)
  await pass(2 * SECOND)
  expect([a.number(), b.number()]).toEqual([10, 10])
  expect([...a.errors, ...b.errors]).toEqual([])
}, 30_000)

test('nobody has decided: nothing comes in, the operators hear of it, and it comes within seconds after an administrator says yes', async () => {
  await pair(one!)
  const { rules, number } = await program(one!)
  await offer(8)
  await pass(5 * MINUTE)
  expect([number(), rules.now.offered]).toEqual([null, { number: 8, problem: 'undecided' }])
  expect(lastSaid()).toMatchObject({ holds: null, takes: null, problem: 'undecided', heard: studio.contentRules!.digest })
  expect(await troubles(one!, rules)).toEqual([['rules.not_taken', expect.stringMatching(/^Studio has version 8 .* Nobody has decided yet .* the areas have only rules of their own\.$/)]])
  expect(studio.seen.some(({ url }) => url.includes('/content-rules/'))).toBe(false)
  await rules.choose(true, { kind: 'person', id: 'ada' }, 'We follow the organization')
  await pass(SECOND)
  expect([number(), rules.now.offered]).toEqual([8, null])
  expect(await troubles(one!, rules)).toEqual([])
  // and no more after a no
  await rules.choose(false, { kind: 'person', id: 'ada' }, 'Not now')
  await offer(9)
  await pass(MINUTE)
  expect([number(), rules.now.offered]).toEqual([8, { number: 9, problem: 'not_wanted' }])
  expect(lastSaid()).toMatchObject({ holds: { number: 8 }, takes: false, problem: 'not_wanted' })
  expect(await troubles(one!, rules)).toEqual([])
}, 30_000)

test('without Studio for a week the last version holds, also after a new start, and the next one comes when Studio is back', async () => {
  await pair(one!)
  const first = await program(one!, { fileTakes: true })
  await offer(8)
  await pass(2 * SECOND)
  expect(first.number()).toBe(8)
  studio.does = 'away'
  await pass(5 * MINUTE)
  await clock.advance(7 * 24 * 60 * MINUTE)
  await pass(5 * MINUTE)
  expect(first.number()).toBe(8)
  await first.link.stop(clock.now())
  const second = await program(one!, { fileTakes: true })
  await pass(MINUTE)
  expect(second.number()).toBe(8)
  await offer(9)
  studio.does = 'work'
  await pass(MINUTE + SECOND)
  expect(second.number()).toBe(9)
}, 60_000)

test('the list came and the file did not: it is tried again every minute', async () => {
  await pair(one!)
  const { rules, number, said } = await program(one!, { fileTakes: true })
  await pass(SECOND)
  let tries = 0
  studio.does = ({ url }) => (url.includes('/content-rules/') && tries++ < 2 ? new Response(null, { status: 503 }) : null)
  await offer(8)
  await pass(30 * SECOND)
  expect([number(), tries, rules.now.offered]).toEqual([null, 1, { number: 8, problem: 'away' }])
  await pass(2 * MINUTE + 30 * SECOND)
  expect([number(), rules.now.offered]).toEqual([8, null])
  expect(said.filter(({ event }) => event === 'studio_content_rules_not_taken')).toEqual([1, 2].map(() => ({ event: 'studio_content_rules_not_taken', number: 8, why: 'away' })))
}, 30_000)

test('refused: a foreign key, a changed file, an older number, another organisation. What held holds, Studio and the operators hear why', async () => {
  await pair(one!)
  const { rules, number } = await program(one!, { fileTakes: true })
  await offer(8)
  await pass(2 * SECOND)
  await offer(9, {}, await newRulesKey('Somebody'))
  await pass(2 * SECOND)
  expect([number(), rules.now.offered]).toEqual([8, { number: 9, problem: 'unknown_key' }])
  expect(lastSaid()).toMatchObject({ holds: { number: 8 }, problem: 'unknown_key' })
  expect(await troubles(one!, rules)).toEqual([['rules.not_taken', expect.stringContaining('"releases.keys"')]])
  // not again and again: every ten minutes
  const fetched = () => studio.seen.filter(({ url }) => url.includes('/content-rules/')).length
  const before = fetched()
  await pass(9 * MINUTE)
  expect(fetched()).toBe(before)
  await pass(2 * MINUTE)
  expect(fetched()).toBe(before + 1)
  await offer(9, { organization: { id: 'org-globex', name: 'Globex' } })
  await pass(2 * SECOND)
  expect([number(), rules.now.offered]).toEqual([8, { number: 9, problem: 'other_organization' }])
  // Studio came back from a backup, and knows an older one only: nothing is wrong here
  await offer(7)
  await pass(2 * SECOND)
  expect([number(), rules.now.offered]).toEqual([8, null])
  const file = await rulesFile(key.signer, 10)
  file[file.length - 20]! ^= 1
  studio.offerRules(10, 'd'.repeat(64), file)
  await pass(2 * SECOND)
  expect([number(), rules.now.offered?.number]).toEqual([8, 10])
  await offer(11)
  await pass(2 * SECOND)
  expect([number(), rules.now.offered]).toEqual([11, null])
}, 30_000)

test('two copies of the program take a version once, and each works with it', async () => {
  await pair(one!)
  const [a, b] = [await program(one!, { fileTakes: true }), await program(one!, { fileTakes: true })]
  await offer(8)
  await pass(3 * SECOND)
  await Promise.all([a.rules.look(), b.rules.look()])
  expect([a.number(), b.number()]).toEqual([8, 8])
  expect(await one!.sql`select count(*)::int as count from organization_rules`.then(([row]: Array<{ count: number }>) => row!.count)).toBe(1)
}, 30_000)

test('a program that takes no rules says nothing of them, and gets none; a Studio from before them is no trouble', async () => {
  await pair(one!)
  const { errors } = await program(one!, {}, false)
  await offer(8)
  await pass(STUDIO_LINK_LIMITS.waitMs + SECOND)
  expect(lastSaid()).toBeUndefined()
  expect((await one!.t.store.asAdministrator(getStudioLink))!.contentRules).toBeNull()
  expect(errors).toEqual([])
}, 30_000)

test('the Runtime leaves Studio: the version holds on, and what was offered is forgotten', async () => {
  await pair(one!)
  const { rules, number } = await program(one!, { fileTakes: true })
  await offer(8)
  await pass(2 * SECOND)
  await rules.choose(false, { kind: 'person', id: 'ada' }, 'x')
  await leaveStudio(one!.t.store)
  studio.takeKeyBack([...studio.keys.keys()].at(-1)!)
  await pass(6 * MINUTE)
  expect([number(), rules.now.offered]).toEqual([8, null])
  // the same organisation again
  await pair(one!)
  await offer(9)
  await pass(6 * MINUTE)
  expect(number()).toBe(9)
}, 30_000)
