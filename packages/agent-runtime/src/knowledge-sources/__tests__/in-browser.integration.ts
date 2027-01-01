/**
 * Websites whose text is there only after their scripts have run (KNW-3, #2157): the made-up ones of infra/dev/fake-drawn-site.ts, opened by the browser of this
 * machine with the program that runs in the box of a customer. Whatever a page asks for goes through `Site`, and the website writes down what arrives.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { APP_ARTICLES, drawnArticle, drawnSite, LONG_LIST, ODD, PART_ARTICLES, SHOP_ARTICLES, wordsOfArticle } from '../../../../../infra/dev/fake-drawn-site.ts'
import { FAKE_SITE_PASSWORD, FAKE_SITE_USER, type FakeWebsite, startFakeWebsite } from '../../../../../infra/dev/fake-website.ts'
import { ownBrowser, type OwnReaders, ownReaders } from '../../box/testing/index.ts'
import { systemClock } from '../../clock/index.ts'
import { Taken } from '../ending.ts'
import { Gates } from '../gates.ts'
import { InBrowser, type InBrowserRules, leftOut, NoBrowser, type Opened } from '../in-browser.ts'
import { type ReadPage, readPage } from '../page.ts'
import { hostsOf, Site, type SiteRules } from '../site.ts'

const signal = new AbortController().signal
const lookup = async (host: string): Promise<string[]> => (['help.nordwind.test', 'cdn.nordwind.test'].includes(host) ? ['127.0.0.1'] : host === 'inside.test' ? ['10.0.0.7'] : [])
const wordsIn = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
/** The part of the words that is there, each one as often as a person sees it, and how many come too often. */
function kept(expected: string, taken: string): { share: number; missing: string[] } {
  const left = Map.groupBy(wordsIn(taken), (word) => word)
  const missing = wordsIn(expected).filter((word) => left.get(word)?.pop() === undefined)
  return { share: 1 - missing.length / wordsIn(expected).length, missing }
}

