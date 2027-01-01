/**
 * An administrator adds an MCP server on a page (CNX-11, #2019), over the routes of the real program and against made-up servers that refuse what
 * the documents of the protocol say: a look finds out how to sign in, the connection is saved, and what was opened is all that an agent may use.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { readTool } from '@nexgile/agent-spec/mcp'
import { BY_HAND, KEY, type MadeUpServers, partsShop, startFakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import { main } from '../main.ts'
import type { PartsBase, Program } from '../program.ts'
import { cookieName } from '../sign-in/session.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(120_000)

const AREA = '/api/v1/areas/finance'
let servers: MadeUpServers
let close: () => Promise<void>
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
let bea: TestCaller
let port: number
let lastText = ''

const freePort = (): Promise<number> => new Promise((resolve) => {
  const one = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = one.address() as AddressInfo
    one.close(() => resolve(free))
  })
})
const settingsWith = (lines = '    mcpServers: { hosts: [127.0.0.1] }\n', features: Parameters<typeof withFeatures> = ['mcp', 'settings']) =>
  t.settings((text) => (lastText = withFeatures(...features)(text).replace(/^( {2}finance:\n)/m, `$1${lines}`).replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`).replace('127.0.0.1:0', `127.0.0.1:${port}`)), features.includes('settings') ? undefined : ['settings'])
const PARTS = ({ areaSettingsPart, actions }: PartsBase) => [areaSettingsPart, actions]

beforeAll(async () => {
  ;({ servers, close } = await startFakeOAuthMcp({ port: 0 }))
  // the made-up services read the document of the program, so it has to be there at its real address
  port = await freePort()
  t = await createInstallation()
  program = await t.start({ parts: PARTS }, settingsWith())
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  bea = await addPerson(program, 'Bea', { finance: ['builder'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await close?.()
})
beforeEach(() => {
  for (const one of ['parts', 'warehouse', 'tickets', 'ledger', 'handbook', 'many']) servers.of(one).server.asked.length = 0
})

const api = async (method: string, path: string, body?: unknown, who = ada, of = program) => {
  const { status, body: said } = await call(of, who, method, `${AREA}/mcp-servers${path}`, body)
  return { status, ...said }
}
const look = (address: string, signIn: object | null = null) => api('POST', '/look', { address, signIn })
const urlOf = (name: string) => servers.of(name).url
const NOTHING = { tools: [], texts: [], prompts: [] }
const save = (name: string, more: object, who = ada) => api('PUT', `/${name}`, { signIn: null, passOn: [], allow: NOTHING, test: false, replaces: null, reason: 'We need parts', ...more }, who)
const listed = async (name: string) => (await api('GET', '')).connections.find((one: { name: string }) => one.name === name)
const namesOf = (offer: { tools: Array<{ name: string }> }): string[] => offer.tools.map(({ name }) => name)
const TOOLS = ['find_part', 'part_stock', 'list_orders', 'find_order', 'order_part', 'delete_order', 'run_query']

describe('a look at a server that nobody has saved', () => {
  test('finds out that the program can sign in by its document, signs in, and shows what each tool does', async () => {
    const seen = await look(urlOf('parts'))
    expect(seen).toMatchObject({ status: 200, way: 'program', noService: null, problem: null, tokenHoldsS: 3600, service: { host: new URL(servers.at).host, program: 'document', person: 'document' } })
    expect(seen.offer.tools.map(({ name, effect }: { name: string; effect: string }) => [name, effect])).toEqual([['find_part', 'reads'], ['part_stock', 'reads'], ['list_orders', 'reads'], ['find_order', 'reads'], ['order_part', 'changes'], ['delete_order', 'final'], ['run_query', 'wide']])
    expect(seen.offer.texts).toEqual([
      expect.objectContaining({ address: 'shop://prices/2026', name: 'Price list 2026', fields: [], mediaType: 'text/markdown', size: expect.any(Number) }),
      expect.objectContaining({ address: 'shop://invoices/{id}', name: 'An invoice', fields: ['id'], size: null }),
    ])
    expect(seen.offer.prompts).toEqual([expect.objectContaining({ name: 'word_a_complaint', title: 'How to word a complaint', values: ['language', 'part'] })])
    // nothing was called there, and nothing is saved
    expect(servers.of('parts').server.callsOf('tools/call')).toEqual([])
    expect((await api('GET', '')).connections).toEqual([])
  })

  test('asks one without a sign-in at once, takes a key or a header, and says when neither is right', async () => {
    expect(await look(urlOf('handbook'))).toMatchObject({ way: 'none', service: null, offer: { tools: [{ name: 'search_pages' }] } })
    // a server that says no and nothing else
    const silent = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: ({ url }) => new Response(null, { status: url.endsWith('/mcp') ? 401 : 404 }) })
    expect(await look(`${silent.url.origin}/mcp`)).toMatchObject({ way: 'key', service: null, offer: null, problem: null, noService: expect.stringMatching(/no page that says how it signs in/) })
    await silent.stop(true)
    expect(namesOf((await look(urlOf('ledger'), { way: 'key', secret: KEY })).offer)).toEqual(TOOLS)
    expect((await look(urlOf('many'), { way: 'header', header: 'X-Api-Key', secret: KEY })).offer.tools).toHaveLength(500)
    const wrong = await look(urlOf('ledger'), { way: 'key', secret: 'a-wrong-key' })
    expect(wrong).toMatchObject({ status: 200, offer: null, problem: { code: 'sign_in_needed' } })
    expect(JSON.stringify([wrong, t.lines])).not.toContain('a-wrong-key')
    expect(await look(urlOf('ledger'), { way: 'key', secret: null })).toMatchObject({ status: 400, error: { fields: [{ field: 'signIn.secret' }] } })
  })

  test('says when somebody has to make a client there, and signs in with it', async () => {
    const first = await look(urlOf('warehouse'), { way: 'program', issuer: null, client: null })
    expect(first).toMatchObject({ way: 'program', offer: null, problem: null, service: { program: 'by_hand', person: 'by_hand' } })
    expect(await look(urlOf('warehouse'), { way: 'program', issuer: null, client: { id: BY_HAND.clientId, secret: null } })).toMatchObject({ status: 400, error: { fields: [{ field: 'signIn.client.secret' }] } })
    expect(namesOf((await look(urlOf('warehouse'), { way: 'program', issuer: null, client: { id: BY_HAND.clientId, secret: BY_HAND.clientSecret } })).offer)).toEqual(TOOLS)
    expect(await look(urlOf('warehouse'), { way: 'program', issuer: null, client: { id: BY_HAND.clientId, secret: 'not-it' } })).toMatchObject({ offer: null, problem: { code: 'sign_in_needed' } })
  })

  test('where each person signs in, nothing is registered before somebody saves it', async () => {
    const seen = await look(urlOf('tickets'))
    expect(seen).toMatchObject({ way: 'person', offer: null, problem: null, service: { program: null, person: 'registration', scopes: ['tickets'] } })
    expect(servers.of('tickets').signIn!.counts.registrations).toBe(0)
  })

  test('an address inside, one that nobody knows, and one that is none are refused before anything is sent', async () => {
    for (const [address, words] of [['http://10.0.0.5/mcp', /network of the Runtime/], ['http://tools.example.com/mcp', /^has to begin with "https:"$/], ['https://169.254.169.254/latest', /never calls/], ['https://localhost/mcp', /network of the Runtime/], ['not an address', /full address/], ['ftp://tools.example.com', /https:/], ['https://ada:word@tools.example.com/mcp', /password/]] as const) {
      const { status, error } = await look(address)
      expect([address, status, error.fields[0].field]).toEqual([address, 400, 'address'])
      expect(error.fields[0].message).toMatch(words)
    }
  })

  test('a service inside that a server names is not asked either', async () => {
    // the server sends whoever looks to the place where a cloud hands out its keys
    const asked: string[] = []
    const sly = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: ({ url }) => {
      const { origin, pathname } = new URL(url)
      asked.push(pathname)
      if (pathname.includes('.well-known')) return Response.json({ resource: `${origin}/mcp`, authorization_servers: ['http://169.254.169.254/latest'] })
      return new Response(null, { status: 401, headers: { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` } })
    } })
    try {
      const seen = await look(`${sly.url.origin}/mcp`)
      expect(seen).toMatchObject({ status: 200, service: null, offer: null })
      expect(seen.noService).toMatch(/169\.254\.169\.254/)
      expect(asked.at(-1)).toBe('/.well-known/oauth-protected-resource/mcp')
    } finally {
      await sly.stop(true)
    }
  })
})

describe('a server that is saved', () => {
  test('with three tools and a text: they work, and nothing else is open to an agent', async () => {
    const { service } = await look(urlOf('parts'))
    const allow = { tools: ['find_part', 'part_stock', 'order_part'], texts: ['shop://prices/2026'], prompts: [] }
    expect(await save('shop', { address: urlOf('parts'), signIn: { way: 'program', issuer: service.issuer, client: null }, allow, passOn: ['x-acme-tenant'], test: true })).toMatchObject({ status: 200, state: 'changed', secret: 'none', proposal: null })
    expect(await listed('shop')).toMatchObject({ address: urlOf('parts'), server: null, way: 'program', from: 'page', needsSecret: false, allow, passOn: ['x-acme-tenant'], test: true, change: expect.any(Number) })
    const connector = (await program.runtime.connectors.of('finance', 'shop'))!
    const read = (operation: object, input = {}) => connector.read({ areaId: 'finance', connection: 'shop', operation: { ...operation }, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
    const { digest } = (await readTool(partsShop().tools.find(({ name }) => name === 'part_stock')!))!
    expect(await read({ tool: 'part_stock', digest }, { part: 'P-100' })).toMatchObject({ kind: 'done', output: { stock: 14 } })
    expect(await read({ resource: 'shop://prices/2026' })).toMatchObject({ kind: 'done' })
    // the gateway asks this before anything else (not-opened.integration.ts)
    expect([connector.notAllowed!({ tool: 'part_stock' }, 'read'), connector.notAllowed!({ resource: 'shop://prices/2026' }, 'read')]).toEqual([null, null])
    expect(connector.notAllowed!({ tool: 'find_order' }, 'read')).toMatch(/has not allowed the tool "find_order"/)
    expect(connector.notAllowed!({ resource: 'shop://invoices/{id}' }, 'read')).toMatch(/has not allowed the text/)
  })

  test('shows again what the server offers now, and gives a tool, a text and a prompt in the form for a package', async () => {
    const seen = await api('POST', '/shop/look')
    expect(seen).toMatchObject({ status: 200, way: 'program', problem: null, service: { program: 'document' } })
    expect(namesOf(seen.offer)).toEqual(TOOLS)
    const tool = await api('POST', '/shop/for-package', { tool: 'part_stock' }, bea)
    expect(tool.problem).toBeNull()
    expect(tool.text).toMatch(/^# ontology\/reads\/part-stock\.yaml\n[\s\S]+\nconnection: shop\ncall:\n {2}tool: part_stock\n {2}digest: sha256:[0-9a-f]{64}\n/)
    expect((await api('POST', '/shop/for-package', { text: 'shop://invoices/{id}' }, bea)).text).toContain('resource: shop://invoices/{id}')
    expect((await api('POST', '/shop/for-package', { prompt: 'word_a_complaint', fixed: { language: 'de' } }, bea)).text).toMatch(/values:\n {4}language: de\n {4}part: \$\{input\.part\}/)
    expect(await api('POST', '/shop/for-package', { tool: 'nothing' }, bea)).toMatchObject({ status: 200, text: null, problem: expect.stringMatching(/no tool with the name "nothing"/) })
    expect((await api('POST', '/nothing/look')).status).toBe(404)
  })

  test('other tools are opened alone, and another address needs a second administrator', async () => {
    const { change, passOn } = await listed('shop')
    const next = { address: urlOf('parts'), passOn, test: true, allow: { tools: ['find_order'], texts: [], prompts: ['word_a_complaint'] } }
    const changed = await save('shop', { ...next, replaces: change })
    expect(changed).toMatchObject({ status: 200, state: 'changed', secret: 'none' })
    expect(await listed('shop')).toMatchObject({ way: 'program', allow: next.allow, change: changed.number })
    // somebody who has not seen it
    expect(await save('shop', { ...next, allow: NOTHING, replaces: change })).toMatchObject({ status: 409, error: { reason: 'behind' } })
    expect(await save('shop', { ...next, address: urlOf('ledger'), signIn: { way: 'key', secret: KEY }, replaces: changed.number })).toMatchObject({ status: 200, state: 'waits', number: null, secret: 'missing' })
    expect(await listed('shop')).toMatchObject({ address: urlOf('parts') })
    expect((await program.runtime.keptSecrets.list('finance')).unused).toEqual([])
    const [waiting] = (await call(program, max, 'GET', `${AREA}/settings/proposals`)).body.proposals
    expect((await call(program, max, 'POST', `${AREA}/settings/proposals/${waiting.id}/refuse`, { reason: 'No' })).status).toBe(200)
  })

  test('a key is kept with the connection and used by the next look, and it is never in an answer, in an event or in the log', async () => {
    const seen = await save('ledger', { address: urlOf('ledger'), signIn: { way: 'key', secret: `${KEY}\n` }, allow: { ...NOTHING, tools: ['find_part'] } })
    expect(seen).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
    expect(await listed('ledger')).toMatchObject({ way: 'key', needsSecret: false })
    expect(namesOf((await api('POST', '/ledger/look')).offer)).toEqual(TOOLS)
    // without its key again, the way stays
    const again = await save('ledger', { address: urlOf('ledger'), allow: NOTHING, replaces: seen.number })
    expect(again).toMatchObject({ status: 200, secret: 'kept' })
    expect(namesOf((await api('POST', '/ledger/look')).offer)).toEqual(TOOLS)
    // another key alone is no other connection, and a wrong one is used as it was given
    const other = await save('ledger', { address: urlOf('ledger'), signIn: { way: 'key', secret: 'wrong' }, allow: NOTHING, replaces: again.number })
    expect(other).toMatchObject({ status: 200, state: 'changed', number: again.number, secret: 'kept' })
    expect(await api('POST', '/ledger/look')).toMatchObject({ offer: null, problem: { code: 'sign_in_needed' } })
    const events = await t.owner`select * from area_events`
    expect(JSON.stringify([seen, again, await listed('ledger'), events, t.lines])).not.toContain(KEY)
  })

  test('one that nobody has given its key says so, and takes it later', async () => {
    expect(await save('later', { address: urlOf('ledger'), signIn: { way: 'key', secret: null } })).toMatchObject({ status: 200, secret: 'missing' })
    expect(await listed('later')).toMatchObject({ needsSecret: true })
    expect(await api('POST', '/later/look')).toMatchObject({ status: 200, offer: null, problem: { code: 'no_secret' } })
    expect((await call(program, ada, 'PUT', `${AREA}/connections/later/secret`, { value: KEY })).status).toBe(200)
    expect(namesOf((await api('POST', '/later/look')).offer)).toEqual(TOOLS)
  })

  test('where each person signs in, the program registers when it is saved, and a person sees the tools with their own account', async () => {
    const { counts } = servers.of('tickets').signIn!
    const { service } = await look(urlOf('tickets'))
    const signIn = { way: 'person', issuer: service.issuer, client: null }
    // first everything else has to be right: the service keeps what is made there
    expect(await save('tickets', { address: urlOf('tickets'), signIn, passOn: ['authorization'] })).toMatchObject({ status: 400, error: { fields: [{ field: 'passOn.0' }] } })
    expect(await save('tickets', { address: urlOf('tickets'), signIn, replaces: 999 })).toMatchObject({ status: 409 })
    expect(counts.registrations).toBe(0)
    expect(await save('tickets', { address: urlOf('tickets'), signIn })).toMatchObject({ status: 200, state: 'changed', secret: 'none' })
    expect(counts.registrations).toBe(1)
    expect(await api('POST', '/tickets/look')).toMatchObject({ status: 200, offer: null, problem: { code: 'no_person_access' } })
    await agrees('tickets', ada)
    expect(namesOf((await api('POST', '/tickets/look')).offer)).toEqual(TOOLS)
    // nobody uses the account of somebody else, also not to look
    expect(await api('POST', '/tickets/look', undefined, max)).toMatchObject({ offer: null, problem: { code: 'no_person_access' } })
  })

  test('a name that somebody has taken away is free for a new one', async () => {
    const first = await save('novels', { address: urlOf('handbook'), signIn: { way: 'none' } })
    expect((await call(program, ada, 'POST', `${AREA}/settings/connections.novels/back`, { to: 0, replaces: first.number, reason: 'Not needed' })).status).toBe(200)
    expect(await listed('novels')).toBeUndefined()
    expect(await save('novels', { address: urlOf('handbook'), signIn: { way: 'none' }, allow: { ...NOTHING, tools: ['find_part'] } })).toMatchObject({ status: 200, state: 'changed' })
    // and one that is there is not written over by whoever has not seen it
    expect(await save('novels', { address: urlOf('handbook'), signIn: { way: 'none' } })).toMatchObject({ status: 409, error: { reason: 'behind' } })
  })

  test('a client by hand is saved with its secret, and one that the service does not know is refused in words', async () => {
    const byHand = { way: 'program', issuer: null, client: { id: BY_HAND.clientId, secret: BY_HAND.clientSecret } }
    expect(await save('warehouse', { address: urlOf('warehouse'), signIn: { ...byHand, client: null } })).toMatchObject({ status: 400, error: { fields: [{ field: 'signIn.client.id' }] } })
    expect(await save('warehouse', { address: urlOf('warehouse'), signIn: byHand })).toMatchObject({ status: 200, secret: 'kept' })
    expect(namesOf((await api('POST', '/warehouse/look')).offer)).toEqual(TOOLS)
    expect(await save('elsewhere', { address: urlOf('warehouse'), signIn: { ...byHand, issuer: 'https://login.example.com' } })).toMatchObject({ status: 409, error: { reason: 'other_service' } })
    expect(await save('nowhere', { address: urlOf('ledger'), signIn: byHand })).toMatchObject({ status: 409, error: { reason: 'no_sign_in' } })
    expect(await save('programs', { address: urlOf('tickets'), signIn: byHand })).toMatchObject({ status: 409, error: { reason: 'no_sign_in', message: expect.stringMatching(/lets no program sign in/) } })
    expect(await listed('elsewhere')).toBeUndefined()
  })
})

describe('the Runtime has another address now', () => {
  test('a server at which the program registered itself knows the new one once an administrator saves the connection again. Until then whoever is connected goes on', async () => {
    const { counts } = servers.of('tickets').signIn!
    const { service } = await look(urlOf('tickets'))
    const again = { address: urlOf('tickets'), signIn: { way: 'person', issuer: service.issuer, client: null } }
    if (!(await listed('tickets'))) await save('tickets', again)
    await agrees('tickets', ada)
    const before = counts.registrations
    await program.runtime.installation.beat()
    await program.stop()

    port = await freePort()
    const own = settingsWith()
    const file = join(t.folder, 'moved.yaml')
    writeFileSync(file, lastText)
    const said: string[] = []
    expect([await main(['recovery', 'moved', '--settings', file], { out: () => {}, err: (line) => said.push(line) }, t.env), said]).toEqual([0, []])
    program = await t.start({ parts: PARTS }, own)
    // they sign in once more, because a browser keeps a sign-in for one address
    ;[ada, max, bea] = [ada, max, bea].map(({ id, headers }): TestCaller => ({ id, headers: { cookie: headers.cookie!.replace(/^[^=]+/, cookieName(own.address)), origin: own.address.origin } })) as [TestCaller, TestCaller, TestCaller]

    expect(namesOf((await api('POST', '/tickets/look')).offer)).toEqual(TOOLS)
    // the service sends nobody to an address that it does not know
    expect((await agreesAt('tickets')).response.status).toBe(400)
    expect(await save('tickets', { ...again, replaces: (await listed('tickets')).change })).toMatchObject({ status: 200, state: 'changed', secret: 'none' })
    expect(counts.registrations).toBe(before + 1)
    await agrees('tickets', max)
    expect(namesOf((await api('POST', '/tickets/look', undefined, max)).offer)).toEqual(TOOLS)
    // it is another client now, so what the one of before got is over
    expect(await api('POST', '/tickets/look')).toMatchObject({ offer: null, problem: { code: 'no_person_access' } })
    await agrees('tickets', ada)
    expect(namesOf((await api('POST', '/tickets/look')).offer)).toEqual(TOOLS)
  })
})

describe('who may, and where', () => {
  test('an auditor and a builder see the list, only an administrator looks at another one and saves, and an area without the part hears nothing', async () => {
    expect((await api('GET', '', undefined, bea)).status).toBe(200)
    // whoever writes a package has to see what there is
    expect((await api('POST', '/shop/look', undefined, bea)).status).toBe(200)
    for (const [method, path, body] of [['POST', '/look', { address: urlOf('parts'), signIn: null }], ['PUT', '/mine', { address: urlOf('handbook'), signIn: { way: 'none' }, passOn: [], allow: NOTHING, test: false, replaces: null, reason: 'x' }]] as const) {
      expect([path, (await api(method, path, body, bea)).status]).toEqual([path, 403])
      expect([path, (await api(method, path, body, NOBODY)).status]).toEqual([path, 401])
    }
    const sue = await addPerson(program, 'Sue', { sales: ['administrator'] })
    expect(await api('GET', '', undefined, sue)).toMatchObject({ status: 404, error: { message: 'There is no such area, or you have no role in it.' } })
  })

  test('an area takes only what its settings file lets it take', async () => {
    await program.stop()
    const narrow = await t.start({ parts: PARTS }, settingsWith('    mcpServers: { offered: [linear], others: false, hosts: [127.0.0.1] }\n'))
    const { servers: offered, others, hosts } = await api('GET', '', undefined, ada, narrow)
    expect([offered.map(({ id }: { id: string }) => id), others, hosts]).toEqual([['linear'], false, ['127.0.0.1']])
    const refused = await api('POST', '/look', { address: 'https://mcp.notion.com/mcp', signIn: null }, ada, narrow)
    expect(refused).toMatchObject({ status: 400, error: { fields: [{ field: 'address', message: expect.stringMatching(/not one of the servers/) }] } })
    await narrow.stop()

    const alone = await t.start({ parts: PARTS }, settingsWith('    connections:\n      books: { kind: mcp, settings: { url: "' + urlOf('handbook') + '", sign_in: none } }\n', ['mcp']))
    const seen = await api('GET', '', undefined, ada, alone)
    expect(seen.canSave).toBe(false)
    expect(seen.connections).toEqual([expect.objectContaining({ name: 'books', from: 'file', way: 'none', allow: null, change: null })])
    expect((await api('POST', '/books/look', undefined, ada, alone)).offer.prompts).toHaveLength(1)
    expect(await api('PUT', '/mine', { address: 'https://tools.example.com/mcp', signIn: { way: 'none' }, passOn: [], allow: NOTHING, test: false, replaces: null, reason: 'x' }, ada, alone)).toMatchObject({ status: 409, error: { reason: 'only_in_file' } })
  })
})

async function agreesAt(connection: string): Promise<{ response: Response; verifier: string }> {
  const verifier = crypto.randomUUID() + crypto.randomUUID()
  const url = new URL((await program.runtime.personAccess.begin('finance', connection, { state: 's-1', challenge: createHash('sha256').update(verifier).digest('base64url') }))!)
  url.searchParams.set('made_up_answer', 'mia')
  return { response: await fetch(url, { redirect: 'manual' }), verifier }
}
async function agrees(connection: string, who: TestCaller): Promise<void> {
  const { response, verifier } = await agreesAt(connection)
  const back = new URL(response.headers.get('location')!)
  expect(await program.runtime.personAccess.complete('finance', connection, who.id, { code: back.searchParams.get('code')!, verifier, issuer: back.searchParams.get('iss') })).toEqual({ kind: 'connected' })
}
