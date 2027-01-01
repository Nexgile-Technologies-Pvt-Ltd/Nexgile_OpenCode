/** The access of people to Servicely with their own accounts (GTW-7), on a real PostgreSQL: agreed, renewed, ended, taken back. */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_SERVICELY, startFakeBusiness, type FakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import { yardlyKeys } from '../../../../../../infra/dev/fake-business/yardly-sign-ins.ts'
import { selfSignedClient } from '../../../../../../infra/dev/certificates.ts'
import type { Clock, JsonObject, RunScope } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { isKeyAway } from '../../../keys/index.ts'
import { peopleWorld, type PeopleWorld } from '../../../people/__tests__/world.ts'
import type { RuntimeKeys } from '../../../record/index.ts'
import { type OldSecret, SecretUnreadable } from '../../../secrets/index.ts'
import { deleteConnection, getSecret, holdArea, openStore, putConnection, putSecret, type Store, StoreError } from '../../../store/index.ts'
import { whyNoSettings } from '../../failure.ts'
import { callOf, object, text } from '../../http/__tests__/world.ts'
import { connectorsOf } from '../../index.ts'
import { PersonAccess, type PersonAccessDeps } from '../index.ts'

const { oauth } = DEV_SERVICELY
const KEY = { current: 'k1', keys: new Map([['k1', new Uint8Array(32).fill(1)]]) } satisfies RuntimeKeys
const REDIRECT = 'http://127.0.0.1:4150/connect/callback'
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const VERIFIER = 'the-verifier-of-a-test-that-has-enough-signs'

let w: PeopleWorld
let desk: FakeBusiness
/** What was asked at the token service, by the kind of the grant. */
let asked: string[]
/** What the service answers in place of its own answer. */
let instead: (() => Response | Promise<Response>) | null
let access: PersonAccess
let secret: string | null
/** The one before, which goes on beside it. */
let before: (OldSecret & { uses: number }) | null
const goesOn = (value: string): NonNullable<typeof before> => ({ value, uses: 0, used() { this.uses++ } })

const send: Fetch = async (address, init) => {
  if (!String(address).endsWith(oauth.tokenPath)) return fetch(address, init)
  asked.push(new URLSearchParams(String(init?.body)).get('grant_type')!)
  return instead ? instead() : fetch(address, init)
}
const open = (more: Partial<PersonAccessDeps> = {}) =>
  new PersonAccess({
    store: w.t.store, questions: w.questions, keys: KEY, secretOf: () => (secret === null ? Promise.reject(new Error('the place of the secret')) : Promise.resolve({ value: secret, old: before })), fetch: send, clock, redirectUri: REDIRECT,
    linkTo: (area, connection) => `http://127.0.0.1:4150/connect?area=${area}&connection=${connection}`, ...more,
  })
const signIn = (more: JsonObject = {}): JsonObject => ({ authorize_url: `${desk.urls.servicely}${oauth.authorizePath}`, token_url: `${desk.urls.servicely}${oauth.tokenPath}`, client_id: oauth.clientId, scope: 'useraccount', client_in: 'body', ...more })
const put = (name: string, settings: JsonObject, area = 'finance') =>
  w.t.store.inArea(area, async (tx) => {
    await putSecret(tx, { name: 'client', source: 'environment', reference: 'CLIENT', by: 'olivia', at: w.clock.now() })
    await putConnection(tx, { name, kind: 'http', settings, secret: 'client', by: 'olivia', at: w.clock.now() })
  })
const putDesk = (more: JsonObject = {}) => put('desk', { url: desk.urls.servicely, sign_in: { person: signIn(more) } })

/** What the browser of a person does: it opens the page of the service, agrees, and comes back with a code. */
async function agree(person: string, account: string, via = access): Promise<string> {
  const url = await via.begin('finance', 'desk', { state: 's-1', challenge: createHash('sha256').update(VERIFIER).digest('base64url') })
  const back = await fetch(`${url}&user=${account}`, { redirect: 'manual' })
  const { code } = Object.fromEntries(new URL(back.headers.get('location')!).searchParams)
  return (await via.complete('finance', 'desk', person, { code: code!, verifier: VERIFIER })).kind
}
const reading = (via = access) => connectorsOf({ store: w.t.store, secretOf: async () => ({ value: secret!, old: before }), people: via, fetch: send })
/** How many of the twelve incidents this person sees there, or why there is no answer. */
async function incidentsOf(person: string | null, via = access, connection = 'desk'): Promise<number | string> {
  const connector = (await reading(via).of('finance', connection))!
  const outputSchema = object({ result: { type: 'array', items: object({ number: text() }) } })
  const outcome = await connector.read(callOf({ method: 'GET', path: '/api/now/table/incident', query: { sysparm_fields: 'number' } }, {}, { connection, forPerson: person, outputSchema }))
  return outcome.kind === 'done' ? (outcome.output as { result: unknown[] }).result.length : `${outcome.kind} ${outcome.code}`
}
const rowOf = async (person: string) => (await w.sql`select state, ciphertext, key_id from person_access where person_id = ${person} and connection = 'desk'`)[0] as { state: string; ciphertext: Uint8Array | null; key_id: string | null } | undefined
const areaEvents = async () => ((await w.sql`select type, actor_id, details from area_events where type like 'access.%' order by number`) as Array<{ type: string; actor_id: string | null; details: JsonObject }>).map((row) => [row.type, row.actor_id, row.details])
const stateOf = async (person: string) => (await access.list('finance', person)).find(({ connection }) => connection === 'desk')?.state
/** What the run of this question was told. */
const toldOf = (questionId: string) => w.engine.told.filter(({ name }) => name === `question:${questionId}`).map(({ value }) => value)
const scopeOf = async (): Promise<RunScope> => ({ areaId: 'finance', runId: await w.newRun(), caseId: 'case-1', releaseDigest: 'a'.repeat(64) })

