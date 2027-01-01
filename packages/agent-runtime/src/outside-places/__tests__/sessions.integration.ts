/** The list of what is open outside, on PostgreSQL: whatever happens to a program of the Runtime, nothing stays open over there. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { getEventListeners } from 'node:events'
import { SQL } from 'bun'
import { type FakePlaces, PLACE_KEYS, startFakePlaces, TEMPLATES } from '../../../../../infra/dev/fake-places.ts'
import { callOf, until } from '../../box/testing/index.ts'
import type { RuntimeKeys } from '../../record/index.ts'
import { countOutsideSessions } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { type E2bSettings, OutsidePlaces, type OutsidePlacesOptions } from '../index.ts'

let t: TestStore
let sql: SQL
let places: FakePlaces
const open: OutsidePlaces[] = []
const KEYS: RuntimeKeys = { current: 'one', keys: new Map([['one', new Uint8Array(32).fill(7)]]) }
/** What the key of each area is now. */
const keys: Record<string, string> = {}
const said: Array<[string, Record<string, unknown>]> = []
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  places = startFakePlaces()
})
afterEach(async () => {
  for (const one of open.splice(0)) await one.stop()
  await sql`delete from outside_sessions`
  places.e2b.works()
  for (const machine of [...places.e2b.machines.values()]) machine.end()
  said.length = 0
})
afterAll(async () => {
  await places?.close()
  await sql?.end()
  await t?.drop()
})

const settings = (more: Partial<E2bSettings> = {}): E2bSettings => ({ address: places.e2bUrl, key: { named: 'e2b' }, uses: 'first', atOnce: 60, leavesTheNetwork: true, template: TEMPLATES.box, ...more })
/** One program of the Runtime. `now`: what the settings of each area say. */
function program(now: Record<string, E2bSettings | null> = { finance: settings() }, times: OutsidePlacesOptions['times'] = {}): OutsidePlaces {
  Object.assign(keys, { finance: PLACE_KEYS.e2b[0], sales: PLACE_KEYS.e2b[1] })
  const log = { info: (event: string, details: object) => void said.push([event, { ...details }]), warn: (event: string, details: object) => void said.push([event, { ...details }]) }
  const made = new OutsidePlaces({
    store: t.store, databaseUrl: t.ownerUrl, keys: KEYS, clock: { now: () => new Date() }, fetch, socket: (address) => new WebSocket(address), own: null, sites: { inside: [] }, log,
    settingsOf: ((area: string) => now[area] ?? null) as OutsidePlacesOptions['settingsOf'], keyOf: async (area) => keys[area]!,
    times: { againMs: 60_000, waitMs: 5_000, ...times, sessions: { holdSeconds: 1, everyMs: 100, lostSeconds: 2, ...times?.sessions } },
  })
  open.push(made)
  return made
}
const inList = async (): Promise<number> => (await sql`select count(*)::int as n from outside_sessions`)[0].n
const limits = { seconds: 30, memory: 1e8, processes: 8, disk: 1e6, output: 1e5, files: 3 }
const LONG = callOf('import time\ntime.sleep(30)', { limits })

