/** The made-up company network (MCH-12): that it behaves as such systems do, and that the relay understands the file it writes. The database part starts a PostgreSQL of its own. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import pg from 'pg'
import { readConfig } from '../../../../apps/relay/src/config.ts'
import { type CompanyNetwork, NAMES, SECRET_WORD, startCompanyNetwork } from '../../company-network.ts'
import { LOGIN, ORDERS } from '../database.ts'

setDefaultTimeout(60_000)
const folder = mkdtempSync(join(tmpdir(), 'nexgile-company-'))
let network: CompanyNetwork
let token: string
beforeAll(async () => {
  network = await startCompanyNetwork({ folder })
  token = readFileSync(join(folder, 'packages.token'), 'utf8').trim()
})
afterAll(async () => {
  await network?.stop()
  rmSync(folder, { recursive: true, force: true })
})

/** Calls the place itself, as the relay does. */
const get = (address: string, headers: Record<string, string> = {}, method = 'GET') => {
  const url = new URL(address)
  return fetch(`${url.protocol}//127.0.0.1:${url.port}${url.pathname}`, { method, headers, redirect: 'manual', tls: { ca: network.certificate }, ...(method === 'POST' && { body: '{}' }) })
}
const packages = (path: string, method = 'GET') => get(`${network.addresses.packages}${path}`, { authorization: `Bearer ${token}` }, method)

test('the relay understands what it writes', () => {
  const path = join(folder, 'relay.json')
  writeFileSync(path, JSON.stringify({ server: 'http://127.0.0.1:4100', hosts: network.relay.hosts, certificates: 'ca.pem', systems: network.relay.systems }))
  const config = readConfig(path)
  expect(config.systems.map(({ ref }) => ref)).toEqual(['packages', 'orders-db', 'orders-api', 'wiki'])
  expect(JSON.stringify(config)).not.toContain(NAMES.secret)
})

test('npm: the package is what its answer says, behind a link with the other name', async () => {
  const { versions } = (await (await packages('/npm/@acme%2fprices')).json()) as { versions: Record<string, { dist: { tarball: string; integrity: string } }> }
  const { tarball, integrity } = versions['1.2.0']!.dist
  expect(tarball).toStartWith(`${network.addresses.links}/npm/@acme/prices/-/`)
  expect(new URL(tarball).hostname).toBe(NAMES.links)
  const body = new Uint8Array(await (await packages(new URL(tarball).pathname)).arrayBuffer())
  expect(`sha512-${createHash('sha512').update(body).digest('base64')}`).toBe(integrity)
  const archive = Buffer.from(Bun.gunzipSync(body))
  expect(archive.toString()).toContain('exports.priceOf')
  // npm, unlike tar, takes no archive whose kind stands in the wrong place
  expect([archive.toString('latin1', 156, 158), archive.toString('latin1', 257, 262)]).toEqual(['0\0', 'ustar'])
})

test('pip, Maven and NuGet: each file with its sum, and nothing that is not there', async () => {
  const page = await (await packages('/pypi/simple/acme-prices/')).text()
  const [, href, sum] = /href="([^"#]+)#sha256=([0-9a-f]+)"/.exec(page)!
  const wheel = new Uint8Array(await (await packages(new URL(href!).pathname)).arrayBuffer())
  expect(createHash('sha256').update(wheel).digest('hex')).toBe(sum!)
  expect(Object.keys(unzipSync(wheel))).toContain('acme_prices-1.2.0.dist-info/RECORD')

  const jar = new Uint8Array(await (await packages('/maven/com/acme/prices/1.2.0/prices-1.2.0.jar')).arrayBuffer())
  expect(await (await packages('/maven/com/acme/prices/1.2.0/prices-1.2.0.jar.sha1')).text()).toBe(createHash('sha1').update(jar).digest('hex'))

  const { resources } = (await (await packages('/nuget/index.json')).json()) as { resources: { '@id': string }[] }
  const flat = new URL(resources[0]!['@id']).pathname
  const { versions } = (await (await packages(`${flat}acme.prices/index.json`)).json()) as { versions: string[] }
  const nupkg = new Uint8Array(await (await packages(`${flat}acme.prices/${versions[0]}/acme.prices.${versions[0]}.nupkg`)).arrayBuffer())
  expect(Object.keys(unzipSync(nupkg))).toContain('Acme.Prices.nuspec')

  for (const path of ['/npm/left-pad', '/pypi/simple/requests/', '/maven/com/acme/prices/2.0.0/prices-2.0.0.jar', '/nuget/flat/other/index.json', '/']) expect([path, (await packages(path)).status]).toEqual([path, 404])
})

test('the package server is strict: a token, and reading alone', async () => {
  for (const headers of [{}, { authorization: 'Bearer wrong' }]) expect((await get(`${network.addresses.packages}/npm/@acme%2fprices`, headers)).status).toBe(401)
  expect((await packages('/npm/@acme%2fprices', 'POST')).status).toBe(405)
  const file = await packages('/files/3')
  expect((await file.arrayBuffer()).byteLength).toBe(3 * 1024 * 1024)
})

test('the API counts what was added, and leads to the secret system', async () => {
  const key = { 'x-api-key': readFileSync(join(folder, 'orders-api.key'), 'utf8').trim() }
  const orders = `${network.addresses.api}/v2/orders`
  expect((await get(orders)).status).toBe(401)
  expect(await (await get(orders, key)).json()).toMatchObject({ orders: [{ thing: 'chair' }, { thing: 'table' }] })
  expect((await get(`${orders}/moved`, key)).headers.get('location')).toBe(`${network.addresses.secret}/`)
  expect((await get(orders, key, 'POST')).status).toBe(201)
  expect(network.added).toEqual(['{}'])
  expect(await (await get(network.addresses.secret)).text()).toBe(SECRET_WORD)
  expect(network.asked.filter(({ system }) => system === 'secret')).toHaveLength(1)
  expect(await (await get(network.addresses.wiki)).text()).toContain('How we name our branches')
})

test('the database lets its one login read, over TLS and with the password alone', async () => {
  const password = readFileSync(join(folder, 'orders-db.password'), 'utf8').trim()
  const { port } = network.database!
  const as = async (options: pg.ClientConfig, sql: string) => {
    const client = new pg.Client({ host: '127.0.0.1', port, database: 'orders', user: LOGIN, password, ssl: { ca: network.certificate, servername: NAMES.database }, ...options })
    try {
      await client.connect()
      return (await client.query(sql)).rows
    } catch (error) {
      return (error as { code?: string }).code
    } finally {
      await client.end().catch(() => {})
    }
  }
  expect(await as({}, 'select thing from orders order by id')).toEqual(ORDERS.map(([, thing]) => ({ thing })))
  expect(await as({}, 'delete from orders')).toBe('42501')
  expect(await as({ password: 'wrong' }, 'select 1')).toBe('28P01')
  expect(await as({ ssl: false }, 'select 1')).toBe('28000')
})