/** What happens while somebody waits, once. */
let meanwhile: (() => Promise<unknown>) | null
/** Whoever waits moves the clock. */
const clock: Clock = {
  now: () => w.clock.now(),
  async waitUntil(time, signal) {
    signal?.throwIfAborted()
    const work = meanwhile
    meanwhile = null
    await work?.()
    w.clock.at = Math.max(w.clock.at, time.getTime())
  },
}

beforeAll(async () => {
  w = await peopleWorld()
  desk = await startFakeBusiness({ port: 0, now: () => w.clock.now() })
})
afterAll(async () => {
  await desk?.stop()
  await w?.drop()
})
beforeEach(async () => {
  asked = []
  instead = null
  meanwhile = null
  secret = oauth.clientSecret
  before = null
  desk.reset()
  await w.sql`delete from person_access`
  await w.sql`delete from area_events`
  await putDesk()
  access = open()
})

test('each person sees in the system what their own account may see, and never what another one may', async () => {
  expect(await agree('sam', 'rita.requester')).toBe('connected')
  expect(await agree('ben', 'olivia.owner')).toBe('connected')
  expect(await incidentsOf('sam')).toBe(6)
  expect(await incidentsOf('ben')).toBe(12)
  // nobody else gets in with these, and a call for nobody does not leave
  expect(await incidentsOf('ada')).toBe('not_sent no_person_access')
  expect(await incidentsOf(null)).toBe('not_sent bad_connection')
  expect(await stateOf('ada')).toBe('none')
  expect(await stateOf('sam')).toBe('ready')
  expect(await areaEvents()).toEqual([['access.connected', 'sam', { connection: 'desk' }], ['access.connected', 'ben', { connection: 'desk' }]])
})

/** Starts `what` while somebody takes the connection away, and lets that end only when `what` waits for it. As a change of the settings does it: the area first, and then what it changes. */
async function whileGoing<T>(what: () => Promise<T>): Promise<T> {
  const [reached, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const going = w.t.store.inArea('finance', async (tx) => {
    await holdArea(tx)
    reached.resolve()
    await goOn.promise
    return deleteConnection(tx, 'desk')
  })
  await reached.promise
  const answer = what()
  while ((await w.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
  goOn.resolve()
  expect(await going).toBe(true)
  return answer
}

test('the connection is taken away at the moment in which somebody connects their account, or takes it back: nobody waits for the other one, and the answer says that it is gone', async () => {
  expect(await whileGoing(() => agree('ada', 'rita.requester'))).toBe('gone')
  expect([await rowOf('ada'), await areaEvents()]).toEqual([undefined as never, []])

  await putDesk()
  expect(await agree('ada', 'rita.requester')).toBe('connected')
  expect(await whileGoing(() => access.takeBack('finance', 'desk', 'ada'))).toBe(false)
  expect([await rowOf('ada'), (await areaEvents()).map(([type]) => type)]).toEqual([undefined as never, ['access.connected']])
}, 20_000)

test('what comes back from another service than the one that was asked is not used, and the code of the right one still counts', async () => {
  const issuer = desk.urls.servicely
  await putDesk({ issuer, tells_issuer: true })
  const url = await access.begin('finance', 'desk', { state: 's-1', challenge: createHash('sha256').update(VERIFIER).digest('base64url') })
  const back = await fetch(`${url}&user=rita.requester`, { redirect: 'manual' })
  const came = { code: new URL(back.headers.get('location')!).searchParams.get('code')!, verifier: VERIFIER }
  for (const said of [undefined, null, 'https://login.example.com', `${issuer}/`]) {
    expect(await access.problemOfAnswer('finance', 'desk', said ?? null)).toMatch(/^The answer (?:comes from another service|does not say from which)/)
    expect(await access.complete('finance', 'desk', 'sam', { ...came, issuer: said })).toMatchObject({ kind: 'wrong' })
  }
  expect([asked, await stateOf('sam')]).toEqual([[], 'none'])
  expect(await access.problemOfAnswer('finance', 'desk', issuer)).toBeNull()
  expect(await access.complete('finance', 'desk', 'sam', { ...came, issuer })).toEqual({ kind: 'connected' })
  // another service by name is another one to agree to
  await putDesk({ issuer: 'https://login.example.com', tells_issuer: true })
  expect(await stateOf('sam')).toBe('over')
})

test('where the line needs a certificate too, the connection shows it at the service and at the system, and the person stays the person', async () => {
  const { ca, server, client } = yardlyKeys()
  const stranger = selfSignedClient()
  const met: string[] = []
  // stands in front of the desk and lets nobody through without a certificate of its authority
  const front = Bun.serve({
    port: 0, hostname: '127.0.0.1', tls: { cert: server.certificate, key: server.key, ca, requestCert: true, rejectUnauthorized: true },
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      met.push(`${request.method} ${pathname}`)
      const headers = new Headers(request.headers)
      headers.delete('host')
      const answer = await fetch(`${new URL(desk.urls.servicely).origin}${pathname}${search}`, { method: request.method, headers, body: request.method === 'GET' ? null : await request.arrayBuffer() })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? '' } })
    },
  })
  try {
    const url = `https://127.0.0.1:${front.port}${new URL(desk.urls.servicely).pathname.replace(/\/$/, '')}`
    const settings = { url, ca, client_certificate: true, sign_in: { person: signIn({ token_url: `${url}${oauth.tokenPath}` }) } }
    await put('desk', settings)
    secret = JSON.stringify({ secret: oauth.clientSecret, certificate: client.certificate, certificate_key: client.key })
    expect(await agree('sam', 'rita.requester')).toBe('connected')
    expect(await incidentsOf('sam')).toBe(6)
    // renewed over the same line
    w.clock.at += 40 * MINUTE
    expect(await incidentsOf('sam')).toBe(6)
    expect(asked).toEqual(['authorization_code', 'refresh_token'])
    expect(met.filter((one) => one.startsWith('POST'))).toHaveLength(2)
    expect(met.filter((one) => one.startsWith('GET'))).toHaveLength(2)
    // a certificate that the front does not take breaks the line, to the service and to the desk: the one before goes on
    const other = JSON.stringify({ secret: oauth.clientSecret, certificate: stranger.certificate, certificate_key: stranger.key })
    ;[secret, before] = [other, goesOn(secret)]
    met.length = 0
    w.clock.at += 40 * MINUTE
    expect([await incidentsOf('sam'), await agree('ada', 'olivia.owner'), await incidentsOf('ada')]).toEqual([6, 'connected', 12])
    expect(met.filter((one) => one.startsWith('POST'))).toHaveLength(2)
    expect(before.uses).toBeGreaterThan(0)
    // nobody gets in without it
    ;[secret, before] = [oauth.clientSecret, null]
    met.length = 0
    expect(await agree('ben', 'olivia.owner').catch(String)).not.toBe('connected')
    expect(await incidentsOf('sam')).toBe('not_sent bad_secret')
    expect(met).toEqual([])
  } finally {
    await front.stop(true)
  }
})

