/** What a page may save as a connection of an area (CNX-11, #2019, and CNX-13, #2021): docs/agents/area-settings.md. */
import { describe, expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { APPS } from '@nexgile/agent-connectors/all'
import { WELL_KNOWN_SERVERS } from '@nexgile/agent-connectors/servers'
import { exampleSettings, waysOf } from '@nexgile/agent-connectors/settings'
import { connectionsKind, serverRules, serversFor, writeConnection } from '../area-settings/connections.ts'
import type { ConnectionSettings } from '../connectors-part.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const FINANCE = '    connections:\n      house: { kind: mcp, settings: { url: http://tools.corp/mcp, sign_in: bearer, tls: off }, secret: { env: HOUSE_TOKEN } }\n'
const settingsWith = (lines = '', features = 'mcp') => parseSettings(SOUND.replace(/^( {4})timeZone: /m, `$1features: [${features}]\n${FINANCE}${lines}$1timeZone: `), { folder: '/tmp', env: ENV })
const kind = (lines?: string, features?: string) => {
  const settings = settingsWith(lines, features)
  return connectionsKind(settings, systemClock, serverRules(settings, async (host) => (host.startsWith('inside.') ? ['10.0.0.7'] : host.startsWith('gone.') ? [] : ['93.184.215.14']), () => false))
}
const OPEN: { [name: string]: Json } = { url: 'https://tools.example.com/mcp', sign_in: 'none' }
const mcp = (settings: { [name: string]: Json }, more: { [name: string]: Json } = {}): Json => ({ kind: 'mcp', settings: { ...OPEN, ...settings }, ...more })
const said = (value: Json, lines?: string, features?: string): string[] => {
  const reading = kind(lines, features).read('finance', value, 'tools')
  return reading.ok ? [] : reading.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const taken = (value: Json, lines?: string): ConnectionSettings => {
  const reading = kind(lines).read('finance', value, 'tools')
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.value
}
const oauth = (more: { [name: string]: Json } = {}): Json => ({ oauth: { token_url: 'https://login.example.com/token', client_id: 'one', issuer: 'https://login.example.com', client_in: 'header', ...more } })

describe('a value from a page', () => {
  test('is what the settings file would say, and is written back as the same', () => {
    const value = mcp({ sign_in: oauth(), pass_on: ['x-acme-tenant'], allow: { tools: ['find'], texts: [] } }, { secret: 'stored', test: true })
    expect(taken(value)).toMatchObject({ name: 'tools', kind: 'mcp', secret: 'stored', forTests: true, test: true })
    expect(writeConnection(taken(value)) as Json).toEqual(value)
    expect(taken(mcp({}))).toMatchObject({ secret: null, forTests: false })
  })

  test('names no place of a secret and no systems for tests, and each kind needs its switch', () => {
    expect(said(mcp({ sign_in: 'bearer' }, { secret: { env: 'HOME' } }))).toEqual([expect.stringMatching(/^secret: is "stored"/)])
    expect(said(mcp({ sign_in: 'bearer' }, { secret: { file: '/etc/passwd' } }))).toEqual([expect.stringMatching(/^secret: is "stored"/)])
    expect(said(mcp({}, { test: { worlds: 'http://127.0.0.1:4151/_dev/worlds', system: 'x' } }))).toEqual([expect.stringMatching(/^test: is true/)])
    expect(said({ kind: 'worker', settings: {} })).toEqual([expect.stringMatching(/^kind: needs the part "connections"/)])
    expect(said({ kind: 'ftp', settings: {} })).toEqual([expect.stringMatching(/^kind: is not a kind of connection/)])
  })

  test('a mistake is said with its field, as for the file', () => {
    expect(said(mcp({ url: 'tools.example.com' }))).toEqual([expect.stringMatching(/^settings\.url: This is not a full address/)])
    expect(said(mcp({ sign_in: 'bearer' }))).toEqual(['secret: is missing. It is "stored": an administrator gives it on the page of the connection. Or it is a secret of the area, { named: NAME }. Only the settings file can name another place'])
    expect(said(mcp({ colour: 'red' }))).toEqual([expect.stringMatching(/^settings\.colour: /)])
    expect(said(mcp({ allow: { tools: ['a', 'a'] } }))).toEqual(['settings.allow.tools: A name stands here twice.'])
    expect(said('no')).toHaveLength(1)
    expect(said(mcp({ allow: {} }), '', 'settings')).toEqual([expect.stringMatching(/^settings\.allow: is a new part of MCP servers/)])
    expect(said(mcp({ pass_on: ['x-acme-tenant'] }), '', 'settings')).toEqual([expect.stringMatching(/^settings\.pass_on: is a new part of MCP servers/)])
  })

  test('leads out of the network, with encryption, at every address in it', () => {
    expect(said(mcp({ url: 'https://169.254.169.254/latest/meta-data' }))).toEqual(['settings.url: leads to a place that the Runtime never calls'])
    expect(said(mcp({ url: 'http://localhost:4155/mcp' }))).toEqual([expect.stringMatching(/^settings\.url: leads into the network/)])
    expect(said(mcp({ url: 'http://tools.example.com/mcp', tls: 'off' }))).toEqual(['settings.url: has to begin with "https:"'])
    expect(said(mcp({ sign_in: oauth({ token_url: 'https://10.0.0.1/token' }) }, { secret: 'stored' }))).toEqual([expect.stringMatching(/^settings\.sign_in\.oauth\.token_url: leads into the network/)])
    expect(said(mcp({ sign_in: { person: { ...(oauth({ client_in: 'none' }) as { oauth: object }).oauth, authorize_url: 'https://intranet/agree' } } }))).toEqual([expect.stringMatching(/^settings\.sign_in\.person\.authorize_url: leads into the network/)])
  })

  test('may lead to a host inside that the settings file names, and to nothing else there', () => {
    const lines = '    mcpServers: { hosts: [Tools.Corp, 10.1.2.3] }\n'
    expect(said(mcp({ url: 'http://tools.corp:8080/mcp', tls: 'off' }), lines)).toEqual([])
    expect(said(mcp({ url: 'https://10.1.2.3/mcp' }), lines)).toEqual([])
    expect(said(mcp({ url: 'https://other.corp/mcp' }), lines)).toHaveLength(1)
  })

  test('where a name leads is asked before it is saved', async () => {
    const look = async (settings: { [name: string]: Json }, lines?: string) => (await kind(lines).look!('finance', taken(mcp(settings, settings.sign_in ? { secret: 'stored' } : {}), lines), null)).map(({ path, message }) => `${path.join('.')}: ${message}`)
    expect(await look({})).toEqual([])
    expect(await look({ url: 'https://inside.example.com/mcp' })).toEqual([expect.stringMatching(/^settings\.url: leads into the network/)])
    expect(await look({ sign_in: oauth({ token_url: 'https://gone.example.com/token' }) })).toEqual([expect.stringMatching(/^settings\.sign_in\.oauth\.token_url: leads to a host that nobody knows here \(gone\.example\.com\)\. Look/)])
    expect(await look({ url: 'https://inside.example.com/mcp' }, '    mcpServers: { hosts: [inside.example.com] }\n')).toEqual([])
  })

  test('only what the area offers: some of the list, and others or not', () => {
    const closed = [expect.stringMatching(/^settings\.url: is not one of the servers/)]
    const linear = mcp({ url: 'https://mcp.linear.app/mcp' })
    const notion = mcp({ url: 'https://mcp.notion.com/mcp/' })
    const some = '    mcpServers: { offered: [linear] }\n'
    expect([said(linear, some), said(notion, some), said(mcp({}), some)]).toEqual([[], closed, []])
    const alone = '    mcpServers: { offered: [linear], others: false, hosts: [tools.corp] }\n'
    expect([said(linear, alone), said(notion, alone), said(mcp({}), alone), said(mcp({ url: 'https://tools.corp/mcp' }), alone)]).toEqual([[], closed, closed, []])
    expect([said(linear), said(notion)]).toEqual([[], []])
    expect(serversFor(settingsWith().areas[0]!.mcpServers)).toHaveLength(WELL_KNOWN_SERVERS.length)
    expect(serversFor(settingsWith(some).areas[0]!.mcpServers).map(({ id }) => id)).toEqual(['linear'])
    expect(serversFor(settingsWith('    mcpServers: { offered: [] }\n').areas[0]!.mcpServers)).toEqual([])
  })

  test('a mistake in what the area offers is said at the start', () => {
    const problem = (line: string): string => {
      try {
        settingsWith(line)
      } catch (err) {
        if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field}: ${message}`).join('; ')
        throw err
      }
      return ''
    }
    expect(problem('    mcpServers: { offered: [linar] }\n')).toMatch(/^areas\.finance\.mcpServers\.offered\.0: is none of the list: box, /)
    for (const host of ['https://tools.corp', 'tools.corp:8080', 'tools.corp/x', 'a b', '""']) expect(problem(`    mcpServers: { hosts: ["${host.replaceAll('"', '')}"] }\n`)).toMatch(/^areas\.finance\.mcpServers\.hosts\.0: is the name of a host/)
    expect(problem('    mcpServers: { hosts: ["[fd00::1]", "::1x"] }\n')).toMatch(/hosts\.1/)
  })

  test('is a setting only with the part', () => {
    expect([kind().isThere!('finance'), kind('', 'connections').isThere!('finance'), kind('', 'settings').isThere!('finance'), kind().isThere!('sales')]).toEqual([true, true, false, false])
  })
})

describe('a system over HTTP', () => {
  const http = (settings: { [name: string]: Json }, more: { [name: string]: Json } = {}): Json => ({ kind: 'http', settings: { url: 'https://yardly.example.com/api', sign_in: 'none', ...settings }, ...more })
  const ON = 'connections'
  const KEPT = { secret: 'stored' }

  test('is taken in the words of the settings file, only with its own switch', () => {
    const value = http({ sign_in: { oauth: { token_url: 'https://login.example.com/token', client_id: 'one', signed: { as: 'client', algorithm: 'PS256', certificate_as: 'x5t#S256' } } }, client_certificate: true, ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----', at_once: 3 }, { ...KEPT, test: true })
    const reading = kind('', ON).read('finance', value, 'yardly')
    expect(reading).toMatchObject({ ok: true, value: { name: 'yardly', kind: 'http', secret: 'stored', forTests: true } })
    expect(writeConnection((reading as { value: ConnectionSettings }).value) as Json).toEqual(value)
    expect(said(value, '', 'mcp')).toEqual([expect.stringMatching(/^settings\.client_certificate: is a new part of connections over HTTP/)])
    expect(said(http({}), '', 'mcp')).toEqual([expect.stringMatching(/^kind: needs the part "connections"/)])
    expect(said(mcp({}), '', ON)).toEqual([expect.stringMatching(/^kind: needs the part "mcp"/)])
  })

  test('never signs in as the machine of the Runtime: only the settings file says who that is', () => {
    const aws = { service: 'execute-api', region: 'eu-central-1' }
    expect(said(http({ sign_in: { aws: { ...aws, access: 'machine' } } }), '', ON)).toEqual([expect.stringMatching(/^settings\.sign_in\.aws\.access: is "keys" on a page/)])
    expect(said(http({ sign_in: { aws } }, KEPT), '', ON)).toEqual([])
  })

  test('leads out of the network at every address, and inside only to a host of "connectionHosts"', () => {
    const inside = expect.stringMatching(/leads into the network of the Runtime\. .+"connectionHosts" of the area$/)
    expect(said(http({ url: 'https://169.254.169.254/latest' }), '', ON)).toEqual(['settings.url: leads to a place that the Runtime never calls'])
    expect(said(http({ openapi: 'https://10.0.0.1/openapi.json' }), '', ON)).toEqual([inside])
    expect(said(http({ openapi: '/openapi.json' }), '', ON)).toEqual([])
    expect(said(http({ sign_in: { aws: { service: 's3', region: 'eu-central-1', role: 'arn:aws:iam::123456789012:role/a', sts_url: 'https://localhost/sts' } } }, KEPT), '', ON)).toEqual([inside])
    const erp = http({ url: 'https://erp.corp/soap' })
    expect(said(erp, '    mcpServers: { hosts: [erp.corp] }\n', ON)).toEqual([inside])
    expect(said(erp, '    connectionHosts: [ERP.corp]\n', ON)).toEqual([])
    expect(said(mcp({ url: 'https://erp.corp/mcp' }), '    connectionHosts: [erp.corp]\n')).toEqual([])
    expect(said(http({ url: 'https://other.corp/soap' }), '    connectionHosts: [erp.corp]\n', ON)).toEqual([inside])
  })

  test('needs a second administrator for another address, another way, another authority and another certificate', () => {
    const own = kind('', ON)
    const read = (value: Json) => (own.read('finance', value, 'yardly') as { value: ConnectionSettings }).value
    const from = read(http({ sign_in: { basic: { user: 'agents' } } }, KEPT))
    const looser = (settings: { [name: string]: Json }, more = {}) => own.looser!(from, read(http({ sign_in: { basic: { user: 'agents' } }, ...settings }, { ...KEPT, ...more }))).map(({ path }) => path.join('.'))
    expect(looser({ url: 'https://yardly.example.com/other' })).toEqual(['settings.url'])
    expect(looser({ sign_in: { basic: { user: 'somebody' } } })).toEqual(['settings.sign_in'])
    expect(looser({ ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----' })).toEqual(['settings.ca'])
    expect(looser({ client_certificate: true })).toEqual(['settings.client_certificate'])
    expect(looser({}, { test: true })).toEqual(['test'])
    expect(looser({ at_once: 5, per_second: 2, openapi: '/openapi.json', tls: 'verify' })).toEqual([])
  })
})

describe('the other kinds', () => {
  const ON = 'connections'
  const KEPT = { secret: 'stored' }
  const INSIDE = '    connectionHosts: [db.corp, 127.0.0.1]\n'
  const sql = (settings: { [name: string]: Json } = {}, more: { [name: string]: Json } = KEPT): Json => ({ kind: 'sql', settings: { system: 'postgresql', host: 'db.corp', database: 'orders', user: 'reads', ...settings }, ...more })
  const read = (value: Json, lines = '', name = 'one') => (kind(lines, ON).read('finance', value, name) as { value: ConnectionSettings }).value
  const same = (value: Json, lines = '') => expect(writeConnection(read(value, lines)) as Json).toEqual(value)

  test('a database is taken as the file writes it, at a host outside with its certificate and inside where the file names it', () => {
    same(sql({ port: 6432, tls: 'verify', sign_in: 'certificate' }), INSIDE)
    expect(said(sql(), INSIDE, ON)).toEqual([])
    expect(said(sql({ tls: 'off' }), INSIDE, ON)).toEqual([])
    const inside = expect.stringMatching(/^settings\.host: leads into the network of the Runtime\. .+"connectionHosts" of the area$/)
    for (const host of ['db.corp', '127.0.0.1', '10.1.2.3', 'localhost', '::1', '::ffff:10.0.0.1', '2130706433', '0x7f000001', '127.1']) expect([host, said(sql({ host }), '', ON)]).toEqual([host, [inside]])
    // also not when the settings file names them
    for (const host of ['169.254.169.254', '0.0.0.0']) for (const lines of ['', `    connectionHosts: ["${host}"]\n`]) expect([host, said(sql({ host }), lines, ON)]).toEqual([host, ['settings.host: leads to a place that the Runtime never calls']])
    expect(said(sql({ host: 'db.example.com' }), '', ON)).toEqual([])
    expect(said(sql({ host: 'db.example.com', tls: 'off' }), '', ON)).toEqual([expect.stringMatching(/^settings\.tls: has to be "verify"/)])
  })

  test('the name of a database is the name of one machine, and never a list or the settings of a driver', () => {
    for (const host of ['db.example.com,10.0.0.1', 'db.example.com;x=1', 'db.example.com\\\\SQLEXPRESS', '-db.example.com', 'db.example.com:1521', '(ADDRESS)', 'db.example.com%2f', '[::1']) {
      expect([host, said(sql({ system: 'sqlserver', host }), INSIDE, ON)]).toEqual([host, [expect.stringMatching(/^settings\.host: /)]])
    }
  })

  test('another machine, account, encryption or person for whom it reads needs a second administrator', () => {
    const own = kind(INSIDE, ON)
    const looser = (settings: { [name: string]: Json }) => own.looser!(read(sql(), INSIDE), read(sql(settings), INSIDE)).map(({ path }) => path.join('.'))
    for (const [name, value] of Object.entries({ system: 'mysql', host: '127.0.0.1', port: 5433, database: 'other', user: 'writes', sign_in: 'certificate', tls: 'off', ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----', person_setting: 'app.person' })) {
      expect([name, looser({ [name]: value })]).toEqual([name, [`settings.${name}`]])
    }
    expect(looser({ at_once: 3, time_zone: 'Europe/Berlin', tls: 'verify' })).toEqual([])
    // another kind under the same name leads elsewhere, whatever it is
    expect(own.looser!(read(sql(), INSIDE), read({ kind: 'worker', settings: {} })).map(({ path }) => path)).toEqual([['kind']])
  })

  test('a warehouse in the cloud: each address that it calls has to lead outside', () => {
    const inside = (field: string) => expect.stringMatching(new RegExp(`^settings\\.${field}: leads into the network of the Runtime`))
    const snow = { system: 'snowflake', host: 'acme-eu1.snowflakecomputing.com', user: null, warehouse: 'WH', database: 'SALES', sign_in: 'oauth', token_url: 'https://login.example.com/token', client_id: 'one' }
    const cloud = ({ user: _, ...settings }: { [name: string]: Json }, more: { [name: string]: Json } = KEPT): Json => ({ kind: 'sql', settings, ...more })
    same(cloud(snow))
    expect(said(cloud({ ...snow, token_url: 'https://10.0.0.1/token' }), '', ON)).toEqual([inside('token_url')])
    expect(said(cloud({ ...snow, host: 'localhost' }), '', ON)).toEqual([inside('host')])
    const red = { system: 'redshift', host: 'asks.abc123.eu-central-1.redshift.amazonaws.com', user: null, database: 'dev', sign_in: 'access_key' }
    same(cloud(red))
    expect(said(cloud({ ...red, credentials_url: 'https://127.0.0.1/' }), '', ON)).toEqual([inside('credentials_url')])
    expect(said(cloud({ ...red, role: 'arn:aws:iam::123456789012:role/a', sts_url: 'https://169.254.169.254/' }), '', ON)).toEqual(['settings.sts_url: leads to a place that the Runtime never calls'])
    // without an address of its own it is the one of Google
    same(cloud({ system: 'bigquery', project: 'acme-sales', location: 'EU', user: null, sign_in: 'key' }))
    expect(said(cloud({ system: 'bigquery', project: 'acme-sales', location: 'EU', user: null, sign_in: 'key', host: '10.0.0.1' }), '', ON)).toEqual([inside('host')])
  })

  test('the Runtime signs in to a warehouse as its own machine only where the settings file names the host', () => {
    const big = (host?: string): Json => ({ kind: 'sql', settings: { system: 'bigquery', project: 'acme-sales', location: 'EU', ...(host && { host }) } })
    const red: Json = { kind: 'sql', settings: { system: 'redshift', host: 'Asks.abc123.eu-central-1.redshift.amazonaws.com', database: 'dev', sign_in: 'machine' } }
    const closed = (host: string) => expect.stringMatching(new RegExp(`^settings\\.sign_in: is the identity of the installation, .+"${host}" there, under "connectionHosts" of the area$`))
    expect(said(big(), '', ON)).toEqual([closed('bigquery.googleapis.com')])
    expect(said(red, '', ON)).toEqual([closed('Asks.abc123.eu-central-1.redshift.amazonaws.com')])
    const named = '    connectionHosts: [bigquery.googleapis.com, asks.abc123.eu-central-1.redshift.amazonaws.com]\n'
    expect([said(big(), named, ON), said(red, named, ON)]).toEqual([[], []])
    // its token never goes to another host
    expect(said(big('bigquery.example.com'), named, ON)).toEqual([closed('bigquery.example.com')])
  })

  test('the identity and the ticket of the machine open a SQL Server only where the settings file names its host, and a token comes from no address inside the network', () => {
    const of = (settings: { [name: string]: Json }): Json => ({ kind: 'sql', settings: { system: 'sqlserver', host: 'Asks.database.windows.net', database: 'shop', ...settings } })
    for (const way of ['machine', 'kerberos']) {
      expect(said(of({ sign_in: way }), '', ON)).toEqual([expect.stringMatching(/^settings\.sign_in: is the identity of the installation, .+"Asks\.database\.windows\.net" there, under "connectionHosts" of the area$/)])
      expect(said(of({ sign_in: way }), '    connectionHosts: [asks.database.windows.net]\n', ON)).toEqual([])
    }
    const principal = { sign_in: 'oauth', tenant: 'acme.example', client_id: 'agents' }
    const from: Json = { ...(of(principal) as object), ...KEPT }
    expect(said(from, '', ON)).toEqual([])
    for (const address of ['https://127.0.0.1/', 'https://169.254.169.254/', 'http://login.example.com/']) expect(said({ ...(of({ ...principal, sign_in_url: address }) as object), ...KEPT }, '', ON)).toEqual([expect.stringMatching(/^settings\.sign_in_url: /)])
    const looser = (settings: { [name: string]: Json }) => kind('', ON).looser!(read(from), read({ ...(of({ ...principal, ...settings }) as object), ...KEPT })).map(({ path }) => path.join('.'))
    expect([looser({ tenant: 'other.example' }), looser({ client_id: 'other' }), looser({ sign_in_url: 'https://login.example.com' }), looser({ at_once: 2 })]).toEqual([['settings.tenant'], ['settings.client_id'], ['settings.sign_in_url'], []])
  })

  test('another warehouse, project, role or service that lends a password needs a second administrator, and another limit does not', () => {
    const own = kind('', ON)
    const from = { system: 'snowflake', host: 'acme-eu1.snowflakecomputing.com', warehouse: 'WH', database: 'SALES', user: 'AGENTS', role: 'READER' }
    const value = (settings: { [name: string]: Json }): Json => ({ kind: 'sql', settings, ...KEPT })
    const looser = (settings: { [name: string]: Json }) => own.looser!(read(value(from)), read(value({ ...from, ...settings }))).map(({ path }) => path.join('.'))
    expect(['host', 'account', 'database', 'user', 'role'].map((name) => looser({ [name]: 'other.example.com' }))).toEqual([['settings.host'], ['settings.account'], ['settings.database'], ['settings.user'], ['settings.role']])
    expect(looser({ warehouse: 'OTHER', schema: 'PUBLIC', most_seconds: 5, most_megabytes: 50, most_rows: 10, at_once: 2, tls: 'verify', sign_in: 'key_pair' })).toEqual([])
    const big = { system: 'bigquery', project: 'acme-sales', location: 'EU', sign_in: 'key' }
    const ofBig = (settings: { [name: string]: Json }) => own.looser!(read(value(big)), read(value({ ...big, ...settings }))).map(({ path }) => path.join('.'))
    expect([ofBig({ project: 'acme-other' }), ofBig({ host: 'bigquery.googleapis.com', location: 'US', dataset: 'sales' })]).toEqual([['settings.project'], []])
  })

  test('ServiceNow, SharePoint and a system of the catalogue, with the addresses that they really call', () => {
    const now = (url: string): Json => ({ kind: 'servicenow', settings: { url, sign_in: { basic: { user: 'agents' } } }, ...KEPT })
    same(now('https://acme.service-now.com'))
    expect(said(now('https://10.0.0.1'), '', ON)).toEqual([expect.stringMatching(/^settings\.url: leads into the network/)])
    const person = { authorize_url: 'https://login.example.com/a', token_url: 'https://login.example.com/t', client_id: 'one', scope: 'offline_access Sites.Read.All' }
    const sites = (more: { [name: string]: Json } = {}): Json => ({ kind: 'sharepoint', settings: { sites: ['https://example.sharepoint.com/sites/handbook'], url: 'https://graph.microsoft.com/v1.0', sign_in: { person: { ...person, ...more } } }, ...KEPT })
    same(sites())
    expect(said(sites({ token_url: 'https://127.0.0.1/t' }), '', ON)).toEqual([expect.stringMatching(/^settings\.sign_in\.person\.token_url: leads into the network/)])
    const app = (settings: { [name: string]: Json }): Json => ({ kind: 'app', settings: { app: 'todoist', sign_in: 'key', ...settings }, ...KEPT })
    same(app({ actions: ['find-tasks'] }))
    expect(said({ ...(app({ made_up: 'http://127.0.0.1:4154' }) as object), test: true }, '', ON)).toEqual([expect.stringMatching(/^settings\.made_up: leads into the network/)])
    expect(said(app({ app: 'nobody' }), '', ON)).toEqual([expect.stringMatching(/^settings\.app: The catalogue here has no system "nobody"/)])
  })

  test('every system of the catalogue, in every way to sign in, also when it keeps files at many hosts', async () => {
    // what the DNS of the internet really says: nobody has the name with the star
    const outside = async (host: string) => { if (host.includes('*')) throw new Error('ENOTFOUND'); return ['93.184.215.14'] }
    const settings = settingsWith('', ON)
    const saved = connectionsKind(settings, systemClock, serverRules(settings, outside, () => false))
    const ways = Object.values(APPS).flatMap((app) => waysOf(app).filter((way) => way !== 'channel').map((way) => [app, way] as const))
    expect(ways.length).toBeGreaterThan(Object.keys(APPS).length)
    for (const [app, way] of ways) {
      const reading = saved.read('finance', { kind: 'app', settings: exampleSettings(app, way) as unknown as Json, ...(way !== 'none' && KEPT) }, 'tools')
      expect([app.id, way, reading.ok ? await saved.look!('finance', reading.value, 'tools') : reading.problems]).toEqual([app.id, way, []])
    }
  })

  test('a GitHub Enterprise Server: inside of the network only when the settings file names it, and then also the hosts below it', async () => {
    const own = (fields: { [name: string]: Json }): Json => ({ kind: 'app', settings: { app: 'github', sign_in: 'key', fields }, ...KEPT })
    const inside = own({ host: 'github.tools.corp', storage: 'files.tools.corp:9000' })
    same(own({ host: 'github.acme.example' }))
    const places = (lines: string) => said(inside, lines, ON)
    // the field that names a host is named, and the settings as a whole where the host comes from no field alone
    expect([...new Set(places('').map((line) => line.slice(0, line.indexOf(' the network of the Runtime'))))].sort()).toEqual(['settings.fields.host: leads into', 'settings.fields.storage: leads into', 'settings.fields: leads into'])
    expect(places('    connectionHosts: [github.tools.corp]\n')).toHaveLength(1)
    expect(places('    connectionHosts: [github.tools.corp, files.tools.corp]\n')).toEqual([])
    expect(said(own({ host: 'https://github.acme.example' }), '', ON)).toEqual([expect.stringMatching(/^settings\.fields\.host: /)])
  })

  test('the key that names a Trello app is no secret, and only what looks like one is taken there', () => {
    const trello = (api_key: string): Json => ({ kind: 'app', settings: { app: 'trello', sign_in: 'key', fields: { api_key } }, ...KEPT })
    same(trello('0123456789abcdef0123456789abcdef'))
    // the secret of the app and the token of a person have other forms
    for (const secret of ['0123456789abcdef'.repeat(4), `ATTA${'0123456789abcdef'.repeat(4)}`, 'our-password']) expect(said(trello(secret), '', ON)).toEqual([expect.stringMatching(/^settings\.fields\.api_key: /)])
    // only this field of a ready system: not one beside it, not one deeper, and no field without a form of its own
    const { isNoSecret } = kind('', ON)
    expect([['settings', 'fields', 'api_key'], ['settings', 'api_key'], ['settings', 'fields', 'api_key', 'password'], ['settings', 'fields', 'password'], ['settings', 'fields', 'api_token'], ['fields', 'api_key']].map((path) => isNoSecret!(path))).toEqual([true, false, false, false, false, false])
  })

  test('the web: a search with its key, sites without one, and inside only what the settings file names', () => {
    const WEB = `${ON}, web`
    const web = (settings: { [name: string]: Json }, more: object = KEPT): Json => ({ kind: 'web', settings: { sites: ['customs.example.com'], ...settings }, ...more })
    expect(said(web({ search: 'brave' }), '', ON)).toEqual([expect.stringMatching(/^kind: is the web, which is off in this area/)])
    expect(said(web({ search: 'brave' }), '', WEB)).toEqual([])
    expect(said(web({ search: 'brave' }, {}), '', WEB)).toEqual([expect.stringMatching(/^secret: is missing/)])
    // whoever only opens pages signs in nowhere
    expect(said(web({}, {}), '', WEB)).toEqual([])
    expect(said(web({}), '', WEB)).toEqual([expect.stringMatching(/^secret: /)])
    expect(said(web({ search: 'brave', url: 'https://10.0.0.1/search' }), '', WEB)).toEqual([expect.stringMatching(/^settings\.url: leads into the network/)])
    expect(said(web({ search: 'altavista' }), '', WEB)).toEqual([expect.stringMatching(/^settings\.search: /)])
    expect(said(web({ sites: ['https://customs.example.com/x'] }, {}), '', WEB)).toEqual([expect.stringMatching(/^settings\.sites\.0: /)])
    const inside = web({ sites: ['*.corp.example.com'], inside: ['wiki.corp.example.com'] }, {})
    expect(said(inside, '', WEB)).toEqual([expect.stringMatching(/^settings\.inside\.0: leads into the network of the Runtime\..*connectionHosts/)])
    expect(said(inside, '    connectionHosts: [wiki.corp.example.com]\n', WEB)).toEqual([])
    expect(said(web({ sites: ['*.corp.example.com'], inside: ['*.corp.example.com'] }, {}), '    connectionHosts: [wiki.corp.example.com]\n', WEB)).toEqual(['settings.inside.0: is a whole part of your network, and only the settings file can open one'])
  })

  test('for the commands of an agent with a workbench: only with that switch, and a mirror of the company only where the settings file names its host', () => {
    const [WEB, BENCH] = [`${ON}, web`, `${ON}, sealed_box, web, workbench`]
    const web = (settings: { [name: string]: Json }, more: object = {}): Json => ({ kind: 'web', settings: { sites: ['customs.example.com'], ...settings }, ...more })
    const npm = (more: object = {}): Json => web({ packages: { npm: { address: 'https://registry.example.com/npm', ...more } } })
    for (const [value, field] of [[web({ programs: true }), 'programs'], [npm(), 'packages']] as const) {
      expect(said(value, '', WEB)).toEqual([expect.stringMatching(new RegExp(`^settings\\.${field}: is for agents with a workbench, which are off in this area`))])
      expect(said(value, '', BENCH)).toEqual([])
    }
    // the password of the mirror is a secret of its own, and stands in no field
    const signsIn = npm({ login: { name: 'robot' } }) as { [name: string]: Json }
    expect(said(signsIn, '', BENCH)).toEqual([expect.stringMatching(/^secrets\.packages\.npm: is missing|packages\.npm/)])
    expect(said({ ...signsIn, secrets: { 'packages.npm': 'stored' } }, '', BENCH)).toEqual([])
    expect(said({ ...signsIn, secrets: { 'packages.npm': { env: 'HOME' } } }, '', BENCH)).toEqual([expect.stringMatching(/is "stored"/)])
    const inside = web({ packages: { npm: { address: 'https://10.0.0.1/npm' } } })
    expect(said(inside, '', BENCH)).toEqual([expect.stringMatching(/^settings\.packages\.npm\.address: leads into the network/)])
    expect(said(inside, '    connectionHosts: [10.0.0.1]\n', BENCH)).toEqual([])
  })

  test('a server for files: only with its own switch, to a machine out of the network, and another machine or more files need a second administrator', () => {
    const KEY = `SHA256:${'A'.repeat(43)}`
    const settings = { host: 'files.example.com', user: 'agents', host_key: KEY, folder: '/claims' }
    const files = (more: { [name: string]: Json } = {}): Json => ({ kind: 'sftp', settings: { ...settings, ...more }, ...KEPT })
    expect(said(files(), '', 'files')).toEqual([])
    expect(said(files(), '', ON)).toEqual([expect.stringMatching(/^kind: /)])
    for (const host of ['10.0.0.1', '127.0.0.1', 'localhost']) expect([host, said(files({ host }), '', 'files')]).toEqual([host, [expect.stringMatching(/^settings\.host: leads into the network/)]])
    expect(said(files({ host: '169.254.169.254' }), '', 'files')).toEqual(['settings.host: leads to a place that the Runtime never calls'])
    expect(said(files({ host: 'files.corp' }), '    connectionHosts: [files.corp]\n', 'files')).toEqual([])
    const own = kind('', 'files')
    const read = (value: Json) => (own.read('finance', value, 'archive') as { value: ConnectionSettings }).value
    const looser = (from: { [name: string]: Json }, to: { [name: string]: Json }) => own.looser!(read(files(from)), read(files(to))).map(({ path }) => path.join('.'))
    const each = (all: Array<{ [name: string]: Json }>) => all.map((to) => looser({}, to))
    expect(each([{ host: 'other.example.com' }, { port: 2222 }, { user: 'other' }, { host_key: `SHA256:${'B'.repeat(43)}` }, { next_host_key: KEY }, { sign_in: 'key' }])).toEqual([['settings.host'], ['settings.port'], ['settings.user'], ['settings.host_key'], ['settings.next_host_key'], ['settings.sign_in']])
    expect(each([{ port: 22, sign_in: 'password' }, { at_once: 2 }, { folder: '/claims/2026' }, { folder: '/claims/' }, { may_write: false }])).toEqual([[], [], [], [], []])
    expect([looser({}, { folder: '/' }), looser({}, { folder: '/claims-of-others' }), looser({}, { folder: 'claims' }), looser({}, { may_write: true }), looser({ may_write: true }, {})]).toEqual([['settings.folder'], ['settings.folder'], ['settings.folder'], ['settings.may_write'], []])
  })

  test('a Git server: only with the switch, to a machine out of the network, and another server or more that agents may push needs a second administrator', () => {
    const settings = { server: 'github', repositories: ['acme/shop'] }
    const code = (more: { [name: string]: Json } = {}): Json => ({ kind: 'git', settings: { ...settings, ...more }, ...KEPT })
    expect(said(code(), '', ON)).toEqual([])
    expect(said(code(), '', 'files')).toEqual([expect.stringMatching(/^kind: /)])
    for (const url of ['https://10.0.0.1/git', 'https://localhost']) expect([url, said(code({ url }), '', ON)]).toEqual([url, [expect.stringMatching(/^settings\.url: leads into the network/)]])
    expect(said(code({ url: 'https://169.254.169.254' }), '', ON)).toEqual(['settings.url: leads to a place that the Runtime never calls'])
    expect(said(code({ url: 'https://git.corp' }), '    connectionHosts: [git.corp]\n', ON)).toEqual([])
    expect(said(code({ server: 'other' }), '', ON)).toEqual([expect.stringMatching(/^settings\.url: Write the address of the server/)])
    const own = kind('', ON)
    const read = (value: Json) => (own.read('finance', value, 'code') as { value: ConnectionSettings }).value
    const looser = (from: { [name: string]: Json }, to: { [name: string]: Json }) => own.looser!(read(code(from)), read(code(to))).map(({ path }) => path.join('.'))
    const each = (all: Array<{ [name: string]: Json }>) => all.map((to) => looser({}, to))
    expect(each([{ server: 'gitlab' }, { url: 'https://git.example.com' }, { sign_in: { basic: { user: 'agents' } } }])).toEqual([['settings.server', 'settings.url'], ['settings.url'], ['settings.sign_in']])
    expect(each([{ repositories: ['acme/shop', 'acme/prices'] }, { repositories: ['acme/*'] }, { branches: 'bot/' }, { never: ['*.pem'] }, { hide: ['secret'] }])).toEqual([['settings.repositories'], ['settings.repositories'], ['settings.branches'], ['settings.never'], ['settings.hide']])
    expect(each([{ url: 'https://github.com' }, { sign_in: 'token' }, { branches: 'agent/shop/' }, { hide: ['secret', 'card', 'iban', 'us_ssn', 'email'] }, { at_once: 2 }])).toEqual([[], [], [], [], []])
    expect(looser({ repositories: ['acme/*'] }, { repositories: ['acme/shop'] })).toEqual([])
  })

  test('a folder of SharePoint for files: only with the switch, and more files need a second administrator', () => {
    const folder = 'https://example.sharepoint.com/sites/legal/Shared%20Documents/Claims'
    const sites = (files: Json | null, scope = 'offline_access Sites.Read.All'): Json => ({
      kind: 'sharepoint', ...KEPT,
      settings: { sites: ['https://example.sharepoint.com/sites/legal'], ...(files !== null && { files }), sign_in: { person: { authorize_url: 'https://login.example.com/a', token_url: 'https://login.example.com/t', client_id: 'one', scope } } },
    })
    expect(said(sites({ folder }), '', ON)).toEqual([expect.stringMatching(/^settings\.files: /)])
    const own = kind('', 'connections, files')
    const read = (value: Json) => (own.read('finance', value, 'contracts') as { value: ConnectionSettings }).value
    const looser = (from: Json, to: Json) => own.looser!(read(from), read(to)).map(({ path }) => path.join('.'))
    const WRITES = 'offline_access Sites.ReadWrite.All'
    expect([looser(sites(null), sites({ folder })), looser(sites({ folder }), sites(null)), looser(sites({ folder }), sites({ folder: `${folder}/2026` })), looser(sites({ folder }), sites({ folder: folder.replace('/Claims', '') }))]).toEqual([['settings.files'], [], [], ['settings.files.folder']])
    expect(looser(sites({ folder }), sites({ folder, may_write: true }, WRITES))).toContain('settings.files.may_write')
  })

  test('a worker with the secrets of its functions, each kept in the Runtime', () => {
    const worker = (more: { [name: string]: Json } = {}): Json => ({ kind: 'worker', settings: { functions: { 'send-tax': { secrets: ['tax-key'] } } }, secrets: { 'tax-key': 'stored' }, ...more })
    same(worker())
    expect(read(worker()).moreSecrets).toEqual([{ name: 'one-tax-key', field: 'tax-key', place: 'stored' }])
    expect(said(worker({ secrets: { 'tax-key': { env: 'HOME' } } }), '', ON)).toEqual([expect.stringMatching(/^secrets\.tax-key: is "stored"/)])
    expect(said(worker({ secrets: {} }), '', ON)).toEqual([expect.stringMatching(/names "tax-key", which is missing in "secrets"/)])
    // neither its place nor the names of the secrets are mistaken for a secret
    const { isNoSecret } = kind('', ON)
    expect([['secret'], ['secrets', 'tax-key'], ['settings', 'functions', 'send-tax', 'secrets', '0'], ['settings', 'url'], ['settings', 'functions', 'x']].map((path) => isNoSecret!(path))).toEqual([true, true, true, false, false])
  })
})

test('a service that signs in and that only the company\'s proxy knows is taken', async () => {
  const settings = settingsWith()
  const own = connectionsKind(settings, systemClock, serverRules(settings, async () => [], (host) => host === 'login.example.com'))
  const value = taken(mcp({ sign_in: oauth() }, { secret: 'stored' }))
  expect((await own.look!('finance', value, null)).map(({ path }) => path.join('.'))).toEqual(['settings.url'])
})

describe('another way needs a second administrator', () => {
  const from = taken(mcp({ sign_in: oauth({ scope: 'read' }) }, { secret: 'stored' }))
  const looser = (value: Json): string[] => kind().looser!(from, taken(value)).map(({ path }) => path.join('.'))

  test('the address, the sign-in and its rights, and that tests reach it', () => {
    const same = { sign_in: oauth({ scope: 'read' }) }
    expect(looser(mcp({ ...same, url: 'https://tools.example.com/other' }, { secret: 'stored' }))).toEqual(['settings.url'])
    expect(looser(mcp({ sign_in: 'bearer' }, { secret: 'stored' }))).toEqual(['settings.sign_in'])
    expect(looser(mcp({ sign_in: { header: 'x-token' } }, { secret: 'stored' }))).toEqual(['settings.sign_in'])
    expect(looser(mcp({ sign_in: oauth({ scope: 'read', token_url: 'https://other.example.com/token' }) }, { secret: 'stored' }))).toEqual(['settings.sign_in'])
    expect(looser(mcp({ sign_in: oauth({ scope: 'read write' }) }, { secret: 'stored' }))).toEqual(['settings.sign_in'])
    expect(looser(mcp(same, { secret: 'stored', test: true }))).toEqual(['test'])
  })

  test('what is allowed, what is passed on, the version and another client do not', () => {
    expect(looser(mcp({ sign_in: oauth({ scope: 'read', client_id: 'two' }), allow: { tools: ['a'] }, pass_on: ['x-acme-tenant'], protocol: '2026-07-28', tls: 'verify' }, { secret: 'stored' }))).toEqual([])
  })
})

describe('more for the commands of an agent needs a second administrator', () => {
  const BENCH = 'connections, sealed_box, web, workbench'
  const PYPI = { address: 'https://pypi.example.com/simple', only: ['pandas'] }
  const read = (settings: { [name: string]: Json }): ConnectionSettings => {
    const reading = kind('', BENCH).read('finance', { kind: 'web', settings: { sites: ['customs.example.com'], ...settings } }, 'tools')
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    return reading.value
  }
  const looser = (from: { [name: string]: Json }, to: { [name: string]: Json }): string[] => kind('', BENCH).looser!(read(from), read(to)).map(({ path, message }) => `${path.join('.')}: ${message}`)

  test('that they reach the sites, that packages come, from another place, more of them, from another host', () => {
    expect(looser({}, { programs: true })).toEqual(['settings.programs: is new: commands of an agent could reach the sites, too'])
    expect(looser({}, { packages: { pypi: PYPI } })).toEqual(['settings.packages.pypi: is new: agents could install packages from there'])
    const from = { packages: { pypi: PYPI } }
    const to = (more: object) => looser(from, { packages: { pypi: { ...PYPI, ...more } } })
    expect(to({ address: 'https://other.example.com/simple' })).toEqual(['settings.packages.pypi: has another address: the packages would come from there'])
    expect(to({ only: ['pandas', 'numpy'] })).toEqual(['settings.packages.pypi: has more in it: numpy'])
    expect(looser(from, { packages: { pypi: { address: PYPI.address } } })).toEqual(['settings.packages.pypi: has no list of names any more: every package could be installed'])
    expect(to({ hosts: ['files.example.com'] })).toEqual(['settings.packages.pypi: has more in it: files could come from files.example.com'])
  })

  test('less of it does not', () => {
    expect(looser({ programs: true, packages: { pypi: PYPI, npm: { address: 'https://npm.example.com' } } }, { packages: { pypi: PYPI } })).toEqual([])
    expect(looser({ packages: { pypi: { address: PYPI.address } } }, { packages: { pypi: PYPI } })).toEqual([])
  })
})

test('a name that a secret of a worker has is taken, and an area has a most', () => {
  const settings = settingsWith()
  const own = connectionsKind(settings, systemClock)
  const one = taken(mcp({}))
  const now = () => ({})
  const payer: ConnectionSettings = { name: 'payer', kind: 'worker', settings: {}, forTests: false, secret: null, moreSecrets: [{ name: 'payer-key', field: 'key', place: { env: 'X' } }] }
  const named = (name: string): ConnectionSettings => ({ ...one, name })
  expect(own.needs!('finance', { payer, 'payer-key': named('payer-key') }, now, 'payer-key')).toHaveLength(1)
  expect(own.needs!('finance', { payer, other: named('other') }, now, 'other')).toEqual([])
  // and the other way round: a worker whose secret would have the name of a connection
  expect(own.needs!('finance', { payer, 'payer-key': named('payer-key') }, now, 'payer').map(({ path }) => path)).toEqual([['secrets', 'key']])
  const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`c${at}`, one]))
  expect([own.needs!('finance', many(300), now, 'c1').length, own.needs!('finance', many(301), now, 'c1').length]).toEqual([0, 1])
})
