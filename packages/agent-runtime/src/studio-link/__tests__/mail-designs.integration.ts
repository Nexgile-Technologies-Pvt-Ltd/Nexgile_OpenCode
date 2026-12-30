/** The designs for emails on their way from Studio to a Runtime (STP-3, #2171), with a database and a made-up Studio, on a clock that only the test moves. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { MailDesigns } from '../../mail-designs/index.ts'
import { designFile, mailDesigns, RED } from '../../mail-designs/testing/index.ts'
import { newRulesKey, type RulesKey } from '../../organization-rules/testing/index.ts'
import { getStudioLink, listMailDesigns, type Store } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock, turn } from '../../testing/manual-clock.ts'
import { leaveStudio, pairRuntime, StudioLink, type StudioSaying } from '../index.ts'
import { MadeUpStudio } from '../testing/index.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

let t: TestStore
let sql: SQL
let key: RulesKey
let clock: ManualClock
let studio: MadeUpStudio
let ending: Array<() => Promise<unknown>> = []
let busy = 0
let codes = 0
/** Whether an area has the part `flows` now. */
let isWanted = true
beforeAll(async () => {
  key = await newRulesKey('Northwind')
  t = await createTestStore({ connections: 8 })
  sql = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  clock = new ManualClock('2027-01-04T08:00:00.000Z')
  studio = new MadeUpStudio(clock)
  isWanted = true
  await leaveStudio(t.store)
  await sql`truncate mail_designs`
  const code = `${String(1000 + ++codes)}-BBBB-CCCC-DDDD`
  studio.codes.set(code, 'Northwind')
  await pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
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
const store = (): Store => ({ ...t.store, inArea: (area, work, name) => counted(() => t.store.inArea(area, work, name)), asAdministrator: (work, name) => counted(() => t.store.asAdministrator(work, name)) })
async function settle(): Promise<void> {
  for (let quiet = 0; quiet < 14; quiet++) {
    await turn()
    // a digest takes a moment of the real clock too, and nothing here can count it
    await Bun.sleep(1)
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

function program(trusted = [key.trusted]): { designs: MailDesigns; said: StudioSaying[]; errors: unknown[] } {
  const said: StudioSaying[] = []
  const errors: unknown[] = []
  const { designs } = mailDesigns({ store: store(), clock, trusted })
  // checking a signature takes a moment of the real clock, and more on a busy machine
  const take = designs.takeOfStudio.bind(designs)
  designs.takeOfStudio = (...given) => counted(() => take(...given))
  const link = new StudioLink({
    store: store(), clock, keys, address, fetch: studio.fetch, version: '1.2.3', areas: [{ id: 'finance', forTests: false }], takes: [], agentsOf: async () => [], health: async () => ({ ready: true, parts: [] }),
    say: (saying) => said.push(saying), onError: (err) => errors.push(err), mailDesigns: () => (isWanted ? designs : null),
  })
  link.start({ isTaken: false })
  ending.push(() => link.stop(clock.now()))
  return { designs, said, errors }
}
const file = (id: string, number: number, ...more: Parameters<typeof designFile> extends [unknown, unknown, unknown, ...infer R] ? R : never) => designFile(key.signer, id, number, ...more)
const here = async () => (await t.store.asAdministrator(listMailDesigns)).map(({ name, number, by }) => [name, number, by])
const fetched = () => studio.seen.filter(({ url }) => url.includes('/mail-designs/')).length

test('what is in use in Studio is here within seconds, is fetched once, and goes when it is deleted there', async () => {
  const { errors, said } = program()
  await pass(30 * SECOND)
  expect(studio.asked.at(-1)!.mailDesigns).toEqual({ heard: null })
  await studio.offerDesigns(await file('suppliers', 3), await file('claims', 1, RED))
  await pass(SECOND)
  expect(await here()).toEqual([['claims', 1, 'studio'], ['suppliers', 3, 'studio']])
  await pass(5 * MINUTE)
  expect([fetched(), studio.asked.at(-1)!.mailDesigns]).toEqual([2, { heard: studio.mailDesigns!.digest }])
  // only the new one is fetched, and the older version of "suppliers" is in use again
  await studio.offerDesigns(await file('suppliers', 2), await file('claims', 1, RED))
  await pass(SECOND)
  expect([await here(), fetched()]).toEqual([[['claims', 1, 'studio'], ['suppliers', 2, 'studio']], 3])
  await studio.offerDesigns(await file('claims', 1, RED))
  await pass(SECOND)
  expect([await here(), fetched()]).toEqual([[['claims', 1, 'studio']], 3])
  await studio.offerDesigns()
  await pass(SECOND)
  expect(await here()).toEqual([])
  expect([said.filter(({ event }) => event.includes('design')), errors]).toEqual([[], []])
}, 30_000)

test('a new start fetches nothing again, and what is missing comes', async () => {
  program()
  await studio.offerDesigns(await file('suppliers', 3))
  await pass(SECOND)
  await Promise.all(ending.splice(0).map((end) => end()))
  await sql`truncate mail_designs`
  program()
  await pass(SECOND)
  expect([await here(), fetched()]).toEqual([[['suppliers', 3, 'studio']], 2])
  await Promise.all(ending.splice(0).map((end) => end()))
  program()
  await pass(MINUTE)
  expect(fetched()).toBe(2)
}, 30_000)

test('a design with a signature that nobody here trusts is said once and not taken; the others come', async () => {
  const other = await newRulesKey('Somebody')
  const { said, errors } = program()
  await studio.offerDesigns(await designFile(other.signer, 'claims', 1), await file('suppliers', 3))
  await pass(SECOND)
  expect(await here()).toEqual([['suppliers', 3, 'studio']])
  await pass(MINUTE)
  expect(said.filter(({ event }) => event === 'studio_mail_design_not_taken')).toEqual([{ event: 'studio_mail_design_not_taken', design: 'claims', number: 1, why: 'unknown_key' }])
  expect(errors).toEqual([])
}, 30_000)

test('the file cannot be fetched for a while: it comes by itself, and the design of before stays until then', async () => {
  const { errors } = program()
  await studio.offerDesigns(await file('suppliers', 3))
  await pass(SECOND)
  studio.does = ({ url }) => (url.includes('/mail-designs/') ? new Response(null, { status: 503 }) : null)
  await studio.offerDesigns(await file('suppliers', 4))
  await pass(2 * MINUTE)
  expect(await here()).toEqual([['suppliers', 3, 'studio']])
  studio.does = 'work'
  await pass(6 * MINUTE)
  expect([await here(), errors]).toEqual([[['suppliers', 4, 'studio']], []])
}, 30_000)

test('without an area that has the part, Studio is not asked for designs; once one has it, they come', async () => {
  isWanted = false
  program()
  await studio.offerDesigns(await file('suppliers', 3))
  await pass(5 * MINUTE)
  expect([await here(), fetched(), studio.asked.some((ask) => 'mailDesigns' in ask), (await t.store.asAdministrator(getStudioLink))!.mailDesigns]).toEqual([[], 0, false, null])
  isWanted = true
  await pass(MINUTE)
  expect(await here()).toEqual([['suppliers', 3, 'studio']])
}, 30_000)

test('whoever leaves Studio keeps the designs that are here, for the emails go on', async () => {
  program()
  await studio.offerDesigns(await file('suppliers', 3))
  await pass(SECOND)
  await leaveStudio(t.store)
  await pass(MINUTE)
  expect(await here()).toEqual([['suppliers', 3, 'studio']])
}, 30_000)
