/**
 * A knowledge base reads websites that show their text only after their scripts have run (KNW-3, #2157): on a real PostgreSQL, with the browser of this machine and
 * the made-up sites of infra/dev/fake-drawn-site.ts. `/count.js` stands on a page that has its text without it, so nobody but a browser asks for it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { APP_ARTICLES, drawnArticle, drawnSite, ODD, SHOP_ARTICLES, wordsOfArticle } from '../../../../../infra/dev/fake-drawn-site.ts'
import type { FakePage } from '../../../../../infra/dev/fake-website.ts'
import { ownBrowser, type OwnReaders, ownReaders } from '../../box/testing/index.ts'
import type { BrowsersForPages } from '../in-browser.ts'
import { AREA, BASE, DAY, EDDIE, OLGA, type SourcesWorld, sourcesWorld } from './world.ts'

const wordsIn = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

describe.skipIf(ownBrowser() === null)('a source of a website that needs its scripts', () => {
  let readers: OwnReaders
  let w: SourcesWorld
  beforeAll(() => {
    readers = ownReaders()
  })
  afterEach(() => w.drop())
  afterAll(() => readers.stop())

  /** Only these pages of the made-up sites, and whatever they need. */
  async function worldOf(browsers: Partial<BrowsersForPages> | null = {}): Promise<SourcesWorld> {
    w = await sourcesWorld({ site: { pages: drawnSite(), robots: null }, browsers: browsers && { readers, missing: async () => null, ...browsers } })
    return w
  }
  const textOf = async (path: string): Promise<string> => {
    const { title, texts } = await w.bases.document(AREA, OLGA, BASE, w.origin + path)
    return [title, ...texts!.flatMap(({ place, text }) => [place, text])].join('\n')
  }
  const howOf = async (id: string) => Object.fromEntries((await w.sources.report(AREA, OLGA, BASE, id, { limit: 200 })).pages.map(({ address, group, why, how }) => [address.replace(w.origin, ''), { group, why, how }]))
  const main = (raw: string): FakePage => ({ raw: `<!doctype html><title>A</title>${raw}` })

  test('"By itself" takes pages as the site gives them, and opens only those in a browser that come back empty', async () => {
    await worldOf()
    const { id } = await w.add({ start: [`${w.origin}/plain`], read: 'auto', leave: ['/app/faq/1*'] })
    await w.round()
    const articles = [0, 2, 3, 4, 5, 6, 7, 8, 9]
    expect(await w.documents()).toEqual(['/app/', '/app/faq', ...articles.map((n) => `/app/faq/${n}`), '/app/imprint', '/plain'].toSorted())
    for (const n of articles) {
      const text = wordsIn(await textOf(`/app/faq/${n}`))
      expect(wordsIn(wordsOfArticle(drawnArticle(n))).filter((word) => !text.includes(word))).toEqual([])
    }
    // no browser has opened the page that has its text
    expect(w.site.asked('/count.js')).toBe(0)
    const how = await howOf(id)
    expect(how['/plain']).toMatchObject({ group: 'new', how: { way: 'plain', ms: expect.any(Number) } })
    expect(how['/plain']!.how).not.toHaveProperty('why')
    expect(how['/app/faq/3']).toMatchObject({ group: 'new', how: { way: 'browser', why: 'empty', words: 0, ms: expect.any(Number) } })
    // a script of the page is asked for a few times, and not for each page
    expect(w.site.asked('/app.js')).toBeLessThanOrEqual(3)
    expect(readers.count()).toBe(0)
  }, 60_000)

  test('the next reading brings what has changed and nothing else, although the page itself is always the same for the site', async () => {
    await worldOf()
    const { id } = await w.add({ start: [`${w.origin}/app/faq`], read: 'auto', take: ['/app/faq', '/app/faq/1*'] })
    await w.round()
    expect((await w.documents()).length).toBe(12)
    const read = async () => {
      w.later(DAY)
      await w.round()
      const [last] = await w.sources.readings(AREA, OLGA, BASE, id)
      return { state: last!.state, change: last!.change, counts: last!.counts }
    }
    expect(await read()).toMatchObject({ state: 'done', change: null, counts: { same: 12 } })
    w.site.pages.set('/api/faq/14', { type: 'application/json', raw: JSON.stringify({ ...drawnArticle(14), text: 'Since today this lamp has a warranty of 9 years, and nobody has to write a letter for it any more.' }) })
    expect(await read()).toMatchObject({ state: 'done', counts: { same: 11, changed: 1 } })
    expect(await textOf('/app/faq/14')).toContain('warranty of 9 years')
    // the program answers 200 for each address, also for an article that is gone
    w.site.pages.delete('/api/faq/15')
    expect(await read()).toMatchObject({ counts: { missing: 1 } })
    expect((await howOf(id))['/app/faq/15']).toMatchObject({ group: 'missing', why: 'status' })
    expect(await w.documents()).toContain('/app/faq/15')
    // now it says so in words, for the second time in a row
    w.site.pages.set('/app.js', { type: 'text/javascript', raw: (w.site.pages.get('/app.js')!.raw as string).replace("'Something went wrong'", "'We could not find this question'") })
    expect(await read()).toMatchObject({ counts: { gone: 1, same: 11 } })
    expect((await howOf(id))['/app/faq/15']).toMatchObject({ group: 'gone', why: 'not_found', how: { way: 'browser' } })
    expect(await w.documents()).not.toContain('/app/faq/15')
  }, 120_000)

  test('"In a browser" opens each page, and "Plain" none of them', async () => {
    await worldOf()
    const { id } = await w.add({ start: [`${w.origin}/plain`], read: 'browser', depth: 0 })
    await w.round()
    expect(w.site.asked('/count.js')).toBe(1)
    expect((await howOf(id))['/plain']).toMatchObject({ how: { way: 'browser', why: 'always' } })
    await w.sources.set(AREA, OLGA, BASE, id, { start: [`${w.origin}/plain`, `${w.origin}/app/faq/3`], read: 'plain' })
    w.site.forget()
    await w.round()
    expect(w.site.log.map(({ path }) => path).toSorted()).toEqual(['/app/faq/3', '/plain', '/robots.txt'])
    expect(await howOf(id)).toMatchObject({ '/plain': { group: 'same', how: { way: 'plain' } }, '/app/faq/3': { group: 'unreadable', why: 'scripts', how: { way: 'plain' } } })
  }, 60_000)

  test('addresses behind "#/" and lists that go on while one scrolls are followed up to the limit of the source', async () => {
    await worldOf()
    const { id } = await w.add({ start: [`${w.origin}/shop`], read: 'auto', leave: ['*#/lamp-7'] })
    await w.round()
    const lamps = Array.from({ length: SHOP_ARTICLES }, (_, n) => n).filter((n) => n !== 7)
    expect(await w.documents()).toEqual(['/shop', ...lamps.map((n) => `/shop#/lamp-${n}`)].toSorted())
    expect(await textOf('/shop#/lamp-11')).toContain('NW-7211')
    expect((await howOf(id))['/shop#/lamp-11']).toMatchObject({ how: { way: 'browser', why: 'route' } })
    // the page itself is the same for all of them
    expect(w.site.asked('/shop')).toBeLessThanOrEqual(4)
    await w.sources.set(AREA, OLGA, BASE, id, { most: 6 })
    await w.round()
    const [last] = await w.sources.readings(AREA, OLGA, BASE, id)
    expect(last).toMatchObject({ isCut: true })
    // without a browser they are the page before the "#" once more
    await w.sources.set(AREA, OLGA, BASE, id, { read: 'plain', most: 100 })
    await w.round()
    expect(await w.documents()).toEqual(['/shop'])
    expect((await howOf(id))['/shop']).toMatchObject({ group: 'missing', why: 'scripts', how: { way: 'plain' } })
  }, 180_000)

  test('each odd page says in the report what came of it, and the others are read', async () => {
    await worldOf()
    const odd = ['never', 'loop', 'window', 'place', 'heavy', 'memory', 'notice', 'agree', 'sign-in', 'jump', 'moved', 'canvas', 'frame', 'part', 'broken', 'soft', 'noindex']
    const { id } = await w.add({ start: odd.slice(0, 10).map((one) => `${w.origin}/odd/${one}`), read: 'auto', depth: 0 })
    const other = await w.add({ start: odd.slice(10).map((one) => `${w.origin}/odd/${one}`), read: 'auto', depth: 0, title: 'The others' })
    await w.round()
    expect(await howOf(id)).toMatchObject({
      '/odd/never': { group: 'new', how: { way: 'browser', isWhole: false } },
      '/odd/loop': { group: 'broken', why: 'page_broke' },
      '/odd/memory': { group: 'broken', why: 'heavy' },
      '/odd/sign-in': { group: 'closed', why: 'sign_in' },
      '/odd/jump': { group: 'broken', why: 'other_site' },
    })
    expect(await howOf(other.id)).toMatchObject({
      '/odd/moved': { group: 'moved', why: null },
      '/app/faq/3': { group: 'new' },
      '/odd/part': { group: 'unreadable', why: 'places', how: { refused: ['cdn.nordwind.test'] } },
      '/odd/broken': { group: 'broken', why: 'status' },
      '/odd/soft': { group: 'broken', why: 'not_found' },
      '/odd/noindex': { group: 'closed', why: 'noindex' },
    })
    expect(await w.documents()).toEqual(['/app/faq/3', ...['agree', 'canvas', 'frame', 'heavy', 'never', 'notice', 'place', 'window'].map((one) => `/odd/${one}`)])
    expect(await textOf('/odd/canvas')).toContain('| Elbe | 18 | 64.50 |')
    expect(await textOf('/odd/notice')).toContain(ODD.notice)
  }, 180_000)

  test('what somebody leaves out is on no page, and a page is read when the element is there', async () => {
    await worldOf()
    w.site.pages.set('/cards', main('<main><h1>Prices</h1><p>A lamp of the harbour costs 40 euros, and with the shade it is 55 euros. Both have a warranty of two years, and you can send them back within 30 days.</p><div class="advert">Buy two lamps today</div></main>'))
    const { id } = await w.add({ start: [`${w.origin}/cards`, `${w.origin}/odd/awaited`], read: 'plain', depth: 0, leavesOut: '.advert', waitsFor: '#content article' })
    await w.round()
    expect(await textOf('/cards')).not.toContain('Buy two lamps')
    expect(await textOf('/odd/awaited')).not.toContain('3 poles')
    await w.sources.set(AREA, OLGA, BASE, id, { start: [`${w.origin}/odd/awaited`], read: 'auto' })
    await w.round()
    expect(await textOf('/odd/awaited')).toContain('3 poles')
    expect((await howOf(id))['/odd/awaited']).toMatchObject({ how: { way: 'browser', why: 'awaited' } })
    // the site is built in another way since: nothing goes for that in the next nights
    w.site.pages.set('/odd/awaited', main('<div id="new"><h1>New</h1><p>Here stands the text of the page about switches now, in another element than before, and nobody has told the source.</p></div>'))
    for (let night = 0; night < 2; night++) {
      w.later(DAY)
      await w.round()
    }
    expect((await w.sources.readings(AREA, OLGA, BASE, id))[0]).toMatchObject({ state: 'failed', why: 'no_answer', aboutWhy: 'missing' })
    expect(await textOf('/odd/awaited')).toContain('3 poles')
  }, 180_000)
})

