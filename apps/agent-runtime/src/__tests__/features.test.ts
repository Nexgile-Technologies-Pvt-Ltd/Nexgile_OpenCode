/** The switches of an area (docs/agents/new-parts.md). What a running program says about them is in features.integration.ts. */
import { SHAPES_BY_CHOICE } from '@nexgile/agent-spec/content'
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { AREA_FEATURES, hasFeature, type AreaFeature } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { NOT_DESCRIBED, requestHandler } from '../http/handler.ts'
import { openApi } from '../http/openapi.ts'
import { route, routeProblems, RouteTable, type Route } from '../http/routes.ts'
import { jsonLog } from '../log.ts'
import { ROUTES } from '../routes/index.ts'
import type { Runtime } from '../runtime.ts'
import { digestOfSettings, parseSettings, readSettings, SettingsError } from '../settings.ts'
import { settingsFilePart } from '../settings-file-part.ts'
import { ENV, SOUND } from './sound-settings.ts'

/** The settings with this line in the area `finance`. */
const withLine = (line: string) => SOUND.replace(/^( {4})timeZone: /m, `$1${line}\n$1timeZone: `)
const read = (line: string) => parseSettings(withLine(line), { folder: '/tmp', env: ENV })
function problemOf(line: string): string {
  try {
    read(line)
  } catch (err) {
    if (err instanceof SettingsError) return err.problems.map(({ field, line: at, message }) => `${field} (${at}): ${message}`).join('\n')
    throw err
  }
  return ''
}
const LINE = SOUND.split('\n').findIndex((line) => line.startsWith('    timeZone: ')) + 1

test('nothing is on that the settings do not name', () => {
  const none = parseSettings(SOUND, { folder: '/tmp', env: ENV })
  expect(none.areas.map(({ features }) => features)).toEqual(none.areas.map(() => []))
  for (const line of ['features: []', 'features:', 'features: null']) expect(read(line).areas[0]!.features).toEqual([])
  for (const name of AREA_FEATURES) expect(hasFeature(none, none.areas[0]!.id, name)).toBe(false)
})

test('a name turns one part on in one area, in the same order whoever wrote it', () => {
  const settings = read('features: [sealed_box, files]')
  const { id, features } = settings.areas[0]!
  expect(features).toEqual(['files', 'sealed_box'])
  expect([hasFeature(settings, id, 'files'), hasFeature(settings, id, 'chat'), hasFeature(settings, 'nowhere', 'files')]).toEqual([true, false, false])
  for (const name of AREA_FEATURES) expect(read(`features: [${name}]`).areas[0]!.features).toEqual([name])
})

test('to ask for every area of an organisation, again and again, reads the list of its areas once, and what goes on or off meanwhile counts at once', () => {
  let read = 0
  const areas = Array.from({ length: 300 }, (_, i) => ({ get id() { read++; return `area-${i}` }, features: (i % 2 === 0 ? ['knowledge'] : []) as AreaFeature[] }))
  for (let round = 0; round < 10; round++) for (let i = 0; i < 300; i++) expect(hasFeature({ areas }, `area-${i}`, 'knowledge')).toBe(i % 2 === 0)
  expect(read).toBe(300)
  areas[1]!.features = ['knowledge']
  areas[2]!.features = []
  expect([1, 2, 3, 300].map((i) => hasFeature({ areas }, `area-${i}`, 'knowledge'))).toEqual([true, false, false, false])
  // other settings of the same areas are asked for themselves
  expect(hasFeature({ areas: [{ id: 'area-1', features: [] }] }, 'area-1', 'knowledge')).toBe(false)
})

