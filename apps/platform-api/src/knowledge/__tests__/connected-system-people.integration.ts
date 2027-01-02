/**
 * A system where each person signs in (docs/specs/other-systems.md), against PostgreSQL, a made-up MCP server and the made-up place
 * where its people sign in.
 *
 * - Connecting: Nexgile registers itself there, or uses the client that an Admin entered; what is refused, and that nothing is stored.
 * - Signing in: who may, what came back (denied, late, twice, another person, another place), and what the first person brings.
 * - The agent asks with the account of the person who asks it, and says when that person has to sign in.
 * - An access that ends is renewed once for all who wait; one that cannot be renewed asks for a new sign-in.
 * - Signing out, leaving the organisation, and other credentials forget it.
 * - Nexgile has another address now: where it registered itself it does so once more, and whoever signed in before goes on.
 * - Last: no token, code, state or client secret is in a log line, an audit row or an answer.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ConnectedSystems, type KnowledgeConnection, KnowledgeConnectionResult, SYSTEM_CALLBACK_PATH, SYSTEM_SIGN_IN_MINUTES, SystemSignInResult } from '@nexgile/platform-client'
import { createFakeMcp, type FakeMcp } from '../../../test/fakes/fake-mcp.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { createFakeSignIn, type FakeSignIn } from '../../../test/fakes/fake-sign-in.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { answerTo, jobFor, refusal, textOf } from '../../../test/helpers/ask-agent.ts'
import { addMember, type Answer, BASE, orgsWorld, type OrgsWorld, type Person, type TwoOrgContext, twoOrgs, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { MemoryRateLimitStore, type RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { ensureInternalAgentClient } from '../../modules/oauth/internal-agent.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { credentialOf, storeCredential } from '../connections/store.ts'
import type { SystemClient } from '../systems/oauth.ts'
import { PERSON_TOKENS_LABEL } from '../systems/people.ts'
import { sweepSystemSignIns } from '../systems/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'

setDefaultTimeout(60_000)

const HOST = 'mcp.northwind.test'
const LOGIN = 'login.northwind.test'
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let project = ''
let app: WorldApp
/** The same installation, when it had another address. */
let atBefore: WorldApp
let library: FakeMcp
let login: FakeSignIn
let server: SourceServer
let net: FakeNetwork
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'nobody' | 'outsider', Person>
const capture = createCapturingLogger({ level: 'debug' })
/** Everything secret that went over the wire, for the last test. */
const secrets = new Set<string>()
let limits: MemoryRateLimitStore
const rateLimitStore: RateLimitStore = { hit: (...a) => limits.hit(...a), peek: (...a) => limits.peek(...a) }
let n = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kpeople')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  await ensureInternalAgentClient(w.t.db)
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  P.nobody = await w.signIn(`kpeople-nobody-${crypto.randomUUID()}@a.test`)
  await addMember(w, A, P.nobody, 'editor')
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const { id } = await createProject(tx, sctx, owner, { name: 'Payments', key: 'PAY', description: '', visibility: 'private' })
      await putMember(tx, sctx, owner, id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, id, P.viewer.userId, 'viewer')
      return id
    },
    { userId: P.owner.userId },
  )
  server = await serveSources(
    [
      { answersFor: (h) => library.answersFor(h), handle: (r) => library.handle(r), failure: (s, r) => library.failure(s, r) },
      { answersFor: (h) => login.answersFor(h), handle: (r) => login.handle(r), failure: (s, r) => login.failure(s, r) },
    ],
    { now: () => w.clock.now },
  )
  net = createFakeNetwork()
  for (const host of [HOST, LOGIN]) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  const knowledgeConnections = { ...w.deps.knowledgeConnections, logger: capture.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 } }
  app = w.app({ deps: { knowledgeConnections, rateLimitStore } })
  atBefore = w.app({ deps: { knowledgeConnections: { ...knowledgeConnections, signIn: { ...knowledgeConnections.signIn!, redirect: `https://before.nexgile.test${SYSTEM_CALLBACK_PATH}` } }, rateLimitStore } })
}, 120_000)
afterAll(async () => {
  server?.stop()
  await w?.close()
})
afterEach(() => login.issued.forEach((token) => secrets.add(token)))
beforeEach(async () => {
  await w.t.admin`delete from knowledge_connections where org_id in (${A}, ${c.orgB.id})`
  limits = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
  login = createFakeSignIn({ host: LOGIN, now: () => w.clock.now })
  library = createFakeMcp({ host: HOST, signIn: login })
  library.sees.set('eddie', ['POL-20'])
  server.clearFaults()
  server.forget()
})

