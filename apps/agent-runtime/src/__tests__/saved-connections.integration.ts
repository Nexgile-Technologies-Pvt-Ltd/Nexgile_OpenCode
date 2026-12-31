/**
 * Connections that administrators save on a page (CNX-11, #2019), with the real program: over the routes of the settings, on two copies of it, and
 * against made-up servers. A stored key never goes to a server for which nobody gave it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolCall } from '@nexgile/agent-runtime/contracts'
import { listConnectionRows, listConnections, listSecrets } from '@nexgile/agent-runtime/store'
import { readTool } from '@nexgile/agent-spec/mcp'
import { KEY, type MadeUpServers, partsShop, startFakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import { ConnectionsNow, putConnections } from '../connectors-part.ts'
import { main } from '../main.ts'
import type { PartsBase, Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

const AREA = '/api/v1/areas/finance'
const NAMES = '    mcpServers: { hosts: [127.0.0.1] }\n'
let servers: MadeUpServers
let close: () => Promise<void>
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller

const PARTS = ({ areaSettingsPart, actions }: PartsBase) => [areaSettingsPart, actions]
const inFinance = (lines: string) => (text: string) => text.replace(/^( {2}finance:\n)/m, `$1${lines}`)
const settingsWith = (lines = NAMES, features: Parameters<typeof withFeatures> = ['mcp', 'settings']) => t.settings((text) => inFinance(lines)(withFeatures(...features)(text)))
const start = (lines?: string, features?: Parameters<typeof withFeatures>) => t.start({ parts: PARTS }, settingsWith(lines, features))

beforeAll(async () => {
  ;({ servers, close } = await startFakeOAuthMcp({ port: 0 }))
  servers.add('second', { title: 'Another ledger, with the same key.', protocol: '2025-11-25', content: partsShop(), signIn: 'bearer' })
  // with "connections" an administrator may save more kinds than those of the file (own-connections.integration.ts)
  t = await createInstallation(undefined, undefined, { off: ['connections'] })
  program = await start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await close?.()
})
beforeEach(() => {
  for (const name of ['ledger', 'second']) servers.of(name).server.asked.length = 0
})

const at = (server: string, more: object = {}) => ({ kind: 'mcp', settings: { url: servers.of(server).url, sign_in: 'bearer', ...more }, secret: 'stored' })
const newestOf = async (name: string, by = program): Promise<number | null> => (await call(by, ada, 'GET', `${AREA}/settings`)).body.settings.find((one: { name: string }) => one.name === `connections.${name}`)?.change?.number ?? null
async function save(name: string, value: object, who = ada, by = program) {
  const { status, body } = await call(by, who, 'PUT', `${AREA}/settings/connections.${name}`, { value, replaces: await newestOf(name, by), reason: 'We need parts' })
  return body.error ? { status, reason: body.error.reason, fields: body.error.fields } : { status, ...body }
}
const takeAway = async (name: string, who = ada) => (await call(program, who, 'POST', `${AREA}/settings/connections.${name}/back`, { to: 0, replaces: await newestOf(name), reason: 'Not needed' })).body
const giveKey = (name: string, value = KEY, by = program) => call(by, ada, 'PUT', `${AREA}/connections/${name}/secret`, { value })
async function agree(name: string) {
  const { proposals } = (await call(program, max, 'GET', `${AREA}/settings/proposals`)).body
  const asked = proposals.find((one: { name: string }) => one.name === `connections.${name}`)
  return (await call(program, max, 'POST', `${AREA}/settings/proposals/${asked.id}/approve`, { digest: asked.digest })).body
}

let digest = ''
/** What the gateway would get for a read of this connection. */
async function stock(name: string, by = program): Promise<string> {
  digest ||= (await readTool(partsShop().tools.find((one) => one.name === 'part_stock')!))!.digest!
  const connector = await by.runtime.connectors.of('finance', name)
  if (!connector) return 'no connection'
  const asked: ToolCall = { areaId: 'finance', connection: name, operation: { tool: 'part_stock', digest }, input: { part: 'P-100' }, outputSchema: { type: 'object', properties: { stock: { type: 'integer' } }, required: ['stock'] }, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
  const outcome = await connector.read(asked)
  return outcome.kind === 'done' ? JSON.stringify(outcome.output) : `${outcome.kind} ${outcome.code}`
}
const STOCK = '{"stock":14}'
const rowsOf = (by = program) => by.runtime.store.inArea('finance', async (tx) => ({ rows: await listConnectionRows(tx), set: await listConnections(tx), secrets: await listSecrets(tx) }))
const wasSent = (server: string): string[] => servers.of(server).server.asked.map(({ headers }) => headers.authorization ?? '')

describe('a connection from a page', () => {
  test('works at once with its key, on every copy of the program and after a new start, and is taken away again', async () => {
    const second = await start()
    expect(await save('shop', at('ledger'))).toMatchObject({ status: 200, state: 'changed' })
    expect(await stock('shop')).toBe('not_sent no_settings')
    expect((await call(program, ada, 'GET', `${AREA}/connections`)).body.connections.find(({ name }: { name: string }) => name === 'shop')).toMatchObject({ kind: 'mcp', secret: { source: 'stored', kept: null } })
    expect((await giveKey('shop')).status).toBe(200)
    expect(await stock('shop')).toBe(STOCK)
    await until('the other copy knows it', async () => (await stock('shop', second)) === STOCK, 5_000)
    const { rows, secrets } = await rowsOf()
    expect(rows.find(({ name }) => name === 'shop')).toMatchObject({ kind: 'mcp', settings: at('ledger').settings, secret: 'shop', changedBy: ada.id })
    expect(secrets.find(({ name }) => name === 'shop')).toMatchObject({ source: 'stored', changedBy: ada.id })

    await second.stop()
    const third = await start()
    expect(await stock('shop', third)).toBe(STOCK)
    // the same row as before: no start writes what a person has written
    expect((await rowsOf(third)).rows).toEqual(rows)
    await third.stop()

    expect(await takeAway('shop')).toMatchObject({ state: 'changed' })
    expect(await stock('shop')).toBe('no connection')
    const after = await rowsOf()
    expect([after.rows, after.secrets].map((all) => all.filter(({ name }) => name === 'shop'))).toEqual([[], []])
    expect((await call(program, ada, 'GET', `${AREA}/connections`)).body.unused).toEqual([])
    const events = (await t.owner`select type from area_events where area_id = 'finance' and details->>'connection' = 'shop' order by number`) as Array<{ type: string }>
    expect(events.map(({ type }) => type)).toEqual(['connection.secret_stored', 'connection.secret_removed'])
  })

  test('never takes its key to another server: a second person agrees to the address, and somebody gives a key anew', async () => {
    await save('moving', at('ledger'))
    await giveKey('moving')
    expect(await stock('moving')).toBe(STOCK)
    // what is allowed there is no other way
    expect(await save('moving', at('ledger', { allow: { tools: ['part_stock'] } }))).toMatchObject({ state: 'changed' })
    expect(await stock('moving')).toBe(STOCK)

    expect(await save('moving', at('second'))).toMatchObject({ state: 'waits' })
    expect(await stock('moving')).toBe(STOCK)
    expect(await agree('moving')).toMatchObject({ state: 'changed' })
    expect(await stock('moving')).toBe('not_sent no_settings')
    expect(wasSent('second')).toEqual([])
    await giveKey('moving')
    expect(await stock('moving')).toBe(STOCK)
    expect(new Set(wasSent('second'))).toEqual(new Set([`Bearer ${KEY}`]))
  })

  test('one administrator alone cannot lead it elsewhere by taking it away and making it anew', async () => {
    await save('stable', at('ledger'))
    await giveKey('stable')
    expect(await takeAway('stable')).toMatchObject({ state: 'changed' })
    expect(await save('stable', at('second'))).toMatchObject({ state: 'waits' })
    expect(await stock('stable')).toBe('no connection')
    await agree('stable')
    // and the key of the one before is gone
    expect(await stock('stable')).toBe('not_sent no_settings')
    expect(wasSent('second')).toEqual([])
  })

  test('an address inside, a name of the file, a kind of the file: refused, with the field', async () => {
    const other = (url: string) => ({ kind: 'mcp', settings: { url, sign_in: 'none' } })
    for (const url of ['https://169.254.169.254/mcp', 'https://localhost/mcp', `http://127.0.0.2:4160/mcp`]) expect([url, await save('inside', other(url))]).toEqual([url, { status: 400, reason: 'not_usable', fields: [{ field: 'value.settings.url', message: expect.stringMatching(/leads into the network|never calls|not encrypted/) }] }])
    expect(await save('inside', { kind: 'http', settings: { url: 'https://api.example.com', sign_in: 'none' } })).toMatchObject({ status: 400, fields: [{ field: 'value.kind' }] })
    expect(await save('inside', { ...at('ledger'), secret: 'sk-ant-api03-made-up-0000000000000000000000000000000000000000' })).toMatchObject({ status: 400, reason: 'not_usable' })
    expect(await save('Inside', at('ledger'))).toMatchObject({ status: 404 })
    expect((await rowsOf()).rows.some(({ name }) => name.toLowerCase() === 'inside')).toBe(false)
  })

  test('only an administrator of the area, signed in as a person', async () => {
    for (const role of ['operator', 'approver', 'builder', 'auditor']) expect([role, (await save('mine', at('ledger'), await addPerson(program, role, { finance: [role] }))).status]).toEqual([role, 403])
    expect((await save('mine', at('ledger'), await addPerson(program, 'Gus', { sales: ['administrator'] }))).status).toBe(404)
  })
})

describe('the file and the page', () => {
  test('the file takes a name over and gives it back, and "settings write" puts what was saved into it', async () => {
    const own = await createInstallation()
    try {
      const file = (lines: string, features: Parameters<typeof withFeatures> = ['mcp', 'settings']) => own.settings((text) => inFinance(lines)(withFeatures(...features)(text)), (['mcp', 'settings'] as const).filter((part) => !features.includes(part)))
      let one = await own.start({ parts: PARTS }, file(NAMES))
      const olga = await addPerson(one, 'Olga', { finance: ['administrator'] })
      const put = async (value: object, replaces: number | null = null) => (await call(one, olga, 'PUT', `${AREA}/settings/connections.shop`, { value, replaces, reason: 'Parts' })).body
      expect(await put(at('ledger'))).toMatchObject({ state: 'changed' })
      await call(one, olga, 'PUT', `${AREA}/connections/shop/secret`, { value: KEY })
      expect(await stock('shop', one)).toBe(STOCK)
      await one.stop()

      // what the file says holds, and its place of the secret is not shown
      own.env.SHOP_KEY = 'made-up-other-key'
      one = await own.start({ parts: PARTS, env: own.env }, file(`${NAMES}    connections: { shop: { kind: mcp, settings: { url: "${servers.of('second').url}", sign_in: bearer }, secret: { env: SHOP_KEY } } }\n`))
      servers.of('second').server.asked.length = 0
      expect(await stock('shop', one)).toBe('refused sign_in_needed')
      expect(new Set(wasSent('second'))).toEqual(new Set(['Bearer made-up-other-key']))
      expect((await put(at('ledger'), 1)).error).toMatchObject({ reason: 'locked' })
      const { body } = await call(one, olga, 'GET', `${AREA}/settings`)
      expect(body.settings.find(({ name }: { name: string }) => name === 'connections.shop')).toMatchObject({ may: 'locked', value: null, file: null, problem: { code: 'locked' } })
      expect(JSON.stringify(body)).not.toContain('SHOP_KEY')
      expect((await rowsOf(one)).rows.find(({ name }) => name === 'shop')).toMatchObject({ changedBy: 'settings' })
      await one.stop()

      // the file names it no more: the saved one holds again, and wants its key anew, because the place of the file took that of the stored one
      one = await own.start({ parts: PARTS }, file(NAMES))
      expect(await stock('shop', one)).toBe('not_sent no_settings')
      expect((await rowsOf(one)).rows.find(({ name }) => name === 'shop')).toMatchObject({ changedBy: olga.id })
      await call(one, olga, 'PUT', `${AREA}/connections/shop/secret`, { value: KEY })
      expect(await stock('shop', one)).toBe(STOCK)
      await one.stop()

      // without the part, or without settings of pages, nothing of it is there, and nothing of it is lost
      for (const features of [['settings'], ['mcp']] as Array<Parameters<typeof withFeatures>>) {
        one = await own.start({ parts: PARTS }, file(NAMES, features))
        expect([features, await stock('shop', one)]).toEqual([features, 'no connection'])
        await one.stop()
      }

      const path = join(own.folder, 'runtime.yaml')
      own.settings((text) => {
        const whole = inFinance(NAMES)(withFeatures('mcp', 'settings')(text))
        writeFileSync(path, whole)
        return whole
      })
      const said = { out: [] as string[], err: [] as string[] }
      expect(await main(['settings', 'write', '--settings', path, '--to', join(own.folder, 'written.yaml')], { out: (line) => said.out.push(line), err: (line) => said.err.push(line) }, own.env), said.err.join('\n')).toBe(0)
      const written = readFileSync(join(own.folder, 'written.yaml'), 'utf8')
      expect(written).toMatch(/connections:\s+shop:\s+kind: mcp/)
      expect(written).toContain('secret: stored')
    } finally {
      await own.drop()
    }
  })

  test('a row that somebody writes into the database leads nowhere, and the next start brings back what was saved', async () => {
    await save('sealed', at('ledger'))
    await giveKey('sealed')
    await t.owner`update connections set settings = jsonb_set(settings, '{url}', ${JSON.stringify(servers.of('second').url)}::text::jsonb) where name = 'sealed'`
    expect(await stock('sealed')).toBe(STOCK)
    expect(wasSent('second')).toEqual([])
    expect(t.lines.filter(({ event, name }) => event === 'connection_is_not_as_set' && name === 'sealed').length).toBeGreaterThan(0)
    const again = await start()
    expect((await rowsOf(again)).rows.find(({ name }) => name === 'sealed')).toMatchObject({ settings: { url: servers.of('ledger').url }, changedBy: ada.id })
    await again.stop()
  })

  test('while a program starts, others save connections: none is written over by what the starting one had read', async () => {
    const { runtime } = program
    const settings = settingsWith()
    const now = new ConnectionsNow(settings)
    now.andSaved(runtime.areaSettings)
    let isDone = false
    const starting = (async () => {
      for (let count = 0; !isDone; count++) await putConnections(now, settings, runtime.store, runtime.log, new Date())
    })()
    for (let count = 0; count < 12; count++) expect(await save('busy', at('ledger', { allow: { tools: [`tool_${count}`] } }))).toMatchObject({ state: 'changed' })
    isDone = true
    await starting
    expect((await rowsOf()).rows.find(({ name }) => name === 'busy')).toMatchObject({ settings: { allow: { tools: ['tool_11'] } }, changedBy: ada.id })
  })
})