test('a new secret of the client that the service does not know yet: the one before goes on, nobody has to sign in again, and no code or renewal is used up', async () => {
  await agree('sam', 'rita.requester')
  asked = []
  ;[secret, before] = ['a secret of tomorrow', goesOn(oauth.clientSecret)]
  w.clock.at += 40 * MINUTE
  expect([await incidentsOf('sam'), await stateOf('sam')]).toEqual([6, 'ready'])
  expect(await agree('ben', 'olivia.owner')).toBe('connected')
  expect([await incidentsOf('ben'), asked, before.uses]).toEqual([12, ['refresh_token', 'refresh_token', 'authorization_code'], 1])
  // the service takes none of the two: it is no matter of the person, who stays connected
  before = goesOn('a secret of last year')
  w.clock.at += 40 * MINUTE
  expect([await incidentsOf('sam'), await stateOf('sam')]).toEqual(['not_sent sign_in_needed', 'ready'])
  ;[secret, before] = [oauth.clientSecret, null]
  expect(await incidentsOf('sam')).toBe(6)
})

test('a connection that signs in as itself sees what its own account may see, whoever the work is for, and the two never mix', async () => {
  const { 'rita.requester': few, 'olivia.owner': all } = DEV_SERVICELY.users
  await put('agents', { url: desk.urls.servicely, sign_in: { basic: { user: 'rita.requester' } } })
  await agree('ben', 'olivia.owner')
  secret = few.password
  expect(await incidentsOf(null, access, 'agents')).toBe(6)
  // ben may see all twelve, and nobody mixes the two: this account is not used for a person, and theirs not without them
  expect(await incidentsOf('ben', access, 'agents')).toBe('not_sent bad_connection')
  expect(await incidentsOf(null)).toBe('not_sent bad_connection')
  await put('agents', { url: desk.urls.servicely, sign_in: { basic: { user: 'olivia.owner' } } })
  secret = all.password
  expect(await incidentsOf(null, access, 'agents')).toBe(12)
  secret = oauth.clientSecret
  expect(await incidentsOf('ben')).toBe(12)
})

test('the tokens lie encrypted and bound to one person, and nobody can put them to another one', async () => {
  await agree('sam', 'rita.requester')
  const token = await access.tokenOf('finance', 'desk', 'sam')
  expect(token).toStartWith('made-up-servicely-access-')
  const row = (await rowOf('sam'))!
  expect(Buffer.from(row.ciphertext!).toString('latin1')).not.toContain('made-up-servicely')
  await w.sql`insert into person_access select area_id, connection, 'ada', state, ciphertext, key_id, connected_at, changed_at from person_access where person_id = 'sam'`
  expect(await incidentsOf('ada')).toBe('not_sent no_person_access')
  // the area of others does not see it either
  await put('desk', { url: desk.urls.servicely, sign_in: { person: signIn() } }, 'sales')
  await expect(access.tokenOf('sales', 'desk', 'sam')).rejects.toMatchObject({ code: 'no_person_access' })
})

test('the token is renewed before it ends, and after the system has refused it: once for all who wait', async () => {
  await agree('sam', 'rita.requester')
  const first = await access.tokenOf('finance', 'desk', 'sam')
  w.clock.forward((oauth.expiresIn - 62) * 1000)
  expect(await access.tokenOf('finance', 'desk', 'sam')).toBe(first)
  w.clock.forward(2_000)
  const all = await Promise.all(Array.from({ length: 10 }, () => access.tokenOf('finance', 'desk', 'sam')))
  expect(new Set(all).size).toBe(1)
  expect(all[0]).not.toBe(first)
  expect(asked).toEqual(['authorization_code', 'refresh_token'])

  // ended after four days, while the run waited for an approval
  w.clock.forward(4 * DAY)
  expect(await incidentsOf('sam')).toBe(6)
  expect(asked.length).toBe(3)
  // the system ends the token before its time: one more renewal, and the call goes out again
  desk.expireTokens()
  expect(await incidentsOf('sam')).toBe(6)
  expect(asked.length).toBe(4)
  expect(await stateOf('sam')).toBe('ready')
})