/** Whatever the browser would show, nobody opens one here. */
describe('a source that wants a browser where there is none', () => {
  let w: SourcesWorld
  afterEach(() => w.drop())
  const nothing: BrowsersForPages['readers'] = { open: async () => ({ kind: 'refused', code: 'no_box', message: 'None.' }), ask: async () => ({ kind: 'gone', why: 'None.' }), close: async () => {} }
  const last = async (id: string) => {
    const [reading] = await w.sources.readings(AREA, OLGA, BASE, id)
    return reading && { state: reading.state, why: reading.why, aboutWhy: reading.aboutWhy, rests: reading.rests }
  }

  test('cannot be made, says what is missing, and can still be changed in everything else', async () => {
    let missing: 'no_readers' | 'switched_off' | null = 'no_readers'
    w = await sourcesWorld({ site: { pages: drawnSite(), robots: null }, browsers: { readers: nothing, missing: async () => missing } })
    for (const read of ['browser', 'auto'] as const) expect(await w.add({ read }).catch((error: { code: string; message: string }) => [error.code, error.message])).toEqual(['no_browser', 'Pages cannot be opened in a browser here. The service of the sealed boxes runs no browsers that read websites (browser.readers in its settings).'])
    expect(await w.sources.withoutBrowser(AREA)).toBe('no_readers')
    missing = null
    const { id } = await w.add({ start: [`${w.origin}/app/faq`], read: 'browser' })
    missing = 'switched_off'
    expect((await w.sources.set(AREA, OLGA, BASE, id, { title: 'Another name', depth: 2 })).website).toMatchObject({ read: 'browser', depth: 2 })
    await w.round()
    expect(await last(id)).toMatchObject({ state: 'failed', why: 'no_browser', aboutWhy: 'switched_off' })
    expect(w.site.asked('/app/faq')).toBe(0)
  })

  test('reads "By itself" the pages that need none, keeps the documents of before, and says of the others that there was no browser', async () => {
    w = await sourcesWorld({ site: { pages: drawnSite(), robots: null }, browsers: { readers: nothing, missing: async () => null } })
    w.site.pages.set('/app/faq/3', { raw: '<!doctype html><title>Three</title><h1>Three</h1><p>For a time this page had its text without any script, and so it is a document of the base.</p>' })
    const { id } = await w.add({ start: [`${w.origin}/plain`, `${w.origin}/app/faq/3`, `${w.origin}/app/faq/4`], read: 'auto', depth: 0 })
    await w.round()
    expect(await w.documents()).toEqual(['/app/faq/3', '/plain'])
    w.site.pages.set('/app/faq/3', w.site.pages.get('/app/faq/4')!)
    for (let night = 1; night <= 3; night++) {
      w.later(DAY)
      await w.round()
      const { pages } = await w.sources.report(AREA, OLGA, BASE, id)
      expect(pages.map(({ address, group, why }) => [address.replace(w.origin, ''), group, why])).toEqual([['/app/faq/3', 'missing', 'no_browser'], ['/app/faq/4', 'broken', 'no_browser'], ['/plain', 'same', null]])
    }
    expect(await w.documents()).toEqual(['/app/faq/3', '/plain'])
  })

  test('"In a browser" rests while the service is away and gives up after a while, and waits for its turn without an end while the others have them all', async () => {
    let code: 'no_box' | 'busy' = 'busy'
    w = await sourcesWorld({ site: { pages: drawnSite(), robots: null }, browsers: { readers: { ...nothing, open: async () => ({ kind: 'refused', code, message: 'None.' }) }, missing: async () => null } })
    const { id } = await w.add({ start: [`${w.origin}/app/faq/3`], read: 'browser', repeats: null })
    for (let minute = 0; minute < 10; minute++) {
      await w.round()
      expect(await last(id)).toMatchObject({ state: 'open', rests: 0 })
      w.later(61_000)
    }
    code = 'no_box'
    for (const minutes of [1, 5, 15]) {
      await w.round()
      expect(await last(id)).toMatchObject({ state: 'open' })
      w.later(minutes * 60_000 + 1_000)
    }
    await w.round()
    expect(await last(id)).toMatchObject({ state: 'failed', why: 'no_browser' })
    expect((await w.sources.get(AREA, OLGA, BASE, id)).failures).toBe(1)
  })
})

