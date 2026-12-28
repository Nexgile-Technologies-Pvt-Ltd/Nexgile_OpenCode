/** STU-10: the business systems that are made for one try, when several steps, programs and tries want them at the same time, and when nobody does any more. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import { addRun, addTryCase, endTryWorld, getTryWorld, moveRun, shareTryWorlds } from '@nexgile/agent-runtime/store'
import { addTestRelease, createTestStore, type TestStore } from '@nexgile/agent-runtime/store/testing'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { ConnectionSettings, WaysIntoWorld } from '../connectors-part.ts'
import type { LogFields } from '../log.ts'
import { TrySystems } from '../try-systems.ts'

const HOUR = 60 * 60_000
let t: TestStore
let business: FakeBusiness
let releaseId: string
let clock: ManualClock
beforeAll(async () => {
  t = await createTestStore()
  business = await startFakeBusiness({ port: 0 })
  releaseId = await addTestRelease(t.store, 'finance')
  clock = new ManualClock(new Date('2026-12-02T10:00:00Z'))
}, 60_000)
afterAll(async () => {
  await business?.stop()
  await t?.drop()
})

const warned: Array<[string, LogFields | undefined]> = []
const closed: string[] = []
const connection = (name: string, system: string, worlds = `${business.url}/_dev/worlds`): ConnectionSettings => ({ name, kind: 'http', settings: { url: 'https://real.example.com', sign_in: 'none' }, forTests: false, secret: null, test: { worlds, system, leaveOut: [] } })
/** A program of the Runtime. The address to which a connection leads stands in the kind of its connector. */
function program(connections = [connection('ledgerly', 'ledgerly'), connection('desk', 'servicely')], areas = ['finance', 'sales']): TrySystems {
  const log = { info() {}, error() {}, warn: (event: string, fields?: LogFields) => void warned.push([event, fields]) }
  const connect = ({ urlOf }: Pick<WaysIntoWorld, 'urlOf'>): Connectors =>
    ({ of: async (_area: string, name: string) => (urlOf(name) === null ? null : { kind: urlOf(name)! }), close: async () => void closed.push(urlOf('ledgerly')!) }) as unknown as Connectors
  return new TrySystems({ settings: { areas: areas.map((id) => ({ id, connections })) }, store: t.store, clock, fetch: globalThis.fetch, log, connect })
}
async function newTry(area = 'finance'): Promise<{ areaId: string; caseId: string; runId: string }> {
  const [caseId, runId, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), clock.now()]
  await t.store.inArea(area, async (tx) => {
    await addTryCase(tx, { package: 'refunds', workflow: 'refund', key: `try ${runId}`, caseId, runId, until: at, at })
    await addRun(tx, { id: runId, caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'api', id: 'studio' }, isTest: true, input: { inline: {} }, at })
  })
  return { areaId: area, caseId, runId }
}
const end = (runId: string) => t.store.inArea('finance', (tx) => moveRun(tx, runId, { from: ['running'], to: 'done', at: clock.now() }))
const urlOf = async (systems: TrySystems, one: { areaId: string; caseId: string }, name: string): Promise<string> => {
  const found = await systems.of(one, name)
  if ('problem' in found) throw new Error(found.problem)
  return found.connector!.kind
}
const there = async (): Promise<string[]> => ((await (await fetch(`${business.url}/_dev/worlds`)).json()) as { worlds: Array<{ url: string }> }).worlds.map(({ url }) => url)

test('steps at the same time, in two programs, and both connections of a try are in one world', async () => {
  const one = await newTry()
  const [first, second] = [program(), program()]
  const urls = await Promise.all([first, second, first, second].flatMap((systems) => [urlOf(systems, one, 'ledgerly'), urlOf(systems, one, 'desk')]))
  const [world, ...more] = await there()
  // the program that came second has taken its own away again
  expect(more).toEqual([])
  expect(new Set(urls)).toEqual(new Set([`${world}/ledgerly`, `${world}/servicely`]))
  expect(await urlOf(program(), one, 'ledgerly')).toBe(`${world}/ledgerly`)
  // another try has another one, and a name that the settings do not know leads nowhere
  expect(await urlOf(first, await newTry(), 'ledgerly')).not.toBe(`${world}/ledgerly`)
  expect(await first.of(one, 'unknown')).toEqual({ connector: null })
  expect([first.has('finance', 'ledgerly'), first.has('finance', 'unknown'), first.has('legal', 'ledgerly')]).toEqual([true, false, false])
  // the functions of a worker would not hear in which one they work, and could change a real one
  const shop = program([{ ...connection('shop', 'ledgerly'), kind: 'worker', settings: { functions: {} } }])
  expect([shop.has('finance', 'shop'), await shop.of(one, 'shop')]).toEqual([false, { connector: null }])
})