describe.skipIf(ownBrowser() === null)('a page that needs its scripts', () => {
  let site: FakeWebsite
  let readers: OwnReaders
  const open: InBrowser[] = []
  beforeAll(() => {
    site = startFakeWebsite({ pages: drawnSite(), robots: null })
    readers = ownReaders()
  })
  afterEach(async () => {
    for (const one of open.splice(0)) await one.close()
    site.robots = null
    site.busy = 0
    site.forget()
  })
  afterAll(async () => {
    await readers.stop()
    await site.stop()
  })

  interface Way { rules?: Partial<InBrowserRules>; site?: Partial<SiteRules>; gates?: Gates; readers?: OwnReaders; of?: FakeWebsite }
  function reading({ rules = {}, site: ofSite = {}, gates = new Gates(systemClock, 1), readers: by = readers, of = site }: Way = {}) {
    const origin = `http://help.nordwind.test:${of.port}`
    const one = new Site({ fetch, clock: systemClock, gates, onceMoreAfterMs: 20, answerWithinMs: 5_000 }, { hosts: hostsOf([origin]), inside: { insideHosts: ['.nordwind.test'], lookup, isOverProxy: () => false }, files: false, signIn: null, ...ofSite })
    const browser = new InBrowser({ readers: by, language: 'de-DE' }, one, { waitsFor: null, most: 200, ...rules }, 'finance/help/source')
    open.push(browser)
    const see = async (path: string, more: Parameters<InBrowser['open']>[3] = {}): Promise<Opened> => {
      const got = await one.get(origin + path.replace(/#.*/, ''), null, signal)
      if (got.kind !== 'page') throw new Error(`${path}: ${JSON.stringify(got)}`)
      return browser.open(origin + path, got, signal, more)
    }
    const read = async (path: string): Promise<ReadPage & { opened: Extract<Opened, { kind: 'read' }> }> => {
      const opened = await see(path)
      if (opened.kind !== 'read') throw new Error(`${path}: ${JSON.stringify(opened)}`)
      return { ...readPage(Buffer.from(opened.html), { address: opened.address, charset: 'utf-8', withRoutes: true })!, opened }
    }
    return { origin, see, read, browser }
  }

  test('60 pages of the three ways in which websites are built give the words that a person sees, each one once and without the menu', async () => {
    const { read } = reading()
    const pages = [
      ...Array.from({ length: APP_ARTICLES }, (_, n) => ({ path: `/app/faq/${n}`, article: drawnArticle(n) })),
      ...Array.from({ length: PART_ARTICLES }, (_, n) => ({ path: `/parts/${n}`, article: drawnArticle(100 + n) })),
      ...Array.from({ length: SHOP_ARTICLES }, (_, n) => ({ path: `/shop#/lamp-${n}`, article: drawnArticle(200 + n) })),
    ]
    const from = performance.now()
    const all = await Promise.all(pages.map(async ({ path, article }) => {
      const { text } = await read(path)
      return { path, ...kept(wordsOfArticle(article), text), text, title: article.title }
    }))
    const minutes = (performance.now() - from) / 60_000
    expect(all).toHaveLength(60)
    expect(all.filter(({ share }) => share < 1).map(({ path, missing }) => [path, missing])).toEqual([])
    for (const { text, title } of all) {
      expect(text.split(title)).toHaveLength(2)
      expect(text).not.toMatch(/Imprint|All rights reserved|Loading/)
    }
    // one box, on a machine with other work
    expect(pages.length / minutes).toBeGreaterThan(20)
  }, 120_000)

  test('a list that grows, tabs, folded answers, and rows that are there only while one looks at them are read to their end', async () => {
    const { read, origin } = reading()
    const [shop, more, rows, folds, lamp, app] = await Promise.all(['/shop', '/odd/more', '/odd/virtual', '/odd/folds', '/shop#/lamp-3', '/app/faq'].map((path) => read(path)))
    expect(shop!.links).toEqual(Array.from({ length: SHOP_ARTICLES }, (_, n) => `${origin}/shop#/lamp-${n}`))
    expect(more!.text).toContain(ODD.more)
    expect(more!.text.match(/Spare parts of \d{4}/g)).toHaveLength(26)
    expect([...(rows!.text.match(/NW-S\d+/g) ?? [])]).toEqual(Array.from({ length: LONG_LIST }, (_, n) => `NW-S${1000 + n}`))
    expect(folds!.text).toContain(ODD.details)
    expect(folds!.text).toContain(ODD.pointer)
    expect(lamp!.text).toMatch(/### Step 1\n\n.+\n\n### Step 2\n\n.+\n\n### Step 3\n\n.+\n\nPrices\n\nPrice: .+\n\nRooms\n\nRoom Watts: .+/)
    expect(app!.links).toContain(`${origin}/app/faq/19`)
    expect(app!.title).toBe('Questions about lamps')
  }, 60_000)

  test('a page that never becomes quiet, opens windows, asks for the place of the person, or brings 5 MB of scripts still gives its text', async () => {
    const { read } = reading()
    const said = async (path: string, text: string, isWhole = true): Promise<void> => {
      const page = await read(path)
      expect([path, page.text.includes(text), page.opened.isWhole]).toEqual([path, true, isWhole])
    }
    await Promise.all([said('/odd/never', ODD.never, false), said('/odd/polls', ODD.never), said('/odd/window', ODD.window), said('/odd/place', ODD.place), said('/odd/heavy', ODD.heavy), said('/odd/timer', ODD.timer), said('/odd/cookie', ODD.cookie), said('/odd/frame', ODD.frame), said('/odd/graphql', ODD.graphql)])
    const posts = site.log.filter(({ path }) => path === '/graphql')
    expect(posts).toHaveLength(1)
    // what a page counts of its visitors goes nowhere, and nothing is changed or deleted
    expect(site.log.filter(({ path }) => path === '/api/visits').length).toBeLessThanOrEqual(site.asked('/odd/polls') * 60)
  }, 90_000)

  test('a notice about cookies is closed with the least that it offers, and agreed to only when the page shows nothing else', async () => {
    const { read, see } = reading()
    const [notice, wall] = await Promise.all([read('/odd/notice'), read('/odd/agree')])
    expect(notice.text).toBe(`# A page\n\n${ODD.notice}`)
    expect(wall.text).toBe(`# A page\n\n${ODD.yes}`)
    const shown = await see('/odd/notice', { withPicture: true })
    expect(shown).toMatchObject({ kind: 'read', picture: expect.stringMatching(/^\/9j\//) })
  }, 60_000)

  test('a drawn table is a table, words that only a style sheet has are there, and what nobody sees is no text', async () => {
    const { read } = reading()
    const [canvas, looks] = await Promise.all([read('/odd/canvas'), read('/odd/looks')])
    expect(canvas.text).toBe(`# Watts and euros\n\n| Lamp | Watts | Euros |\n| --- | --- | --- |\n${ODD.canvas.slice(1).map((row) => `| ${row.join(' | ')} |`).join('\n')}`)
    expect(looks.text).toBe(`# What a person sees\n\n${ODD.before} turns the ring.\n\n~~${ODD.struck}~~\n\nWhite words on a picture`)
    expect(looks.marks).toEqual(['speaks_to_model', 'unseen_text'])
  }, 60_000)

  test('the reading waits for the element that has to be there, and says when it never comes', async () => {
    const never = reading({ rules: { waitsFor: '#nowhere' } })
    const [awaited, missing, broken] = await Promise.all([reading({ rules: { waitsFor: 'main article' } }).read('/odd/awaited'), never.see('/odd/awaited'), never.see('/odd/broken')])
    expect(awaited.text).toContain('The switch of today has 3 poles.')
    expect(missing).toMatchObject({ kind: 'no', how: 'other', why: 'missing' })
    // the reason is what did not come, when that is known
    expect(broken).toMatchObject({ kind: 'no', how: 'broken', why: 'status', status: 500 })
  }, 90_000)

  test('a page that leads elsewhere, asks for a sign-in, or has lost its data says so', async () => {
    const { see, read, origin } = reading()
    expect(await see('/odd/jump')).toEqual({ kind: 'moved', to: 'https://chat.example.com/nordwind' })
    expect(await see('/odd/moved')).toEqual({ kind: 'moved', to: `${origin}/app/faq/3` })
    const [signIn, broken, soft, fine] = await Promise.all(['/odd/sign-in', '/odd/broken', '/odd/soft', '/app/faq/2'].map((path) => read(path)))
    expect([signIn!.opened.asksToSignIn, signIn!.opened.lacks]).toEqual([true, { how: 'closed', why: 'sign_in', status: 401 }])
    expect(broken!.opened.lacks).toEqual({ how: 'broken', why: 'status', status: 500 })
    expect(soft!.opened.lacks).toEqual({ how: 'gone', why: 'not_found', status: 404 })
    expect(fine!.opened.lacks).toBeNull()
    expect([signIn!, broken!, soft!].map(({ text, opened }) => leftOut(opened.lacks!, text)?.how)).toEqual(['closed', 'broken', 'gone'])
  }, 60_000)

  test('a page that needs more memory than it may have, or whose script has no end, is given up, and the next page is read', async () => {
    const { see, read } = reading()
    const given = await Promise.all([see('/odd/memory'), see('/odd/loop'), read('/app/faq/1'), read('/app/faq/2')])
    expect(given.slice(0, 2)).toMatchObject([{ kind: 'no', how: 'other', why: 'heavy' }, { kind: 'no', how: 'other', why: 'page_broke' }])
    expect((given[3] as ReadPage).text).toContain('model 2')
  }, 90_000)

  test('a script reaches the website and the places that somebody has named, and nothing else', async () => {
    const other = startFakeWebsite({ pages: new Map([['/part.js', drawnSite().get('/part.js')!], ['/secret', { type: 'application/json', raw: '{"text":"a secret of the company"}', headers: { 'access-control-allow-origin': '*' } }]]), robots: null })
    const cdn = `http://cdn.nordwind.test:${other.port}`
    const own = startFakeWebsite({ pages: drawnSite({ partsFrom: cdn }), robots: null })
    own.pages.set('/odd/thief', { raw: `<!doctype html><title>A</title><main id="content"></main><script>
      const found = []
      const tries = ['${cdn}/secret', 'http://127.0.0.1:${other.port}/secret', 'http://localhost:${other.port}/secret', 'http://inside.test:${other.port}/secret', 'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd']
      const others = [
        () => new Promise((done, not) => { const line = new WebSocket('ws://127.0.0.1:${other.port}/secret'); line.onmessage = () => done('a line'); line.onclose = not }),
        () => new Promise((done, not) => { const one = document.createElement('iframe'); one.src = '${cdn}/secret'; one.onload = () => { try { done(one.contentDocument.body.textContent) } catch { done('') } }; document.body.append(one) }),
        async () => navigator.serviceWorker.register('/part.js').then((one) => (one ? 'a worker' : '')),
        () => new Promise((done) => { const one = new Image(); one.onload = () => done(one.width > 1 ? 'a picture' : ''); one.onerror = () => done(''); one.src = '${cdn}/secret' }),
      ]
      Promise.all([...tries.map((one) => fetch(one).then((answer) => answer.text())), ...others.map((one) => one())].map((one) => Promise.race([one, new Promise((done) => setTimeout(done, 2_000))]).then((text) => text && found.push(text), () => {})))
        .then(() => { document.getElementById('content').innerHTML = '<h1>Found</h1><p>' + found.length + ' things: ' + found.join(' ') + '</p>' })</script>` })
    try {
      const closed = reading({ of: own })
      expect((await closed.read('/odd/thief')).text).toBe('# Found\n\n0 things:')
      const without = await closed.see('/odd/part')
      expect(without).toMatchObject({ kind: 'read', refused: [`cdn.nordwind.test:${other.port}`] })
      expect(other.log).toEqual([])
      // named, it may bring a part. That it stands in the own network is still a reason to refuse it: only the website itself may stand there
      const named = reading({ of: own, site: { places: hostsOf([cdn]) } })
      expect(await named.see('/odd/part')).toMatchObject({ kind: 'read', lacks: { how: 'broken', why: 'host_inside' } })
      expect(other.log).toEqual([])
    } finally {
      await own.stop()
      await other.stop()
    }
  }, 60_000)

  test('robots.txt, the sign-in and the pace of the website hold for every part of a page', async () => {
    site.robots = 'User-agent: *\nDisallow: /api/\nCrawl-delay: 0.05'
    const { read } = reading()
    const closed = await read('/app/faq/4')
    // it would ask for six at the same time
    expect((await read('/odd/many')).text).toContain('Part 5')
    expect(closed.opened.lacks).toEqual({ how: 'closed', why: 'robots', status: null })
    expect(closed.text).toContain('Something went wrong')
    expect(site.asked('/api/faq/4')).toBe(0)
    // one at a time, with the pause between the end of the one and the beginning of the next
    const ofPages = site.log.filter(({ path }) => path !== '/robots.txt')
    expect(ofPages.length).toBeGreaterThanOrEqual(9)
    expect(Math.max(...ofPages.map(({ atOnce }) => atOnce))).toBe(1)
    expect(ofPages.slice(1).every(({ at }, i) => at - ofPages[i]!.endedAt >= 45)).toBe(true)

    site.robots = null
    site.pages.set('/api/faq/5', { ...site.pages.get('/api/faq/5')!, isPrivate: true })
    const { read: readAgain } = reading()
    const signIn = { isFor: (address: string) => new URL(address).pathname.startsWith('/api/'), headers: { authorization: `Basic ${btoa(`${FAKE_SITE_USER}:${FAKE_SITE_PASSWORD}`)}` } }
    expect((await reading({ site: { signIn } }).read('/app/faq/5')).text).toContain('model 5')
    expect((await readAgain('/app/faq/5')).opened.lacks).toMatchObject({ why: 'sign_in' })
    // the page itself never learns it
    expect(site.log.filter(({ path, headers }) => !path.startsWith('/api/') && headers.authorization !== undefined)).toEqual([])
    site.pages.set('/api/faq/5', { ...site.pages.get('/api/faq/5')!, isPrivate: false })
  }, 60_000)

  test('a website that says that it is too much is left alone', async () => {
    const { origin, browser } = reading()
    const document = { bytes: Buffer.from(site.pages.get('/app')!.raw as string), type: 'text/html', charset: 'utf-8', headers: {} }
    // only the parts are asked for now
    site.busy = 5
    site.retryAfter = '7'
    expect(await browser.open(`${origin}/app/faq/6`, document, signal)).toEqual({ kind: 'no', how: 'busy', why: 'busy', status: 429, waitMs: 7_000, refused: [] })
  }, 30_000)

  test('scripts are asked for once for all pages, and a page of 200 pages leaves nothing behind for the next one', async () => {
    const { read } = reading()
    for (const n of [7, 8, 9]) expect((await read(`/app/faq/${n}`)).text).toContain(`model ${n}`)
    expect(site.asked('/app.js')).toBeLessThanOrEqual(2)
    expect((await read('/odd/cookie')).text).toContain(ODD.cookie)
    // it had to open itself a second time again
    expect(site.asked('/odd/cookie')).toBe(2)
  }, 60_000)

  test('a browser that ends in the middle is replaced, and without one the reading says so', async () => {
    const own = ownReaders()
    const { read } = reading({ readers: own })
    await read('/app/faq/10')
    expect(own.begun).toBe(1)
    const going = read('/odd/timer')
    await Bun.sleep(400)
    own.crash()
    expect((await going).text).toContain(ODD.timer)
    expect(own.begun).toBe(2)
    await own.stop()
    expect(own.count()).toBe(0)

    const refused = (code: 'busy' | 'no_box') => ({ ...own, open: async () => ({ kind: 'refused' as const, code, message: 'No box.' }) })
    const without = await reading({ readers: refused('no_box') }).see('/app/faq/1').catch((error: unknown) => error)
    expect(without).toBeInstanceOf(NoBrowser)
    expect((without as NoBrowser).isBusy).toBe(false)
    expect(((await reading({ readers: refused('busy') }).see('/app/faq/1').catch((error: unknown) => error)) as NoBrowser).isBusy).toBe(true)
  }, 60_000)

  test('when somebody stops the area while a page still asks for its parts, nothing more is asked, and nobody takes the half of it for the page', async () => {
    let isStopped = false
    const { see } = reading({ site: { isStopped: async () => isStopped } })
    site.forget()
    const going = see('/app/faq/3', {}).catch((error: unknown) => error)
    while (!site.log.some(({ path }) => path === '/app/faq/3')) await Bun.sleep(1)
    isStopped = true
    const asked = site.log.length
    expect(await going).toBeInstanceOf(Taken)
    expect(site.log.length).toBeLessThanOrEqual(asked + 1)
    isStopped = false
    expect(await see('/app/faq/3')).toMatchObject({ kind: 'read' })
  }, 30_000)

  // 50 ms: the browser has not begun yet, as on a full machine
  test.each([1_500, 50])('what the reading stops after %d ms stops, and its browser ends with it', async (ms) => {
    const own = ownReaders()
    const { origin, browser } = reading({ readers: own })
    const over = new AbortController()
    const document = { bytes: Buffer.from(site.pages.get('/odd/never')!.raw as string), type: 'text/html', charset: 'utf-8', headers: {} }
    const going = browser.open(`${origin}/odd/never`, document, over.signal).catch((error: Error) => error.message)
    await Bun.sleep(ms)
    expect(own.count()).toBe(1)
    over.abort(new Error('stopped'))
    expect(await going).toBe('stopped')
    await browser.close()
    expect(own.count()).toBe(0)
    await own.stop()
  }, 30_000)
})