describe('what somebody says about how a website is read', () => {
  let w: SourcesWorld
  afterEach(() => w.drop())

  test('is checked, stands in the record, and is not told of a source that does without it', async () => {
    w = await sourcesWorld({ browsers: { readers: null!, missing: async () => null } })
    const refused = (given: Parameters<SourcesWorld['add']>[0]) => w.add(given).then(() => 'taken', (error: { code: string }) => error.code)
    expect(await refused({ waitsFor: 'main >> article' })).toBe('bad_source')
    expect(await refused({ leavesOut: 'x'.repeat(501) })).toBe('bad_source')
    expect(await refused({ places: ['*.example.com'] })).toBe('bad_source')
    expect(await refused({ places: ['10.0.0.7'] })).toBe('host_inside')
    expect(await refused({ places: ['169.254.169.254'] })).toBe('host_never')
    expect(await refused({ places: Array.from({ length: 11 }, (_, n) => `cdn${n}.example.com`) })).toBe('bad_source')
    expect(await refused({ read: 'fast' as never })).toBe('bad_source')
    const { id, website, seen } = await w.add({ read: 'auto', waitsFor: ' main article ', leavesOut: 'nav, .cookie', places: ['https://cdn.example.com/a.js', 'cdn.example.com', 'data.example.com:8443'] })
    expect(website).toMatchObject({ read: 'auto', waitsFor: 'main article', leavesOut: 'nav, .cookie', places: ['cdn.example.com', 'data.example.com:8443'] })
    expect((await w.record()).at(-1)!.details).toMatchObject({ read: 'auto', waitsFor: 'main article', leavesOut: 'nav, .cookie', places: ['cdn.example.com', 'data.example.com:8443'] })
    // to empty a field takes it back
    const now = await w.sources.set(AREA, OLGA, BASE, id, { waitsFor: '', leavesOut: null, places: [], read: 'plain' }, { seen })
    expect(now.website).toMatchObject({ read: 'plain', waitsFor: null, leavesOut: null, places: [] })
    expect(Object.keys((await w.record()).at(-1)!.details.after as object).toSorted()).toEqual(['connection', 'depth', 'files', 'hosts', 'most', 'repeats'])
  })

  test('a source that a program of before has written stays as it is: another name does not read it anew', async () => {
    w = await sourcesWorld()
    const { id, seen } = await w.add()
    await w.round()
    await w.sql`update knowledge_sources set settings = settings - 'read' - 'waitsFor' - 'leavesOut' - 'places'`
    expect((await w.sources.get(AREA, OLGA, BASE, id)).seen).toBe(seen)
    await w.sources.set(AREA, OLGA, BASE, id, { title: 'Another name' }, { seen })
    expect((await w.sources.readings(AREA, OLGA, BASE, id)).length).toBe(1)
    expect((await w.record()).filter(({ type }) => type === 'base.source_changed')).toEqual([])
  }, 30_000)

  test('only whoever may set up the base tries a page, and nothing is asked while the area is stopped', async () => {
    w = await sourcesWorld()
    const signal = new AbortController().signal
    const attempt = (asker: typeof OLGA, address = `${w.origin}/prices`) => w.sources.tryPage(AREA, asker, BASE, { address }, signal).catch((error: { code: string }) => error.code)
    expect(await attempt(EDDIE)).toBe('not_allowed')
    expect(w.site.log).toEqual([])
    expect(await attempt(OLGA)).toMatchObject({ why: null, how: { way: 'plain' }, title: 'What it costs', text: expect.stringContaining('9.90 euros'), picture: null, led: [] })
    expect(await w.documents()).toEqual([])
    expect((await w.record()).at(-1)).toMatchObject({ type: 'base.source_tried', details: { base: BASE, host: `help.nordwind.test:${w.site.port}`, read: 'plain', connection: null } })
    // two at the same moment, and the third one waits
    const answered = await Promise.all([attempt(OLGA), attempt(OLGA), attempt(OLGA)])
    expect(answered.map((one) => (typeof one === 'string' ? one : 'tried')).toSorted()).toEqual(['too_many_tries', 'tried', 'tried'])
    expect(await attempt(OLGA)).toMatchObject({ why: null })
    w.stopped.add(AREA)
    w.site.forget()
    expect(await attempt(OLGA)).toBe('area_stopped')
    expect(w.site.log).toEqual([])
  })

  test('a page that is tried keeps to the rules of the site and of the source', async () => {
    w = await sourcesWorld({ site: { robots: 'User-agent: *\nDisallow: /private/' } })
    w.site.pages.set('/private/one', { title: 'One', main: '<p>Nobody shall read this.</p>' })
    const { id } = await w.add({ depth: 0 })
    const attempt = (given: Partial<Parameters<typeof w.sources.tryPage>[3]> & { address: string }) => w.sources.tryPage(AREA, OLGA, BASE, given, new AbortController().signal).catch((error: { code: string }) => error.code)
    expect(await attempt({ address: `${w.origin}/private/one` })).toMatchObject({ why: 'robots', text: '', how: null })
    expect(w.site.asked('/private/one')).toBe(0)
    // a source reads its own hosts, and trying is no way to another one
    expect(await attempt({ address: 'https://other.example.com/', source: id })).toBe('bad_source')
    expect(await attempt({ address: 'http://169.254.169.254/latest' })).toBe('host_never')
    expect(await attempt({ address: `${w.origin}/nowhere` })).toMatchObject({ why: 'not_found', status: 404 })
    expect(await attempt({ address: `${w.origin}/`, source: '00000000-0000-4000-8000-000000000000' })).toBe('not_there')
    expect(await attempt({ address: `${w.origin}/`, read: 'browser' })).toBe('no_browser')
    expect(await attempt({ address: `${w.origin}/`, connection: 'nowhere' })).toBe('not_allowed')
  })
})