const connections = '/knowledge-connections'
const REDIRECT = `${BASE}${SYSTEM_CALLBACK_PATH}`
const call = (who: Person | null, method: string, path: string, body?: unknown): Promise<Answer> => app.call(who, method, `/api/v1/orgs/${A}${path}`, body)
const reasonOf = (a: Answer) => [a.status, a.body.error?.details?.[0]?.path, a.body.error?.details?.[0]?.reason]
const create = (over: Record<string, unknown> = {}, who = P.owner) => call(who, 'POST', connections, { kind: 'mcp', name: `Northwind ${++n}`, address: library.url, credential: { people: {} }, ...over })
/** Connected, and the project's agent may ask it. */
async function connected(over: Record<string, unknown> = {}): Promise<KnowledgeConnection> {
  const a = await create(over)
  if (a.status !== 201) throw new Error(`connecting answered ${a.status} ${a.text}`)
  const { connection } = KnowledgeConnectionResult.parse(a.body)
  const on = await call(P.owner, 'PUT', `/spec-projects/${project}/connected-systems/${connection.id}`, { on: true })
  if (on.status !== 200) throw new Error(`the project's choice answered ${on.status} ${on.text}`)
  return connection
}
const get = async (id: string, who = P.owner) => KnowledgeConnectionResult.parse((await call(who, 'GET', `${connections}/${id}`)).body).connection
const systems = async (who: Person) => ConnectedSystems.parse((await call(who, 'GET', `/spec-projects/${project}/connected-systems`)).body).systems
const mine = async (who: Person) => (await systems(who)).map((s) => s.signIn)

const begin = (who: Person, id: string, projectId: string | null = project) => call(who, 'POST', `/connected-systems/${id}/sign-in`, { projectId })
async function started(who: Person, id: string, projectId: string | null = project): Promise<string> {
  const a = await begin(who, id, projectId)
  if (a.status !== 200) throw new Error(`the sign-in answered ${a.status} ${a.text}`)
  return SystemSignInResult.parse(a.body).url
}
/** The browser goes where it was sent; where it ends. */
async function back(who: Person | null, address: string): Promise<{ result: string | null; system: string | null }> {
  for (const key of ['code', 'state']) secrets.add(new URL(address).searchParams.get(key) ?? '')
  const res = await app.fetch(address, { redirect: 'manual', ...(who ? { headers: { cookie: who.cookie } } : {}) })
  expect([res.status, res.headers.get('cache-control'), res.headers.get('referrer-policy')]).toEqual([303, 'no-store', 'no-referrer'])
  const to = new URL(res.headers.get('location')!, BASE)
  expect([to.origin + to.pathname, to.searchParams.get('kind')]).toEqual([`${BASE}/oauth/done`, 'system'])
  return { result: to.searchParams.get('result'), system: to.searchParams.get('system') }
}
async function signedIn(who: Person, person: string, id: string, projectId: string | null = project) {
  const ended = await back(who, login.answer(await started(who, id, projectId), person))
  if (ended.result !== 'ok') throw new Error(`the sign-in of ${person} ended with ${ended.result}`)
}
const agentOf = async (who: Person) => {
  const agent = await answerTo(w, app, { orgId: A, projectId: project, userId: who.userId })
  return (args: Record<string, unknown> = {}) => agent.call('read_connected_system', args)
}
const SEARCH = { tool: 'search', arguments: { query: 'payment personal supplier' } }
const audits = async (action: string) => (await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ actor_id: string; details: Record<string, unknown> }>
const rows = async (table: 'connected_system_people' | 'connected_system_sign_ins') => Number(((await w.t.admin`select count(*) as n from ${w.t.admin(table)} where org_id = ${A}`) as Array<{ n: string }>)[0]!.n)
const grants = () => login.asked.map((a) => `${a.grant} ${a.status}`)
const HOUR = 3_600_000

