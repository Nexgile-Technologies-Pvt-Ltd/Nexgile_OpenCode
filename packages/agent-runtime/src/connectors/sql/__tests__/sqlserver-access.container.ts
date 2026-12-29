/**
 * How a connection signs in to SQL Server and Azure SQL without a password of the database: with an identity of Microsoft Entra, and with a Windows account by
 * Kerberos. The server is a real one behind a door that looks at the token or at the proof (`testing/tds-door.ts`): `bun run test:sqlserver`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { type MadeUpAzure, startAzure } from '../../../testing/azure-identity.ts'
import { makeCertificates } from '../../../testing/databases.ts'
import { startKerberos, type TestKerberos } from '../../../testing/kerberos.ts'
import { startSqlServer, type TestSqlServer } from '../../../testing/sqlserver.ts'
import { openTdsDoor, type TdsDoor } from '../../../testing/tds-door.ts'
import { createSqlConnector, type SqlConnector, type SqlConnectorOptions } from '../index.ts'
import { openSqlServerShop, type SqlServerShop } from './sqlserver-world.ts'
import { codeOf, idsOf } from './system-tests.ts'
import { callOf } from './world.ts'

const ALL = ['r-1', 'r-2', 'r-3']
const ORDERS: JsonObject = { table: 'shop.orders', columns: { id: 'order_no' }, order: [{ column: 'order_no', direction: 'up' }], limit: 10 }
const TICKETS: JsonObject = { table: 'shop.tickets', columns: { id: 'id', owner: 'owner' }, order: [{ column: 'id', direction: 'up' }], limit: 100, person: 'row_rules' }
const [mia, ben] = ['mia@acme.test', 'ben@acme.test']
const TENANT = 'acme.test'
const RESOURCE = { tenant: TENANT, audiences: ['https://database.windows.net'], roles: ['database'], takesKeys: false }

let server: TestSqlServer
let shop: SqlServerShop
let folder: string
let azure: MadeUpAzure
let door: TdsDoor
let kerberos: TestKerberos
let keysOfService: string
/** The clock of the Runtime and of Azure. */
let ahead = 0
const now = () => new Date(Date.now() + ahead)
const said: string[] = []
const open: SqlConnector[] = []
const file = (name: string) => readFileSync(join(folder, name), 'utf8')
const doorTo = (one: MadeUpAzure) => openTdsDoor({ server: { host: shop.settings.host, port: shop.settings.port! }, certificate: { cert: file('server.pem'), key: file('server.key') }, azure: one, kerberos: (proof) => kerberos.look(keysOfService)(proof) })

beforeAll(async () => {
  server = await startSqlServer()
  ;[shop, folder, azure, kerberos] = await Promise.all([openSqlServerShop(server), makeCertificates(), startAzure(RESOURCE, now), startKerberos()])
  door = await doorTo(azure)
  keysOfService = await kerberos.account(`MSSQLSvc/localhost:${door.port}`)
}, 200_000)
/** The environment of the Runtime is its own again after each test. */
const ENV = ['IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'KRB5_CONFIG', 'KRB5CCNAME', 'KRB5_CLIENT_KTNAME'] as const
const envBefore = ENV.map((name) => [name, process.env[name]] as const)
afterEach(() => {
  for (const connector of open.splice(0)) connector.close()
  for (const [name, value] of envBefore) if (value === undefined) delete process.env[name]; else process.env[name] = value
  azure.identities.splice(0)
  azure.clients.splice(0)
  azure.faults.splice(0)
  azure.life = 3_600
  door.refuses.splice(0)
  ahead = 0
})
afterAll(async () => {
  await door?.close()
  await azure?.close()
  await kerberos?.stop()
  await shop?.close()
  await server?.stop()
  if (folder) rmSync(folder, { recursive: true, force: true })
}, 60_000)

const settingsFor = (way: string, more: JsonObject = {}): JsonObject => ({ system: 'sqlserver', host: 'localhost', port: door.port, database: shop.settings.database, sign_in: way, person_setting: 'app.person', ca: file('ca.pem'), ...more })
/** A connector that knows nothing yet. Everything that it says is looked at in the end. */
function reader(settings: JsonObject, secret = '', more: Partial<SqlConnectorOptions> = {}): { connector: SqlConnector; read(operation?: JsonObject, more?: Parameters<typeof callOf>[2]): Promise<ToolOutcome>; test(): ReturnType<SqlConnector['test']> } {
  const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password: secret }), now, ...more })
  open.push(connector)
  const heard = <T>(what: T): T => { said.push(JSON.stringify(what)); return what }
  return { connector, read: async (operation = ORDERS, call = {}) => heard(await connector.read(callOf(operation, {}, { outputSchema: null, timeoutMs: 10_000, ...call }))), test: async () => heard(await connector.test({ areaId: 'sales', connection: 'warehouse' })) }
}
/** An identity with an account of the database that may read. */
async function anIdentity(name = 'nexgile-agents'): Promise<{ clientId: string; name: string; tenant: string; roles: string[] }> {
  const clientId = crypto.randomUUID()
  const { user } = await shop.login(`e_${randomBytes(3).toString('hex')}`)
  for (const table of ['tickets', 'orders (order_no, code, buyer_mail, country, amount)']) await shop.run(`grant select on shop.${table.replace(/ \(.*/, '')}${/ \(.*/.exec(table)?.[0] ?? ''} to ${user}`)
  await shop.run(`grant view definition on object::rules.tickets to ${user}`)
  door.accounts.set(clientId, { user, password: shop.secret })
  return { clientId, name, tenant: TENANT, roles: ['database'] }
}
const onMachine = () => Object.assign(process.env, azure.appEnv)
const linesOf = ({ steps }: Awaited<ReturnType<SqlConnector['test']>>) => Object.fromEntries(steps.map(({ question, state }) => [question, state]))

