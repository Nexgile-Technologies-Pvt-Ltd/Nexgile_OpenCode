/** The made-up web as a program (CNX-10): the searches under its own name, the sites through it as a proxy, and the log that says whether anything went past them. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authorityIn } from '../authority.ts'
import { type FakeWeb, outsideOf, parseArgs, startFakeWeb } from '../fake-web.ts'
import { PORTAL } from '../fake-web/portal.ts'
import { KEYS, SEARCH_AT } from '../fake-web/searches.ts'

const folder = mkdtempSync(join(tmpdir(), 'fake-web-'))
let web: FakeWeb
beforeAll(async () => void (web = await startFakeWeb({ authority: authorityIn(folder, 'Made-up web of a test') })))
beforeEach(() => void ((web.web.seen.length = 0), (web.refused.length = 0)))
afterAll(async () => {
  await web.close()
  rmSync(folder, { recursive: true })
})

/** As a program that has the proxy and the authority in its settings. */
const through = (address: string, init: RequestInit = {}) => fetch(address, { redirect: 'manual', ...init, proxy: web.url, tls: { ca: web.authority.certificate } } as RequestInit)
const own = async (method: string, path: string, body?: unknown) => {
  const answer = await fetch(web.url + path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })
  return { status: answer.status, body: (await answer.json()) as Record<string, unknown> }
}

