/** The reading of a site as a guest: against the made-up website of `infra/dev`, without a database. */
import { afterEach, describe, expect, test } from 'bun:test'
import { FAKE_SITE_PASSWORD, FAKE_SITE_USER, type FakeWebsite, helpSite, ODD_ROBOTS, startFakeWebsite } from '../../../../../infra/dev/fake-website.ts'
import { systemClock } from '../../clock/index.ts'
import type { PartWanted } from '../../contracts/index.ts'
import { Gates } from '../gates.ts'
import { type Got, hostsOf, Site, type SiteParts, type SiteRules } from '../site.ts'

const sites: FakeWebsite[] = []
afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
})
const started = (...options: Parameters<typeof startFakeWebsite>): FakeWebsite => {
  const site = startFakeWebsite(...options)
  sites.push(site)
  return site
}
const signal = new AbortController().signal
/** Two names of the made-up site: the one of the source, and one of somebody else. */
const lookup = async (host: string): Promise<string[]> => (['help.nordwind.test', 'www.help.nordwind.test', 'other.test'].includes(host) ? ['127.0.0.1'] : host === 'inside.test' ? ['10.0.0.7'] : host === 'cloud.test' ? ['169.254.169.254'] : [])
function reader(site: FakeWebsite, rules: Partial<SiteRules> = {}, parts: Partial<SiteParts> = {}): { get(path: string, before?: Parameters<Site['get']>[1]): Promise<Got>; site: Site } {
  const origin = `http://help.nordwind.test:${site.port}`
  const one = new Site({ fetch, clock: systemClock, gates: new Gates(systemClock, 10), onceMoreAfterMs: 20, answerWithinMs: 2_000, ...parts }, { hosts: hostsOf([origin]), inside: { insideHosts: ['.nordwind.test'], lookup, isOverProxy: () => false }, files: false, signIn: null, ...rules })
  return { site: one, get: (path, before = null) => one.get(path.startsWith('http') ? path : origin + path, before, signal) }
}
const said = (got: Got): unknown[] => (got.kind === 'no' ? [got.how, got.why, got.status] : got.kind === 'moved' ? ['moved', new URL(got.to).pathname] : [got.kind])

