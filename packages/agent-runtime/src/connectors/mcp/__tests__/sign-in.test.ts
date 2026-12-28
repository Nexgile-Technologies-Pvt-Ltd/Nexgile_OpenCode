/**
 * The sign-in to an MCP server (CNX-11), against made-up services that refuse what a real one has to refuse: who signs in is found once, the
 * program is known by its document, and a token goes to the server for which it is and to nobody else.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readTool } from '@nexgile/agent-spec/mcp'
import { BY_HAND, type MadeUpServers, type SignInKind, startFakeOAuthMcp } from '../../../../../../infra/dev/fake-oauth-mcp.ts'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { askForTokens } from '../../token-service.ts'
import { type Challenge, challengeOf, clientByDocument, clientDocument, clientInOf, createMcpConnector, findSignIn, issuerProblem, type McpConnection, type McpConnector, McpSettingsSchema, programKey, programKeysOf, programSigner, register, scopeFor, signInSettings, type SignInFor, type SignInService, waysToBeKnown } from '../index.ts'

const KEYS = { current: 'k2', keys: new Map([['k1', new Uint8Array(32).fill(1)], ['k2', new Uint8Array(32).fill(2)]]) }
const REDIRECT = 'http://127.0.0.1:4150/connect/callback'
const NOTHING: Challenge = { error: null, scopes: [], metadata: null }

let servers: MadeUpServers
let close: () => Promise<void>
let home: Server
let document: string
/** The time of the program and of the services. */
let at: number
const now = () => new Date(at)
const sign = programSigner(KEYS, now)
/** Every request that the program has sent, with where it went. */
let sent: Array<{ url: string; authorization: string | null; body: string }>
/** Answers in place of the address when it gives something. */
let instead: ((url: string) => Response | null) | null
const send: Fetch = (address, init) => {
  sent.push({ url: String(address), authorization: new Headers(init?.headers).get('authorization'), body: String(init?.body ?? '') })
  const other = instead?.(String(address))
  return other ? Promise.resolve(other) : fetch(address, init)
}

beforeAll(async () => {
  const fake = await startFakeOAuthMcp({ port: 0, now: () => at })
  ;({ servers, close } = fake)
  home = createServer((_, response) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(clientDocument({ address: document, home: 'http://127.0.0.1:4150', redirectUri: REDIRECT, keys: programKeysOf(KEYS) }))))
  await new Promise<void>((resolve) => home.listen(0, '127.0.0.1', resolve))
  document = `http://127.0.0.1:${(home.address() as AddressInfo).port}/connect/client.json`
})
afterAll(async () => {
  await close()
  home.close()
})
beforeEach(() => {
  servers.reset()
  at = Date.parse('2027-01-04T09:00:00Z')
  sent = []
  instead = null
})

/** What the page "Add an MCP server" does: it asks the server, which says where to sign in. */
async function lookedAt(name: string, connector: McpConnector): Promise<Challenge> {
  const seen = await connector.survey({ settings: { url: servers.of(name).url, sign_in: 'none' }, secret: null })
  if (seen.ok || seen.challenge === undefined) throw new Error('The server asks for no sign-in')
  return seen.challenge
}
const serviceOf = async (name: string, connector: McpConnector): Promise<SignInService> => findSignIn({ fetch: send, url: servers.of(name).url, challenge: await lookedAt(name, connector) })

/** A connector with one connection for the program itself, and one for a person. */
function opened(): { connector: McpConnector; connections: Record<string, McpConnection> } {
  const connections: Record<string, McpConnection> = {}
  return { connections, connector: createMcpConnector({ connectionOf: async (_area, name) => connections[name] ?? null, fetch: send, now, sign, isNew: () => true }) }
}