describe('connecting', () => {
  test('Nexgile registers itself, asks for nothing with an account, and knows no tool before somebody signs in', async () => {
    const a = await create({ name: 'Northwind' })
    expect(a.status).toBe(201)
    const { connection } = KnowledgeConnectionResult.parse(a.body)
    expect(connection).toMatchObject({ name: 'Northwind', credential: 'people', state: 'ok', tools: [], signIn: { mine: 'needed', people: 0 }, credentialExpiresAt: null })
    expect([...login.clients.values()]).toEqual([{ id: expect.any(String), secret: null, redirects: [REDIRECT] }])
    expect(library.calls).toEqual([])
    expect((await audits('specs.knowledge.connection_created')).at(-1)!.details).toMatchObject({ kind: 'mcp', sign_in: 'people' })
  })

  test('where it cannot register itself, an Admin enters the client that their IT made', async () => {
    login.registers = false
    expect(reasonOf(await create())).toEqual([400, 'credential', 'client_needed'])
    const secret = `made-up-client-secret-${crypto.randomUUID()}`
    secrets.add(secret)
    login.addClient('nexgile-at-northwind', secret, REDIRECT)
    const made = await connected({ credential: { people: { clientId: 'nexgile-at-northwind', clientSecret: secret } } })
    expect(JSON.stringify(made)).not.toContain(secret)
    await signedIn(P.owner, 'olivia', made.id, null)
    expect(grants()).toEqual(['authorization_code 200'])
  })

  test('refused, and nothing stored: a place without PKCE, a server that names none, and one that belongs to another address', async () => {
    login.pkce = false
    expect(reasonOf(await create())).toEqual([400, 'credential', 'sign_in_unknown'])
    login.pkce = true
    const plain = createFakeMcp({ host: HOST, tokens: ['made-up'] })
    const real = library
    library = plain
    expect(reasonOf(await create())).toEqual([400, 'credential', 'sign_in_unknown'])
    library = { ...real, handle: (r) => (r.url.pathname.startsWith('/.well-known/oauth-protected-resource') ? { status: 200, body: { resource: 'https://mcp.fabrikam.test/mcp', authorization_servers: [login.issuer] } } : real.handle(r)) }
    expect(reasonOf(await create())).toEqual([400, 'credential', 'sign_in_unknown'])
    library = real
    expect(reasonOf(await create({ address: `https://${HOST}/wiki` }))).toEqual([400, 'address', 'not_mcp'])
    expect((await call(P.editor, 'POST', connections, { kind: 'mcp', name: 'x', address: library.url, credential: { people: {} } })).status).toBe(403)
    expect(((await call(P.owner, 'GET', connections)).body.connections as unknown[]).length).toBe(0)
  })
})