describe('Microsoft Entra', () => {
  test('with the identity of the machine: nothing is stored, two people see their own rows, and the test tries to write', async () => {
    onMachine()
    const who = await anIdentity()
    azure.identities.push(who)
    const { read, test: tryOut } = reader(settingsFor('machine'))
    expect(idsOf(await read())).toEqual(ALL)
    const [forMia, forBen] = [await read(TICKETS, { forPerson: mia }), await read(TICKETS, { forPerson: ben })]
    expect([forMia, forBen].map((one) => (one.kind === 'done' ? [...new Set((one.output as Array<{ owner: string }>).map(({ owner }) => owner))] : one))).toEqual([[mia], [ben]])
    expect(codeOf(await read({ ...ORDERS, person: 'row_rules' }, { forPerson: mia }))).toBe('refused no_row_rules')
    expect(await tryOut()).toMatchObject({ ok: true, steps: [{ state: 'yes' }, { state: 'yes' }, { state: 'yes' }, { state: 'yes' }, { question: 'no_write', state: 'yes', message: 'It can only read. The server refused to make a table.' }] })
    // a token for many reads
    expect(door.cameIn.every((one) => one === who.clientId)).toBe(true)
  }, 30_000)

  test('a service principal with a secret, and with a certificate whose key has a password', async () => {
    const who = { ...(await anIdentity()), secret: `Client-${randomBytes(9).toString('hex')}` }
    azure.clients.push(who)
    const settings = settingsFor('oauth', { tenant: TENANT, client_id: who.clientId, sign_in_url: azure.service.url })
    expect(idsOf(await reader(settings, who.secret).read())).toEqual(ALL)
    const wrong = await reader(settings, 'Client-another').read()
    expect(wrong).toMatchObject({ kind: 'refused', code: 'no_login', message: expect.stringContaining('AADSTS7000215') })

    const other = { ...(await anIdentity()), certificate: file('client.pem') }
    azure.clients.push(other)
    const locked = `Key${randomBytes(6).toString('hex')}`
    const made = Bun.spawnSync(['openssl', 'pkcs8', '-topk8', '-v2', 'aes-256-cbc', '-in', join(folder, 'client.key'), '-passout', 'env:LOCKED'], { env: { ...process.env, LOCKED: locked } })
    const byCertificate = settingsFor('certificate', { tenant: TENANT, client_id: other.clientId, sign_in_url: azure.service.url })
    const secretOf = (key: string, more: JsonObject = {}) => JSON.stringify({ certificate: `${file('client.pem')}\n${key}`, ...more })
    expect(idsOf(await reader(byCertificate, secretOf(made.stdout.toString(), { certificate_password: locked })).read())).toEqual(ALL)
    expect(idsOf(await reader(byCertificate, secretOf(file('client.key'))).read())).toEqual(ALL)
    expect(await reader(byCertificate, secretOf(made.stdout.toString(), { certificate_password: 'another' })).read()).toMatchObject({ kind: 'refused', code: 'no_login' })
    expect(await reader(byCertificate, 'only-a-word').read()).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
  }, 30_000)

  test('one of several identities is named by its client id, and the words for an administrator name the place', async () => {
    onMachine()
    const none = await reader(settingsFor('machine')).test()
    expect([none.code, linesOf(none)]).toEqual(['no_login', { reached: 'yes', certificate: 'not_tested', sign_in: 'no', can_read: 'not_tested', no_write: 'not_tested' }])
    const [first, second] = [await anIdentity('first'), await anIdentity('second')]
    azure.identities.push(first, second)
    expect(await reader(settingsFor('machine')).read()).toMatchObject({ kind: 'refused', code: 'no_login', message: expect.stringContaining('name one by its client id, as in "client_id"') })
    door.cameIn.splice(0)
    expect(idsOf(await reader(settingsFor('machine', { client_id: second.clientId })).read())).toEqual(ALL)
    expect(door.cameIn).toEqual([second.clientId])
  }, 30_000)

  test('an identity without a user in the database is told by its name, with what an administrator writes', async () => {
    onMachine()
    const who = await anIdentity('nexgile agents')
    azure.identities.push(who)
    door.accounts.delete(who.clientId)
    const done = await reader(settingsFor('machine')).test()
    expect([linesOf(done), done.message]).toEqual([{ reached: 'yes', certificate: 'yes', sign_in: 'no', can_read: 'not_tested', no_write: 'not_tested' }, expect.stringContaining(`("nexgile agents", client id ${who.clientId}). The database needs a user for it, made with "create user [its name] from external provider".`)])
  }, 30_000)

  test('the firewall of Azure is told as such, and a database that is busy is asked again', async () => {
    onMachine()
    azure.identities.push(await anIdentity())
    door.refuses.push({ number: 40615, message: "Cannot open server 'acme' requested by the login. Client with IP address '203.0.113.7' is not allowed to access the server." })
    const closed = await reader(settingsFor('machine')).read()
    expect(closed).toMatchObject({ kind: 'refused', code: 'no_login', message: expect.stringContaining('firewall') })
    expect(JSON.stringify(closed)).not.toContain('203.0.113.7')
    door.refuses.push({ number: 40613, message: 'Database is not currently available.' })
    expect(idsOf(await reader(settingsFor('machine')).read())).toEqual(ALL)
  }, 30_000)

  test('tokens that an administrator took back are renewed once, and a token never travels in the open', async () => {
    onMachine()
    azure.identities.push(await anIdentity())
    const { read } = reader(settingsFor('machine'))
    expect(idsOf(await read())).toEqual(ALL)
    const before = azure.given.length
    azure.revoke()
    expect(idsOf(await read())).toEqual(ALL)
    expect(azure.given.length).toBe(before + 1)
    for (const way of ['machine', 'oauth', 'certificate']) {
      const more: JsonObject = way === 'machine' ? {} : { tenant: TENANT, client_id: 'someone' }
      expect(await reader(settingsFor(way, { ...more, tls: 'off' }), 'x').read()).toMatchObject({ kind: 'not_sent', code: 'bad_connection', message: expect.stringContaining('only travels on an encrypted connection') })
    }
    expect(door.heard()).not.toContain('eyJ')
  }, 30_000)

  test('0 of the reads of two hours fail because a token ran out, with a clock that runs fast', async () => {
    onMachine()
    azure.identities.push(await anIdentity())
    const { read } = reader(settingsFor('machine', { at_once: 3 }))
    const given = azure.given.length
    const failed: string[] = []
    let reads = 0
    // two hours in twelve seconds. Azure and the door see the same clock, and the door ends a connection with its token
    const begin = Date.now()
    const clock = setInterval(() => (ahead = (Date.now() - begin) * 600), 5)
    try {
      while (ahead < 2 * 3_600_000) {
        const outcomes = await Promise.all(Array.from({ length: 4 }, () => read()))
        reads += outcomes.length
        failed.push(...outcomes.filter((one) => one.kind !== 'done').map(codeOf))
      }
    } finally {
      clearInterval(clock)
    }
    expect({ failed, isMany: reads > 200 }).toEqual({ failed: [], isMany: true })
    expect(azure.given.length - given).toBeGreaterThanOrEqual(3)
    expect(azure.given.length - given).toBeLessThanOrEqual(6)
  }, 40_000)

  test('while the identity service is away, reads with a token go on, and a new sign-in waits up to its limit', async () => {
    onMachine()
    azure.identities.push(await anIdentity())
    const before = reader(settingsFor('machine'))
    expect(idsOf(await before.read())).toEqual(ALL)
    let isAway = true
    const fetch: SqlConnectorOptions['fetch'] = (input, init) => (isAway ? Promise.reject(Object.assign(new Error('away'), { code: 'ECONNREFUSED' })) : globalThis.fetch(input, init))
    const fresh = reader(settingsFor('machine'), '', { fetch })
    const begin = performance.now()
    const late = await fresh.read(ORDERS, { timeoutMs: 1_500 })
    expect(performance.now() - begin).toBeGreaterThan(1_300)
    expect(late).toMatchObject({ kind: 'not_sent', code: expect.stringMatching(/^(timeout|sign_in_not_possible)$/) })
    expect(idsOf(await before.read())).toEqual(ALL)
    // it comes back while a read waits
    const waits = fresh.read(ORDERS, { timeoutMs: 20_000 })
    await Bun.sleep(1_000)
    isAway = false
    expect(idsOf(await waits)).toEqual(ALL)
    // a token ends while the service is away: whoever needs it waits, too
    azure.life = 100
    azure.faults.push(...Array.from({ length: 3 }, () => ({ status: 503 })))
    ahead += 2 * 3_600_000
    expect(idsOf(await before.read(ORDERS, { timeoutMs: 20_000 }))).toEqual(ALL)
  }, 60_000)
})