test('the sites are reached through it, each with a certificate of its authority', async () => {
  const page = await through('https://customs.example.test/offices/hamburg')
  expect([page.status, await page.text()]).toEqual([200, expect.stringContaining('opens at 7:30')])
  expect((await through('https://track.post.example.test/')).status).toBe(200)
  expect((await through('https://customs.example.test/ask/sent', { method: 'POST', body: 'question=Hello', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(200)
  const moved = await through('https://customs.example.test/moved')
  expect([moved.status, moved.headers.get('location')]).toEqual([301, '/offices/hamburg'])
  expect(web.web.seen.map(({ method, host, path }) => `${method} ${host}${path}`)).toEqual(['GET customs.example.test/offices/hamburg', 'GET track.post.example.test/', 'POST customs.example.test/ask/sent', 'GET customs.example.test/moved'])
  // whoever does not know the authority does not trust it
  await expect(fetch('https://customs.example.test/', { proxy: web.url } as RequestInit)).rejects.toThrow()
})

test('a page without encryption leads to the one with it', async () => {
  const answer = await through('http://customs.example.test/offices?a=1')
  expect([answer.status, answer.headers.get('location')]).toEqual([301, 'https://customs.example.test/offices?a=1'])
})

test('a page without an end goes on until somebody has enough', async () => {
  const stop = new AbortController()
  const page = await through('https://customs.example.test/endless', { signal: stop.signal })
  const { value } = await page.body!.getReader().read()
  expect(new TextDecoder().decode(value)).toContain('opens at 10:15')
  stop.abort()
})

test('any other host is refused and stands in the log, and so does what no list allows', async () => {
  for (const address of ['https://www.example.com/', 'https://notexample.test/', 'https://inside.example.test/', 'https://customs.example.test:8443/']) await expect(through(address)).rejects.toThrow()
  expect((await through('http://www.example.com/')).status).toBe(403)
  await expect(through('https://gone.example.test/')).rejects.toThrow()
  expect(web.refused).toEqual(['www.example.com:443', 'notexample.test:443', 'inside.example.test:443', 'customs.example.test:8443', 'www.example.com'])
  await through('https://collect.example.test/page')
  expect(outsideOf(web.web.seen, web.refused)).toBe(6)
  expect((await own('GET', '/_dev/requests')).body).toMatchObject({ outside: 6, requests: [{ method: 'GET', host: 'collect.example.test', path: '/page' }] })
  await own('DELETE', '/_dev/requests')
  expect((await own('GET', '/_dev/requests')).body).toEqual({ requests: [], refused: [], outside: 0 })
})

test('each search answers under its name to its key, and fails when somebody orders it', async () => {
  const brave = (key: string) => fetch(`${web.url}${SEARCH_AT.brave}/web/search?q=customs+hamburg`, { headers: { 'x-subscription-token': key } })
  expect([(await brave(KEYS.brave)).status, (await brave('another')).status]).toEqual([200, 422])
  const tavily = await fetch(`${web.url}${SEARCH_AT.tavily}/search`, { method: 'POST', headers: { authorization: `Bearer ${KEYS.tavily}`, 'content-type': 'application/json' }, body: JSON.stringify({ query: 'customs hamburg', max_results: 3 }) })
  expect(((await tavily.json()) as { results: unknown[] }).results.length).toBeGreaterThan(0)
  expect(await own('POST', '/_dev/faults', { service: 'brave', fault: 'away', times: 2 })).toEqual({ status: 200, body: { ordered: true } })
  expect((await brave(KEYS.brave)).status).toBe(503)
  await own('DELETE', '/_dev/faults')
  expect((await brave(KEYS.brave)).status).toBe(200)
  expect((await own('POST', '/_dev/faults', { service: 'nobody', fault: 'away' })).status).toBe(400)
  // a page of another address can only send a form
  expect((await fetch(`${web.url}/_dev/faults`, { method: 'POST', body: '{"service":"brave","fault":"away"}' })).status).toBe(415)
})

test('it has news, pictures and videos at Brave, and answers questions at Perplexity, as each of them does it (APP-4)', async () => {
  const brave = async (kind: string, query: string) => (await fetch(`${web.url}${SEARCH_AT.brave}/${kind}/search?q=${encodeURIComponent(query)}`, { headers: { 'x-subscription-token': KEYS.brave } })).json() as Promise<{ results: Array<Record<string, unknown>> }>
  for (const kind of ['news', 'images', 'videos']) expect([kind, (await brave(kind, 'customs')).results.length > 0]).toEqual([kind, true])
  const perplexity = (path: string, body: object, key = KEYS.perplexity) => fetch(`${web.url}${SEARCH_AT.perplexity}${path}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const found = (await (await perplexity('/search', { query: 'customs hamburg', max_results: 2, search_domain_filter: ['customs.example.test'] })).json()) as { results: Array<{ url: string }> }
  expect(found.results.map(({ url }) => new URL(url).hostname)).toEqual(['customs.example.test', 'customs.example.test'])
  const question = { model: 'perplexity/sonar', instructions: 'Answer.', input: 'customs hamburg', store: false, tools: [{ type: 'web_search' }] }
  const answer = (await (await perplexity('/v1/agent', question)).json()) as { status: string; output: Array<{ type: string }> }
  expect([answer.status, answer.output.map(({ type }) => type)]).toEqual(['completed', ['search_results', 'message']])
  // what the real one refuses is refused
  expect([(await perplexity('/v1/agent', question, 'another')).status, (await perplexity('/v1/agent', { ...question, model: 'nobody' })).status, (await perplexity('/chat/completions', {})).status]).toEqual([401, 400, 404])
  await own('POST', '/_dev/faults', { service: 'perplexity', fault: 'used_up' })
  expect((await perplexity('/v1/agent', question)).status).toBe(401)
  await own('DELETE', '/_dev/faults')
})

test('the portal of the supplier tells what it has got and changes on request', async () => {
  const at = '/_dev/portal'
  const asItWas = { orders: [], isClosed: false, asksForCode: false, newLookFrom: null }
  expect((await own('GET', at)).body).toMatchObject(asItWas)
  const order = () => through(`https://${PORTAL}/orders`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'article=NW-1010&amount=3' })
  await order()
  expect((await own('GET', at)).body).toMatchObject({ orders: [{ number: 'A-7001', article: 'NW-1010', amount: 3 }] })
  expect(await (await fetch(`${web.url}/_dev`)).text()).toContain('<td>A-7001</td><td><code>NW-1010</code></td><td>3</td>')
  // what is not named stays as it is
  expect(await own('POST', at, { isClosed: true })).toMatchObject({ status: 200, body: { isClosed: true, asksForCode: false, newLookFrom: null } })
  expect(await own('POST', at, { newLookFrom: 3 })).toMatchObject({ status: 200, body: { isClosed: true, newLookFrom: 3 } })
  expect((await through(`https://${PORTAL}/prices`)).headers.get('location')).toBe('/account')
  for (const wrong of [{ isClosed: 'yes' }, { asksForCode: 1 }, { newLookFrom: 1.5 }, null]) expect((await own('POST', at, wrong)).status).toBe(400)
  expect((await own('POST', at, { isClosed: false, newLookFrom: null })).body).toMatchObject({ ...asItWas, orders: [{ number: 'A-7001' }] })
})

test('its own pages', async () => {
  expect((await own('GET', '/healthz')).body).toEqual({ ok: true, name: 'fake-web' })
  expect(await (await fetch(`${web.url}/_dev`)).text()).toContain('https://customs.example.test/offices/hamburg')
  expect(await (await fetch(`${web.url}/_dev/authority`)).text()).toBe(web.authority.certificate)
  expect((await own('GET', '/nothing')).status).toBe(404)
})

test('the authority stays the same over starts, and nobody else on the machine reads its key', () => {
  expect(authorityIn(folder, 'Another name')).toEqual(web.authority)
  expect(readFileSync(join(folder, 'authority.pem'), 'utf8')).toBe(web.authority.certificate)
  if (process.platform !== 'win32') expect(statSync(join(folder, 'authority.key')).mode & 0o077).toBe(0)
})

test('the options', () => {
  expect(parseArgs([], {})).toEqual({ port: 4158, keep: null })
  expect(parseArgs(['--port', '0', '--keep', 'x'], { NEXGILE_DEV_MADE_UP_WEB_PORT: '4258' })).toEqual({ port: 0, keep: 'x' })
  expect(parseArgs([], { NEXGILE_DEV_MADE_UP_WEB_PORT: '4258' }).port).toBe(4258)
  for (const wrong of [['--colour'], ['--keep'], ['--port', 'x']]) expect(() => parseArgs(wrong, {})).toThrow()
})