describe('signing in', () => {
  test('the first person brings what the system can do; each one has their own state', async () => {
    const made = await connected()
    expect(await mine(P.owner)).toEqual(['needed'])
    const url = new URL(await started(P.owner, made.id, null))
    expect([url.origin + url.pathname, url.searchParams.get('resource'), url.searchParams.get('scope'), url.searchParams.get('code_challenge_method'), url.searchParams.get('redirect_uri')]).toEqual([login.page, library.url, 'policies.read', 'S256', REDIRECT])
    expect(await back(P.owner, login.answer(url.href, 'olivia'))).toEqual({ result: 'ok', system: made.id })
    const now = await get(made.id)
    expect(now.signIn).toEqual({ mine: 'done', people: 1 })
    expect(now.tools!.map((t) => [t.name, t.on])).toEqual([['search', true], ['read_document', true], ['change_document', false], ['latest_changes', false]])
    expect([await mine(P.owner), await mine(P.editor)]).toEqual([['done'], ['needed']])
    await signedIn(P.editor, 'eddie', made.id)
    expect([(await get(made.id)).signIn, (await get(made.id, P.admin)).signIn, await mine(P.editor), await mine(P.viewer)]).toEqual([{ mine: 'done', people: 2 }, { mine: 'needed', people: 2 }, ['done'], ['needed']])
    expect((await audits('specs.systems.signed_in')).slice(-2)).toEqual([
      { actor_id: P.owner.userId, details: { renews: true } },
      { actor_id: P.editor.userId, details: { renews: true } },
    ])
    expect(await rows('connected_system_sign_ins')).toBe(0)
  })

  test('who may: with a project whose agent asks it, or who connects systems', async () => {
    const made = await connected()
    expect((await begin(P.viewer, made.id)).status).toBe(200)
    expect((await begin(P.editor, made.id, null)).status).toBe(404)
    expect((await begin(P.nobody, made.id)).status).toBe(404)
    expect((await begin(P.outsider, made.id)).status).toBe(404)
    expect((await begin(P.owner, crypto.randomUUID(), null)).status).toBe(404)
    await call(P.owner, 'PUT', `/spec-projects/${project}/connected-systems/${made.id}`, { on: false })
    expect((await begin(P.editor, made.id)).status).toBe(404)
    expect((await begin(P.admin, made.id, null)).status).toBe(200)
    await call(P.owner, 'POST', `${connections}/${made.id}/pause`)
    expect((await begin(P.admin, made.id, null)).status).toBe(404)
  })

  test('nothing is kept of one that was denied, came late, came twice, came for somebody else, or from another place', async () => {
    const made = await connected()
    expect(await back(P.editor, login.answer(await started(P.editor, made.id), null))).toEqual({ result: 'denied', system: made.id })

    const late = login.answer(await started(P.editor, made.id), 'eddie')
    w.clock.now += SYSTEM_SIGN_IN_MINUTES * 60_000 + 1
    expect(await back(P.editor, late)).toEqual({ result: 'expired', system: null })

    // the address that Eddie was sent is opened by Victor: Victor's account here gets nothing of Eddie's there
    const eddies = login.answer(await started(P.editor, made.id), 'eddie')
    expect(await back(P.viewer, eddies)).toEqual({ result: 'wrong_account', system: null })
    expect(await back(P.editor, eddies)).toEqual({ result: 'expired', system: null })
    expect(await back(null, login.answer(await started(P.editor, made.id), 'eddie'))).toEqual({ result: 'signed_out', system: null })

    // a second beginning takes the place of the first
    const first = login.answer(await started(P.editor, made.id), 'eddie')
    const elsewhere = new URL(login.answer(await started(P.editor, made.id), 'eddie'))
    expect((await back(P.editor, first)).result).toBe('expired')
    elsewhere.searchParams.set('iss', 'https://login.fabrikam.test')
    expect((await back(P.editor, elsewhere.href)).result).toBe('error')
    expect((await back(P.editor, `${REDIRECT}?state=${A}.${'x'.repeat(43)}&code=a-made-up-code-for-nothing`)).result).toBe('expired')
    expect((await back(P.editor, REDIRECT)).result).toBe('expired')
    const wrongCode = new URL(login.answer(await started(P.editor, made.id), 'eddie'))
    wrongCode.searchParams.set('code', 'another-made-up-code')
    expect((await back(P.editor, wrongCode.href)).result).toBe('error')

    expect([await rows('connected_system_people'), await mine(P.editor), (await get(made.id)).state]).toEqual([0, ['needed'], 'ok'])
    await signedIn(P.editor, 'eddie', made.id)
  })

  test('a place that does not know Nexgile any more is a matter of the connection', async () => {
    const made = await connected()
    const url = login.answer(await started(P.editor, made.id), 'eddie')
    login.clients.clear()
    expect((await back(P.editor, url)).result).toBe('error')
    expect(await get(made.id)).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
    // an Admin has it registered again
    expect((await call(P.owner, 'PUT', `${connections}/${made.id}/credential`, { credential: { people: {} } })).status).toBe(200)
    await signedIn(P.editor, 'eddie', made.id)
    expect((await get(made.id)).state).toBe('ok')
  })
})