describe('the machines of an account', () => {
  test('stand in the list from before they are asked for until they are ended, without a key', async () => {
    const one = program()
    const { boxes } = one.codeOf('finance')!
    expect(await boxes.state()).toMatchObject({ way: 'e2b', why: null })
    const stop = new AbortController()
    const running = boxes.run(LONG, stop.signal).catch((error: Error) => error.message)
    await until(() => places.machines.boxes.seen.length > 0 && places.e2b.machines.size === 1)
    const [row] = await sql`select * from outside_sessions`
    expect(row).toMatchObject({ area_id: 'finance', place: 'e2b', theirs: [...places.e2b.machines.keys()][0], settings: { address: places.e2bUrl, key: { named: 'e2b' } } })
    expect(JSON.stringify(row)).not.toContain(PLACE_KEYS.e2b[0])
    expect(row.ends_at.getTime() - row.began_at.getTime()).toBe(240_000)
    expect(await t.store.inArea('finance', (tx) => countOutsideSessions(tx))).toEqual({ e2b: 1 })
    expect(await t.store.inArea('sales', (tx) => countOutsideSessions(tx))).toEqual({})
    // whoever works on it holds it longer than an entry holds by itself
    one.start()
    program().start()
    await Bun.sleep(2_500)
    expect([places.e2b.machines.size, await inList()]).toEqual([1, 1])
    stop.abort(new Error('stopped'))
    expect(await running).toBe('stopped')
    await until(() => places.e2b.machines.size === 0)
    await Bun.sleep(50)
    expect(await inList()).toBe(0)
  }, 15_000)

  test('of a program that was killed are ended by another one, once, whoever comes', async () => {
    const killed = program()
    const { boxes } = killed.codeOf('finance')!
    await boxes.state()
    const ended = places.e2b.ended
    for (let one = 0; one < 5; one++) void boxes.run(LONG).catch(() => {})
    await until(() => places.e2b.machines.size === 5)
    // from here on it says nothing any more, as a program that is gone
    await Bun.sleep(1_200)
    const others = [program(), program(), program()]
    const counts = await Promise.all(others.map((one) => one.sessions.round()))
    expect(counts.reduce((sum, one) => sum + one)).toBe(5)
    expect([places.e2b.machines.size, places.e2b.ended - ended, await inList()]).toEqual([0, 5, 0])
  }, 15_000)

  test('that cannot be ended now are ended later: the service is away, or does not take the key', async () => {
    const one = program()
    const { boxes } = one.codeOf('finance')!
    await boxes.state()
    const stop = new AbortController()
    const running = boxes.run(LONG, stop.signal).catch(() => {})
    await until(() => places.e2b.machines.size === 1)
    keys.finance = 'e2b_not_valid_any_more'
    stop.abort(new Error('stopped'))
    await running
    await until(() => said.some(([event]) => event === 'outside_session_not_ended'))
    expect([places.e2b.machines.size, await inList()]).toEqual([1, 1])
    expect(JSON.stringify(said)).not.toContain('e2b_not_valid_any_more')
    await Bun.sleep(1_100)
    const other = program()
    places.e2b.fail('away')
    await other.sessions.round()
    expect([places.e2b.machines.size, await inList()]).toEqual([1, 1])
    await Bun.sleep(1_100)
    expect(await other.sessions.round()).toBe(1)
    expect([places.e2b.machines.size, await inList()]).toEqual([0, 0])
  }, 15_000)

  test('whose answer was lost together with the program are found by their name, also when they begin late', async () => {
    const id = crypto.randomUUID()
    await sql`insert into outside_sessions (area_id, id, place, settings, began_at, held_until, ends_at) values ('finance', ${id}, 'e2b', ${JSON.stringify({ address: places.e2bUrl, key: { named: 'e2b' } })}::text::jsonb, now(), now(), now() + interval '1 hour')`
    const one = program()
    expect(await one.sessions.round()).toBe(1)
    // nothing over there yet, and the entry stays
    expect(await inList()).toBe(1)
    await fetch(`${places.e2bUrl}/v2/sandboxes`, { method: 'POST', headers: { 'x-api-key': keys.finance! }, body: JSON.stringify({ templateID: 'base', metadata: { nexgile: id } }) })
    await Bun.sleep(1_100)
    expect(await one.sessions.round()).toBe(1)
    expect([places.e2b.machines.size, await inList()]).toEqual([0, 0])
    // one that never began leaves the list when nobody can expect it any more
    await sql`insert into outside_sessions (area_id, id, place, settings, began_at, held_until, ends_at) values ('finance', ${id}, 'e2b', ${JSON.stringify({ address: places.e2bUrl, key: { named: 'e2b' } })}::text::jsonb, now() - interval '3 seconds', now(), now() + interval '1 hour')`
    await one.sessions.round()
    expect(await inList()).toBe(0)
  }, 15_000)

  test('leave the list when the service has ended them itself, also without a key', async () => {
    await sql`insert into outside_sessions (area_id, id, place, settings, theirs, began_at, held_until, ends_at) values ('finance', gen_random_uuid(), 'e2b', '{}'::jsonb, 'i1', now() - interval '1 hour', now() - interval '1 minute', now() - interval '2 minutes')`
    expect(await program().sessions.round()).toBe(0)
    expect(await inList()).toBe(0)
  })

  test('of 50 programs that are stopped at a random place are all ended', async () => {
    const one = program()
    const { boxes } = one.codeOf('finance')!
    await boxes.state()
    places.e2b.accounts[0]!.most = 100
    await Promise.all(Array.from({ length: 50 }, async () => {
      const stop = new AbortController()
      const late = setTimeout(() => stop.abort(new Error('stopped')), Math.random() * 400)
      await boxes.run(callOf('import time\ntime.sleep(0.05)\nprint("done")', { limits }), stop.signal).catch(() => {})
      clearTimeout(late)
    }))
    await until(() => places.e2b.machines.size === 0, 10_000)
    await Bun.sleep(200)
    expect([places.e2b.machines.size, await inList(), places.e2b.timedOut]).toEqual([0, 0, 0])
  }, 60_000)
})