test('two programs never use one refresh token at the same moment, so a service that gives a new one each time does not end the access', async () => {
  // a service whose refresh tokens hold once, as OAuth 2.1 wants it: whoever comes with an old one loses everything
  let valid = 'r-0'
  let count = 0
  const bodies: string[] = []
  const strict: Fetch = async (_, init) => {
    const form = new URLSearchParams(String(init?.body))
    bodies.push(form.get('refresh_token') ?? 'code')
    await Bun.sleep(30)
    if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') !== valid) return Response.json({ error: 'invalid_grant' }, { status: 400 })
    valid = `r-${++count}`
    return Response.json({ access_token: `a-${count}`, refresh_token: valid, token_type: 'Bearer', expires_in: 600 })
  }
  const programs = Array.from({ length: 4 }, () => open({ fetch: strict }))
  expect((await programs[0]!.complete('finance', 'desk', 'sam', { code: 'c', verifier: VERIFIER })).kind).toBe('connected')
  for (let round = 1; round <= 3; round++) {
    w.clock.forward(11 * MINUTE)
    const tokens = await Promise.all(programs.map((one) => one.tokenOf('finance', 'desk', 'sam')))
    expect(new Set(tokens)).toEqual(new Set([`a-${round + 1}`]))
  }
  expect(bodies).toEqual(['code', 'r-1', 'r-2', 'r-3'])
})

test('a service that does not answer ends nothing: the old token is used to its end, and then the call can come again', async () => {
  await agree('sam', 'rita.requester')
  const first = await access.tokenOf('finance', 'desk', 'sam')
  instead = () => new Response('busy', { status: 503 })
  w.clock.forward((oauth.expiresIn - 30) * 1000)
  expect(await access.tokenOf('finance', 'desk', 'sam')).toBe(first)
  w.clock.forward(MINUTE)
  await expect(access.look('finance', 'desk', 'sam')).rejects.toMatchObject({ code: 'sign_in_not_possible', mayPass: true })
  expect(await stateOf('sam')).toBe('ready')
  // the client was changed at the service: that is a fault of the settings, and the person need not agree again
  instead = () => Response.json({ error: 'invalid_client' }, { status: 401 })
  await expect(access.look('finance', 'desk', 'sam')).rejects.toMatchObject({ code: 'sign_in_needed' })
  secret = null
  await expect(access.tokenOf('finance', 'desk', 'sam')).rejects.toMatchObject({ code: 'no_settings', message: 'The secret of the connection "desk" cannot be read at the moment.' })
  expect(await stateOf('sam')).toBe('ready')
  secret = oauth.clientSecret
  instead = null
  expect(await incidentsOf('sam')).toBe(6)
})