describe('the agent', () => {
  test('sees there what the person who asks it may see, and says who has to sign in', async () => {
    const made = await connected()
    await signedIn(P.owner, 'olivia', made.id)
    await signedIn(P.editor, 'eddie', made.id)
    const [owner, editor, viewer] = [await agentOf(P.owner), await agentOf(P.editor), await agentOf(P.viewer)]
    expect(textOf(await owner(SEARCH)).match(/POL-\d+ /g)).toEqual(['POL-12 ', 'POL-20 ', 'POL-31 '])
    expect(textOf(await editor(SEARCH)).match(/POL-\d+ /g)).toEqual(['POL-20 '])
    expect(textOf(await editor({ tool: 'read_document', arguments: { id: 'POL-12' } }))).toContain('There is no policy POL-12.')
    expect(library.calls.map((x) => x.person)).toEqual(['olivia', 'eddie', 'eddie'])

    const refused = await viewer(SEARCH)
    expect([refusal(refused), textOf(refused)]).toEqual(['forbidden', expect.stringContaining('The person is not signed in there')])
    expect(textOf(await viewer())).toContain('The person is not signed in there')
    expect(library.calls).toHaveLength(3)
  })

  test('before anybody signed in, it still says that there is a system, and who can open it', async () => {
    await connected({ name: 'Northwind library' })
    const ask = await agentOf(P.editor)
    const list = textOf(await ask())
    expect([list.includes('<untrusted_system name="Northwind library">'), list.includes('The person is not signed in there')]).toEqual([true, true])
    const refused = await ask({ tool: 'search', arguments: { query: 'x' } })
    expect([refusal(refused), textOf(refused)]).toEqual(['forbidden', expect.stringContaining('The person is not signed in there')])
  })

  test('a job asks as the person who started it', async () => {
    const made = await connected()
    await signedIn(P.editor, 'eddie', made.id)
    const job = await jobFor(w, app, { orgId: A, projectId: project, userId: P.editor.userId, source: 'person' })
    expect(textOf(await job.call('read_connected_system', SEARCH)).match(/POL-\d+ /g)).toEqual(['POL-20 '])
  })

  test('an access that ends is renewed by one of those who ask, and before its time when the system takes it back', async () => {
    const made = await connected()
    await signedIn(P.editor, 'eddie', made.id)
    w.clock.now += HOUR
    const answers = [await agentOf(P.editor), await agentOf(P.editor), await agentOf(P.editor)]
    const all = await Promise.all(answers.map((ask) => ask(SEARCH)))
    expect(all.map(refusal)).toEqual([null, null, null])
    expect(grants()).toEqual(['authorization_code 200', 'refresh_token 200'])
    login.endAccess('eddie')
    expect(refusal(await (await agentOf(P.editor))(SEARCH))).toBeNull()
    expect(grants()).toHaveLength(3)
    expect([await mine(P.editor), (await get(made.id)).state]).toEqual([['done'], 'ok'])
  })

  test('when it cannot be renewed the person signs in again, and the connection stays fine for the others', async () => {
    const made = await connected()
    await signedIn(P.owner, 'olivia', made.id)
    await signedIn(P.editor, 'eddie', made.id)
    login.signOut('eddie')
    const refused = await (await agentOf(P.editor))(SEARCH)
    expect([refusal(refused), textOf(refused)]).toEqual(['forbidden', expect.stringContaining('The person is not signed in there')])
    expect([await mine(P.editor), await mine(P.owner), (await get(made.id)).state, (await get(made.id)).signIn!.people]).toEqual([['ended'], ['done'], 'ok', 1])
    expect(refusal(await (await agentOf(P.owner))(SEARCH))).toBeNull()
    // an access that nobody can renew ends with its hour
    login.renews = false
    await signedIn(P.editor, 'eddie', made.id)
    expect((await audits('specs.systems.signed_in')).at(-1)!.details).toEqual({ renews: false })
    expect(refusal(await (await agentOf(P.editor))(SEARCH))).toBeNull()
    w.clock.now += HOUR
    expect(await mine(P.editor)).toEqual(['ended'])
    expect(refusal(await (await agentOf(P.editor))(SEARCH))).toBe('forbidden')
    await signedIn(P.editor, 'eddie', made.id)
    expect(refusal(await (await agentOf(P.editor))(SEARCH))).toBeNull()
  })

  test('a place that does not answer is no reason to sign in again', async () => {
    const made = await connected()
    await signedIn(P.editor, 'eddie', made.id)
    w.clock.now += HOUR
    server.fail({ host: LOGIN, path: '/token' }, { kind: 'status', status: 503 })
    expect(refusal(await (await agentOf(P.editor))(SEARCH))).toBe('unavailable')
    expect(await mine(P.editor)).toEqual(['done'])
    expect(refusal(await (await agentOf(P.editor))(SEARCH))).toBeNull()
    expect((await get(made.id)).state).toBe('ok')
  })
})

