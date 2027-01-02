/** What the tab Entries asks before its code is there (#2516): when it is asked, who gets the answer, and what makes it worth nothing. */
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { streamWay } from '../../notifications/stream-way'
import type { SessionSnapshot } from '../../shell/session'
import { askEntriesAhead, type EntriesAheadDeps } from '../entries-ahead'
import { takeAhead } from '../leads/use-leading'
import { AHEAD_MS, askAhead, companyMap, forgetAhead, type MapClient } from '../map'
import { offerOf } from '../number-ahead'
import { ALL } from '../place'

const before = globalThis.document
beforeEach(() => {
  // the streams of most tests here say nothing, so after some seconds the page thinks that none comes through
  streamWay.free()
  jest.useFakeTimers()
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' }) as unknown as Document
})
afterEach(() => {
  // the streams end with the time that an answer is worth something
  jest.advanceTimersByTime(AHEAD_MS)
  jest.useRealTimers()
  globalThis.document = before
})
const settle = async () => { for (let at = 0; at < 30; at++) await Promise.resolve() }

/** A server that counts: each answer says the how many-th it is. `fails`: so many of the first ones are refused. */
function server(fails = 0) {
  const asked: { id: string; input: Record<string, unknown> }[] = []
  const lines: ReadableStreamDefaultController<Uint8Array>[] = []
  const ended: AbortSignal[] = []
  const client = {
    async call(id: string, input: Record<string, unknown>) {
      asked.push({ id, input })
      const at = asked.length
      if (at <= fails) throw new Error(`not now ${at}`)
      return { at, numbers: [], watches: [] }
    },
    async events(_: string, __: unknown, { signal }: { signal: AbortSignal }) {
      ended.push(signal)
      return new Response(new ReadableStream<Uint8Array>({ start: (line) => { lines.push(line) } }))
    },
  } as unknown as EntriesAheadDeps['client']
  const says = (event: unknown) => lines.at(-1)!.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
  return { client, asked, says, ended, ids: () => asked.map(({ id }) => id) }
}
const at = (answer: unknown): number => (answer as { at: number }).at
const ORG = 'org-1'
const member = (over: object = {}): SessionSnapshot => ({ state: 'signed-in', session: { currentOrgId: ORG, memberships: [{ orgId: ORG, slug: 'acme', role: 'editor', permissions: ['data.ask'], ...over }] } } as unknown as SessionSnapshot)
const NOBODY = { state: 'loading', session: null } as unknown as SessionSnapshot

/** What the app knows, which a test changes. */
function app(client: EntriesAheadDeps['client'], path: string, snapshot: SessionSnapshot = member(), isOn = true) {
  const now = { snapshot, isOn, url: new URL(path, 'http://app.test') }
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener) }
  const stop = askEntriesAhead({ client, session: { subscribe, snapshot: () => now.snapshot }, flags: { subscribe, isSetOn: (org, key) => now.isOn && org === ORG && key === 'cloud.company_map' }, address: () => now.url })
  return { now, stop, listeners, changes: () => { for (const listener of [...listeners]) listener() } }
}

describe('what is asked ahead', () => {
  test('is the list of the address and its entry, as the page asks for them, and the page asks nothing twice', async () => {
    const { client, asked } = server()
    const { listeners } = app(client, '/o/acme/map/entries?entry=word/takings&state=open&area=Sales')
    expect(asked).toEqual([
      { id: 'companyMap.list', input: { params: { orgId: ORG }, query: { state: 'open', area: 'Sales', limit: 50 } } },
      { id: 'companyMap.get', input: { params: { orgId: ORG, kind: 'word', entryId: 'takings' } } },
    ])
    expect(listeners.size).toBe(0)
    const calls = companyMap(client, ORG)
    const filters = { ...ALL, state: 'open' as const, area: 'Sales' }
    expect([at(await calls.get({ kind: 'word', id: 'takings' })), at(await calls.list(filters, { limit: 50 }))]).toEqual([2, 1])
    expect(asked).toHaveLength(2)
    // whoever reads it again gets what is there then
    expect([at(await calls.get({ kind: 'word', id: 'takings' })), at(await calls.list(filters, { limit: 50 }))]).toEqual([3, 4])
  })
  test('of a thing its fields too, and of a number what its cards say, where this person may ask for it', async () => {
    const thing = server()
    app(thing.client, '/o/acme/map/entries/?entry=thing/customer')
    expect(thing.ids()).toEqual(['companyMap.list', 'companyMap.get', 'companyMap.leads.get'])
    expect(takeAhead(ORG, 'customer')).not.toBeNull()
    const number = server()
    app(number.client, '/o/acme/map/entries?entry=number/returns')
    expect(number.ids()).toEqual(['companyMap.list', 'companyMap.get', 'companyMapNumbers.list', 'companyMapWatched.list'])
    await offerOf(number.client as never, ORG, 'returns', 3)
    expect(number.asked).toHaveLength(4)
    const viewer = server()
    app(viewer.client, '/o/acme/map/entries?entry=number/returns', member({ role: 'viewer', permissions: [] }))
    expect(viewer.ids()).toEqual(['companyMap.list', 'companyMap.get'])
  })
  test('waits for the session and for the switch, and looks at the address as it is then', async () => {
    const { client, asked } = server()
    const { now, changes, listeners } = app(client, '/o/acme/map/entries?entry=word/takings', NOBODY, false)
    expect(asked).toEqual([])
    now.snapshot = member()
    changes()
    expect(asked).toEqual([])
    now.url = new URL('/o/acme/map/entries?entry=word/guest', 'http://app.test')
    now.isOn = true
    changes()
    expect(asked.map(({ input }) => (input as { params: { entryId?: string } }).params.entryId)).toEqual([undefined, 'guest'])
    changes()
    expect([asked.length, listeners.size]).toEqual([2, 0])
  })
  for (const [what, path, snapshot] of [
    ['somebody who is signed out', '/o/acme/map/entries', { state: 'signed-out', session: null } as unknown as SessionSnapshot],
    ['another tab of the map', '/o/acme/map/graph', member()],
    ['another page', '/o/acme/chats', member()],
  ] as const) test(`is nothing for ${what}, and nobody waits any longer`, () => {
    const { client, asked } = server()
    const { changes, listeners } = app(client, path, snapshot)
    changes()
    expect([asked.length, listeners.size]).toEqual([0, 0])
  })
  for (const [what, over] of [['an organisation that is not the current one', { orgId: 'org-2' }], ['one that is stopped', { suspended: true }], ['one of other people', { slug: 'globex' }]] as const) test(`is nothing for ${what}`, () => {
    const { client, asked } = server()
    app(client, '/o/acme/map/entries?entry=word/takings', member(over)).stop()
    expect(asked).toEqual([])
  })
})