describe('the places of an area', () => {
  test('two areas have two accounts, and neither pays for the other', async () => {
    const one = program({ finance: settings(), sales: settings() })
    const [finance, sales] = [one.codeOf('finance')!, one.codeOf('sales')!]
    await Promise.all([finance.boxes.state(), sales.boxes.state()])
    places.e2b.accounts[0]!.isBlocked = true
    try {
      expect(await finance.boxes.run(callOf('print(1)', { limits }))).toMatchObject({ kind: 'refused', code: 'no_box', message: expect.stringContaining('no money left') })
      expect(await sales.boxes.run(callOf('print(1)', { limits }))).toMatchObject({ kind: 'ended', output: '1\n' })
    } finally {
      places.e2b.accounts[0]!.isBlocked = false
    }
  }, 15_000)

  test('other settings hold from the next program on, and one that runs comes to its end where it is', async () => {
    const now: Record<string, E2bSettings | null> = { finance: settings() }
    const one = program(now)
    const before = one.codeOf('finance')!
    await before.boxes.state()
    const running = before.boxes.run(callOf('import time\ntime.sleep(1)\nprint("old")', { limits }))
    await until(() => places.e2b.machines.size === 1)
    now.finance = settings({ template: 'gone' })
    expect(await one.codeOf('finance')!.boxes.state()).toMatchObject({ way: null, why: expect.stringContaining('"gone"') })
    now.finance = null
    expect(one.codeOf('finance')).toBeNull()
    expect(one.stateOf('finance', 'e2b')).toBeNull()
    expect(await running).toMatchObject({ kind: 'ended', output: 'old\n' })
  }, 15_000)

  test('nothing is asked of the account before somebody needs it, and a trial with settings that nobody has saved leaves nothing', async () => {
    const one = program({})
    const made = places.e2b.made
    expect([one.codeOf('finance'), one.stateOf('finance', 'e2b')]).toEqual([null, null])
    expect(places.e2b.made).toBe(made)
    const signal = new AbortController().signal
    expect(await one.try('finance', 'e2b', settings(), signal)).toMatchObject({ works: true, why: null, trials: expect.any(Array) })
    expect(await one.try('finance', 'e2b', settings({ template: 'base' }), signal)).toMatchObject({ works: false, why: expect.stringContaining('no sealed box in it') })
    expect([places.e2b.machines.size, await inList()]).toEqual([0, 0])
    expect(await one.whyNotKey('finance', 'e2b', settings(), PLACE_KEYS.e2b[0], signal)).toBeNull()
    expect(await one.whyNotKey('finance', 'e2b', settings(), 'e2b_other', signal)).toMatchObject({ code: 'key' })
  }, 15_000)

  test('a trial at a place that never answers ends by itself, and says so', async () => {
    const silent = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Promise<Response>(() => {}) })
    const one = program({}, { trialMs: 300 })
    const signal = new AbortController().signal
    const address = `http://127.0.0.1:${silent.port}`
    expect(await one.try('finance', 'e2b', settings({ address }), signal)).toEqual({ works: false, why: 'The machine there did not answer in time.', trials: [] })
    expect(await one.try('finance', 'browserbase', { address, key: { named: 'browsers' }, region: 'eu-central-1', uses: 'first', atOnce: 1, leavesTheNetwork: true }, signal)).toEqual({ works: false, why: 'The browser there did not answer in time.', trials: [] })
    // and whoever goes away meanwhile hears of no trial
    const stop = new AbortController()
    const trying = [one.try('finance', 'e2b', settings({ address }), stop.signal), one.try('finance', 'browserbase', { address, key: { named: 'browsers' }, region: 'eu-central-1', uses: 'first', atOnce: 1, leavesTheNetwork: true }, stop.signal)].map((it) => it.catch((error: Error) => error.message))
    stop.abort(new Error('gone'))
    expect(await Promise.all(trying)).toEqual(['gone', 'gone'])
    await silent.stop(true)
  }, 15_000)

  test('a program that looks for weeks leaves nothing in its memory each time', async () => {
    const one = program(undefined, { sessions: { everyMs: 1 } })
    one.start()
    await Bun.sleep(300)
    expect(getEventListeners(one['sessions']['over'].signal, 'abort').length).toBeLessThan(3)
  })

  test('the end of the program ends what is open there', async () => {
    const one = program()
    const { boxes } = one.codeOf('finance')!
    await boxes.state()
    void boxes.run(LONG).catch(() => {})
    await until(() => places.e2b.machines.size === 1)
    await one.stop()
    expect([places.e2b.machines.size, await inList()]).toEqual([0, 0])
  }, 15_000)
})
