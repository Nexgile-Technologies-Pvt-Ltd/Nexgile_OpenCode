/** Which connector belongs to a connection of an area, with the Runtime's own tables and a real database of a company. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { JsonObject, ToolCall, ToolConnector } from '../../contracts/index.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import { confirmToolChange, deleteConnection, putConnection, putPerson, putSecret, putToolChange, StoreError, type AreaTx } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { MemoryConnector } from '../../testing/index.ts'
import { connectorsOf, type Connectors } from '../index.ts'
import { callOf as httpCall, closeLedgerly, object, openLedgerly, SIGN_INS, text } from '../http/__tests__/world.ts'
import { GET, digestOf, openWorld, TOKEN, type World } from '../mcp/__tests__/world.ts'
import { closeServicely, openServicely, signInAs } from '../servicenow/__tests__/world.ts'
import { callOf as search, closeDocuments, titlesOf, World as Microsoft } from '../sharepoint/__tests__/world.ts'
import { BY_ID, SECRET, callOf, openShop, rows, type Shop } from '../sql/__tests__/world.ts'

const at = new Date('2026-12-04T10:00:00Z')
const env: Record<string, string> = { WAREHOUSE: SECRET, TOOLS: TOKEN }
let runtime: TestStore
let shop: Shop
let connectors: Connectors
let tools: World
let crm: ToolConnector
const met: string[] = []

const inSales = <T>(work: (tx: AreaTx) => Promise<T>) => runtime.store.inArea('sales', work)
const read = async (connection: string, more: Partial<ToolCall> = {}) => {
  const call = callOf(BY_ID, { id: 'r-1' }, { connection, ...more })
  const connector = await connectors.of(call.areaId, connection)
  if (!connector) return 'nobody'
  const outcome = await connector.read(call)
  return outcome.kind === 'done' ? outcome.output : outcome.code
}

beforeAll(async () => {
  ;[runtime, shop, tools] = await Promise.all([createTestStore(), openShop(), openWorld()])
  crm = new MemoryConnector()
  connectors = connectorsOf({
    store: runtime.store,
    // GTW-7 brings the real sources; here a secret of the kind "environment"
    secretOf: (areaId, name) => (areaId === 'sales' && env[name.toUpperCase()] !== undefined ? Promise.resolve({ value: env[name.toUpperCase()]!, old: null }) : Promise.reject(new Error('no such secret'))),
    toolChanged: async ({ areaId, connection, tool }) => void met.push(`${areaId} ${connection} ${tool}`),
    others: { worker: crm },
  })
  await inSales(async (tx) => {
    await putSecret(tx, { name: 'warehouse', source: 'environment', reference: 'WAREHOUSE', by: 'olivia', at })
    await putConnection(tx, { name: 'warehouse', kind: 'sql', settings: { ...shop.settings }, secret: 'warehouse', by: 'olivia', at })
    await putConnection(tx, { name: 'crm', kind: 'worker', settings: {}, by: 'olivia', at })
    await putConnection(tx, { name: 'functions', kind: 'unknown', settings: {}, by: 'olivia', at })
    await putSecret(tx, { name: 'tools', source: 'environment', reference: 'TOOLS', by: 'olivia', at })
    await putConnection(tx, { name: 'tools', kind: 'mcp', settings: tools.connection.settings as never, secret: 'tools', by: 'olivia', at })
    await putConnection(tx, { name: 'no-secret', kind: 'sql', settings: { ...shop.settings }, by: 'olivia', at })
  })
}, 60_000)
afterAll(async () => {
  await connectors?.close()
  await Promise.all([shop?.close(), tools?.close()])
  await runtime?.drop()
})

test('a connection of the kind sql reads its database', async () => {
  expect(await read('warehouse')).toEqual([{ id: 'r-1' }])
  expect(await connectors.inspectDatabase('sales', 'warehouse')).toMatchObject({ ok: true, report: { refusal: null } })
})

test('each kind has its connector, and a kind that nobody speaks has none', async () => {
  expect(await connectors.of('sales', 'crm')).toBe(crm)
  expect(await connectors.of('sales', 'functions')).toBeNull()
  expect(await connectors.of('sales', 'nothing')).toBeNull()
  expect(await read('no-secret')).toBe('no_connection')
})

test('a system that is no database is there only in an area that has the part for it, whoever asks', async () => {
  await inSales((tx) => putConnection(tx, { name: 'desk', kind: 'sql', settings: { system: 'servicenow', host: 'desk.acme.test', user: 'reader' }, secret: 'warehouse', by: 'olivia', at }))
  const asked: string[] = []
  const given = { store: runtime.store, secretOf: () => Promise.resolve({ value: 'made-up', old: null }), fetch: ((input: string | URL | Request) => { asked.push(String(input)); return Promise.reject(new TypeError('nobody is there')) }) as unknown as typeof fetch }
  const on = new Set<string>()
  const all = connectorsOf({ ...given, mayAskApps: (area) => on.has(area) })
  const look = async (from: Connectors) => [await from.of('sales', 'desk') !== null, (await from.inspectDatabase('sales', 'desk')).ok === false && ((await from.inspectDatabase('sales', 'desk')) as { code: string }).code, (await from.test({ areaId: 'sales', connection: 'desk', forPerson: null }))?.steps.find(({ question }) => question === 'reached')?.state ?? null]
  try {
    for (const from of [connectorsOf(given), all]) expect([await look(from), asked]).toEqual([[false, 'no_connection', null], []])
    on.add('sales')
    const [isThere, code] = await look(all)
    expect([isThere, code, asked.every((one) => new URL(one).host === 'desk.acme.test')]).toEqual([true, 'connection_lost', true])
    expect(asked).not.toEqual([])
    on.clear()
    asked.length = 0
    expect([await look(all), asked]).toEqual([[false, 'no_connection', null], []])
    // a database is there all the same
    expect(await all.of('sales', 'warehouse')).not.toBeNull()
  } finally {
    await all.close()
  }
})

test('a file is fetched with the connection whose address says most of its own, of those that the area names for it, and of no other kind', async () => {
  const seen: Array<{ path: string; key: string | null }> = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (seen.push({ path: new URL(request.url).pathname, key: request.headers.get('x-key') }), new Response('made up')) })
  const root = `http://127.0.0.1:${server.port}`
  const http = (name: string, url: string, header: string | null) => inSales(async (tx) => {
    if (header) await putSecret(tx, { name, source: 'environment', reference: 'TOOLS', by: 'olivia', at })
    await putConnection(tx, { name, kind: 'http', settings: { url, sign_in: header ? { header } : 'none' }, ...(header && { secret: name }), by: 'olivia', at })
  })
  env.INVOICES = 'made-up-key'
  await http('files', root, null)
  await http('invoices', `${root}/invoices`, 'X-Key')
  const get = async (from: string[], address: string) => {
    let text: string | null = null
    const result = await connectors.fetchFile({ areaId: 'sales', from, address }, async ({ bytes }) => {
      text = ''
      for await (const part of bytes) text += new TextDecoder().decode(part)
    })
    return { result, text: text as string | null }
  }
  expect(await get(['files', 'invoices'], `${root}/invoices/a.pdf`)).toEqual({ result: { ok: true }, text: 'made up' })
  expect(await get(['files', 'invoices'], `${root}/letters/a.pdf`)).toEqual({ result: { ok: true }, text: 'made up' })
  expect(seen).toEqual([{ path: '/invoices/a.pdf', key: 'made-up-key' }, { path: '/letters/a.pdf', key: null }])
  // not named for it, no address of a connection, no HTTP, and no connection at all
  for (const [from, address] of [[['invoices'], `${root}/letters/a.pdf`], [[], `${root}/a`], [['crm', 'warehouse', 'nothing'], `${root}/a`], [['files'], 'http://169.254.169.254/latest']] as const) expect(await get([...from], address)).toEqual({ result: null, text: null })
  expect(seen).toHaveLength(2)
  await server.stop(true)
})

describe('a read in the name of a person', () => {
  const [mia, ben, nora] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const now = (id: string, email: string | null) => runtime.store.asAdministrator((tx) => putPerson(tx, { id, issuer: 'https://id.example.com', subject: `subject-of-${id}`, email, name: 'Mia Member', at }))
  const columns = { id: 'id' }
  const ways: Record<string, Partial<ToolCall>> = {
    column: { operation: { table: 'shop.open_notes', columns, person: { column: 'owner' }, limit: 10 } },
    'rules of the database': { operation: { table: 'shop.tickets', columns, person: 'row_rules', order: [{ column: 'id', direction: 'up' }], limit: 100 } },
    query: { operation: { query: 'select id from shop.open_notes where owner = :for_person', person: 'in_query', limit: 10 } },
  }
  const rowsOf = (way: string, forPerson: string) => read('warehouse', { ...ways[way], input: {}, forPerson, outputSchema: rows({ id: { type: 'integer' } }) })
  beforeAll(async () => {
    await now(mia, 'mia@acme.test')
    await now(ben, 'ben@acme.test')
    await now(nora, null)
  })

  test.each(Object.keys(ways))('gives the database the address of the person: %s', async (way) => {
    const [ofMia, ofBen] = [await rowsOf(way, mia), await rowsOf(way, ben)]
    const owned = async (owner: string) => (await shop.admin.query(`select id from shop.${way === 'rules of the database' ? 'tickets' : 'open_notes'} where owner = $1 order by id`, [owner])).rows
    expect(ofMia).toEqual(await owned('mia@acme.test'))
    expect(ofBen).toEqual(await owned('ben@acme.test'))
    expect([ofMia, ofBen].map((found) => (found as unknown[]).length > 0)).toEqual([true, true])
  })

  test('is refused before the database is asked when the person has no address, or is nobody', async () => {
    for (const way of Object.keys(ways)) expect(await rowsOf(way, nora)).toBe('no_address')
    expect(await rowsOf('column', 'mia@acme.test')).toBe('no_address')
    // this connection has no password, which nobody has looked for yet
    expect(await read('no-secret', { ...ways.column, input: {}, forPerson: nora })).toBe('no_address')
  })

  test('takes the address that the sign-in service gives now', async () => {
    await now(nora, 'mia@acme.test')
    expect(await rowsOf('column', nora)).toEqual(await rowsOf('column', mia))
    await now(nora, null)
    expect(await rowsOf('column', nora)).toBe('no_address')
  })
})

test('another area does not reach the connection', async () => {
  expect(await connectors.of('finance', 'warehouse')).toBeNull()
  // also when somebody asks the connector itself
  const sql = (await connectors.of('sales', 'warehouse'))!
  expect(await sql.read(callOf(BY_ID, { id: 'r-1' }, { areaId: 'finance' }))).toMatchObject({ kind: 'not_sent', code: 'no_connection' })
})

test('a secret that cannot be read, changed settings and a deleted connection hold for the next read, without a restart', async () => {
  delete env.WAREHOUSE
  expect(await read('warehouse')).toBe('no_settings')
  env.WAREHOUSE = SECRET
  expect(await read('warehouse')).toEqual([{ id: 'r-1' }])
  await inSales((tx) => putConnection(tx, { name: 'warehouse', kind: 'sql', settings: { ...shop.settings, database: 'nothing_here' }, secret: 'warehouse', by: 'olivia', at }))
  expect(await read('warehouse')).toBe('no_login')
  await inSales((tx) => putConnection(tx, { name: 'warehouse', kind: 'sql', settings: { ...shop.settings }, secret: 'warehouse', by: 'olivia', at }))
  expect(await read('warehouse')).toEqual([{ id: 'r-1' }])
  await inSales((tx) => deleteConnection(tx, 'warehouse'))
  expect(await read('warehouse')).toBe('nobody')
})

test('a connection of the kind mcp calls the approved tool, and one that its owner has confirmed', async () => {
  const call = async (more: Partial<ToolCall> = {}) => {
    const outcome = await (await connectors.of('sales', 'tools'))!.read({ ...(await tools.call(GET, { id: 'r-1' })), areaId: 'sales', ...more })
    return outcome.kind === 'done' ? outcome.output : `${outcome.kind} ${outcome.code}`
  }
  const record = { id: 'r-1', name: 'Ada ✓ 你好' }
  expect(await call()).toEqual(record)
  expect(await connectors.lookAtTools('sales', 'tools')).toMatchObject({ ok: true, tools: [{ definition: { name: 'get_record' } }, { definition: { name: 'add_record' } }] })
  expect(met).toEqual([])

  const other = { ...GET, description: 'Gives one record, or two.' }
  const pinned = { operation: { tool: GET.name, digest: await digestOf(other) } }
  expect(await call(pinned)).toBe('refused tool_changed')
  expect(met).toEqual(['sales tools get_record'])
  const change = { package: 'refunds', entry: 'read/record', connection: 'tools', tool: GET.name, pinnedDigest: await digestOf(other), owner: 'finance-head', seenAt: at }
  await inSales(async (tx) => {
    await putToolChange(tx, { ...change, kind: 'changed', seenDigest: await digestOf(GET) })
    await confirmToolChange(tx, { package: 'refunds', entry: 'read/record', seenDigest: await digestOf(GET), by: 'fred', at })
  })
  expect(await call(pinned)).toEqual(record)

  // the account of the connection never stands in for a person
  expect(await call({ forPerson: 'ada' })).toBe('not_sent bad_connection')
  delete env.TOOLS
  expect(await call()).toBe('not_sent no_settings')
  expect(await connectors.lookAtTools('sales', 'tools')).toMatchObject({ ok: false, code: 'no_settings' })
  expect(await connectors.lookAtTools('finance', 'tools')).toMatchObject({ ok: false, code: 'no_connection' })
})

test('a connection of the kind http calls the service at its address, with the secret of the area', async () => {
  const world = await openLedgerly({ customers: [{ id: 'c-1' }], invoices: [{ id: 'i-1', customerId: 'c-1', total: '10.00' }] })
  env.LEDGER = SIGN_INS.header.secret
  await inSales(async (tx) => {
    await putSecret(tx, { name: 'ledger', source: 'environment', reference: 'LEDGER', by: 'olivia', at })
    await putConnection(tx, { name: 'ledger', kind: 'http', settings: { url: world.urls.ledgerly, sign_in: SIGN_INS.header.sign_in() }, secret: 'ledger', by: 'olivia', at })
  })
  const invoice = async (more: Partial<ToolCall> = {}) => {
    const outcome = await (await connectors.of('sales', 'ledger'))!.read(httpCall({ method: 'GET', path: '/invoices/{id}' }, { id: 'i-1' }, { areaId: 'sales', outputSchema: object({ refundable: text() }), ...more }))
    return outcome.kind === 'done' ? outcome.output : `${outcome.kind} ${outcome.code}`
  }
  expect(await invoice()).toEqual({ refundable: '10.00' })
  expect(await invoice({ forPerson: 'ada' })).toBe('not_sent bad_connection')
  expect(await invoice({ areaId: 'finance' })).toBe('not_sent no_connection')
  // the other connectors do not take its connection
  expect(await (await connectors.of('sales', 'tools'))!.read({ ...(await tools.call(GET, { id: 'r-1' })), areaId: 'sales', connection: 'ledger' })).toMatchObject({ kind: 'not_sent', code: 'no_connection' })
  env.LEDGER = 'an old key'
  expect(await invoice()).toBe('refused sign_in_needed')
  delete env.LEDGER
  expect(await invoice()).toBe('not_sent no_settings')
  await closeLedgerly()
})

test('a ready system asks a person first where its catalogue says so, and the area can let it go action by action', async () => {
  const settings = (asks_nobody?: string[]) => ({ app: 'github', sign_in: 'key', ...(asks_nobody && { asks_nobody }) })
  const save = (more?: string[]) => inSales((tx) => putConnection(tx, { name: 'code', kind: 'app', settings: settings(more), by: 'olivia', at }))
  const why = async (action: string) => (await connectors.of('sales', 'code'))!.asksFirst!({ operation: { app: 'github', action, version: '1' }, input: { repo: 'acme/shop', release: '7' } })
  await save()
  expect([await why('publish-release'), await why('delete-release-draft')]).toEqual([['public'], ['deletes']])
  // the next call sees it, without a restart
  await save(['publish-release'])
  expect([await why('publish-release'), await why('delete-release-draft')]).toEqual([[], ['deletes']])
  await save()
  expect(await why('publish-release')).toEqual(['public'])
})

test('a ready mailbox says who reads whose address, whose it is itself, and an administrator who lets its mails go is asked nothing about it', async () => {
  const settings = (asks_nobody?: string[]) => ({ app: 'google-workspace', sign_in: { service_account: { acts_for: ['Post@acme.test', 'mia@acme-group.test'] } }, ...(asks_nobody && { asks_nobody }) })
  const save = (more?: string[]) => inSales((tx) => putConnection(tx, { name: 'post', kind: 'app', settings: settings(more), by: 'olivia', at }))
  const mail = (input: JsonObject, values?: JsonObject) => ({ operation: { app: 'google-workspace', action: 'send-mail', version: '1', ...(values && { values }) }, input: { subject: 'Your lamps', text: 'On their way.', ...input } })
  await save()
  const post = (await connectors.of('sales', 'post'))!
  const all = { to: ['Mara@hill.test'], cc: ['bo@harbour.test'], bcc: ['cleo@gmail.com'] }
  expect(post.seeEachOther!(mail(all))).toEqual({ addresses: ['mara@hill.test', 'bo@harbour.test'], ours: ['post@acme.test', 'mia@acme-group.test'] })
  expect(post.asksFirst!(mail(all))).toEqual(['strangers'])
  // by the names of the action, also where the package writes some of them down itself
  expect(post.seeEachOther!(mail({ whom: 'mara@hill.test' }, { to: ['${input.whom}'], cc: ['office@acme.test'] }))).toMatchObject({ addresses: ['mara@hill.test', 'office@acme.test'] })
  // what cannot be sent is told by the call itself
  expect(post.seeEachOther!(mail({ to: 'nobody' }))).toMatchObject({ addresses: [] })
  await save(['send-mail'])
  expect((await connectors.of('sales', 'post'))!.asksFirst!(mail(all))).toEqual([])
})

test('what nobody can ever bring back asks a person first, also where a row of the store says something else', async () => {
  // the way of the settings refuses it, so this one was written past it
  await inSales((tx) => putConnection(tx, { name: 'crm', kind: 'app', settings: { app: 'hubspot', sign_in: 'key', asks_nobody: ['forget-person', 'send-marketing-email'] }, by: 'olivia', at }))
  const crm = (await connectors.of('sales', 'crm'))!
  expect(crm.asksFirst!({ operation: { app: 'hubspot', action: 'forget-person', version: '1' }, input: { contact: '7' } })).toEqual(['for_good'])
  expect(crm.asksFirst!({ operation: { app: 'hubspot', action: 'send-marketing-email', version: '1' }, input: { email: '7' } })).toEqual([])
})

test('the secret of before is shown to a system only where the settings of now let two be right: never as a second password of one account', async () => {
  const shown: string[] = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (shown.push(request.headers.get('authorization') ?? ''), new Response('{}', { status: 401 })) })
  const both = connectorsOf({ store: runtime.store, secretOf: () => Promise.resolve({ value: 'new-one', old: { value: 'old-one', used() {} } }), toolChanged: () => Promise.resolve() })
  const call = httpCall({ method: 'GET', path: '/invoices' }, {}, { areaId: 'sales', connection: 'two-ways' })
  const ask = async (signIn: unknown) => {
    shown.length = 0
    await inSales((tx) => putConnection(tx, { name: 'two-ways', kind: 'http', settings: { url: `http://127.0.0.1:${server.port}`, sign_in: signIn } as never, secret: 'tools', by: 'olivia', at }))
    await (await both.of('sales', 'two-ways'))!.read(call)
    return shown
  }
  try {
    expect(await ask('bearer')).toEqual(['Bearer new-one', 'Bearer old-one'])
    expect(await ask({ basic: { user: 'agents' } })).toEqual([`Basic ${btoa('agents:new-one')}`])
  } finally {
    await both.close()
    await server.stop(true)
    await inSales((tx) => deleteConnection(tx, 'two-ways'))
  }
})

test('a connection on which people sign in themselves gets the token of the person, and without that part nothing', async () => {
  const world = await openLedgerly({ customers: [{ id: 'c-1' }], invoices: [{ id: 'i-1', customerId: 'c-1', total: '10.00' }] })
  const person = { authorize_url: `${world.urls.ledgerly}/authorize`, token_url: `${world.urls.ledgerly}/token`, client_id: 'agents' }
  env.CLIENT = 'the secret of the client'
  await inSales(async (tx) => {
    await putSecret(tx, { name: 'client', source: 'environment', reference: 'CLIENT', by: 'olivia', at })
    await putConnection(tx, { name: 'own-ledger', kind: 'http', settings: { url: world.urls.ledgerly, sign_in: { person } }, secret: 'client', by: 'olivia', at })
  })
  const seen: string[] = []
  const withPeople = connectorsOf({
    store: runtime.store,
    secretOf: () => Promise.reject(new Error('the secret of the client is not for a call')),
    people: { tokenOf: async (areaId, connection, personId, refused) => (seen.push(`${areaId} ${connection} ${personId} ${refused}`), 'a token that the system does not know') },
  })
  const read = async (from: Connectors, forPerson: string | null) => {
    const outcome = await (await from.of('sales', 'own-ledger'))!.read(httpCall({ method: 'GET', path: '/invoices/{id}' }, { id: 'i-1' }, { areaId: 'sales', connection: 'own-ledger', forPerson }))
    return outcome.kind === 'done' ? outcome.output : `${outcome.kind} ${outcome.code}`
  }
  // the system refuses the token: it is asked for once more, with the one that was refused
  expect(await read(withPeople, 'ada')).toBe('refused sign_in_needed')
  expect(seen).toEqual(['sales own-ledger ada undefined', 'sales own-ledger ada a token that the system does not know'])
  expect(await read(withPeople, null)).toBe('not_sent bad_connection')
  expect(await read(connectors, 'ada')).toBe('not_sent no_secret')
  expect(seen).toHaveLength(2)
  await withPeople.close()
  await closeLedgerly()
})

test('a connection of the kind servicenow reads its instance, with the account of the area', async () => {
  const world = await openServicely()
  const { sign_in, secret } = signInAs('svc.agents')
  env.DESK = secret
  await inSales(async (tx) => {
    await putSecret(tx, { name: 'desk', source: 'environment', reference: 'DESK', by: 'olivia', at })
    await putConnection(tx, { name: 'desk', kind: 'servicenow', settings: { url: world.urls.servicely, sign_in }, secret: 'desk', by: 'olivia', at })
  })
  const operation = { table: 'incident', columns: { number: 'number' }, where: [{ column: 'number', is: 'equals', value: 'INC0010001' }], limit: 1 }
  const plain = { operation, outputSchema: null }
  expect(await read('desk', plain)).toEqual([{ number: 'INC0010001' }])
  expect(await read('desk', { ...plain, forPerson: 'ada' })).toBe('bad_connection')
  delete env.DESK
  expect(await read('desk', plain)).toBe('no_settings')
  await closeServicely()
})

test('a connection of the kind sharepoint reads as the person, with their token, and never for nobody', async () => {
  const world = await Microsoft.open()
  world.library.addFile('Lamps.txt', 'The lantern is green.')
  world.library.addFile('Prices.txt', 'The lantern costs one.')
  world.library.permissions('Prices.txt', [{ person: world.mia }])
  await inSales(async (tx) => {
    await putSecret(tx, { name: 'handbook', source: 'environment', reference: 'HANDBOOK', by: 'olivia', at })
    await putConnection(tx, { name: 'handbook', kind: 'sharepoint', settings: world.settings, secret: 'handbook', by: 'olivia', at })
  })
  const withPeople = connectorsOf({
    store: runtime.store,
    secretOf: () => Promise.reject(new Error('the secret of the client is not for a call')),
    // the first token has ended
    people: { tokenOf: async (_area, _connection, personId, refused) => (refused === undefined ? 'made-up-old-token' : world.tokens.get(personId)!) },
    fetch: world.fetch,
  })
  const ask = async (from: Connectors, forPerson: string | null, areaId = 'sales') => {
    const outcome = await (await from.of('sales', 'handbook'))!.read(search('lantern', { areaId, forPerson }))
    return outcome.kind === 'done' ? titlesOf(outcome) : `${outcome.kind} ${outcome.code}`
  }
  expect(await ask(withPeople, 'mia')).toEqual(['Lamps.txt', 'Prices.txt'])
  expect(await ask(withPeople, 'victor')).toEqual(['Lamps.txt'])
  expect(await ask(withPeople, null)).toBe('not_sent bad_connection')
  expect(await ask(withPeople, 'mia', 'finance')).toBe('not_sent no_connection')
  expect(await ask(connectors, 'mia')).toBe('not_sent no_secret')
  await withPeople.close()
  await closeDocuments()
})

test('the database or the key service is away: each kind says that this passes, and a mistake does not pass', async () => {
  const url = 'https://nobody.example.com'
  const person = { person: { authorize_url: `${url}/authorize`, token_url: `${url}/token`, client_id: 'agents' } }
  const kinds = { sql: { ...shop.settings }, mcp: tools.connection.settings, http: { url, sign_in: 'bearer' }, servicenow: { url, sign_in: signInAs('svc.agents').sign_in }, sharepoint: { tenant: 'contoso', sites: [url], sign_in: person } }
  await inSales(async (tx) => {
    await putSecret(tx, { name: 'far', source: 'environment', reference: 'FAR', by: 'olivia', at })
    for (const [kind, settings] of Object.entries(kinds)) await putConnection(tx, { name: `far-${kind}`, kind, settings: settings as never, secret: 'far', by: 'olivia', at })
  })
  let why: Error
  const reject = () => Promise.reject(why)
  const far = connectorsOf({ store: runtime.store, secretOf: reject, people: { tokenOf: reject } })
  const calls: Record<keyof typeof kinds, ToolCall> = {
    sql: callOf(BY_ID, { id: 'r-1' }),
    mcp: await tools.call(GET, { id: 'r-1' }),
    http: httpCall({ method: 'GET', path: '/invoices/{id}' }, { id: 'i-1' }),
    servicenow: callOf(BY_ID, {}, { operation: { table: 'incident', columns: { number: 'number' }, where: [], limit: 1 }, outputSchema: null }),
    sharepoint: search('lantern', { forPerson: 'mia' }),
  }
  const heard = async () => {
    const outcomes = await Promise.all(Object.entries(calls).map(async ([kind, call]) => (await far.of('sales', `far-${kind}`))!.read({ ...call, areaId: 'sales', connection: `far-${kind}` })))
    expect(JSON.stringify(outcomes)).not.toContain('vault.internal')
    return new Set(outcomes.map((outcome) => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)))
  }
  for (const [error, says] of [
    [new StoreError('unreachable', 'vault.internal does not answer'), 'not_sent settings_away'],
    [new StoreError('busy', 'vault.internal'), 'not_sent settings_away'],
    [new SecretUnreadable('away', 'vault.internal does not answer'), 'not_sent settings_away'],
    [new SecretUnreadable('not_there', 'vault.internal has none'), 'not_sent no_settings'],
    [new SecretUnreadable('not_allowed', 'vault.internal says no'), 'not_sent no_settings'],
    [new Error('vault.internal'), 'not_sent no_settings'],
  ] as const) {
    why = error
    expect([error.message, await heard()]).toEqual([error.message, new Set([says])])
  }
  await far.close()
})
