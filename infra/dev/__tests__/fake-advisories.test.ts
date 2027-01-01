/** SCN-4: the made-up open database of weaknesses, over HTTP, on the port of the made-up connections: its files, `etag`, its states, and that it remembers every question. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { ADVISORY_SYSTEMS, type MadeUpAdvisory } from '../fake-advisories.ts'
import { startFakeOAuthMcp, type FakeOAuthMcp } from '../fake-oauth-mcp.ts'

let server: FakeOAuthMcp
beforeAll(async () => { server = await startFakeOAuthMcp({ port: 0 }) })
afterAll(() => server.close())

const file = (system: string, init?: RequestInit) => fetch(`${server.url}/advisories/${system}/all.zip`, init)
const change = (body: unknown) => fetch(`${server.url}/_dev/advisories`, { method: 'POST', body: JSON.stringify(body) })
const entries = (zip: Uint8Array): MadeUpAdvisory[] => Object.values(unzipSync(zip)).map((one) => JSON.parse(strFromU8(one)) as MadeUpAdvisory)
const read = async (system: string) => entries(new Uint8Array(await (await file(system)).arrayBuffer()))

const TWO: MadeUpAdvisory = {
  id: 'GHSA-2222-3333-4444', summary: 'Sends files to a stranger',
  affected: [{ package: { ecosystem: 'npm', name: 'left-stream' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '2.4.0' }, { fixed: '2.4.1' }] }] }, { package: { ecosystem: 'PyPI', name: 'left-stream' }, versions: ['2.4.0'] }],
}

test('one file for each of the eight systems, with whole entries of that system only', async () => {
  for (const system of ADVISORY_SYSTEMS) {
    const found = await read(system)
    expect(found.map(({ affected }) => affected[0]!.package.ecosystem)).toEqual([system])
    expect(found[0]!.id).toMatch(/^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/)
  }
  expect(new Set((await Promise.all(ADVISORY_SYSTEMS.map(read))).flat().map(({ id }) => id)).size).toBe(8)
})

test('a file that somebody has already is not sent again, until something in it changes', async () => {
  const etag = (await file('npm')).headers.get('etag')!
  expect((await file('npm', { headers: { 'if-none-match': etag } })).status).toBe(304)
  await change({ put: [TWO] })
  const again = await file('npm', { headers: { 'if-none-match': etag } })
  expect([again.status, again.headers.get('etag') === etag]).toEqual([200, false])
  expect((await read('npm')).map(({ id }) => id)).toContain(TWO.id)
  expect((await read('PyPI')).map(({ id }) => id)).toContain(TWO.id)
  expect((await read('Go')).map(({ id }) => id)).not.toContain(TWO.id)
  await change({ remove: [TWO.id] })
  expect((await file('npm')).headers.get('etag')).toBe(etag)
})

test('away, broken, half and emptied', async () => {
  await change({ put: [TWO] })
  await change({ state: 'away' })
  expect((await file('npm')).status).toBe(503)
  await change({ state: 'broken' })
  const broken = new Uint8Array(await (await file('npm')).arrayBuffer())
  expect(() => entries(broken)).toThrow()
  await change({ state: 'half' })
  expect(await file('npm').then((answer) => answer.arrayBuffer()).then(() => 'whole', () => 'cut')).toBe('cut')
  await change({ state: 'emptied' })
  expect(await read('npm')).toHaveLength(1)
  expect((await change({ state: 'asleep' })).status).toBe(400)
  // one file alone: the others are as they were
  await change({ state: 'ok' })
  await change({ state: 'away', system: 'PyPI' })
  expect([(await file('PyPI')).status, (await file('npm')).status]).toEqual([503, 200])
  expect((await change({ state: 'away', system: 'apt' })).status).toBe(400)
  await change({ state: 'ok', remove: [TWO.id] })
  expect((await file('PyPI')).status).toBe(200)
  expect((await read('npm')).map(({ id }) => id)).not.toContain(TWO.id)
})

test('it gives files and nothing else, and remembers who asked for what', async () => {
  for (const path of ['npm/GHSA-2222-3333-4444.json', 'npm/all.zip?package=left-stream', 'v1/query', 'Debian/all.zip']) expect((await fetch(`${server.url}/advisories/${path}`)).status).toBeGreaterThanOrEqual(400)
  expect((await file('npm', { method: 'POST', body: '{"package":"left-stream"}' })).status).toBe(405)
  const { asked } = await (await fetch(`${server.url}/_dev/advisories`)).json() as { asked: Array<{ method: string; path: string }> }
  expect(asked.slice(-5).map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /npm/GHSA-2222-3333-4444.json', 'GET /npm/all.zip?package=left-stream', 'GET /v1/query', 'GET /Debian/all.zip', 'POST /npm/all.zip'])
})