test('a name that nobody knows is a mistake, with its line and the names that exist', () => {
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.features`
  const unknown = `is not one of ${AREA_FEATURES.join(', ')}`
  for (const name of ['made_up', 'toString', 'constructor']) expect(problemOf(`features: [files, ${name}]`)).toBe(`${field}.1 (${LINE}): "${name}" ${unknown}`)
  // Capitals and another line in it: how it is written
  for (const [name, meant] of [['Chat', 'chat'], ['FILES', 'files'], ['sealed-box', 'sealed_box']]) expect(problemOf(`features: [runs, ${name}]`)).toBe(`${field}.1 (${LINE}): "${name}" ${unknown}. Write "${meant}"`)
  expect(problemOf('features: [runs, "files "]')).toBe(`${field}.1 (${LINE}): ${unknown}. Write "files"`)
  // What does not look like a name could be a secret in the wrong place: no message shows it
  for (const value of ['""', '"a b"', '__proto__', '"sk/5&x"', `"${'x'.repeat(41)}"`]) expect(problemOf(`features: [files, ${value}]`)).toBe(`${field}.1 (${LINE}): ${unknown}`)
  expect(problemOf('features: [files, chat, files]')).toBe(`${field} (${LINE}): has the same name twice`)
  expect(problemOf('features: { files: true }')).toBe(`${field} (${LINE}): has to be a list`)
  expect(problemOf('features: files')).toBe(`${field} (${LINE}): has to be a list`)
  for (const wrong of ['yes', 'true', '1', 'null']) expect(problemOf(`features: [${wrong}]`)).toStartWith(`${field}.0 (${LINE}): `)
})

test('a database that is new needs the switch, and the two that were there before need none', () => {
  const others: Record<string, string> = { dynamodb: 'region: eu-central-1, sign_in: access_key', redshift: 'host: asks.abc123.eu-central-1.redshift.amazonaws.com, database: shop, user: reader', snowflake: 'host: acme-eu1.example.test, database: SHOP, warehouse: AGENTS, sign_in: key_pair, user: READER', databricks: 'host: acme-eu1.example.test, warehouse_id: 4b9b953939869799, catalog: shop, client_id: agents', bigquery: 'project: acme-sales, location: EU, sign_in: key' }
  const connection = (system: string, more = '') => `connections: { shop: { kind: sql, settings: { system: ${system}, ${others[system] ?? 'host: db.acme.test, database: SHOP, user: reader'} }, secret: { env: NEXGILE_SHOP_PASSWORD } } }${more}`
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.connections.shop.settings.system`
  for (const system of ['postgresql', 'sqlserver']) expect(read(connection(system)).areas[0]!.connections).toHaveLength(1)
  for (const system of ['oracle', 'mysql', 'mariadb', 'mongodb', ...Object.keys(others)]) {
    for (const features of ['', '\n    features: [files]']) expect(problemOf(connection(system, features))).toBe(`${field} (${LINE}): is one of the new databases, which are off in this area. Write "features: [connections]" beside "connections" to switch them on`)
    expect(read(connection(system, '\n    features: [connections]')).areas[0]!.connections).toMatchObject([{ name: 'shop', kind: 'sql', settings: { system } }])
  }
})

test('a system that is no database needs its own switch beside the one for connections', () => {
  const own = { salesforce: 'host: acme.my.salesforce.com, client_id: agents', sap: 'host: sap.acme.test, services: /sap/opu/odata/sap/API_SALES_ORDER_SRV, user: reader', servicenow: 'host: acme.service-now.com, user: reader', dynamics: 'host: acme.crm4.dynamics.com, tenant: acme.test, client_id: agents' }
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.connections.desk.settings.system`
  for (const [system, settings] of Object.entries(own)) {
    const connection = (more = '') => `connections: { desk: { kind: sql, settings: { system: ${system}, ${settings} }, secret: { env: NEXGILE_SHOP_PASSWORD } } }${more}`
    for (const features of ['', '\n    features: [connections]', '\n    features: [app_sources]']) expect([system, problemOf(connection(features))]).toEqual([system, `${field} (${LINE}): is a business system that is asked like a database, and those are off in this area. Write "features: [connections, app_sources]" beside "connections" to switch them on`])
    expect(read(connection('\n    features: [app_sources, connections]')).areas[0]!.connections).toMatchObject([{ name: 'desk', kind: 'sql', settings: { system } }])
  }
})

test('SQL Server is there without a switch, and its new ways to sign in need one', () => {
  const connection = (way: string, more = '') => `connections: { shop: { kind: sql, settings: { system: sqlserver, host: db.acme.test, database: SHOP, ${way} }${/oauth|certificate/.test(way) ? ', secret: { env: NEXGILE_SHOP_PASSWORD }' : ''} } }${more}`
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.connections.shop.settings.sign_in`
  const ofEntra = 'tenant: acme.test, client_id: agents'
  for (const way of ['sign_in: machine', `sign_in: oauth, ${ofEntra}`, `sign_in: certificate, ${ofEntra}`, 'sign_in: kerberos']) {
    expect(problemOf(connection(way))).toBe(`${field} (${LINE}): is a new way to sign in, which is off in this area. Write "features: [connections]" beside "connections" to switch it on`)
    expect(read(connection(way, '\n    features: [connections]')).areas[0]!.connections).toMatchObject([{ name: 'shop', kind: 'sql' }])
  }
})