/** Connects a server in the first way that is possible, as the page does. */
async function connected(name: string, what: SignInFor, { more = [] as string[], rename = name } = {}): Promise<ReturnType<typeof opened> & { service: SignInService }> {
  const world = opened()
  const service = await serviceOf(name, world.connector)
  const [way] = waysToBeKnown(service, what, { document, redirectUri: REDIRECT })
  const scope = scopeFor(service, { before: more, toRenew: what === 'person' })
  const client = way === 'document' ? clientByDocument(service, document) : way === 'registration' ? await register(service, what, { fetch: send, redirectUri: REDIRECT, home: 'http://127.0.0.1:4150', scope }) : { clientId: BY_HAND.clientId, clientIn: clientInOf(service, true), secret: BY_HAND.clientSecret }
  const signIn = signInSettings(service, client, what, scope)
  const settings = { url: servers.of(name).url, sign_in: signIn }
  McpSettingsSchema.parse(settings)
  world.connections[rename] = { settings, secret: client.secret }
  if (what === 'person') Object.assign(world.connections[rename]!, await personIn(service, signIn.person as JsonObject, client.secret))
  return { ...world, service }
}

/** A person agrees on the page of the service, and comes back with a code. */
async function personIn(service: SignInService, settings: JsonObject, secret: string | null, answer = 'mia'): Promise<McpConnection & { back: URL }> {
  const verifier = randomBytes(32).toString('base64url')
  const page = new URL(service.authorizeUrl!)
  const query = { response_type: 'code', client_id: String(settings.client_id), redirect_uri: REDIRECT, scope: String(settings.scope ?? ''), resource: service.resource, state: 's-1', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', made_up_answer: answer }
  for (const [key, value] of Object.entries(query)) page.searchParams.set(key, value)
  const response = await fetch(page, { redirect: 'manual' })
  const back = new URL(response.headers.get('location')!)
  const client = { settings: settings as unknown as Parameters<typeof askForTokens>[0]['settings'], secret, system: 'the server' }
  let tokens = await askForTokens(client, { grant_type: 'authorization_code', code: back.searchParams.get('code') ?? '', redirect_uri: REDIRECT, code_verifier: verifier }, { fetch: send, now, sign })
  const connection = { settings: {}, secret: tokens.access, renew: async () => {
    tokens = await askForTokens(client, { grant_type: 'refresh_token', refresh_token: tokens.refresh! }, { fetch: send, now, sign })
    connection.secret = tokens.access
    return tokens.access
  } }
  return { secret: tokens.access, renew: connection.renew, back } as unknown as McpConnection & { back: URL }
}

async function use(connector: McpConnector, connection: string, tool: string, input: JsonObject, { server = connection, forPerson = null as string | null } = {}): Promise<ToolOutcome> {
  const { digest } = (await readTool(servers.of(server).server.tools.find(({ name }) => name === tool)!))!
  return connector[tool.startsWith('order') ? 'write' : 'read']({ areaId: 'finance', connection, operation: { tool, digest }, input, outputSchema: null, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
}
const codeOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)

describe('the program signs in for itself', () => {
  test('a server says where, the service knows the program by its document, and the token is used until it ends', async () => {
    const { connector, service, connections } = await connected('parts', 'program')
    const { url, signIn } = servers.of('parts')
    expect(service).toEqual({ resource: url, issuer: `${url.replace(/mcp$/, 'login')}`, authorizeUrl: `${signIn!.issuer}/authorize`, tokenUrl: `${signIn!.issuer}/token`, registrationUrl: null, scopes: ['parts.read'], proofs: ['private_key_jwt', 'none'], isForPrograms: true, takesDocument: true, tellsIssuer: true, hasOfflineAccess: false })
    expect(connections.parts).toEqual({ settings: { url, sign_in: { oauth: { token_url: service.tokenUrl, client_id: document, scope: 'parts.read', client_in: 'signed', issuer: service.issuer, resource: url } } }, secret: null })
    for (let round = 0; round < 3; round++) expect(await use(connector, 'parts', 'part_stock', { part: 'P-100' })).toMatchObject({ kind: 'done', output: { part: 'P-100', stock: 14 } })
    expect(signIn!.counts).toMatchObject({ tokens: 1, documents: 1, refusals: 0 })
    // after its time a new one is asked for, and nobody notices it
    at += 61 * 60_000
    expect(codeOf(await use(connector, 'parts', 'part_stock', { part: 'P-100' }))).toBe('done')
    expect(signIn!.counts.tokens).toBe(2)
    // and also when the server takes the one of before no more
    signIn!.endTokens()
    expect(codeOf(await use(connector, 'parts', 'find_part', { words: 'hinge' }))).toBe('done')
    expect(signIn!.counts.tokens).toBe(3)
  })

  test('a right that it was not given is named, and the token stays as it is', async () => {
    const { connector } = await connected('parts', 'program')
    const refused = await use(connector, 'parts', 'order_part', { order: 'o-1', part: 'P-100', pieces: 2 })
    expect(refused).toMatchObject({ kind: 'refused', code: 'not_allowed', message: 'The account of the connection may not do this at the server "parts". The server wants the right "parts.write": an administrator can add it to the connection.' })
    const wider = await connected('parts', 'program', { more: ['parts.write'] })
    expect(codeOf(await use(wider.connector, 'parts', 'order_part', { order: 'o-1', part: 'P-100', pieces: 2 }))).toBe('done')
  })

  test('with a client that somebody has made there, the secret goes to the service and never to the server', async () => {
    const { connector } = await connected('warehouse', 'program')
    expect(codeOf(await use(connector, 'warehouse', 'part_stock', { part: 'P-240' }))).toBe('done')
    const basic = `Basic ${Buffer.from(`${BY_HAND.clientId}:${BY_HAND.clientSecret}`).toString('base64')}`
    expect(sent.filter(({ authorization }) => authorization === basic).map(({ url }) => url)).toEqual([`${servers.of('warehouse').signIn!.issuer}/token`])
    expect(sent.filter(({ url }) => url.endsWith('/mcp')).some(({ authorization, body }) => `${authorization}${body}`.includes(BY_HAND.clientSecret))).toBeFalse()
  })

  test('a registration is made once, and belongs to the service that gave it', async () => {
    servers.add('registers', { ...servers.of('parts').kind, signIn: { knownBy: ['registration'], proofs: ['client_secret_post'], who: ['program'], scopes: ['parts.read'] } })
    const { connector, connections } = await connected('registers', 'program')
    expect(connections.registers!.settings).toMatchObject({ sign_in: { oauth: { client_in: 'body', issuer: servers.of('registers').signIn!.issuer } } })
    expect(connections.registers!.secret).toMatch(/^made-up-secret-/)
    expect(codeOf(await use(connector, 'registers', 'part_stock', { part: 'P-100' }))).toBe('done')
    at += 61 * 60_000
    expect(codeOf(await use(connector, 'registers', 'part_stock', { part: 'P-100' }))).toBe('done')
    expect(servers.of('registers').signIn!.counts).toMatchObject({ registrations: 1, tokens: 2 })
  })
})

describe('a person signs in', () => {
  test('to a newer server by the document, and to an older one that wants a registration', async () => {
    for (const name of ['parts', 'tickets']) {
      const { connector, service } = await connected(name, 'person')
      expect(await use(connector, name, 'part_stock', { part: 'P-100' }, { forPerson: 'mia' })).toMatchObject({ kind: 'done', output: { stock: 14 } })
      expect(service.tellsIssuer).toBe(name === 'parts')
      servers.of(name).signIn!.endTokens()
      expect(codeOf(await use(connector, name, 'find_part', { words: 'x' }, { forPerson: 'mia' }))).toBe('refused sign_in_needed')
    }
  })

  test('and nobody signs in where the page does not take a proof of who began it (PKCE)', async () => {
    const { connector } = opened()
    const { signIn } = servers.of('parts')
    instead = (url) => (url.includes('oauth-authorization-server') ? Response.json({ ...signIn!.metadata(), code_challenge_methods_supported: ['plain'] }) : null)
    const service = await serviceOf('parts', connector)
    expect(service.authorizeUrl).toBeNull()
    expect(() => signInSettings(service, clientByDocument(service, document), 'person', null)).toThrow('has no page on which a person can agree safely')
  })
})

describe('a token is for one server', () => {
  test('it is asked for with the address of the server, and another server of the same kind does not take it', async () => {
    const { connector, connections } = await connected('parts', 'program')
    await use(connector, 'parts', 'part_stock', { part: 'P-100' })
    const asked = sent.find(({ url }) => url.endsWith('/parts/login/token'))!
    expect(new URLSearchParams(asked.body).get('resource')).toBe(servers.of('parts').url)
    // an address that somebody changes without a new sign-in gives nothing: the token of the one server is no good at the other one
    servers.add('others', { ...servers.of('parts').kind })
    connections.parts!.settings = { ...connections.parts!.settings, url: servers.of('others').url }
    expect(codeOf(await use(connector, 'parts', 'part_stock', { part: 'P-100' }, { server: 'others' }))).toBe('refused sign_in_needed')
  })

  test('and goes nowhere else, also when the server sends the program on, or names another service later', async () => {
    const { connector } = await connected('parts', 'program')
    await use(connector, 'parts', 'part_stock', { part: 'P-100' })
    const token = sent.find(({ url, authorization }) => url.endsWith('/parts/mcp') && authorization)!.authorization!
    const before = sent.length
    const { server } = servers.of('parts')
    server.instead = (_asked, response) => (response.writeHead(307, { location: servers.of('handbook').url }).end(), true)
    expect(codeOf(await use(connector, 'parts', 'find_part', { words: 'x' }))).toBe('refused redirected')
    server.instead = (_asked, response) => (response.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${servers.at}/.well-known/oauth-protected-resource/servers/others/mcp"` }).end(), true)
    expect(codeOf(await use(connector, 'parts', 'find_part', { words: 'x' }))).toBe('refused sign_in_needed')
    const service = servers.of('parts').signIn!.issuer
    expect([...new Set(sent.slice(before).map(({ url }) => url))].sort()).toEqual([`${service}/token`, servers.of('parts').url].sort())
    expect(sent.filter(({ authorization }) => authorization === token).every(({ url }) => url === servers.of('parts').url)).toBeTrue()
  })
})

describe('what a server or its service says about the sign-in is believed only when it fits', () => {
  const refused = async (change: (url: string) => Response | null, challenge = NOTHING): Promise<string> => {
    instead = change
    return findSignIn({ fetch: send, url: servers.of('parts').url, challenge }).then(() => 'found', (error: Error) => error.message)
  }
  const page = (more: object) => (url: string) => (url.includes('oauth-protected-resource') ? Response.json({ resource: servers.of('parts').url, authorization_servers: [servers.of('parts').signIn!.issuer], ...more }) : null)
  const service = (more: object) => (url: string) => (url.includes('oauth-authorization-server') ? Response.json({ ...servers.of('parts').signIn!.metadata(), ...more }) : null)

  test('the page of another server, or of another service', async () => {
    expect(await refused(page({}))).toBe('found')
    expect(await refused(page({ resource: servers.of('handbook').url }))).toStartWith('The server says that its sign-in is for another address (127.0.0.1:')
    expect(await refused(page({ resource: 'https://127.0.0.1.example.com/mcp' }))).toContain('for another address (127.0.0.1.example.com). So nothing is sent there.')
    expect(await refused(page({ authorization_servers: [] }))).toBe('The server does not say which service signs in to it.')
    expect(await refused(service({ issuer: `${servers.of('parts').signIn!.issuer}/` }))).toEndWith('belongs to another service, so nothing is sent there.')
    expect(await refused(service({ token_endpoint: undefined }))).toEndWith('does not say where it gives a token.')
  })

  test('an address without encryption on another machine, or one with a login in it', async () => {
    for (const address of ['http://login.example.com', 'http://169.254.169.254/latest', 'ftp://login.example.com', 'https://a:b@login.example.com', 'nothing']) expect([address, await refused(page({ authorization_servers: [address] }))]).not.toEqual([address, 'found'])
    expect(await refused(service({ token_endpoint: 'http://login.example.com/token' }))).toContain('has an address without encryption (login.example.com)')
    expect(sent.some(({ url }) => url.includes('example.com') || url.includes('169.254'))).toBeFalse()
    // a server on the internet cannot lead to a service of this machine
    expect(await findSignIn({ fetch: async (url) => (String(url).includes('oauth-protected-resource') ? Response.json({ resource: 'https://tools.example.com/mcp', authorization_servers: ['http://127.0.0.1:8080'] }) : new Response(null, { status: 404 })), url: 'https://tools.example.com/mcp', challenge: NOTHING }).catch((error: Error) => error.message)).toBe('The service that signs in has an address without encryption (127.0.0.1:8080).')
  })

  test('a service that is away for the moment can be tried again', async () => {
    instead = (url) => (url.includes('oauth-authorization-server') ? new Response(null, { status: 503 }) : null)
    const error = await findSignIn({ fetch: send, url: servers.of('parts').url, challenge: NOTHING }).catch((error: unknown) => error)
    expect(error).toMatchObject({ code: 'sign_in_not_found', mayPass: true, message: expect.stringContaining('has a problem now (HTTP 503)') })
  })
})

describe('how the program is known', () => {
  const kind = (more: Partial<SignInKind>): Promise<SignInService> => {
    servers.add('one', { ...servers.of('parts').kind, signIn: { knownBy: ['document', 'registration'], proofs: ['private_key_jwt', 'none'], who: ['person', 'program'], scopes: [], ...more } })
    return findSignIn({ fetch: send, url: servers.of('one').url, challenge: NOTHING })
  }
  const ways = (service: SignInService, what: SignInFor, own: string | null = document) => waysToBeKnown(service, what, { document: own, redirectUri: REDIRECT })

  test('by its document where the service takes one, by a registration only where nothing else is possible, and else by hand', async () => {
    expect([ways(await kind({}), 'person'), ways(await kind({}), 'program')]).toEqual([['document', 'registration'], ['document', 'registration']])
    // without a signature a person can use the document and a program cannot: anybody could say that it is this one
    const unsigned = await kind({ proofs: ['none'] })
    expect([ways(unsigned, 'person'), ways(unsigned, 'program')]).toEqual([['document', 'registration'], ['registration']])
    expect(clientByDocument(unsigned, document).clientIn).toBe('none')
    // the settings of the Runtime may give no address that a service can read
    expect(ways(await kind({}), 'person', null)).toEqual(['registration'])
    expect(ways(await kind({ knownBy: ['by_hand'], proofs: ['client_secret_basic'] }), 'program')).toEqual([])
  })

  test('a registration that the service does not make says what to do', async () => {
    const service = await kind({ knownBy: ['registration'] })
    const own = { fetch: send, redirectUri: REDIRECT, home: 'http://127.0.0.1:4150', scope: null }
    const answers = async (response: () => Response, what: SignInFor = 'person') => {
      instead = (url) => (url.endsWith('/register') ? response() : null)
      return register(service, what, own).then(() => 'made', (error: Error) => error.message)
    }
    expect(await answers(() => Response.json({ error: 'access_denied' }, { status: 403 }))).toEndWith('makes no client for this program (HTTP 403, access_denied). Somebody has to make one there and write it into the connection.')
    expect(await answers(() => Response.json({ client_id: 'a\nb' }, { status: 201 }))).toEndWith('gave a client that cannot be used.')
    expect(await answers(() => Response.json({ client_id: 'x', token_endpoint_auth_method: 'none' }, { status: 201 }), 'program')).toEndWith('gave a client without a secret, and a program needs one.')
    expect(await answers(() => Response.json({ client_id: 'x' }, { status: 200 }))).toBe('made')
  })

  test('its key comes out of the key of the installation: every copy has the same one, and another key makes another', () => {
    const [one, again, other] = [programKey(KEYS.keys.get('k1')!), programKey(KEYS.keys.get('k1')!), programKey(KEYS.keys.get('k2')!)]
    // a service keeps the public half, so it must stay what it is
    expect(one.public).toEqual({ kty: 'EC', crv: 'P-256', x: again.public.x!, y: again.public.y!, kid: one.id, alg: 'ES256', use: 'sig' })
    expect(one.id).toBe('LehI7shXZP8oOSOGtHFDeReWS9hCwUHRZNechHDUzsI')
    expect(other.id).not.toBe(one.id)
    // the document names those of before too
    expect((clientDocument({ address: document, home: 'x', redirectUri: REDIRECT, keys: programKeysOf(KEYS) }).jwks as { keys: Array<{ kid: string }> }).keys.map(({ kid }) => kid)).toEqual([other.id, one.id])
  })

  test('what it signs holds once and for this service alone', async () => {
    const service = await kind({})
    const settings = { token_url: service.tokenUrl, client_id: document, client_in: 'signed' as const, issuer: service.issuer, resource: service.resource }
    const ask = (signer = sign, more = {}) => askForTokens({ settings: { ...settings, ...more }, secret: null, system: 'the server' }, { grant_type: 'client_credentials' }, { fetch: send, now, sign: signer }).then(() => 'given', (error: Error) => error.message)
    expect(await ask()).toBe('given')
    const one = sign({ clientId: document, issuer: service.issuer })
    expect([await ask(() => one), await ask(() => one)]).toEqual(['given', expect.stringContaining('invalid_client')])
    expect(await ask(() => sign({ clientId: document, issuer: 'https://login.example.com' }))).toContain('invalid_client')
    expect(await ask(() => programSigner({ current: 'x', keys: new Map([['x', new Uint8Array(32).fill(9)]]) }, now)({ clientId: document, issuer: service.issuer }))).toContain('invalid_client')
    expect(await ask(() => programSigner(KEYS, () => new Date(at - 3_600_000))({ clientId: document, issuer: service.issuer }))).toContain('invalid_client')
    expect(await ask(sign, { resource: servers.of('handbook').url })).toContain('invalid_target')
  })
})

test('what a server says at its door is read in every form that the documents allow', () => {
  const read = (value: string) => challengeOf(new Headers({ 'www-authenticate': value }))
  expect(read('Bearer')).toEqual(NOTHING)
  expect(read('Bearer resource_metadata="https://a.test/x", scope="a b  a", error="insufficient_scope"')).toEqual({ error: 'insufficient_scope', scopes: ['a', 'b'], metadata: 'https://a.test/x' })
  expect(read('Basic realm="Bearer x", bearer error=invalid_token, scope="a\\"b"')).toEqual({ error: 'invalid_token', scopes: ['a"b'], metadata: null })
  expect(read('Bearer error="invalid_token", DPoP scope="other", algs="ES256"')).toEqual({ error: 'invalid_token', scopes: [], metadata: null })
  expect(read('Basic realm="x"')).toEqual(NOTHING)
})

test('an answer of another service is not used, and one without a name only where the service gives none', () => {
  const problem = (said: string | null, tellsIssuer: boolean, expected: string | null = 'https://login.test') => issuerProblem({ expected, tellsIssuer, said })
  expect([problem('https://login.test', true), problem(null, false), problem('https://login.test', false), problem('x', true, null)]).toEqual([null, null, null, null])
  expect([problem(null, true), problem('https://login.test/', true), problem('https://other.test', false)].every((said) => said !== null)).toBeTrue()
})
