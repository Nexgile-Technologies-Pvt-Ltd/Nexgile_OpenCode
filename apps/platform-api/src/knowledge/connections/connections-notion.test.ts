/**
 * SRC-12 (#915): a connection to Notion without a database: the token of an internal connection, what it may do, what
 * Notion refuses, and the pages it finds, against the made-up Notion (`test/fakes/fake-notion.ts`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_LIMITS } from '@nexgile/platform-client'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { createFakeNotion, NOTION_HOST, type FakeNotion, type FakeNotionConnection, type FakeNotionPage } from '../../../test/fakes/fake-notion.ts'
import { serveSources, type FaultMatch, type SourceFault, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection } from './check.ts'
import { BusyProblem, ConnectionProblem, mayCall, type ConnectionConfig } from './kinds.ts'
import { answerOf, pageOfBlock, sharedPlaces, thingOf, uuidOf, type NotionGet } from './notion-pages.ts'
import { openSession } from './session.ts'

let notion: FakeNotion
let reader: FakeNotionConnection
let handbook: FakeNotionPage
let server: SourceServer
let net: FakeNetwork
let time = Date.parse('2026-12-23T12:00:00Z')

const config: ConnectionConfig = { credential: 'token', places: [] }
const session = (token = reader.token) => openSession('notion', config, { token }, { version: '1.2.3', now: () => time, rules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } })
async function refused(run: () => unknown): Promise<ConnectionProblem | null> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ConnectionProblem) return err
    throw err
  }
  return null
}
const problem = async (run: () => unknown) => (await refused(run))?.code ?? 'none'
const checked = async (token?: string) => {
  const found = await checkConnection(session(token))
  return { problem: found.problem, places: found.places.map((p) => p.name), missing: found.missingRights, excess: found.excessRights }
}
const get: NotionGet = async (path, init) => answerOf(await session().request(path, init)) ?? null
const shared = async () => {
  const { places, more } = await sharedPlaces(get)
  return { places: places.map((p) => `${p.kind} ${p.title}`), more }
}

beforeAll(async () => {
  server = await serveSources([{ answersFor: (h) => notion.answersFor(h), handle: (r) => notion.handle(r), failure: (s, r) => notion.failure(s, r) }], { now: () => time })
  net = createFakeNetwork()
  net.route(NOTION_HOST, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(() => server?.stop())
beforeEach(() => {
  time += 60_000
  notion = createFakeNotion({ now: () => time })
  reader = notion.connection('Reader')
  handbook = notion.page('Handbook')
  handbook.share(reader)
  server.clearFaults()
  server.forget()
  net.calls.length = 0
})

test('the one host it may call', () => {
  expect(mayCall('notion', config, 'api.notion.com')).toBe(true)
  for (const host of ['notion.com', 'app.notion.com', 'mcp.notion.com', 'api.notion.com.evil.test', 'www.googleapis.com']) expect(mayCall('notion', config, host)).toBe(false)
})

describe('a call', () => {
  test('says the version of the API that we were written for, who we are, and the token', async () => {
    expect((await session().request('/v1/users/me')).status).toBe(200)
    expect(server.seen.map((r) => [r.method, r.host, r.signIn, r.userAgent])).toEqual([['GET', NOTION_HOST, 'bearer', 'ISV|Nexgile|Specs/1.2.3']])
  })

  test('an answer cannot send the token to another host', async () => {
    const s = session()
    for (const address of ['https://evil.test/v1/pages', 'https://app.notion.com/v1/users/me']) expect(await problem(() => s.request(address))).toBe('address_invalid')
    expect(net.calls).toEqual([])
  })

  test('waits and failures, with the time that was asked for', async () => {
    const after = async (match: FaultMatch, fault: SourceFault) => {
      const undo = server.fail({ times: Number.POSITIVE_INFINITY, ...match }, fault)
      const found = await refused(() => checked())
      undo()
      return found instanceof BusyProblem ? [found.code, found.retryAfter] : found?.code
    }
    expect(await after({}, { kind: 'status', status: 429, retryAfter: 60 })).toEqual(['too_many_requests', '60'])
    // Notion's word for "everybody asks now"
    expect(await after({}, { kind: 'status', status: 529, retryAfter: 7 })).toEqual(['unreachable', '7'])
    expect(await after({}, { kind: 'status', status: 503 })).toEqual(['unreachable', null])
    expect(await after({}, { kind: 'status', status: 500 })).toBe('unreachable')
    expect(await after({}, { kind: 'cut' })).toBe('unreachable')
    expect(await after({}, { kind: 'status', status: 200, body: 'no JSON' })).toBe('unreachable')
    expect(await after({ path: '/search' }, { kind: 'status', status: 200, body: 'no JSON' })).toBe('unreachable')
  })
})

describe('the check', () => {
  test('of a connection that only reads', async () => {
    expect(await checked()).toEqual({ problem: null, places: ['Handbook'], missing: [], excess: [] })
    expect(notion.writes()).toEqual([])
  })

  test('what the token may do besides reading is said, and nothing is written to find out', async () => {
    for (const [capabilities, excess] of [[['read', 'insert'], ['Insert content']], [['read', 'update'], ['Update content']], [['read', 'insert', 'update'], ['Insert content', 'Update content']], [['read', 'users'], []]] as const) {
      const other = notion.connection('Other', capabilities)
      handbook.share(other)
      expect(await checked(other.token)).toEqual({ problem: null, places: ['Handbook'], missing: [], excess: [...excess] })
    }
    expect(notion.writes()).toEqual([])
  })

  test('each refusal has its word', async () => {
    expect(await problem(() => checked('ntn_made_up'))).toBe('credential_refused')
    expect(await problem(() => checked(notion.personalToken(notion.person('Mia Member')).token))).toBe('personal_token')
    expect(await checked(notion.connection('Writes only', ['insert', 'update']).token)).toEqual({ problem: 'rights_missing', places: [], missing: ['Read content'], excess: ['Insert content', 'Update content'] })
    expect(await checked(notion.connection('Nothing', []).token)).toEqual({ problem: 'rights_missing', places: [], missing: ['Read content'], excess: [] })
    expect(await checked(notion.connection('Nothing shared').token)).toEqual({ problem: 'places_closed', places: [], missing: [], excess: [] })
  })

  test('of many places, the first ones are named on the connection', async () => {
    for (let i = 0; i < KNOWLEDGE_CONNECTION_LIMITS.places + 5; i++) notion.page(`Page ${i}`).share(reader)
    const { places } = await checked()
    // as a person counts: `Page 9` before `Page 10`
    expect([places.length, places[0], places[10], places[11]]).toEqual([KNOWLEDGE_CONNECTION_LIMITS.places, 'Handbook', 'Page 9', 'Page 10'])
  })
})

describe('what was shared', () => {
  test('is what the connection sees nothing above of, whatever that is in', async () => {
    const closed = notion.page('Closed')
    const inClosed = notion.page('In closed', { in: closed, nested: true })
    inClosed.share(reader)
    const orders = notion.database('Orders', { Name: 'title' }, { in: closed })
    orders.share(reader)
    orders.row({ Name: 'A row' })
    notion.database('Its table', { Name: 'title' }, { in: notion.page('Below', { in: handbook, nested: true }) })
    const stranger = notion.database('Not ours', { Name: 'title' })
    stranger.row({ Name: 'One row of it' }).share(reader)
    expect(await shared()).toEqual({ places: ['page Handbook', 'page In closed', 'page One row of it', 'database Orders'], more: false })
  })

  test('one in the trash is not', async () => {
    const old = notion.page('Old')
    old.share(reader)
    notion.page('In old', { in: old })
    old.trash()
    expect(await shared()).toEqual({ places: ['page Handbook'], more: false })
  })

  test('with more pages than are looked at, it says that there may be others', async () => {
    for (let i = 0; i < 45; i++) {
      const top = notion.page(`Top ${i}`)
      top.share(reader)
      top.hide()
      notion.page(`Below ${i}`, { in: top })
    }
    const { places, more } = await shared()
    expect(more).toBe(true)
    // no page below another one is called a place, as long as nobody looked
    expect(places.filter((p) => p.includes('Below'))).toEqual([])
    expect(places).toHaveLength(41)
    expect(server.requests).toBeLessThan(50)
  })
})

test('ids, and answers that are none', async () => {
  expect(uuidOf(handbook.id.toUpperCase())).toBe(handbook.id)
  for (const id of ['', handbook.id.replaceAll('-', ''), `${handbook.id}/x`, '../users/me', 5, null]) expect(uuidOf(id)).toBeNull()
  for (const given of [{}, { object: 'user', id: handbook.id }, { object: 'page', id: 'x' }, { object: 'page', id: handbook.id, in_trash: true }, { object: 'data_source', id: handbook.id }]) expect(thingOf(given)).toBeNull()
  expect(thingOf({ object: 'page', id: handbook.id, url: 'javascript:alert(1)' })).toEqual({ kind: 'page', id: handbook.id, title: '', url: null, parent: null })
  // blocks that are in each other without an end
  let asked = 0
  expect(await pageOfBlock(async () => ({ parent: { type: 'block_id', block_id: (asked++, handbook.id) } }), handbook.id)).toBeNull()
  expect(asked).toBe(30)
})