describe('a guest on a site', () => {
  test('gets a page with what the site says about it, and asks the next time only whether it is another one', async () => {
    const site = started()
    const { get } = reader(site)
    const got = await get('/guides/1/')
    expect(got).toMatchObject({ kind: 'page', type: 'text/html', charset: 'utf-8', name: null, modified: null })
    if (got.kind !== 'page') throw new Error()
    expect(new TextDecoder().decode(got.bytes)).toContain('How to change a invoice')
    expect(await get('/guides/1/', got)).toEqual({ kind: 'same' })
    site.pages.get('/guides/1/')!.main += '<p>New.</p>'
    expect((await get('/guides/1/', got)).kind).toBe('page')
    // a site that answers 304 to somebody who knows nothing has a mistake
    site.pages.set('/odd-304', { status: 304 })
    expect(said(await get('/odd-304'))).toEqual(['broken', 'status', 304])
    expect(site.log[1]!.headers['user-agent']).toBe('nexgile-agent-runtime/1.0 (reads pages for a knowledge base)')
  })

  test('says what is wrong with a page that is no page', async () => {
    const site = started({ robots: ODD_ROBOTS })
    const { get } = reader(site)
    site.pages.set('/gone', { status: 410 }).set('/no', { status: 403 }).set('/tag', { headers: { 'x-robots-tag': 'otherbot: nofollow, nexgile-agent-runtime: noindex' }, main: '<p>a</p>' }).set('/tag-2', { headers: { 'x-robots-tag': 'otherbot: noindex' }, main: '<p>a</p>' })
      .set('/told-large', { headers: { 'content-length': String(60 * 1024 * 1024) }, raw: () => new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1024)) }) }).set('/self', { status: 302, headers: { location: '/self#a' } }).set('/nowhere', { status: 302 })
    const all = await Promise.all(['/dead/1', '/gone', '/dead/2', '/no', '/members/', '/closed/by-robots', '/tag', '/tag-2', '/large', '/told-large', '/data.bin2', '/self', '/nowhere'].map(async (path) => [path, ...said(await get(path))]))
    expect(all).toEqual([
      ['/dead/1', 'gone', 'not_found', 404], ['/gone', 'gone', 'not_found', 410], ['/dead/2', 'broken', 'status', 500], ['/no', 'closed', 'forbidden', 403], ['/members/', 'closed', 'sign_in', 401], ['/closed/by-robots', 'closed', 'robots', null], ['/tag', 'closed', 'noindex', 200], ['/tag-2', 'page'],
      ['/large', 'other', 'too_large', 200], ['/told-large', 'other', 'too_large', 200], ['/data.bin2', 'other', 'type', 200], ['/self', 'broken', 'loop', 302], ['/nowhere', 'broken', 'loop', 302],
    ])
    expect(site.asked('/closed/by-robots')).toBe(0)
  }, 20_000)

  test('never goes to another host: not by a link, not by a page that leads there, and not when the name of the host leads somewhere else since', async () => {
    const site = started()
    const asked: string[] = []
    const { get } = reader(site, {}, { fetch: (url, init) => (asked.push(String(url)), fetch(url, init)) })
    expect(said(await get('/old/refunds'))).toEqual(['moved', '/old/refunds-2'])
    expect(await get('/away')).toMatchObject({ how: 'broken', why: 'other_site', leadsTo: 'https://elsewhere.example.com/a' })
    expect(await get('/to-inside')).toMatchObject({ how: 'broken', why: 'other_site', leadsTo: 'http://10.0.0.7/admin' })
    expect(await get('/to-cloud')).toMatchObject({ why: 'other_site' })
    expect(await get('/to-file')).toMatchObject({ how: 'broken', why: 'status' })
    for (const address of [`http://other.test:${site.port}/`, 'http://169.254.169.254/latest/', 'http://127.0.0.1/', `http://127.0.0.1:${site.port}/`, `http://help.nordwind.test:${site.port + 1}/`]) expect(said(await get(address))).toEqual(['closed', 'other_site', null])
    // "www." before the name is the same site, as almost everywhere
    expect((await get(`http://www.help.nordwind.test:${site.port}/`)).kind).toBe('page')
    expect(new Set(asked.map((url) => new URL(url).host))).toEqual(new Set([`127.0.0.1:${site.port}`]))

    for (const [host, why] of [['inside.test', 'host_inside'], ['cloud.test', 'host_never'], ['nobody.test', 'no_host']] as const) {
      const other = reader(site, { hosts: new Set([host]) }, { fetch: async () => { throw new Error('nobody may be asked') } })
      expect(said(await other.get(`http://${host}/`))).toEqual(['broken', why, null])
      expect(await other.site.answers(`http://${host}/`, signal)).toBe(false)
    }
    // the name leads outside at first, and inside a moment later
    let looks = 0
    const turning = reader(site, { inside: { insideHosts: [], lookup: async () => (++looks === 1 ? ['93.184.216.34'] : ['10.0.0.7']), isOverProxy: () => false } }, { fetch: async () => new Response('', { status: 404 }) })
    expect(said(await turning.get('/'))).toEqual(['broken', 'host_inside', null])
  })

  test('sends its sign-in only below the address of its connection', async () => {
    const site = started()
    const authorization = `Basic ${btoa(`${FAKE_SITE_USER}:${FAKE_SITE_PASSWORD}`)}`
    const { get } = reader(site, { signIn: { isFor: (address) => new URL(address).pathname.startsWith('/members/'), headers: { authorization } } })
    expect((await get('/members/')).kind).toBe('page')
    expect((await get('/prices')).kind).toBe('page')
    expect(site.log.map(({ path, headers }): Array<string | null> => [path, headers.authorization ?? null])).toEqual([['/robots.txt', null], ['/members/', authorization], ['/prices', null]])
  })

  test('takes files only when the source says so', async () => {
    const site = started()
    site.pages.set('/files/prices.pdf', { type: 'application/pdf', raw: '%PDF-1.7' }).set('/files/list', { type: 'application/pdf', raw: '%PDF-1.7' }).set('/files/preisliste%20neu.docx', { type: 'application/octet-stream', raw: 'PK' })
    expect(said(await reader(site).get('/files/list'))).toEqual(['other', 'type', 200])
    const { get } = reader(site, { files: true })
    expect(await get('/files/prices.pdf')).toMatchObject({ kind: 'file', type: 'application/pdf', name: 'prices.pdf' })
    expect(await get('/files/list')).toMatchObject({ kind: 'file', name: 'list.pdf' })
    expect(await get('/files/preisliste%20neu.docx')).toMatchObject({ kind: 'file', name: 'preisliste neu.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  })

  test('asks for no more than two pages at once, with the pause that the site wants', async () => {
    const site = started()
    site.slowMs = 40
    const { get } = reader(site)
    await Promise.all(Array.from({ length: 8 }, (_, n) => get(`/guides/${n + 1}/`)))
    expect(Math.max(...site.log.map(({ atOnce }) => atOnce))).toBe(2)
    expect(site.asked('/robots.txt')).toBe(1)

    const slow = started({ robots: 'User-agent: *\nCrawl-delay: 0.15' })
    slow.slowMs = 20
    const guest = reader(slow)
    await Promise.all(Array.from({ length: 4 }, (_, n) => guest.get(`/guides/${n + 1}/`)))
    const pages = slow.log.filter(({ path }) => path !== '/robots.txt')
    expect(Math.max(...pages.map(({ atOnce }) => atOnce))).toBe(1)
    for (const [at, page] of pages.slice(1).entries()) expect(page.at - pages[at]!.endedAt).toBeGreaterThan(140)
  })

  test('comes later when the site is busy, and says for how long it was asked to wait', async () => {
    const site = started()
    const { get } = reader(site)
    await get('/')
    site.busy = 1
    site.retryAfter = '120'
    expect(await get('/prices')).toMatchObject({ how: 'busy', status: 429, waitMs: 120_000 })
    site.busy = 1
    site.retryAfter = new Date(Date.now() + 60_000).toUTCString()
    const got = await get('/prices')
    expect(got.kind === 'no' && got.waitMs! > 50_000 && got.waitMs! <= 60_000).toBe(true)
    site.busy = 1
    site.retryAfter = null
    expect(await get('/prices')).toMatchObject({ how: 'busy', waitMs: null })
    expect((await get('/prices')).kind).toBe('page')
  })

  test.each([[404, 'page'], [410, 'page'], [403, 'page'], [500, 'robots_away'], [503, 'busy'], [429, 'busy']] as const)('an answer %d in place of robots.txt means: %s', async (status, means) => {
    const site = started({ robots: status })
    const got = await reader(site).get('/prices')
    expect(got.kind === 'no' ? got.why : got.kind).toBe(means)
    expect(site.asked('/prices')).toBe(means === 'page' ? 1 : 0)
  })

  test('a site that is away says nothing about its pages', async () => {
    const site = started()
    site.isDown = true
    const { get, site: one } = reader(site, {}, { answerWithinMs: 300 })
    expect(said(await get('/'))).toEqual(['broken', 'timeout', null])
    expect(await one.answers(`http://help.nordwind.test:${site.port}/`, signal)).toBe(false)
    site.isDown = false
    expect(await one.answers(`http://help.nordwind.test:${site.port}/`, signal)).toBe(true)
    expect((await get('/')).kind).toBe('page')
    site.slowMs = 600
    expect(said(await get('/prices'))).toEqual(['broken', 'timeout', null])
  })

  test('gives a part of a page as the site has it, also from a place that somebody has named, and says why there is none', async () => {
    const site = started({ robots: 'User-agent: *\nDisallow: /closed/' })
    site.pages.set('/api/all', { type: 'application/json', raw: '{"a":1}', headers: { 'set-cookie': 'seen=1; Path=/', 'x-more': 'yes' } }).set('/app.js', { status: 302, headers: { location: '/moved.js?v=1#x' } }).set('/moved.js', { type: 'text/javascript', raw: 'go()' })
      .set('/out.js', { status: 302, headers: { location: 'https://chat.example.com/x.js' } }).set('/round', { status: 302, headers: { location: '/round' } }).set('/huge.js', { type: 'text/javascript', raw: 'x'.repeat(13 * 1024 * 1024) }).set('/private.json', { isPrivate: true, type: 'application/json', raw: '{}' })
    const origin = `http://help.nordwind.test:${site.port}`
    const { site: one } = reader(site, { signIn: { isFor: (address) => address.includes('/private'), headers: { authorization: `Basic ${btoa(`${FAKE_SITE_USER}:${FAKE_SITE_PASSWORD}`)}` } }, places: new Set([`other.test:${site.port}`]) })
    const wanted = (address: string, more: Partial<PartWanted> = {}): PartWanted => ({ number: 1, kind: 'data', address, method: 'GET', headers: {}, body: null, ...more })
    const part = await one.part(wanted(`${origin}/api/all`, { headers: { accept: 'application/json', 'x-key': 'k', host: 'evil.test', 'user-agent': 'Mozilla', range: 'bytes=0-1', 'sec-fetch-site': 'none' } }), signal)
    expect(part).toEqual({ given: { status: 200, headers: expect.objectContaining({ 'content-type': 'application/json', 'set-cookie': 'seen=1; Path=/', 'x-more': 'yes' }), bytes: btoa('{"a":1}') }, why: null, host: `help.nordwind.test:${site.port}` })
    const [asked] = site.log.filter(({ path }) => path === '/api/all')
    expect(asked!.headers).toMatchObject({ accept: 'application/json', 'x-key': 'k', host: `help.nordwind.test:${site.port}`, 'user-agent': 'nexgile-agent-runtime/1.0 (reads pages for a knowledge base)' })
    expect(asked!.headers).not.toHaveProperty('range')
    const why = async (address: string, more: Partial<PartWanted> = {}) => {
      const { given, why: reason } = await one.part(wanted(address.startsWith('/') ? origin + address : address, more), signal)
      return [given.status, reason]
    }
    expect(Buffer.from((await one.part(wanted(`${origin}/app.js`), signal)).given.bytes, 'base64').toString()).toBe('go()')
    expect(await why('/nothing')).toEqual([404, null])
    expect(await why('/private.json')).toEqual([200, null])
    expect(await why('/closed/by-robots')).toEqual([null, 'robots'])
    expect(await why('/out.js')).toEqual([null, 'other_site'])
    expect(await why('/round')).toEqual([null, 'loop'])
    expect(await why('/huge.js')).toEqual([null, 'too_large'])
    expect(await why('https://chat.example.com/x.js')).toEqual([null, 'other_site'])
    expect(await why('data:text/plain,a')).toEqual([null, 'other_site'])
    // named, but its address is one of the own network
    expect(await why(`http://other.test:${site.port}/api/all`)).toEqual([null, 'host_inside'])
    site.busy = 1
    site.retryAfter = '30'
    expect(await one.part(wanted(`${origin}/api/all`), signal)).toMatchObject({ given: { status: null }, why: 'busy', waitMs: 30_000 })
  })

  test('asks nothing for a page that could change something at the site: only a question may be sent', async () => {
    const site = started()
    site.pages.set('/graphql', { type: 'application/json', raw: '{"data":{}}' })
    const { site: one } = reader(site)
    const send = async (method: string, body: string | null) => (await one.part({ number: 1, kind: 'data', address: `http://help.nordwind.test:${site.port}/graphql`, method, headers: { 'content-type': 'application/json' }, body }, signal)).why
    expect(await send('POST', JSON.stringify({ query: 'query A { a }' }))).toBeNull()
    expect(await send('POST', JSON.stringify([{ query: '{ a }' }, { query: 'fragment F on A { b } query B { ...F }' }]))).toBeNull()
    site.forget()
    for (const body of [null, '', 'a=1', '{}', JSON.stringify({ query: 'mutation { order }' }), JSON.stringify([{ query: '{ a }' }, { query: 'mutation B { order }' }]), JSON.stringify({ query: '# query\nmutation { order }' }), JSON.stringify({ query: 'query A { a } mutation B { order }' }), JSON.stringify({ query: 'subscription { a }' }), JSON.stringify({ query: '{ a }', extensions: { persistedQuery: {} }, operationName: 'x' }).replace('{ a }', 'x')]) expect([body, await send('POST', body)]).toEqual([body, 'changes'])
    for (const method of ['PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) expect(await send(method, null)).toBe('changes')
    expect(site.log).toEqual([])
  })

  test('ends at once when somebody ends it', async () => {
    const site = started({ robots: 'User-agent: *\nCrawl-delay: 3600' })
    const { site: one } = reader(site)
    const over = new AbortController()
    const origin = `http://help.nordwind.test:${site.port}`
    expect((await one.get(`${origin}/`, null, over.signal)).kind).toBe('page')
    const next = one.get(`${origin}/prices`, null, over.signal)
    await Bun.sleep(50)
    over.abort(new Error('over'))
    expect(await next.then(() => 'there', (err: Error) => err.message)).toBe('over')
    expect(site.asked('/prices')).toBe(0)
  })

  test('the made-up site is the one that the tests believe', () => {
    expect(helpSite({ guides: 10, isOdd: false }).size).toBe(16)
  })
})
