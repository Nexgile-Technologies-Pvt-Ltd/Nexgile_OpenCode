/** The page and the line of script with which people without an account come to an agent (#2177): what the Runtime writes into them, and where they open. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isMarkedSite, type TalkSettings, type WindowSettings } from '@nexgile/agent-spec/public-window'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { LampWorld, lampsIn, newNetwork, openLamps, SHOP_SITE, soon, TERMS } from './visitors-world.ts'

setDefaultTimeout(60_000)

const world = new LampWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
let id: string

const PAGE = '<!DOCTYPE html>\n<html lang="en">\n<head><base href="/"><meta name="talk" content=""><title>Talk</title></head><body></body></html>'
beforeAll(async () => {
  t = await createInstallation(world.settings, undefined, { off: { sales: 'as-written' } })
  const folder = join(t.folder, 'console')
  await mkdir(folder)
  await writeFile(join(folder, 'index.html'), '<html><base href="/"><meta name="runtime-build" content=""></html>')
  await writeFile(join(folder, 'talk.html'), PAGE)
  await writeFile(join(folder, 'window.js'), '(()=>{show(WINDOW_SETTINGS)})()')
  program = await t.start({ fetch: world.fetch, consoleFolder: folder })
  await lampsIn(program)
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  id = await openLamps(program, ada)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

const get = (path: string, headers: Record<string, string> = {}) => fetch(`${program.url}${path}`, { headers: { 'x-forwarded-for': newNetwork(), ...headers }, redirect: 'manual' })
async function terms(change: object): Promise<void> {
  const { agents } = (await call(program, ada, 'GET', '/api/v1/areas/finance/public-agents')).body
  const answer = await call(program, ada, 'PUT', `/api/v1/areas/finance/public-agents/${id}`, { ...TERMS, ...change, version: agents[0].version, open: true, reason: 'For a test' })
  if (answer.status !== 200) throw new Error(JSON.stringify(answer.body))
}
const settingsIn = (html: string): TalkSettings => JSON.parse(/<meta name="talk" content="([^"]*)">/.exec(html)![1]!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&amp;', '&'))
const windowAt = `/talk/finance/help?door=window&site=${encodeURIComponent(SHOP_SITE)}`

test('the page with a link: with what the agent says first, in the language of the browser, and in no frame', async () => {
  const answer = await get('/talk/finance/help?language=de&fbclid=of-somebody-else')
  const html = await answer.text()
  expect(answer.status).toBe(200)
  expect(html).toContain('<html lang="de">')
  expect(html).toContain('<title>Hilfe im Laden</title>')
  expect(html).toContain('<base href="/agents/">')
  expect(settingsIn(html)).toMatchObject({ api: 'api/v1/public/finance/help', door: 'page', site: null, face: { state: 'open', language: 'de', name: 'Hilfe im Laden' } })
  const { headers } = answer
  expect(headers.get('content-security-policy')).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'")
  expect([headers.get('cache-control'), headers.get('set-cookie'), headers.get('referrer-policy'), headers.get('x-content-type-options'), headers.get('x-robots-tag')]).toEqual(['no-store', null, 'no-referrer', 'nosniff', 'all'])
  expect((await fetch(`${program.url}/talk/finance/help`, { method: 'HEAD' })).status).toBe(200)
})

test('a window: only the website that it says can draw it, and none that nobody has named gets it', async () => {
  const answer = await get(windowAt)
  expect([answer.status, settingsIn(await answer.text())]).toMatchObject([200, { door: 'window', site: SHOP_SITE }])
  expect(answer.headers.get('content-security-policy')).toContain(`; frame-ancestors ${SHOP_SITE};`)
  // whoever looks for the shop finds the shop, and not its window alone
  expect(answer.headers.get('x-robots-tag')).toBe('noindex')
  for (const site of ['https://evil.example', 'http://shop.example', 'https://shop.example.evil.example', `${SHOP_SITE}; script-src *`, '*', "'self'", '']) {
    const refused = await get(`/talk/finance/help?door=window&site=${encodeURIComponent(site)}`)
    expect([site, refused.status]).toEqual([site, 404])
    expect(refused.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  }
  expect((await get('/talk/finance/help?door=window')).status).toBe(404)
  await terms({ sites: ['https://*.shop.example'] })
  expect((await get(`/talk/finance/help?door=window&site=${encodeURIComponent('https://de.shop.example')}`)).headers.get('content-security-policy')).toContain('; frame-ancestors https://de.shop.example;')
  expect((await get(windowAt)).status).toBe(404)
  await terms({})
})

test('the line of script: what it needs, no names of websites, and for every website that asks', async () => {
  const answer = await get('/talk/finance/help/window.js', { referer: `${SHOP_SITE}/lamps` })
  expect(answer.status).toBe(200)
  const { headers } = answer
  expect(headers.get('content-type')).toBe('text/javascript; charset=utf-8')
  expect(headers.get('cache-control')).toStartWith('public, max-age=60')
  expect([headers.get('cross-origin-resource-policy'), headers.get('access-control-allow-origin'), headers.get('set-cookie')]).toEqual(['cross-origin', '*', null])
  const source = await answer.text()
  const settings: WindowSettings = JSON.parse(/show\((.*)\)\}\)\(\)$/.exec(source)![1]!)
  expect(settings).toMatchObject({ page: 'https://tools.example.com/agents/talk/finance/help', isPage: true, color: '#0f3a66', sign: '?', texts: { en: { name: 'Help for the shop', otherWay: expect.stringContaining('030 1234567') }, de: { name: 'Hilfe im Laden' } } })
  expect(isMarkedSite(settings.sites, SHOP_SITE)).toBe(true)
  expect(JSON.stringify(settings.sites)).not.toContain('shop')
  // the same again costs nothing
  expect((await get('/talk/finance/help/window.js', { 'if-none-match': headers.get('etag')! })).status).toBe(304)
})

test('a name with signs of HTML and of JavaScript stays a name', async () => {
  const { visits } = program.runtime.publicAgents
  const name = '</script><img src=x onerror=alert(1)>"\u2028&'
  const [face, windowOf] = [visits.face.bind(visits), program.runtime.publicAgents.windowOf]
  try {
    visits.face = async (visit) => {
      const found = await face(visit)
      return found && { ...found, face: { ...found.face, name } }
    }
    const html = await (await get('/talk/finance/help')).text()
    expect(html).not.toContain('<img')
    expect(settingsIn(html)).toMatchObject({ face: { name } })
    program.runtime.publicAgents.windowOf = async () => ({ sites: [], byLink: false, color: null, sign: name, texts: { en: { name, otherWay: null } } })
    const source = await (await get('/talk/finance/help/window.js')).text()
    expect(source).not.toMatch(/<|\u2028/)
    expect(JSON.parse(/show\((.*)\)\}\)\(\)$/.exec(source)![1]!)).toMatchObject({ sign: name })
  } finally {
    Object.assign(visits, { face })
    program.runtime.publicAgents.windowOf = windowOf
  }
})

test('a website that nobody has named is written down, for the administrator, and no other one', async () => {
  for (let n = 0; n < 3; n++) await get('/talk/finance/help/window.js', { referer: 'https://copied.example/' })
  await get('/talk/finance/help/window.js', { referer: `${SHOP_SITE}/` })
  await get('/talk/finance/help/window.js', { referer: 'no address' })
  const { agents: [{ refusedSites }] } = (await call(program, ada, 'GET', '/api/v1/areas/finance/public-agents')).body
  const sites = refusedSites.map(({ site }: { site: string }) => site)
  expect(refusedSites).toContainEqual({ site: 'https://copied.example', times: 3 })
  // one that is named by now is no trouble any more, and what is no website was somebody else's text
  expect(sites.toSorted()).toEqual(['http://shop.example', 'https://copied.example', 'https://evil.example', 'https://shop.example.evil.example'])
  // a flood of names fills nothing
  for (let n = 0; n < 60; n++) await get('/talk/finance/help/window.js', { referer: `https://flood-${n}.example/` })
  const { agents: [now] } = (await call(program, ada, 'GET', '/api/v1/areas/finance/public-agents')).body
  expect(now.refusedSites.length).toBeLessThanOrEqual(50)
})

test('closed, there is nothing: neither a page nor a script, and in no words another answer than for what never was', async () => {
  const plain = async (path: string): Promise<unknown> => {
    const answer = await get(path, { accept: 'application/json' })
    const { error } = (await answer.json()) as { error: { requestId: string } }
    return [answer.status, { ...error, requestId: '' }]
  }
  const never = await plain('/talk/finance/never')
  expect(never).toMatchObject([404, { code: 'not_found' }])
  await terms({ byLink: false })
  expect(await plain('/talk/finance/help')).toEqual(never)
  await terms({ byWindow: false })
  await soon('the script is gone', async () => ((await get('/talk/finance/help/window.js')).status === 404 ? true : null))
  expect(await plain('/talk/finance/help/window.js')).toEqual(await plain('/talk/finance/never/window.js'))
  expect(await plain('/talk/sales/help')).toEqual(never)
  expect(await plain('/talk/nowhere/help/window.js')).toEqual(never)
  // the files of the pages have no address of their own, where nothing would be written into them
  expect([(await get('/talk.html')).status, (await get('/window.js')).status]).toEqual([404, 404])
})