describe('what ends it', () => {
  test('signing out: given back there and forgotten here, and nobody else\'s', async () => {
    const made = await connected()
    await signedIn(P.owner, 'olivia', made.id)
    await signedIn(P.editor, 'eddie', made.id)
    const out = () => call(P.editor, 'DELETE', `/connected-systems/${made.id}/sign-in`)
    expect([(await out()).status, (await out()).status]).toEqual([204, 204])
    expect(login.signedIn()).toEqual(['olivia'])
    expect([await mine(P.editor), await mine(P.owner)]).toEqual([['needed'], ['done']])
    expect((await audits('specs.systems.signed_out')).filter((a) => a.actor_id === P.editor.userId)).toHaveLength(1)
    expect((await call(P.outsider, 'DELETE', `/connected-systems/${made.id}/sign-in`)).status).toBe(404)
  })

  test('leaving the organisation, another credential, and removing the connection', async () => {
    const made = await connected()
    await signedIn(P.viewer, 'victor', made.id)
    const began = login.answer(await started(P.viewer, made.id), 'victor')
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${P.viewer.userId}`
    expect([await rows('connected_system_people'), await rows('connected_system_sign_ins')]).toEqual([0, 0])
    expect((await back(P.viewer, began)).result).toBe('expired')

    await signedIn(P.editor, 'eddie', made.id)
    expect((await call(P.owner, 'PUT', `${connections}/${made.id}/credential`, { credential: { people: {} } })).status).toBe(200)
    expect([await rows('connected_system_people'), await mine(P.editor)]).toEqual([0, ['needed']])
    // the tools and what is on of them stay
    expect((await get(made.id)).tools!.filter((t) => t.on).map((t) => t.name)).toEqual(['search', 'read_document'])

    await signedIn(P.editor, 'eddie', made.id)
    expect((await call(P.owner, 'DELETE', `${connections}/${made.id}?copies=keep`)).status).toBeLessThan(300)
    expect(await rows('connected_system_people')).toBe(0)
  })

  test('the daily sweep takes the sign-ins that nobody came back from, and no other', async () => {
    const made = await connected()
    await started(P.editor, made.id)
    w.clock.now += SYSTEM_SIGN_IN_MINUTES * 60_000 + 1
    const fresh = login.answer(await started(P.owner, made.id), 'olivia')
    await w.t.admin`update connected_system_sign_ins set expires_at = ${new Date(w.clock.now - 1)} where org_id = ${A} and user_id = ${P.editor.userId}`
    await w.t.db.system('source_sign_ins.sweep', (tx) => sweepSystemSignIns(tx, new Date(w.clock.now)))
    expect(await rows('connected_system_sign_ins')).toBe(1)
    expect((await back(P.owner, fresh)).result).toBe('ok')
  })

  test('a check: with the account of who asks for it, when they are signed in', async () => {
    const made = await connected()
    const check = async (who: Person) => KnowledgeConnectionResult.parse((await call(who, 'POST', `${connections}/${made.id}/check`)).body).connection
    expect([(await check(P.owner)).state, (await check(P.owner)).tools]).toEqual(['ok', []])
    await signedIn(P.owner, 'olivia', made.id)
    library.tools.delete('latest_changes')
    expect((await check(P.admin)).tools).toHaveLength(4)
    expect([(await check(P.owner)).tools!.length, (await check(P.owner)).signIn]).toEqual([3, { mine: 'done', people: 1 }])
  })
})

describe('when Nexgile has another address now', () => {
  /** What was done at the address of before. */
  async function before<T>(work: () => Promise<T>): Promise<T> {
    const today = app
    app = atBefore
    try {
      return await work()
    } finally {
      app = today
    }
  }
  const clients = () => [...login.clients.values()].map(({ redirects }) => new URL(redirects[0]!).host)
  const stored = (id: string) => w.t.db.withOrg(A, async (tx) => (await credentialOf(tx, w.deps.knowledgeConnections.decryptForOrg, id))!.credential as { people: SystemClient })
  const store = (id: string, people: SystemClient) => w.t.db.withOrg(A, (tx) => storeCredential(tx, w.deps.knowledgeConnections.encryptForOrg, id, { people }, null))
  const today = new URL(REDIRECT).host

  test('it registers itself once more with the first who signs in, and whoever signed in before goes on', async () => {
    const made = await before(async () => {
      const made = await connected()
      await signedIn(P.editor, 'eddie', made.id)
      return made
    })
    expect(clients()).toEqual(['before.nexgile.test'])
    // two at the same moment: both get in, and the next one finds what they left
    const pages = await Promise.all([started(P.owner, made.id), started(P.admin, made.id, null)])
    for (const [who, person, page] of [[P.owner, 'olivia', pages[0]!], [P.admin, 'adam', pages[1]!]] as const) {
      expect((await back(who, login.answer(page, person))).result).toBe('ok')
    }
    const known = clients().length
    await signedIn(P.owner, 'olivia', made.id)
    expect(clients()).toHaveLength(known)
    expect((await stored(made.id)).people).toMatchObject({ redirect: REDIRECT, before: [{ redirect: `https://before.nexgile.test${SYSTEM_CALLBACK_PATH}` }] })
    // each one's access is renewed by the client that got it
    w.clock.now += HOUR
    for (const who of [P.editor, P.owner]) expect(refusal(await (await agentOf(who))(SEARCH))).toBeNull()
    expect(grants().filter((grant) => grant.startsWith('refresh_token'))).toEqual(['refresh_token 200', 'refresh_token 200'])
    w.clock.now += HOUR
    for (const who of [P.editor, P.owner]) expect(refusal(await (await agentOf(who))(SEARCH))).toBeNull()
    // and given back by it
    expect((await call(P.editor, 'DELETE', `/connected-systems/${made.id}/sign-in`)).status).toBe(204)
    expect(login.signedIn()).not.toContain('eddie')
  })

  test('a client from before the address was written down beside it: once more as well, and its people go on', async () => {
    const made = await before(async () => {
      const made = await connected()
      await signedIn(P.editor, 'eddie', made.id)
      return made
    })
    const { redirect: _, ...older } = (await stored(made.id)).people
    await store(made.id, older)
    // their tokens do not say either whose they are
    await w.t.db.withOrg(A, async (tx) => {
      const [row] = await tx.sql<{ id: string; sealed: Uint8Array }>`select id, tokens_encrypted as sealed from connected_system_people where connection_id = ${made.id}`
      const at = { label: PERSON_TOKENS_LABEL, id: row!.id }
      const { client: _client, ...tokens } = JSON.parse(new TextDecoder().decode(await w.deps.knowledgeConnections.decryptForOrg(tx, at, unpackEncrypted(new Uint8Array(row!.sealed))))) as Record<string, unknown>
      await tx.sql`update connected_system_people set tokens_encrypted = ${packEncrypted(await w.deps.knowledgeConnections.encryptForOrg(tx, at, JSON.stringify(tokens)))} where id = ${row!.id}`
    })
    await signedIn(P.owner, 'olivia', made.id)
    w.clock.now += HOUR
    for (const who of [P.editor, P.owner]) expect(refusal(await (await agentOf(who))(SEARCH))).toBeNull()
    expect(clients()).toEqual(['before.nexgile.test', today])
  })

  test('a place that takes no program any more: the one of an unknown address is tried, and with a known one the page says what is needed', async () => {
    const made = await before(() => connected())
    login.registers = false
    const refused = await begin(P.owner, made.id)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'client_needed' }])
    const { redirect: _, ...older } = (await stored(made.id)).people
    await store(made.id, older)
    expect((await begin(P.owner, made.id)).status).toBe(200)
    expect((await stored(made.id)).people).toEqual(older)
  })

  test('a client that somebody entered stays', async () => {
    login.addClient('northwind-app', null, REDIRECT)
    const entered = await before(() => connected({ credential: { people: { clientId: 'northwind-app' } } }))
    await signedIn(P.owner, 'olivia', entered.id)
    expect([(await stored(entered.id)).people, clients()]).toEqual([{ clientId: 'northwind-app' }, [today]])
  })

  test('when the place forgets the client of before, only the sign-ins of before end', async () => {
    const made = await before(async () => {
      const made = await connected()
      await signedIn(P.editor, 'eddie', made.id)
      return made
    })
    await signedIn(P.owner, 'olivia', made.id)
    for (const [id, { redirects }] of login.clients) if (redirects[0]!.includes('before.nexgile.test')) login.clients.delete(id)
    w.clock.now += HOUR
    await (await agentOf(P.editor))(SEARCH)
    expect(await mine(P.editor)).toEqual(['ended'])
    expect((await get(made.id)).state).toBe('ok')
    expect(refusal(await (await agentOf(P.owner))(SEARCH))).toBeNull()
    expect(await mine(P.owner)).toEqual(['done'])
  })
})

test('no token, code, state or client secret is in a log line, an audit row or an answer, and none is stored readable', async () => {
  secrets.delete('')
  expect(secrets.size).toBeGreaterThan(10)
  const logs = [capture.lines.join('\n'), app.lines.join('\n')].join('\n')
  const audit = JSON.stringify(await w.t.admin`select * from audit_events where org_id = ${A}`)
  const stored = JSON.stringify(await w.t.admin`select config from knowledge_connections where org_id = ${A}`)
  expect([...secrets].filter((s) => logs.includes(s) || audit.includes(s) || stored.includes(s))).toEqual([])
})