test('they stay for a day after the last try in them, and then nobody comes in any more', async () => {
  await t.store.inArea('finance', async (tx) => {
    for (const url of await there()) await endTryWorld(tx, { place: `${business.url}/_dev/worlds`, id: url.split('/').at(-1)!, at: clock.now() })
  })
  const systems = program()
  const [one, next] = [await newTry(), await newTry()]
  const url = await urlOf(systems, one, 'ledgerly')
  await t.store.inArea('finance', (tx) => shareTryWorlds(tx, { from: one.caseId, to: next.caseId }))
  expect(await urlOf(systems, next, 'ledgerly')).toBe(url)
  await end(one.runId)
  await clock.advance(48 * HOUR)
  // the second try is not over
  expect(await systems.takeAway()).toBe(0)
  await end(next.runId)
  await clock.advance(23 * HOUR)
  expect(await systems.takeAway()).toBe(0)
  expect((await there()).some((world) => url.startsWith(world))).toBe(true)
  await clock.advance(2 * HOUR)
  closed.length = 0
  await urlOf(systems, one, 'ledgerly')
  expect(await systems.takeAway()).toBe(1)
  expect((await there()).some((world) => url.startsWith(world))).toBe(false)
  for (const { caseId } of [one, next]) expect(await systems.of({ areaId: 'finance', caseId }, 'ledgerly')).toEqual({ problem: 'The business systems that were made for this try are not there any more. Start it from the beginning.' })
  expect(await systems.takeAway()).toBe(0)
  // the way there is closed once nobody has used it for an hour
  expect(closed).toEqual([])
  await clock.advance(HOUR)
  await systems.takeAway()
  expect(closed).toEqual([url])
})

test('a place that does not answer is asked again later; one that has lost them, or that the settings no longer name, is not', async () => {
  const other = await startFakeBusiness({ port: 0 })
  const place = `${other.url}/_dev/worlds`
  const systems = program([connection('ledgerly', 'ledgerly', place)])
  const tries = [await newTry(), await newTry()]
  for (const one of tries) {
    await urlOf(systems, one, 'ledgerly')
    await end(one.runId)
  }
  await clock.advance(25 * HOUR)
  await other.pause()
  warned.length = 0
  expect(await systems.takeAway()).toBe(0)
  expect(warned.map(([event]) => event)).toEqual(['try_systems_not_taken_away', 'try_systems_not_taken_away'])
  await other.resume()
  // one of them went in another way
  const [gone] = tries
  const { id } = (await t.store.inArea('finance', (tx) => getTryWorld(tx, gone!.caseId, place)))!
  expect((await fetch(`${place}/${id}`, { method: 'DELETE' })).status).toBe(200)
  expect(await systems.takeAway()).toBe(2)

  const last = await newTry()
  await urlOf(systems, last, 'ledgerly')
  await end(last.runId)
  await clock.advance(25 * HOUR)
  const calls = warned.length
  expect(await program().takeAway()).toBe(1)
  expect(warned.length).toBe(calls)
  await other.stop()
})

test('an account of the area: its place gives one for the try, once for all steps, and a new one when it is over', async () => {
  const asked: unknown[] = []
  let away = false
  const place = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/worlds') return Response.json({ id: 'w-1', url: `${origin}/w-1`, urls: { todoist: `${origin}/w-1/todoist` } })
      asked.push(await request.json())
      return away ? new Response('', { status: 503 }) : Response.json({ access_token: `token-${asked.length}` })
    },
  })
  try {
    let accounts!: WaysIntoWorld['accounts']
    const made = (name: string, account?: string): ConnectionSettings => ({ ...connection(name, 'todoist'), kind: 'app', test: { worlds: `${place.url.origin}/worlds`, system: 'todoist', leaveOut: [], ...(account && { account }) } })
    const log = { info() {}, error() {}, warn() {} }
    const connect = (ways: WaysIntoWorld): Connectors => {
      accounts = ways.accounts
      return { of: async () => ({ kind: 'app' }), close: async () => {} } as unknown as Connectors
    }
    const systems = new TrySystems({ settings: { areas: [{ id: 'finance', connections: [made('to-dos', 'mia'), made('with-key')] }] }, store: t.store, clock, fetch: globalThis.fetch, log, connect })
    await systems.of(await newTry(), 'to-dos')
    const token = async (refused?: string) => (await accounts.accessOf('finance', 'to-dos', refused)).token
    expect(await Promise.all([token(), token()])).toEqual(['token-1', 'token-1'])
    // two steps hear at the same time that it is over
    expect(await Promise.all([token('token-1'), token('token-1')])).toEqual(['token-2', 'token-2'])
    expect([await token('token-1'), await token()]).toEqual(['token-2', 'token-2'])
    expect(asked).toEqual([{ system: 'todoist', account: 'mia' }, { system: 'todoist', account: 'mia' }])
    // the place is away for a moment: the step hears it as one that can try again, and the next one asks again
    away = true
    expect(await token('token-2').catch((error) => error)).toMatchObject({ kind: 'not_sent', code: 'sign_in_not_possible', mayPass: true })
    away = false
    expect(await token()).toBe('token-4')
    expect(await accounts.accessOf('finance', 'with-key').catch((error) => error)).toMatchObject({ kind: 'not_sent', code: 'no_secret', mayPass: false })
  } finally {
    await place.stop(true)
  }
})
