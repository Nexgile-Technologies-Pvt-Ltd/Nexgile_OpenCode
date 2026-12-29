/** A system whose calls of the day are used up (CNX-8): the operators read it once, however many runs find it, and it goes when a call works again. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type AppDescription, AppDescriptionSchema } from '@nexgile/agent-connectors/schema'
import type { ToolCall } from '../../../contracts/index.ts'
import { listTroubles, noteTrouble } from '../../../store/index.ts'
import { createAppConnector } from '../../app/index.ts'
import { ODD } from '../../app/__tests__/odd-app.ts'
import { createMadeUpWeb, KEYS, settingsOf } from '../../web/__tests__/world.ts'
import { createWebConnector } from '../../web/index.ts'
import { DAY_TROUBLE, DayLimits, ReadyConnections } from '../index.ts'
import { type AreaWorld, areaWorld } from './world.ts'

const HOUR = 60 * 60_000
let w: AreaWorld
beforeAll(async () => void (w = await areaWorld()))
afterAll(() => w?.drop())
beforeEach(async () => {
  await w.reset()
  await w.sql`delete from troubles`
})

const troubles = async (withNoted = true) => (await w.inArea((tx) => listTroubles(tx, { withNoted }))).filter(({ code }) => code === DAY_TROUBLE)
const APP: AppDescription = AppDescriptionSchema.parse({ ...ODD, addresses: { ...ODD.addresses, api: 'https://odd.example.test/api' }, settings: undefined, sign_in: { key: { ...ODD.sign_in.key, as: 'bearer' } }, starts: undefined })
const read = (connection = 'odd'): ToolCall => ({ areaId: 'finance', connection, operation: { app: 'odd', action: 'read-record', version: '1' }, input: { id: 'r-1' }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 5_000 })

/** The system, and programs beside each other that call it. */
function odd() {
  const system = { isUsedUp: true, calls: 0 }
  const program = () =>
    createAppConnector({
      apps: { odd: APP }, dayLimits: new DayLimits({ store: w.t.store, clock: w.clock }), now: () => w.clock.now(), connectionOf: async () => ({ settings: { app: 'odd', sign_in: 'key' }, secret: 'made-up-key-0123456789', scope: null }),
      fetch: (async () => {
        system.calls++
        return system.isUsedUp ? Response.json([{ code: 'SPENT', message: 'TotalRequests Limit exceeded.' }], { status: 403 }) : Response.json({ record: { id: 'r-1' } })
      }) as unknown as typeof fetch,
    })
  return { system, program }
}

test('ten runs in two programs find it, and the operators read it once. It goes with the first call that works', async () => {
  const { system, program } = odd()
  const programs = [program(), program()]
  const outcomes = await Promise.all(Array.from({ length: 10 }, (_, index) => programs[index % 2]!.read(read())))
  for (const outcome of outcomes) expect(outcome).toMatchObject({ code: 'day_used_up' })
  const [one, ...others] = await troubles()
  expect(one!.message).not.toContain('Limit exceeded')
  expect([others, { ...one }]).toMatchObject([[], { about: { connection: 'odd' }, times: 1, message: expect.stringMatching(/^Odd Records takes no more calls through the connection "odd" today: .* Runs that need it wait, and go on by themselves/) }])

  // somebody took note of it, and a later run is no news
  await w.inArea((tx) => noteTrouble(tx, one!.id, { by: 'olivia', at: w.clock.now(), times: 1 }))
  w.clock.forward(HOUR)
  expect((await program().read(read())).kind).toBe('refused')
  expect([(await troubles(false)).length, (await troubles()).length]).toEqual([0, 1])

  // a program that has never seen the limit takes it away too
  system.isUsedUp = false
  expect((await program().read(read())).kind).toBe('done')
  expect(await troubles()).toEqual([])
})

test('another connection to the same system has a day of its own', async () => {
  const { program } = odd()
  const connector = program()
  await connector.read(read())
  await connector.read(read('second'))
  expect((await troubles()).map(({ about }) => about.connection).sort()).toEqual(['odd', 'second'])
})

test('while it works, the database is asked a few times an hour and not at each call, and the limit is told again at once', async () => {
  const { system, program } = odd()
  const connector = program()
  const days = async (work: () => Promise<unknown>) => { await work(); return (await troubles()).length }
  system.isUsedUp = false
  expect(await days(() => connector.read(read()))).toBe(0)
  system.isUsedUp = true
  expect(await days(() => connector.read(read()))).toBe(1)
  system.isUsedUp = false
  // the pause for everybody here is over
  expect(await days(() => program().read(read()))).toBe(0)
})

test('when nothing calls the system any more, the entry is over after a day', async () => {
  const { program } = odd()
  await program().read(read())
  const ready = new ReadyConnections({ store: w.t.store, clock: w.clock, accounts: w.access, accountOf: async () => ({ ok: false, code: 'x', message: 'x' }), packagesOf: async () => [], isOn: () => true })
  w.clock.forward(25 * HOUR)
  await ready.round('finance')
  expect((await troubles()).length).toBe(1)
  w.clock.forward(2 * HOUR)
  await ready.round('finance')
  expect(await troubles()).toEqual([])
})

test('the search of the web: its plan is used up, a page that is read says nothing about it, and the next search takes the entry away', async () => {
  const web = createMadeUpWeb()
  const program = () => createWebConnector({
    dayLimits: new DayLimits({ store: w.t.store, clock: w.clock }), now: () => w.clock.now(), fetch: web.fetch, lookUp: web.lookUp, reach: { isOpen: false }, connectionOf: async () => ({ settings: settingsOf('brave'), secret: KEYS.brave }),
  })
  const search = { ...read('the-web'), operation: { search: '${input.id}', limit: 5 }, input: { id: 'customs Hamburg' } }
  web.searches.order('brave', 'used_up', 1)
  const [first, second] = [program(), program()]
  expect(await first.read(search)).toMatchObject({ kind: 'refused', code: 'day_used_up' })
  expect(await first.read(search)).toMatchObject({ kind: 'not_sent', code: 'day_used_up' })
  expect(await troubles()).toMatchObject([{ about: { connection: 'the-web' }, times: 1, message: expect.stringMatching(/^Brave Search takes no more calls through the connection "the-web" today: /) }])
  // pages are read all the same
  expect((await first.read({ ...search, operation: { page: '${input.id}', limit: 5 }, input: { id: 'https://customs.example.test/offices/hamburg' } })).kind).toBe('done')
  expect(await troubles()).toHaveLength(1)
  expect((await second.read(search)).kind).toBe('done')
  expect(await troubles()).toEqual([])
})