test('every word that a real service has for "sign in again" ends the access, and the person is asked again (#1520)', async () => {
  const scope = await scopeOf()
  const words: Array<[name: string, status: number, body: JsonObject]> = [
    ['the standard', 400, { error: 'invalid_grant' }],
    ['Atlassian', 403, { error: 'invalid_grant', error_description: 'Unknown or invalid refresh token.' }],
    ['Microsoft, another factor', 400, { error: 'interaction_required', error_description: 'AADSTS50076: you must use multi-factor authentication', error_codes: [50076], suberror: 'basic_action' }],
    ['Microsoft, consent', 400, { error: 'consent_required' }],
    ['Microsoft, a new sign-in', 400, { error: 'login_required' }],
    ['GitHub', 200, { error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' }],
    ['ServiceNow', 401, { error: 'server_error', error_description: 'access_denied' }],
    ['ServiceNow, in other releases', 401, { error: 'access_denied' }],
    ['Keycloak, when the client asks for more than the person agreed to', 400, { error: 'invalid_scope', error_description: 'Client no longer has requested consent from user' }],
  ]
  for (const [index, [name, status, body]] of words.entries()) {
    instead = null
    await agree('sam', 'rita.requester')
    w.clock.forward(DAY)
    instead = () => Response.json(body, { status })
    expect([name, await access.look('finance', 'desk', 'sam'), await stateOf('sam')]).toEqual([name, 'missing', 'over'])
    const question = await access.ask({ scope, requestKey: `words-${index}`, connection: 'desk', personId: 'sam' })
    expect([name, question.kind]).toEqual([name, 'needs_access'])
    // they agree again, and the run that waits goes on
    instead = null
    expect(await agree('sam', 'rita.requester')).toBe('connected')
    expect([name, toldOf((question as { questionId: string }).questionId)]).toEqual([name, [expect.objectContaining({ state: 'answered' })]])
    expect(await incidentsOf('sam')).toBe(6)
  }
})

test('what is no word for that ends nobody\'s access: a service that is busy, and settings that do not fit (#1520)', async () => {
  await agree('sam', 'rita.requester')
  w.clock.forward(DAY)
  const answers: Array<[body: JsonObject | null, status: number, outcome: object]> = [
    [{ error: 'temporarily_unavailable' }, 400, { code: 'sign_in_not_possible', mayPass: true, message: expect.stringContaining('cannot answer now') }],
    [{ error: 'temporarily_unavailable' }, 200, { code: 'sign_in_not_possible', mayPass: true }],
    [{ error: 'server_error' }, 500, { code: 'sign_in_not_possible', mayPass: true }],
    [{ error: 'invalid_client' }, 401, { code: 'sign_in_needed', mayPass: false, message: expect.stringContaining('may be wrong') }],
    [{ error: 'unauthorized_client' }, 400, { code: 'sign_in_needed', mayPass: false }],
    [{ error: 'incorrect_client_credentials' }, 200, { code: 'sign_in_needed', mayPass: false }],
    [{ error: 'server_error' }, 400, { code: 'sign_in_needed', mayPass: false }],
    [{ error: 'Interaction Required <b>' }, 400, { code: 'sign_in_needed', mayPass: false, message: expect.not.stringContaining('<b>') }],
    [{ error: { code: 'invalid_grant' } }, 400, { code: 'sign_in_needed', mayPass: false }],
    [null, 403, { code: 'sign_in_needed', mayPass: false }],
  ]
  for (const [body, status, outcome] of answers) {
    instead = () => (body === null ? new Response('<html>', { status }) : Response.json(body, { status }))
    const failure = await access.look('finance', 'desk', 'sam').then((state) => ({ state }), (error: unknown) => error)
    expect([body, failure]).toMatchObject([body, outcome])
    expect(await stateOf('sam')).toBe('ready')
  }
  instead = null
  expect(await incidentsOf('sam')).toBe(6)
})

test('a code that does not count any more, and a service that says no to everybody, for a person who has just agreed (#1520)', async () => {
  const kinds: Record<string, string> = {}
  for (const [status, error] of [[400, 'invalid_grant'], [200, 'bad_verification_code'], [400, 'interaction_required'], [400, 'temporarily_unavailable'], [401, 'invalid_client'], [401, 'server_error'], [401, 'access_denied'], [400, 'invalid_scope']] as const) {
    instead = () => Response.json({ error }, { status })
    kinds[`${status} ${error}`] = await agree('sam', 'rita.requester')
  }
  // with a code nobody has shown yet that the secret of the client is right, so the last three are a fault of the settings
  expect(kinds).toEqual({ '400 invalid_grant': 'ended', '200 bad_verification_code': 'ended', '400 interaction_required': 'ended', '400 temporarily_unavailable': 'down', '401 invalid_client': 'wrong', '401 server_error': 'wrong', '401 access_denied': 'wrong', '400 invalid_scope': 'wrong' })
  expect(await stateOf('sam')).toBe('none')
})

test('a slow service takes only two connections to the database, and whoever has a valid token does not wait for it', async () => {
  const people = ['sam', 'ben', 'ada', 'cora', 'otto']
  for (const person of people) await agree(person, 'olivia.owner')
  w.clock.forward(DAY)
  await agree('dora', 'olivia.owner')
  const { promise, resolve } = Promise.withResolvers<void>()
  let open = 0
  let most = 0
  instead = async () => {
    most = Math.max(most, ++open)
    await promise
    open--
    return Response.json({ access_token: 'a', expires_in: 600 })
  }
  const waiting = people.map((person) => access.tokenOf('finance', 'desk', person))
  while (most < 2) await Bun.sleep(5)
  expect(await access.tokenOf('finance', 'desk', 'dora')).toStartWith('made-up-servicely-access-')
  resolve()
  expect(await Promise.all(waiting)).toEqual(people.map(() => 'a'))
  expect(most).toBe(2)
})

test('two people whose access is renewed at the same moment do not wait for each other, also when the program has two connections to the database', async () => {
  for (const person of ['sam', 'ben']) await agree(person, 'olivia.owner')
  w.clock.forward(DAY)
  const store = await openStore({ url: w.t.ownerUrl, objects: w.t.store.objects, allowOwner: true, connections: 2, acquireTimeoutMs: 1_000 })
  try {
    // the secret lies in the same database, as in the program
    const secretOf = async (areaId: string, name: string) => ((await store.inArea(areaId, (tx) => getSecret(tx, name))) ? { value: oauth.clientSecret, old: null } : Promise.reject(new Error('none')))
    // both hold their row before one of them goes on
    const both = Promise.withResolvers<void>()
    let renewing = 0
    instead = async () => {
      if (++renewing === 2) both.resolve()
      await both.promise
      return Response.json({ access_token: `new-${renewing}`, expires_in: 600 })
    }
    const small = open({ store, secretOf })
    expect(await Promise.all(['sam', 'ben'].map((person) => small.tokenOf('finance', 'desk', person)))).toEqual(['new-2', 'new-2'])
  } finally {
    await store.close()
  }
})

test('the connection gets another secret while the access is renewed: nothing goes out with the old one, and the next call works', async () => {
  await agree('sam', 'olivia.owner')
  w.clock.forward(DAY)
  const read: string[] = []
  const changes = open({
    secretOf: async (_, name) => {
      read.push(name)
      if (read.length === 1) await w.t.store.inArea('finance', async (tx) => {
        await putSecret(tx, { name: 'client-2', source: 'environment', reference: 'CLIENT_2', by: 'olivia', at: w.clock.now() })
        await putConnection(tx, { name: 'desk', kind: 'http', settings: { url: desk.urls.servicely, sign_in: { person: signIn() } }, secret: 'client-2', by: 'olivia', at: w.clock.now() })
      })
      return { value: oauth.clientSecret, old: null }
    },
  })
  await expect(changes.tokenOf('finance', 'desk', 'sam')).rejects.toMatchObject({ code: 'settings_away', mayPass: true })
  expect(asked).toEqual(['authorization_code'])
  expect(await changes.tokenOf('finance', 'desk', 'sam')).toStartWith('made-up-servicely-access-')
  expect([read, asked]).toEqual([['client', 'client-2'], ['authorization_code', 'refresh_token']])
})

describe('the database breaks when the service has just given new tokens', () => {
  /** A service that gives each refresh token once: whoever asks with an old one hears that the access is over. */
  let tokens: number
  let answered: () => void | Promise<void>
  beforeEach(() => {
    tokens = 0
    answered = () => {}
  })
  const service = (more: Partial<PersonAccessDeps> = {}) =>
    open({
      fetch: async (_address, init) => {
        const form = new URLSearchParams(String(init?.body))
        asked.push(form.get('grant_type')!)
        if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') !== `refresh-${tokens}`) return Response.json({ error: 'invalid_grant' }, { status: 400 })
        tokens++
        await answered()
        return Response.json({ access_token: `access-${tokens}`, refresh_token: `refresh-${tokens}`, token_type: 'Bearer', expires_in: 3600 })
      },
      ...more,
    })
  /** The store of a program whose database is away for so long, from the answer of the service on. `isWritten`: only the word that it was written is lost. */
  const breaking = (awayMs: number, { isWritten = false } = {}): Store => {
    let until = 0
    answered = () => {
      if (until === 0) until = w.clock.at + awayMs
    }
    const gone = () => new StoreError('unreachable', 'The database does not answer (test).')
    return new Proxy(w.t.store, {
      get(store, name) {
        if (name !== 'inArea') return Reflect.get(store, name, store) as unknown
        return async (...args: Parameters<Store['inArea']>) => {
          if (w.clock.at < until) throw gone()
          const wasThere = until === 0
          const [area, work, label] = args
          const result = await store.inArea(area, async (tx) => {
            const value = await work(tx)
            if (wasThere && until > 0 && !isWritten) throw gone()
            return value
          }, label)
          if (wasThere && until > 0) throw gone()
          return result
        }
      },
    })
  }

  test('away for two minutes: the call goes on with the new token, and the next renewal works', async () => {
    const before = service()
    expect(await agree('sam', 'olivia.owner', before)).toBe('connected')
    w.clock.forward(DAY)
    const from = w.clock.at
    const breaks = service({ store: breaking(2 * MINUTE) })
    expect(await breaks.tokenOf('finance', 'desk', 'sam')).toBe('access-2')
    expect(w.clock.at - from).toBeGreaterThanOrEqual(2 * MINUTE)
    expect(await stateOf('sam')).toBe('ready')
    // another program, and nothing was asked twice
    expect(await before.tokenOf('finance', 'desk', 'sam')).toBe('access-2')
    w.clock.forward(DAY)
    expect(await before.tokenOf('finance', 'desk', 'sam')).toBe('access-3')
    expect(asked).toEqual(['authorization_code', 'refresh_token', 'refresh_token'])
  })

  test('PostgreSQL cuts every connection of the program: the same', async () => {
    const before = service()
    await agree('sam', 'olivia.owner', before)
    w.clock.forward(DAY)
    answered = async () => void (await w.sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`)
    expect(await before.tokenOf('finance', 'desk', 'sam')).toBe('access-2')
    answered = () => {}
    w.clock.forward(DAY)
    // the program may still find a connection that was cut. Then the service was not asked, and the step is tried again
    const next = (): Promise<string> => before.tokenOf('finance', 'desk', 'sam').catch((error: unknown) => (error instanceof StoreError ? next() : Promise.reject(error as Error)))
    expect(await next()).toBe('access-3')
  })

  test('it was written, and only the word of it is lost: the same token, and nobody is asked again', async () => {
    await agree('sam', 'olivia.owner', service())
    w.clock.forward(DAY)
    expect(await service({ store: breaking(MINUTE, { isWritten: true }) }).tokenOf('finance', 'desk', 'sam')).toBe('access-2')
    expect(asked).toEqual(['authorization_code', 'refresh_token'])
  })

  test('the person takes the access back meanwhile: that holds, and it is heard at once', async () => {
    await agree('sam', 'olivia.owner', service())
    w.clock.forward(DAY)
    const from = w.clock.at
    const breaks = service({ store: breaking(MINUTE) })
    meanwhile = () => access.takeBack('finance', 'desk', 'sam')
    await expect(breaks.tokenOf('finance', 'desk', 'sam')).rejects.toMatchObject({ code: 'no_person_access', message: 'This person has taken back the access to "desk".' })
    expect(await rowOf('sam')).toEqual({ state: 'taken_back', ciphertext: null, key_id: null })
    expect(w.clock.at - from).toBeLessThan(MINUTE + 10_001)
  })

  test('the person agrees again meanwhile: the tokens of this stay', async () => {
    const other = service()
    await agree('sam', 'olivia.owner', other)
    w.clock.forward(DAY)
    const breaks = service({ store: breaking(MINUTE) })
    meanwhile = () => agree('sam', 'olivia.owner', other)
    expect(await breaks.tokenOf('finance', 'desk', 'sam')).toBe('access-3')
    expect(await other.tokenOf('finance', 'desk', 'sam')).toBe('access-3')
  })

  test('the database does not come back: the call hears "not now"', async () => {
    await agree('sam', 'olivia.owner', service())
    w.clock.forward(DAY)
    const breaks = service({ store: breaking(DAY) })
    await expect(breaks.tokenOf('finance', 'desk', 'sam')).rejects.toMatchObject({ code: 'unreachable' })
  })
})

test('near its end, and the secret of the client cannot be read: the old token still holds', async () => {
  await agree('sam', 'olivia.owner')
  const first = await access.tokenOf('finance', 'desk', 'sam')
  w.clock.forward((oauth.expiresIn - 30) * 1000)
  secret = null
  expect(await access.tokenOf('finance', 'desk', 'sam')).toBe(first)
  secret = oauth.clientSecret
  expect(await access.tokenOf('finance', 'desk', 'sam')).not.toBe(first)
})

test('the service has ended the access: nothing is kept of it, and the person is asked again', async () => {
  await agree('sam', 'rita.requester')
  // an administrator of the desk has thrown away what it knew
  desk.reset()
  expect(await incidentsOf('sam')).toBe('not_sent no_person_access')
  expect(await rowOf('sam')).toEqual({ state: 'over', ciphertext: null, key_id: null })
  expect(await access.look('finance', 'desk', 'sam')).toBe('missing')
  // from here on the service is left alone
  const before = asked.length
  expect(await incidentsOf('sam')).toBe('not_sent no_person_access')
  expect(asked.length).toBe(before)
  expect(await agree('sam', 'rita.requester')).toBe('connected')
  expect(await incidentsOf('sam')).toBe(6)
})

test('what a person takes back holds for the next call, and nothing of it is left', async () => {
  await agree('sam', 'rita.requester')
  expect(await incidentsOf('sam')).toBe(6)
  const seen = desk.calls.length
  expect(await access.takeBack('finance', 'desk', 'sam')).toBe(true)
  expect(await incidentsOf('sam')).toBe('not_sent no_person_access')
  expect(desk.calls.length).toBe(seen)
  expect(await rowOf('sam')).toEqual({ state: 'taken_back', ciphertext: null, key_id: null })
  expect(await access.look('finance', 'desk', 'sam')).toBe('taken_back')
  expect(await access.takeBack('finance', 'desk', 'sam')).toBe(false)
  expect(await access.takeBack('finance', 'desk', 'ada')).toBe(false)
  expect((await areaEvents()).map(([type]) => type)).toEqual(['access.connected', 'access.taken_back'])
})

test('taken back while it is renewed: no token comes after it', async () => {
  await agree('sam', 'rita.requester')
  w.clock.forward(DAY)
  const { promise, resolve } = Promise.withResolvers<void>()
  instead = async () => {
    await promise
    return Response.json({ access_token: 'a-new', refresh_token: 'r-new', expires_in: 600 })
  }
  const renewed = access.tokenOf('finance', 'desk', 'sam')
  while (asked.length < 2) await Bun.sleep(5)
  const back = open().takeBack('finance', 'desk', 'sam')
  resolve()
  expect([await renewed, await back]).toEqual(['a-new', true])
  expect(await rowOf('sam')).toEqual({ state: 'taken_back', ciphertext: null, key_id: null })
  await expect(access.tokenOf('finance', 'desk', 'sam')).rejects.toMatchObject({ code: 'no_person_access' })
})

test('a token goes only to the address for which the person agreed', async () => {
  await agree('sam', 'rita.requester')
  for (const change of [
    () => put('desk', { url: `${desk.urls.servicely}/other`, sign_in: { person: signIn() } }),
    () => putDesk({ client_id: 'another-client' }),
    () => putDesk({ token_url: 'http://127.0.0.1:9/token' }),
  ]) {
    await change()
    const seen = desk.calls.length
    expect(await incidentsOf('sam')).toBe('not_sent no_person_access')
    expect(await access.look('finance', 'desk', 'sam')).toBe('missing')
    expect(desk.calls.length).toBe(seen)
  }
  // it is what the person agreed to again, so it holds
  await putDesk()
  expect(await incidentsOf('sam')).toBe(6)
  // a wider scope is no other address
  await putDesk({ scope: 'useraccount other' })
  expect(await incidentsOf('sam')).toBe(6)
  // nobody connects an account to it any more
  await put('desk', { url: desk.urls.servicely, sign_in: 'none' })
  expect(await access.list('finance', 'sam')).toEqual([])
  expect(await access.begin('finance', 'desk', { state: 's', challenge: 'c' })).toBeNull()
  expect((await access.complete('finance', 'desk', 'sam', { code: 'c', verifier: VERIFIER })).kind).toBe('gone')
  expect(await incidentsOf('sam')).toBe('not_sent bad_connection')
})

test('a key that nobody has any more: the person agrees again. One that only this program lacks is no reason for that: the call can come again', async () => {
  await agree('sam', 'rita.requester')
  const keys = { current: 'k2', keys: new Map([['k2', new Uint8Array(32).fill(2)]]) }
  expect(await open({ keys: { ...keys, lost: ['k1'] } }).look('finance', 'desk', 'sam')).toBe('missing')
  const error = await open({ keys }).look('finance', 'desk', 'sam').catch((err: unknown) => err)
  expect([error, isKeyAway(error)]).toEqual([expect.any(SecretUnreadable), true])
  expect(whyNoSettings(error, 'desk')).toMatchObject({ code: 'settings_away', mayPass: true })
  // with both keys the old one still opens it
  const both = open({ keys: { current: 'k2', keys: new Map([['k2', new Uint8Array(32).fill(2)], ...KEY.keys]) } })
  expect(await both.look('finance', 'desk', 'sam')).toBe('ready')
})

test('a code that was used, or of another browser, connects nothing, and neither does a service that does not answer', async () => {
  const url = (await access.begin('finance', 'desk', { state: 's-1', challenge: createHash('sha256').update('another verifier').digest('base64url') }))!
  expect(Object.fromEntries(new URL(url).searchParams)).toMatchObject({ response_type: 'code', client_id: oauth.clientId, redirect_uri: REDIRECT, scope: 'useraccount', state: 's-1', code_challenge_method: 'S256' })
  const back = await fetch(`${url}&user=rita.requester`, { redirect: 'manual' })
  const code = new URL(back.headers.get('location')!).searchParams.get('code')!
  const end = (one: string) => access.complete('finance', 'desk', 'sam', { code: one, verifier: VERIFIER })
  expect(await end(code)).toMatchObject({ kind: 'ended' })
  expect(await end('made up')).toMatchObject({ kind: 'ended' })
  instead = () => new Response('busy', { status: 502 })
  expect(await end('made up')).toMatchObject({ kind: 'down' })
  instead = () => Promise.reject(Object.assign(new Error('no'), { code: 'ConnectionRefused' }))
  expect(await end('made up')).toMatchObject({ kind: 'down' })
  instead = null
  secret = 'another secret'
  const wrong = await end('made up')
  expect(wrong).toMatchObject({ kind: 'wrong' })
  expect(JSON.stringify(wrong)).not.toContain('another secret')
  secret = null
  expect(await end('made up')).toMatchObject({ kind: 'wrong' })
  expect(await rowOf('sam')).toBeUndefined()
})

test('a run asks the person once, and goes on when they have connected their account', async () => {
  const scope = await scopeOf()
  const request = { scope, requestKey: 'read-tickets', connection: 'desk', personId: 'sam' }
  const first = await access.ask(request)
  expect(first).toEqual({ kind: 'needs_access', questionId: expect.any(String) })
  const { questionId } = first as { questionId: string }
  expect(await access.ask(request)).toEqual(first)
  expect(await w.notices(questionId)).toEqual(['asked sam'])
  const question = (await w.questions.get('finance', questionId))!
  expect(question.request.text).toContain('http://127.0.0.1:4150/connect?area=finance&connection=desk')
  // only this person can answer it
  expect(await w.questions.answer({ areaId: 'finance', questionId, person: 'ben', answer: { connected: true } })).toMatchObject({ kind: 'refused' })
  const [other, ofBen] = [await access.ask({ ...request, scope: await scopeOf() }), await access.ask({ ...request, scope: await scopeOf(), personId: 'ben' })] as Array<{ questionId: string }>

  await agree('sam', 'rita.requester')
  for (const id of [questionId, other!.questionId]) {
    expect(toldOf(id)).toMatchObject([{ state: 'answered', answer: { connected: true } }])
    expect((await w.questions.get('finance', id))!.state).toBe('answered')
  }
  // Ben's run still waits for Ben
  expect((await w.questions.get('finance', ofBen!.questionId))!.state).toBe('open')
  expect(await access.look('finance', 'desk', 'sam')).toBe('ready')

  // it ends again: the same request gives a new question, and not the old answer
  desk.reset()
  w.clock.forward(DAY)
  expect(await access.look('finance', 'desk', 'sam')).toBe('missing')
  const again = await access.ask(request)
  expect(again).toMatchObject({ kind: 'needs_access' })
  expect((again as { questionId: string }).questionId).not.toBe(questionId)
})

test('connected between the look and the question: nobody waits', async () => {
  await agree('sam', 'rita.requester')
  expect(await access.ask({ scope: await scopeOf(), requestKey: 'r', connection: 'desk', personId: 'sam' })).toEqual({ kind: 'ready' })
  expect(await w.sql`select count(*)::int as n from questions where state = 'open' and request_key = 'r/connect-1'`).toEqual([{ n: 0 }] as never)
})

test('the person says no, or nothing for two weeks, or says five times that it is done and it is not: the step is not done', async () => {
  const [no, silent, wrong] = [await scopeOf(), await scopeOf(), await scopeOf()].map((scope) => ({ scope, requestKey: 'r', connection: 'desk', personId: 'sam' }))
  const say = async (request: typeof no, connected: boolean) => {
    const { questionId } = (await access.ask(request!)) as { questionId: string }
    expect((await w.questions.answer({ areaId: 'finance', questionId, person: 'sam', answer: { connected } })).kind).toBe('taken')
  }
  await say(no, false)
  expect(await access.ask(no!)).toEqual({ kind: 'no', message: 'The person did not want to connect their account of "desk".' })
  for (let n = 0; n < 5; n++) await say(wrong, true)
  expect(await access.ask(wrong!)).toMatchObject({ kind: 'no', message: expect.stringContaining('5 times') })
  const { questionId } = (await access.ask(silent!)) as { questionId: string }
  w.clock.forward(14 * DAY)
  expect(await w.questions.answer({ areaId: 'finance', questionId, person: 'sam', answer: { connected: true } })).toMatchObject({ kind: 'late' })
  expect(await access.ask(silent!)).toEqual({ kind: 'no', message: 'The person did not connect their account of "desk" in time.' })
})

test('a person who is turned off, or has no role any more: their access is deleted, and no run waits for them', async () => {
  for (const person of ['sam', 'ben', 'cora', 'ada']) await agree(person, 'olivia.owner')
  const waits = async (personId: string) => ((await access.ask({ scope: await scopeOf(), requestKey: 'r', connection: 'desk', personId })) as { questionId?: string }).questionId ?? null
  await access.takeBack('finance', 'desk', 'ada')
  desk.reset()
  w.clock.forward(DAY)
  for (const person of ['sam', 'ben']) expect(await access.look('finance', 'desk', person)).toBe('missing')
  const [ofSam, ofBen] = [(await waits('sam'))!, (await waits('ben'))!]
  await access.round('finance')
  expect((await w.sql`select person_id from person_access order by 1`).map((row: { person_id: string }) => row.person_id)).toEqual(['ada', 'ben', 'cora', 'sam'])

  await w.sql`update people set deactivated_at = now() where id = 'sam'`
  await w.take('cora', 'finance-head')
  await access.round('finance')
  expect((await w.sql`select person_id from person_access order by 1`).map((row: { person_id: string }) => row.person_id)).toEqual(['ada', 'ben'])
  expect((await areaEvents()).filter(([type]) => type === 'access.deleted').map(([, , details]) => details)).toEqual(expect.arrayContaining([{ connection: 'desk', person: 'sam' }, { connection: 'desk', person: 'cora' }]))
  expect((await w.questions.get('finance', ofSam))!.state).toBe('over')
  expect(toldOf(ofSam)).toMatchObject([{ state: 'over', answer: null }])
  expect((await w.questions.get('finance', ofBen))!.state).toBe('open')
  await w.sql`update people set deactivated_at = null where id = 'sam'`
  await w.give('cora', 'finance-head')
})

test('a made-up person of a test is given an account without a page: it is kept, renewed and shown as any other', async () => {
  await putDesk()
  const person = 'sam'
  const given = (await (await fetch(`${desk.url}/_dev/accounts`, { method: 'POST', body: JSON.stringify({ system: 'servicely', account: 'mia.member' }) })).json()) as { access_token: string; refresh_token: string; expires_in: number }
  expect(await access.give('finance', 'nothing', person, { access: 'x', refresh: null, seconds: null })).toBe(false)
  expect(await access.give('finance', 'desk', person, { access: given.access_token, refresh: given.refresh_token, seconds: given.expires_in })).toBe(true)
  const own = await incidentsOf(person)
  expect([typeof own, await stateOf(person), (await areaEvents()).at(-1), asked]).toEqual(['number', 'ready', ['access.connected', person, { connection: 'desk' }], []])
  w.clock.forward(DAY)
  expect([await incidentsOf(person), asked]).toEqual([own, ['refresh_token']])
  // without an end it holds, whatever time it is
  await access.give('finance', 'desk', person, { access: 'made-up', refresh: null, seconds: null })
  w.clock.forward(400 * DAY)
  expect([await access.tokenOf('finance', 'desk', person), asked]).toEqual(['made-up', ['refresh_token']])
})