test('BigQuery needs no secret where the machine signs in, and one for a key file', () => {
  const connection = (more: string, secret = '') => `connections: { shop: { kind: sql, settings: { system: bigquery, project: acme-sales, location: EU${more} }${secret} } }\n    features: [connections]`
  const secret = ', secret: { env: NEXGILE_SHOP_PASSWORD }'
  for (const machine of ['', ', sign_in: machine']) {
    expect(read(connection(machine)).areas[0]!.connections).toMatchObject([{ name: 'shop', kind: 'sql' }])
    expect(problemOf(connection(machine, secret))).toContain('connections.shop.secret')
  }
  expect(read(connection(', sign_in: key', secret)).areas[0]!.connections).toHaveLength(1)
  expect(problemOf(connection(', sign_in: key'))).toContain('connections.shop.secret')
})

test('an agent of another platform needs its own switch', () => {
  const connection = (more = '') => `connections: { freight: { kind: a2a, settings: { url: https://freight.acme.test, sign_in: bearer, skills: { find-shipment: reads } }, secret: { env: NEXGILE_SHOP_PASSWORD } } }${more}`
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.connections.freight.kind`
  for (const features of ['', '\n    features: [connections, mcp]']) expect(problemOf(connection(features))).toBe(`${field} (${LINE}): is an agent of another platform, and those are off in this area. Write "features: [a2a]" beside "connections" to switch them on`)
  expect(read(connection('\n    features: [a2a]')).areas[0]!.connections).toMatchObject([{ name: 'freight', kind: 'a2a' }])
})

test('a value that never goes to a system, of a kind that an area asks for by name, needs the part that finds it (GRD-7)', () => {
  const connection = (hide: string, more = '') => `connections: { freight: { kind: a2a, settings: { url: https://freight.acme.test, sign_in: bearer, skills: { find-shipment: reads }, hide: [${hide}] }, secret: { env: NEXGILE_SHOP_PASSWORD } } }\n    features: [a2a${more}]`
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.connections.freight.settings.hide`
  expect(problemOf(connection('email, card'))).toBe('')
  for (const kind of SHAPES_BY_CHOICE) {
    expect(problemOf(connection(`email, ${kind}`))).toBe(`${field}.1 (${LINE}): is found by a part that is off in this area. Write "features: [organization_rules]" beside "connections" to switch it on`)
    expect(read(connection(`email, ${kind}`, ', organization_rules')).areas[0]!.connections).toMatchObject([{ name: 'freight', settings: { hide: ['email', kind] } }])
  }
})

test('a new way to sign in over HTTP needs the switch too, and the ways that were there before need none', () => {
  const connection = (settings: string, more = '') => `connections: { dock: { kind: http, settings: { url: https://dock.acme.test/api, ${settings} }${settings.includes('machine') ? '' : ', secret: { env: NEXGILE_SHOP_PASSWORD }'} } }${more}`
  const field = `areas.${parseSettings(SOUND, { folder: '/tmp', env: ENV }).areas[0]!.id}.connections.dock.settings`
  const oauth = 'token_url: https://sign-in.acme.test/token, client_id: agents'
  for (const settings of ['sign_in: bearer', 'sign_in: { basic: { user: agents } }', 'sign_in: { header: X-Key }', `sign_in: { oauth: { ${oauth} } }`, `sign_in: { oauth: { ${oauth}, client_in: body } }`]) expect(read(connection(settings)).areas[0]!.connections).toHaveLength(1)
  const ROWS: [settings: string, at: string][] = [
    ['sign_in: none, client_certificate: true', 'client_certificate'],
    ['sign_in: bearer, ca: "-----BEGIN CERTIFICATE-----"', 'ca'],
    ['sign_in: key_as_user', 'sign_in'],
    ['sign_in: { signed_token: { algorithm: ES256 } }', 'sign_in.signed_token'],
    ['sign_in: { aws: { service: execute-api, region: eu-central-1 } }', 'sign_in.aws'],
    ['sign_in: { aws: { service: execute-api, region: eu-central-1, access: machine } }', 'sign_in.aws'],
    ['sign_in: { signed_body: { header: X-Signature, over: "{body}" } }', 'sign_in.signed_body'],
    ['sign_in: { soap_header: { user: agents } }', 'sign_in.soap_header'],
    [`sign_in: { oauth: { ${oauth}, signed: { as: client, algorithm: RS256 } } }`, 'sign_in.oauth.signed'],
    [`sign_in: { oauth: { ${oauth}, client_in: certificate } }, client_certificate: true`, 'client_certificate'],
  ]
  for (const [settings, at] of ROWS) {
    for (const features of ['', '\n    features: [files]']) expect(problemOf(connection(settings, features))).toStartWith(`${field}.${at} (${LINE}): `)
    if (!settings.includes('ca:')) expect(read(connection(settings, '\n    features: [connections]')).areas[0]!.connections).toMatchObject([{ name: 'dock', kind: 'http' }])
  }
  expect(problemOf(connection(ROWS[3]![0]))).toBe(`${field}.sign_in.signed_token (${LINE}): is a new part of connections over HTTP, which is off in this area. Write "features: [connections]" beside "connections" to switch it on`)
})

describe('what the API says of them', () => {
  const person = (roles: string[], area = 'finance'): Caller => ({ kind: 'person', id: 'p', name: 'P', email: null, groups: [], signInId: 's', signedInAt: new Date(0), areas: new Map([[area, new Set(roles)]]) })
  const things = (feature?: Route['feature'], more: Partial<Route> = {}): Route => ({ ...route({ id: 'things.list', method: 'GET', path: '/api/v1/areas/:area/things', who: { kind: 'roles', roles: ['operator'] }, summary: 'Things', answer: z.object({ things: z.number() }), handle: async () => ({ things: 1 }) }), ...(feature ? { feature } : {}), ...more })

  const lines: string[] = []
  function ask(features: string, table: readonly Route[], caller: Caller) {
    const settings = features === '' ? parseSettings(SOUND, { folder: '/tmp', env: ENV }) : read(`features: ${features}`)
    // the row of the area, its content rules, those of the organisation and those of the packages are all that a route here asks for
    // the area, and that it has a release at work
    const store = { inArea: async (area: string) => [{ id: area, name: 'Finance', timeZone: 'Europe/Berlin' }, null] }
    const runtime = { settings, areaSettings: { look: async () => {}, of: () => settings.areas[0]!.content }, classes: { hiddenFrom: () => [] }, organizationRules: { look: async () => {}, held: null }, releases: { activeReleases: async () => [] }, store, version: '1.2.3', log: jsonLog((line) => void lines.push(line)) } as unknown as Runtime
    const answer = requestHandler(runtime, new RouteTable(table), async () => caller)
    return async (path: string, body?: unknown) => {
      const response = await answer(new Request(`https://tools.example.com/agents${path}`, { method: body ? 'POST' : 'GET', headers: { origin: 'https://tools.example.com', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }))
      const got = (await response.json()) as Record<string, unknown> & { error?: { code: string; message: string } }
      return { status: response.status, body: got.error ? { code: got.error.code, message: got.error.message } : got }
    }
  }
  const NOTHING = { status: 404, body: { code: 'not_found', message: 'There is nothing at this address.' } }

  test('the area route has the switches that are on, and has no such field where none is', async () => {
    const get = ROUTES.filter(({ id }) => id === 'area.get')
    const { features, ...before } = (await ask('[chat, a2a]', get, person(['auditor']))('/api/v1/areas/finance')).body as Record<string, unknown>
    expect(features).toEqual(['a2a', 'chat'])
    expect((await ask('', get, person(['auditor']))('/api/v1/areas/finance')).body).toEqual(before)
    expect(Object.keys(before)).toEqual(['id', 'name', 'timeZone', 'content'])
  })

  test('an answer that the description does not have stands in the log, by its route and its status', async () => {
    const closed = (errors?: Route['errors']) => things(undefined, { errors, handle: () => Promise.reject(new HttpError('conflict', 'It is closed for Ada Example.')) })
    const notDescribed = () => lines.splice(0).map((line) => JSON.parse(line)).filter(({ event }) => event === NOT_DESCRIBED)
    notDescribed()
    for (const errors of [['conflict'], undefined] as const) expect(await ask('', [closed(errors)], person(['operator']))('/api/v1/areas/finance/things')).toMatchObject({ status: 409 })
    expect(notDescribed()).toMatchObject([{ level: 'warn', route: 'things.list', status: 409 }])
    expect(await ask('', [things()], person(['operator']))('/api/v1/areas/finance/things')).toMatchObject({ status: 200 })
    expect(notDescribed()).toEqual([])
  })

  test('a person without a role in the area is not told, whatever is on', async () => {
    const get = ROUTES.filter(({ id }) => id === 'area.get')
    const on = await ask('[chat]', [...get, things('chat')], person(['auditor'], 'sales'))('/api/v1/areas/finance')
    expect(on.status).toBe(404)
    expect(JSON.stringify(on)).not.toContain('chat')
    expect(on).toEqual(await ask('', [...get, things('chat')], person(['auditor'], 'sales'))('/api/v1/areas/finance'))
  })

  test('a route of a part that is on works, and one of a part that is off is not there', async () => {
    const operator = person(['operator'])
    expect(await ask('[chat]', [things('chat')], operator)('/api/v1/areas/finance/things')).toEqual({ status: 200, body: { things: 1 } })
    for (const features of ['', '[]', '[channels]']) expect(await ask(features, [things('chat')], operator)('/api/v1/areas/finance/things')).toEqual(NOTHING)
    // as at an address that was never there
    expect(await ask('', [things('chat')], operator)('/api/v1/areas/finance/nothing')).toEqual(NOTHING)
    // a route without a switch asks for none
    expect(await ask('', [things()], operator)('/api/v1/areas/finance/things')).toMatchObject({ status: 200 })
  })

  test('only who has a role in the area can tell off from on: others get one answer for both', async () => {
    for (const [caller, status] of [[{ kind: 'nobody' } as Caller, 401], [person(['operator'], 'sales'), 404], [person([]), 404]] as const) {
      const [on, off] = await Promise.all(['[chat]', ''].map((features) => ask(features, [things('chat')], caller)('/api/v1/areas/finance/things')))
      expect(on!.status).toBe(status)
      expect(on).toEqual(off!)
      expect(on).not.toEqual(NOTHING)
    }
    // a role that may not call it hears that it may not when the part is on, and that there is nothing when it is off
    expect((await ask('[chat]', [things('chat')], person(['auditor']))('/api/v1/areas/finance/things')).status).toBe(403)
    expect(await ask('', [things('chat')], person(['auditor']))('/api/v1/areas/finance/things')).toEqual(NOTHING)
  })

  test('a route of two parts is there as soon as one of them is on', async () => {
    const both = things(['chat', 'a2a'])
    const statusWith = async (features: string): Promise<number> => (await ask(features, [both], person(['operator']))('/api/v1/areas/finance/things')).status
    expect([await statusWith(''), await statusWith('[mcp]'), await statusWith('[chat]'), await statusWith('[a2a]')]).toEqual([404, 404, 200, 200])
  })

  test('nothing is read or done for a route that is off: neither its body nor its handler', async () => {
    let calls = 0
    const change = things('chat', { method: 'POST', body: z.object({ needed: z.string() }), handle: async () => ({ things: (calls += 1) }) })
    expect(await ask('', [change], person(['operator']))('/api/v1/areas/finance/things', { other: 1 })).toEqual(NOTHING)
    expect((await ask('[chat]', [change], person(['operator']))('/api/v1/areas/finance/things', { other: 1 })).status).toBe(400)
    expect(calls).toBe(0)
  })

  test('the description of the API says which switch a route needs, and the table finds a switch that there is not', () => {
    const operation = (one: Route) => (openApi([one]).paths as Record<string, { get: { description: string; responses: object } }>)['/api/v1/areas/{area}/things']!.get
    expect(operation(things('chat'))).toMatchObject({ 'x-feature': 'chat', description: expect.stringContaining('Only where the area has the part "chat" switched on') })
    expect(Object.keys(operation(things('chat')).responses)).toContain('404')
    expect(operation(things())).not.toHaveProperty('x-feature')
    expect(operation(things(['chat', 'a2a']))).toMatchObject({ 'x-feature': ['chat', 'a2a'], description: expect.stringContaining('Only where the area has the part "chat" or "a2a" switched on') })
    expect(routeProblems([things('telepathy' as AreaFeature)]).join()).toContain('belongs to "telepathy", which is no switch of an area')
    expect(routeProblems([things('chat', { path: '/api/v1/things', who: { kind: 'signed_in' } })]).join()).toContain('belongs to a switch of an area, but has no area in its path')
  })
})

describe('a settings file that is changed while the program works', () => {
  test('is not told while it is being written, when each look finds another part of it', async () => {
    const lines: string[] = []
    const parts = ['', SOUND.slice(0, 20), SOUND.slice(0, 60), SOUND, SOUND, '', withLine('features: [chat]').slice(0, 40), withLine('features: [chat]')]
    let looks = 0
    const part = settingsFilePart(
      { settings: { file: 'settings.yaml', fileDigest: digestOfSettings(SOUND), folder: '.' }, log: jsonLog((line) => lines.push(JSON.parse(line).event)), env: ENV },
      1,
      async () => parts[Math.min(looks++, parts.length - 1)]!,
    )
    await part.start()
    for (const until = Date.now() + 4_000; looks < 20 && Date.now() < until; ) await Bun.sleep(1)
    await part.stop(new Date())
    expect(lines).toEqual(['settings_file_changed'])
  })

  test('is told once for each change, without a word of what stands in it, and changes nothing', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-features-'))
    const file = join(folder, 'settings.yaml')
    const lines: Array<{ event: string; level: string }> = []
    const said = () => lines.map(({ event, level }) => `${level} ${event}`)
    try {
      writeFileSync(file, SOUND)
      const settings = readSettings(file, ENV)
      expect(settings.fileDigest).toBe(digestOfSettings(SOUND))
      const part = settingsFilePart({ settings, log: jsonLog((line) => lines.push(JSON.parse(line))), env: ENV }, 5)
      const wait = async (count: number) => {
        for (const until = Date.now() + 5000; lines.length < count && Date.now() < until; ) await Bun.sleep(5)
        await Bun.sleep(40)
      }
      await part.start()
      await wait(0)
      expect(said()).toEqual([])
      writeFileSync(file, withLine('features: [chat]'))
      await wait(1)
      expect(said()).toEqual(['warn settings_file_changed'])
      expect(JSON.stringify(lines)).not.toContain('chat')
      expect(lines[0]).toMatchObject({ file })
      expect(settings.areas[0]!.features).toEqual([])
      // a file that is not there for a moment is not a change
      rmSync(file)
      await wait(1)
      writeFileSync(file, SOUND)
      await wait(2)
      expect(said()).toEqual(['warn settings_file_changed', 'info settings_file_as_before'])
      await part.stop(new Date())
      writeFileSync(file, withLine('features: [a2a]'))
      await wait(2)
      expect(lines).toHaveLength(2)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('settings that came as a text have no file to look at', async () => {
    const settings = parseSettings(SOUND, { folder: '/tmp', env: ENV })
    expect([settings.file, settings.fileDigest]).toEqual([null, null])
  })
})