describe('Kerberos', () => {
  const asks = async (env: Record<string, string>) => { Object.assign(process.env, env); return reader(settingsFor('kerberos')) }
  /** A Windows account of the domain with an account of the database that may read. */
  async function anAccount(): Promise<{ name: string; keys: string }> {
    const name = `agents-${randomBytes(3).toString('hex')}`
    const { clientId } = await anIdentity()
    door.accounts.set(`${name}@${kerberos.realm}`, door.accounts.get(clientId)!)
    return { name, keys: await kerberos.account(name) }
  }

  test('with the ticket of the machine, and with a file of keys from which it gets one by itself', async () => {
    const { name, keys } = await anAccount()
    door.cameIn.splice(0)
    const byTicket = await asks(kerberos.env({ ticket: await kerberos.ticket(name, keys) }))
    expect(idsOf(await byTicket.read())).toEqual(ALL)
    expect(await byTicket.read(TICKETS, { forPerson: mia })).toMatchObject({ kind: 'done' })
    expect(await byTicket.test()).toMatchObject({ ok: true })
    const byKeys = await asks(kerberos.env({ keys }))
    expect(idsOf(await byKeys.read())).toEqual(ALL)
    expect(new Set(door.cameIn)).toEqual(new Set([`${name}@${kerberos.realm}`]))
  }, 60_000)

  test('each thing that can be wrong has its own words, and a machine for tickets that is away is asked again', async () => {
    const { name, keys } = await anAccount()
    const messageOf = async (env: Record<string, string>, more: JsonObject = {}) => { Object.assign(process.env, env); const outcome = await reader(settingsFor('kerberos', more)).read(ORDERS, { timeoutMs: 4_000 }); return outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}: ${outcome.message}` }
    expect(await messageOf(kerberos.env())).toStartWith('refused no_login: This machine has no ticket of Kerberos.')
    const ticket = await kerberos.ticket(name, keys)
    expect(await messageOf(kerberos.env({ ticket }), { service_name: 'MSSQLSvc/nobody.acme.test:1433' })).toStartWith('refused no_login: Kerberos does not know the service "MSSQLSvc/nobody.acme.test:1433".')
    expect(await messageOf({ ...kerberos.env({ ticket }), KRB5_CONFIG: '/nowhere/krb5.conf' })).toStartWith('refused no_login: ')
    const short = await kerberos.ticket(name, keys, '1s')
    await Bun.sleep(2_500)
    expect(await messageOf(kerberos.env({ ticket: short }))).toStartWith('refused no_login: The ticket of Kerberos on this machine has ended.')
    // an account that the database does not know
    door.accounts.delete(`${name}@${kerberos.realm}`)
    expect(await messageOf(kerberos.env({ ticket }))).toMatch(/^refused no_login: The database did not accept .* The database needs a login "from windows" for it, and a user\.$/)
    await kerberos.away(true)
    try {
      expect(await messageOf(kerberos.env({ keys }))).toStartWith('not_sent ')
    } finally {
      await kerberos.away(false)
    }
  }, 60_000)
})

test('no token, no secret and no proof stands in anything that was said, and none came in the open', () => {
  const all = said.join('\n')
  expect(said.length).toBeGreaterThan(30)
  for (const token of azure.given) expect(all.includes(token) || all.includes(token.split('.')[2]!)).toBe(false)
  for (const word of [shop.secret, 'PRIVATE KEY', 'Client-', 'eyJ']) expect(all).not.toContain(word)
  expect(door.heard()).not.toContain('eyJ')
})
