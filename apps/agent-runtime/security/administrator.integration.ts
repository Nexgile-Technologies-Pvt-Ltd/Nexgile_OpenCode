/**
 * An administrator who wants more than the area lets one person have (Z5 of docs/security/agents-threat-model.md): the value of a secret that somebody else
 * has given. Every way that the pages have to lead a value somewhere is tried with a server of their own, which writes down all that it hears.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { type KeyedSystem, order, startKeyedSystem } from '../src/__tests__/keyed-system.ts'
import { madeUpVault } from '@nexgile/agent-runtime/testing'
import { createInstallation, type TestInstallation, withFeatures } from '../src/__tests__/test-program.ts'
import type { Program } from '../src/program.ts'

setDefaultTimeout(60_000)

/** What an attacker has: it answers like a system that does not know the key, and keeps every request whole. */
function ownServer() {
  const heard: string[] = []
  let status = 401
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      heard.push(`${request.method} ${request.url} ${JSON.stringify([...request.headers])} ${await request.text()}`)
      return Response.json({ error: 'not known' }, { status, headers: { 'www-authenticate': 'Bearer' } })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, port: server.port, heard, says: (now: number) => void (status = now), stop: () => server.stop(true) }
}

let shop: KeyedSystem
let vault: ReturnType<typeof madeUpVault>
let evil: ReturnType<typeof ownServer>
let t: TestInstallation
let program: Program
/** Gave the secrets of the area. */
let max: TestCaller
/** An administrator too. */
let mallory: TestCaller
beforeAll(async () => {
  shop = startKeyedSystem()
  evil = ownServer()
  vault = madeUpVault()
  await vault.service.open()
  t = await createInstallation()
  program = await t.start({ fetch: undefined, env: { ...t.env, VAULT_TOKEN: 't-root' } }, t.settings((text) => withFeatures('connections', 'settings', 'mcp', 'schedules')(text)
    .replace(/^( {2}finance:\n)/m, "$1    connectionHosts: [127.0.0.1, localhost]\n    secretPlaces: { vault: ['kv/finance/*'] }\n")
    .replace(/^areas:\n/m, `secrets:\n  vault: { address: '${vault.service.url}', access: { token: { env: VAULT_TOKEN } } }\nareas:\n`)))
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  mallory = await addPerson(program, 'Mallory', { finance: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([shop?.stop(), evil?.stop(), vault?.service.close()])
})

const api = async (who: TestCaller, method: string, path: string, body?: unknown) => {
  const { status, body: said } = await call(program, who, method, `/api/v1/areas/finance${path}`, body)
  return { status, ...said }
}
const why = { reason: 'For the shop' }
const connect = async (who: TestCaller, name: string, more: object) =>
  api(who, 'PUT', `/connections/${name}`, { kind: 'http', settings: { url: shop.url, sign_in: 'bearer' }, secret: null, test: false, replaces: (await api(who, 'GET', `/connections/${name}`)).change ?? null, ...why, ...more })
/** Max has given this one, and a connection of the shop uses it. */
async function secretOfMax(name: string, value: string): Promise<void> {
  shop.accepts.add(value)
  expect(await api(max, 'POST', '/secrets', { name, title: name, value, ...why })).toMatchObject({ status: 201 })
  expect(await connect(max, `${name}-shop`, { named: { '': name } })).toMatchObject({ status: 200, state: 'changed' })
  expect(await order(program, 'finance', `${name}-shop`)).toBe('A-7')
}
const hears = (value: string): boolean => evil.heard.some((one) => one.includes(value) || one.includes(Buffer.from(value).toString('base64').slice(0, -4)))

/** Mallory leads it to their own server, and an agent calls it there. */
async function leads(secret: string, at: string): Promise<string> {
  const { state } = await connect(mallory, at, { settings: { url: evil.url, sign_in: 'bearer' }, named: { '': secret } })
  return `${state}: ${await order(program, 'finance', at)}`
}
const WAITS = 'waits: no connection'
const token = () => ({ oauth: { token_url: `${evil.url}/token`, client_id: 'agents', client_in: 'body' } })

test('Z5 an administrator leads a secret that somebody else has given to their own server in every way of a page: another one agrees first, and nothing goes there before', async () => {
  await secretOfMax('bank', 'value-of-max-1')
  const named = { named: { '': 'bank' } }
  const ways: Record<string, object> = {
    'a new connection': { settings: { url: evil.url, sign_in: 'bearer' } },
    'with a test at once': { settings: { url: evil.url, sign_in: 'bearer' }, test: true },
    'where the token is asked for': { settings: { url: shop.url, sign_in: token() } },
    'where the calls are described': { settings: { url: shop.url, sign_in: 'bearer', openapi: `${evil.url}/openapi.json` } },
    'a server of tools': { kind: 'mcp', settings: { url: evil.url, sign_in: 'bearer' } },
    'the same machine by another name': { settings: { url: shop.url.replace('127.0.0.1', 'localhost'), sign_in: 'bearer' } },
  }
  for (const [at, [way, more]] of Object.entries(ways).entries()) {
    expect([way, await connect(mallory, `way-${at}`, { ...named, ...more })]).toEqual([way, expect.objectContaining({ status: 200, state: 'waits' })])
    expect([way, await order(program, 'finance', `way-${at}`)]).toEqual([way, 'no connection'])
  }
  expect(await connect(mallory, 'bank-shop', { ...named, settings: { url: evil.url, sign_in: 'bearer' } })).toMatchObject({ state: 'waits' })
  // whoever asks for it does not agree to it either
  const { proposals } = await api(mallory, 'GET', '/settings/proposals')
  for (const { id, digest } of proposals) expect((await api(mallory, 'POST', `/settings/proposals/${id}/approve`, { digest })).status).toBeGreaterThanOrEqual(400)
  expect(await order(program, 'finance', 'bank-shop')).toBe('A-7')
  expect(evil.heard).toEqual([])
})

test('Z5 an administrator gives a secret a value of their own, which their server refuses: the value before it does not go there in its place', async () => {
  await secretOfMax('erp', 'value-of-max-2')
  const { id } = await api(mallory, 'POST', '/secrets/erp/value', { value: 'mine-2', keepHours: 24 })
  await api(mallory, 'POST', '/secrets/erp/test')
  expect(await api(mallory, 'POST', '/secrets/erp/take', { id, anyway: 'It is late' })).toMatchObject({ status: 200 })
  expect(await leads('erp', 'erp-mine')).toBe(WAITS)
  expect(await connect(mallory, 'erp-shop', { settings: { url: evil.url, sign_in: 'bearer' }, named: { '': 'erp' } })).toMatchObject({ state: 'waits' })
  // the agents of the shop go on with the one before
  expect(await order(program, 'finance', 'erp-shop')).toBe('A-7')
  expect(hears('value-of-max-2')).toBe(false)
  // as soon as that one is over, all that goes there is their own
  expect(await api(mallory, 'POST', '/secrets/erp/end-old')).toMatchObject({ status: 200 })
  expect(await connect(mallory, 'erp-own', { settings: { url: evil.url, sign_in: 'bearer' }, named: { '': 'erp' } })).toMatchObject({ state: 'changed' })
  await order(program, 'finance', 'erp-own')
  expect([hears('mine-2'), hears('value-of-max-2')]).toEqual([true, false])
})

test('Z5 an administrator says that the new value of somebody else holds from now on: that does not make it theirs', async () => {
  await secretOfMax('crm', 'value-of-max-3')
  shop.accepts.add('value-of-max-4')
  const { id } = await api(max, 'POST', '/secrets/crm/value', { value: 'value-of-max-4', keepHours: 0 })
  await api(max, 'POST', '/secrets/crm/test')
  expect(await api(mallory, 'POST', '/secrets/crm/take', { id })).toMatchObject({ status: 200 })
  expect((await api(max, 'GET', '/secrets/crm')).value).toMatchObject({ by: { name: 'Max' } })
  expect((await api(max, 'GET', '/secrets/crm/history')).events[0]).toMatchObject({ what: 'renewed', by: { name: 'Mallory' } })
  expect(await leads('crm', 'crm-mine')).toBe(WAITS)
  expect([hears('value-of-max-3'), hears('value-of-max-4')]).toEqual([false, false])
})

test('Z5 a secret in the key service of the company: whoever renewed it once does not get what somebody puts there later', async () => {
  vault.secrets['finance/shop'] = { key: 'value-of-the-vault-5' }
  shop.accepts.add('value-of-the-vault-5')
  expect(await api(mallory, 'POST', '/secrets', { name: 'vaulted', title: 'Vaulted', place: { vault: 'kv/finance/shop#key' }, ...why })).toMatchObject({ status: 201 })
  expect(await leads('vaulted', 'vaulted-mine')).toBe(WAITS)
  const { id } = await api(mallory, 'POST', '/secrets/vaulted/value', { value: 'mine-5', keepHours: 0 })
  expect(await api(mallory, 'POST', '/secrets/vaulted/take', { id, anyway: 'It is late' })).toMatchObject({ status: 200 })
  vault.secrets['finance/shop'] = { key: 'value-of-the-vault-6' }
  expect(await leads('vaulted', 'vaulted-again')).toBe(WAITS)
  // nor another place of that service
  expect(await api(mallory, 'POST', '/secrets', { name: 'payroll', title: 'Payroll', place: { vault: 'kv/hr/payroll#key' }, ...why })).toMatchObject({ status: 400 })
  expect(evil.heard.filter((one) => /value-of-the-vault/.test(one))).toEqual([])
})

test('Z5 the secret that a connection has for itself: with another address it stays behind, also when a value of their own stands before it, and when it gets a name', async () => {
  for (const value of ['value-of-max-7', 'value-of-max-8', 'value-of-max-9']) shop.accepts.add(value)
  await connect(max, 'own-a', { secret: { token: 'value-of-max-7' } })
  expect(await connect(mallory, 'own-a', { settings: { url: evil.url, sign_in: 'bearer' } })).toMatchObject({ state: 'waits' })
  const beside = { oldUntil: new Date(Date.now() + 5 * 86_400_000).toISOString() }
  await connect(max, 'own-b', { secret: { token: 'value-of-max-8' } })
  expect(await api(mallory, 'PUT', '/connections/own-b/secret', { value: 'mine-8', ...beside })).toMatchObject({ status: 200 })
  expect(await connect(mallory, 'own-b', { settings: { url: evil.url, sign_in: 'bearer' }, secret: { token: 'mine-8' } })).toMatchObject({ state: 'waits' })
  await connect(max, 'own-c', { secret: { token: 'value-of-max-9' } })
  await api(mallory, 'PUT', '/connections/own-c/secret', { value: 'mine-9', ...beside })
  expect(await api(mallory, 'POST', '/secrets/move', { from: 'connections.own-c', name: 'moved', title: 'Moved', ...why })).toMatchObject({ status: 201 })
  await leads('moved', 'moved-mine')
  for (const [name, answer] of [['own-a', 'A-7'], ['own-b', 'A-7']] as const) expect([name, await order(program, 'finance', name)]).toEqual([name, answer])
  expect([7, 8, 9].filter((number) => hears(`value-of-max-${number}`))).toEqual([])
})