describe('an answer that was asked ahead', () => {
  const KEY = { kind: 'word', id: 'takings' } as const
  const ask = (client: MapClient, now?: number) => askAhead(client, ORG, { filters: ALL, limit: 50, entry: KEY }, now)
  test('is for the same question alone: other filters, another length, entry or organisation ask by themselves', async () => {
    const { client, asked } = server()
    ask(client)
    const calls = companyMap(client, ORG)
    expect([at(await calls.list({ ...ALL, search: 'net' }, { limit: 50 })), at(await calls.list(ALL, { limit: 100 })), at(await calls.get({ kind: 'word', id: 'guest' })), at(await companyMap(client, 'org-2').get(KEY)), at(await companyMap(server().client, ORG).get(KEY))]).toEqual([3, 4, 5, 6, 1])
    expect([at(await calls.list(ALL, { limit: 50 })), at(await calls.get(KEY)), asked.length]).toEqual([1, 2, 6])
  })
  test('that is a while old is asked for anew', async () => {
    const { client } = server()
    ask(client, Date.now() - AHEAD_MS)
    expect(at(await companyMap(client, ORG).get(KEY))).toBe(3)
  })
  test('that did not come is asked for again by the page, whether it was known already or not', async () => {
    const known = server(2)
    ask(known.client)
    await settle()
    expect(at(await companyMap(known.client, ORG).get(KEY))).toBe(3)
    const late = server(2)
    ask(late.client)
    expect(at(await companyMap(late.client, ORG).get(KEY))).toBe(3)
    const gone = server(3)
    ask(gone.client)
    await expect(companyMap(gone.client, ORG).get(KEY)).rejects.toThrow('not now 3')
  })
  test('is worth nothing once something in the map changed', async () => {
    const { client, says, ids, asked } = server()
    app(client, '/o/acme/map/entries?entry=number/returns')
    await settle()
    says({ type: 'entry', kind: 'number', id: 'returns', change: 'written', revision: 4, by: null })
    await settle()
    const calls = companyMap(client, ORG)
    expect([at(await calls.get({ kind: 'number', id: 'returns' })), at(await calls.list(ALL, { limit: 50 }))]).toEqual([5, 6])
    await offerOf(client as never, ORG, 'returns', 4)
    expect(ids().slice(4)).toEqual(['companyMap.get', 'companyMap.list', 'companyMapNumbers.list'])
    ask(client)
    forgetAhead(client)
    const many = asked.length
    await calls.get(KEY)
    expect(asked).toHaveLength(many + 1)
  })
  test('of a thing too; and the stream ends when no answer is worth anything any more', async () => {
    const { client, says, ended } = server()
    app(client, '/o/acme/map/entries?entry=thing/customer')
    await settle()
    says({ type: 'map' })
    await settle()
    expect(takeAhead(ORG, 'customer')).toBeNull()
    jest.advanceTimersByTime(AHEAD_MS - 1)
    expect(ended.map(({ aborted }) => aborted)).toEqual([false])
    jest.advanceTimersByTime(1)
    expect(ended.map(({ aborted }) => aborted)).toEqual([true])
  })
})
