/**
 * SRC-12 (#915): a connection to Google Drive without a database: the key file of a service account, the sign-in with it,
 * what Google refuses, and the shared drives it finds, against the made-up Google (`test/fakes/fake-google-drive.ts`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { KNOWLEDGE_CONNECTION_LIMITS } from '@nexgile/platform-client'
import { createFakeGoogle, GOOGLE_HOSTS, type FakeGoogle, type FakeServiceAccount, type FakeSharedDrive } from '../../../test/fakes/fake-google-drive.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type FaultMatch, type SourceFault, type SourceServer } from '../../../test/fakes/source-server.ts'
import { checkConnection, closedDrivesOf } from './check.ts'
import { BusyProblem, ConnectionProblem, mayCall, serviceAccountOf, type ConnectionConfig } from './kinds.ts'
import { openSession } from './session.ts'

let google: FakeGoogle
let reader: FakeServiceAccount
let handbook: FakeSharedDrive
let server: SourceServer
let net: FakeNetwork
let time = Date.parse('2026-12-23T12:00:00Z')

const config: ConnectionConfig = { credential: 'key', places: [] }
const session = (keyFile = reader.keyFile) => openSession('google_drive', config, serviceAccountOf(keyFile), { version: '1.2.3', now: () => time, rules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } })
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
const checked = async (keyFile?: string) => {
  const found = await checkConnection(session(keyFile))
  return { problem: found.problem, places: found.places.map((p) => [p.name, p.access, p.writable]), missing: found.missingRights, excess: found.excessRights }
}

beforeAll(async () => {
  server = await serveSources([{ answersFor: (h) => google.answersFor(h), handle: (r) => google.handle(r), failure: (s, r) => google.failure(s, r) }], { now: () => time })
  net = createFakeNetwork()
  for (const host of Object.values(GOOGLE_HOSTS)) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(() => server?.stop())
beforeEach(() => {
  google = createFakeGoogle({ now: () => time })
  reader = google.account('reader')
  handbook = google.drive('Handbook')
  handbook.member(reader, 'reader')
  server.clearFaults()
  server.forget()
  net.calls.length = 0
})

describe('the key file', () => {
  test('is read for its account and its key, whatever else is in it', () => {
    const read = serviceAccountOf(reader.keyFile)
    expect([read.account, read.keyId]).toEqual([reader.email, reader.keyId])
    expect(read.privateKey).toContain('PRIVATE KEY')
    // Google's console writes it like this; a person may copy it with room around it
    expect(serviceAccountOf(`\n  ${reader.keyFile}\n`).account).toBe(reader.email)
  })

  test('anything else is refused before Google is called', async () => {
    const file = JSON.parse(reader.keyFile) as Record<string, unknown>
    const curve = generateKeyPairSync('ec', { namedCurve: 'prime256v1', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).privateKey
    const others: Array<[string, string]> = [
      ['no JSON', 'AIzaSy-made-up'],
      ['a list', '[]'],
      ['the file of an OAuth client', JSON.stringify({ installed: { client_id: 'x.apps.googleusercontent.com', client_secret: 'made-up' } })],
      ['of another type', JSON.stringify({ ...file, type: 'authorized_user' })],
      ['without its key', JSON.stringify({ ...file, private_key: undefined })],
      ['with half a key', JSON.stringify({ ...file, private_key: String(file.private_key).slice(0, 200) })],
      ['with a key of another kind', JSON.stringify({ ...file, private_key: curve })],
      ['of an account that is none of Google’s', JSON.stringify({ ...file, client_email: 'reader@fabrikam.test' })],
      ['whose account only looks like one', JSON.stringify({ ...file, client_email: 'reader@gserviceaccount.com.evil.test' })],
    ]
    for (const [what, text] of others) expect([what, await problem(() => serviceAccountOf(text))]).toEqual([what, 'key_invalid'])
    expect(server.requests).toBe(0)
  })

  test('its words for where to sign in are not followed: the statement goes to Google', async () => {
    const file = JSON.stringify({ ...(JSON.parse(reader.keyFile) as object), token_uri: 'https://evil.test/token', auth_uri: 'https://evil.test' })
    expect((await checked(file)).problem).toBeNull()
    expect(net.calls.filter((address) => address.includes('evil'))).toEqual([])
  })
})

test('the hosts it may call, and no other', () => {
  for (const host of ['oauth2.googleapis.com', 'www.googleapis.com']) expect(mayCall('google_drive', config, host)).toBe(true)
  for (const host of ['googleapis.com', 'storage.googleapis.com', 'drive.google.com', 'www.googleapis.com.evil.test', 'graph.microsoft.com']) expect(mayCall('google_drive', config, host)).toBe(false)
})

describe('the sign-in', () => {
  test('once for all calls, with a statement that Google can check, and no longer than an hour', async () => {
    const s = session()
    for (let i = 0; i < 3; i++) expect((await s.request('/drives')).status).toBe(200)
    expect(server.seen.map((r) => [r.method, r.host, r.signIn])).toEqual([['POST', GOOGLE_HOSTS.signIn, 'none'], ...Array.from({ length: 3 }, () => ['GET', GOOGLE_HOSTS.api, 'bearer'])])
    expect(new Set(server.seen.map((r) => r.userAgent))).toEqual(new Set(['ISV|Nexgile|Specs/1.2.3']))
    // the right that the guide names, and no more
    expect(google.asked()).toEqual(['https://www.googleapis.com/auth/drive.readonly'])
    time += 3_600_000
    expect((await s.request('/drives')).status).toBe(200)
    expect(server.seen.filter((r) => r.host === GOOGLE_HOSTS.signIn)).toHaveLength(2)
  })

  test('a token that ends early is asked for again once', async () => {
    const s = session()
    await s.request('/drives')
    const undo = server.fail({ host: GOOGLE_HOSTS.api, times: 1 }, { kind: 'status', status: 401 })
    expect((await s.request('/drives')).status).toBe(200)
    undo()
    server.fail({ host: GOOGLE_HOSTS.api, times: 2 }, { kind: 'status', status: 401 })
    expect(await problem(() => s.request('/drives'))).toBe('credential_refused')
  })

  test('each refusal has its word', async () => {
    const stranger = createFakeGoogle({ now: () => time }).account('stranger')
    expect(await problem(() => checked(stranger.keyFile))).toBe('credential_refused')
    google.policy('sign-in')
    expect(await problem(() => checked())).toBe('policy_blocked')
    google.policy('drive')
    expect(await problem(() => checked())).toBe('policy_blocked')
    google.policy(null)
    google.api(false)
    expect(await problem(() => checked())).toBe('api_disabled')
    google.api(true)
    expect(await problem(() => checked())).toBe('none')
    google.revoke(reader)
    expect(await problem(() => checked())).toBe('credential_refused')
  })

  test('waits and failures, at the sign-in and at a call, with the time that was asked for', async () => {
    const after = async (match: FaultMatch, fault: SourceFault) => {
      const undo = server.fail({ times: Number.POSITIVE_INFINITY, ...match }, fault)
      const found = await refused(() => checked())
      undo()
      return found instanceof BusyProblem ? [found.code, found.retryAfter] : found?.code
    }
    expect(await after({ host: GOOGLE_HOSTS.api }, { kind: 'status', status: 429, retryAfter: 60 })).toEqual(['too_many_requests', '60'])
    // Drive says it with a 403 too, and with no time
    expect(await after({ host: GOOGLE_HOSTS.api }, { kind: 'status', status: 403 })).toEqual(['too_many_requests', null])
    expect(await after({ host: GOOGLE_HOSTS.api }, { kind: 'status', status: 500 })).toBe('unreachable')
    expect(await after({ host: GOOGLE_HOSTS.signIn }, { kind: 'status', status: 503, retryAfter: 7 })).toEqual(['unreachable', '7'])
    expect(await after({ host: GOOGLE_HOSTS.signIn }, { kind: 'cut' })).toBe('unreachable')
    expect(await after({ host: GOOGLE_HOSTS.api }, { kind: 'status', status: 200, body: 'no JSON' })).toBe('unreachable')
  })

  test('an answer cannot send the token to another host', async () => {
    const s = session()
    expect(await problem(() => s.request('https://evil.test/drive/v3/files'))).toBe('address_invalid')
    // it signed in at Google, and nothing left for the other host
    expect(net.calls).toEqual(['https://oauth2.googleapis.com/token'])
  })
})

describe('the shared drives', () => {
  test('are found, not typed: those the account is a member of, with what it could do in each', async () => {
    const team = google.drive('Team')
    google.drive('Not for us')
    const closed = google.drive('No downloads')
    team.member(reader, 'commenter')
    closed.member(reader, 'reader')
    closed.viewersDownload(false)
    expect(await checked()).toEqual({ problem: null, places: [['Handbook', 'read', false], ['Team', 'read', true], ['No downloads', 'none', false]], missing: [], excess: [] })
    for (const role of ['writer', 'fileOrganizer', 'organizer'] as const) {
      team.member(reader, role)
      expect((await checked()).places[1]).toEqual(['Team', 'read', true])
    }
  })

  test('none at all, and none that can be read, is said', async () => {
    handbook.viewersDownload(false)
    expect((await checked()).problem).toBe('places_closed')
    handbook.member(reader, null)
    expect(await checked()).toMatchObject({ problem: 'places_closed', places: [] })
  })

  test('of many, the first ones are named on the connection', async () => {
    for (let i = 0; i < KNOWLEDGE_CONNECTION_LIMITS.places + 5; i++) google.drive(`Drive ${i}`).member(reader, 'reader')
    expect((await checked()).places).toHaveLength(KNOWLEDGE_CONNECTION_LIMITS.places)
  })

  test('which of the ones in use another key does not open', async () => {
    const [team, gone] = [google.drive('Team'), google.drive('Gone')]
    team.member(reader, 'reader')
    team.viewersDownload(false)
    expect((await closedDrivesOf(session(), [{ id: handbook.id }, { id: team.id }, { id: gone.id }, { id: 'made/up' }])).map((d) => d.id)).toEqual([team.id, gone.id, 'made/up'])
  })
})
