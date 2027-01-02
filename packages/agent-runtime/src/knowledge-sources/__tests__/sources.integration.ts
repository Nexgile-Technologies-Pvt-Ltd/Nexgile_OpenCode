/** A website as a source of a knowledge base (KBS-6): with a real PostgreSQL, real files, and the made-up site of `infra/dev`. */
import { afterEach, describe, expect, test } from 'bun:test'
import { typesOfWord } from '@nexgile/agent-spec/file-kinds'
import { FAKE_SITE_PASSWORD, FAKE_SITE_USER, helpSite, ODD_ROBOTS } from '../../../../../infra/dev/fake-website.ts'
import { BaseRefused } from '../../knowledge-bases/index.ts'
import type { VirusScanner } from '../../files/index.ts'
import { pdfFile } from '../../testing/index.ts'
import { RULES } from '../../knowledge-bases/__tests__/world.ts'
import type { GivenWebsite } from '../index.ts'
import { createPageReader } from '../page-reader.ts'
import { whyOfReading } from '../words.ts'
import { beginPages, getBase, holdReading, isWebPage, restReading, savePage, sourcesNow, StoreError, takeReading } from '../../store/index.ts'
import { ADA, AREA, BASE, BRITTA, DAY, EDDIE, NILS, OLGA, SVEN, type SourcesWorld, sourcesWorld } from './world.ts'

let open: SourcesWorld[] = []
afterEach(async () => {
  for (const w of open) await w.drop()
  open = []
})
const world = async (...options: Parameters<typeof sourcesWorld>): Promise<SourcesWorld> => {
  const w = await sourcesWorld(...options)
  open.push(w)
  return w
}
/** Until one transaction waits for the row of another one. */
const isWaiting = async ({ sql }: SourcesWorld): Promise<void> => {
  while ((await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
}
const flat = (groups: Record<string, string[]>) => Object.values(groups).flat()

describe('reading a site', () => {
  test('300 guides with circles, doubles, pages that have moved and 20 broken ones: each address is asked for once, and stands in one group', async () => {
    const w = await world({ site: { pages: helpSite({ guides: 300 }), robots: ODD_ROBOTS } })
    const { id } = await w.add({ leave: ['/calendar*', '/internal/*'], depth: 6 })
    await w.round()

    const paths = w.site.log.map(({ path }) => path)
    expect(paths.filter((path, at) => paths.indexOf(path) !== at)).toEqual([])
    expect(new Set(w.site.log.map(({ host }) => host))).toEqual(new Set([new URL(w.origin).host]))
    const report = await w.report(id)
    const all = flat(report).map((line) => line.split(' ')[0]!)
    expect(new Set(all).size).toBe(all.length)
    expect(all.toSorted()).toEqual([...new Set([...paths.filter((path) => path !== '/robots.txt'), '/closed/by-robots'])].toSorted())
    expect(report.broken!.toSorted()).toEqual([
      '/away other_site', ...Array.from({ length: 20 }, (_, at) => `/dead/${at + 1} ${at % 2 === 1 ? 'status' : 'not_found'}`), '/old/round loop', '/old/round-2 loop', '/to-cloud other_site', '/to-file status', '/to-inside other_site',
    ].toSorted())
    expect(report.double!.toSorted()).toEqual(['/guides/2/?print=1', '/guides/2/index.html', '/guides/3/?print=1', '/guides/3/index.html', '/guides/4/?print=1', '/guides/4/index.html'])
    expect(report.moved).toEqual(['/old/refunds', '/old/refunds-2'])
    expect(report.closed!.toSorted()).toEqual(['/closed/by-robots robots', '/closed/noindex noindex', '/members/ sign_in'])
    expect(report.unreadable!.toSorted()).toEqual(['/data.bin2 type', '/drawn scripts', '/large too_large', '/pictures pictures'])
    expect(report.new).toHaveLength(300 + 12 + 8)
    expect((await w.documents()).toSorted()).toEqual(report.new!.toSorted())
    const source = await w.source(id)
    expect(source).toMatchObject({ documents: report.new!.length, open: null, failures: 0, last: { state: 'done', number: 1, isCut: false, change: 1, counts: { new: report.new!.length, broken: 26, double: 6, moved: 2, closed: 3, unreadable: 4, marked: 1 } } })
    expect((await w.bases.get(AREA, OLGA, BASE)).latest).toBe(1)
  }, 90_000)

  test('one page is another one: the next reading brings it alone, in one version, and asks the others only whether they have changed', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    const before = await w.documents()
    expect(before).toHaveLength(1 + 1 + 1 + 6 + 3)
    w.site.pages.get('/guides/3/')!.main = '<h1>How to cancel</h1><p>You can cancel within 99 days since the new year.</p>'
    w.site.forget()
    await w.sources.read(AREA, EDDIE, BASE, id)
    await w.round()
    expect(w.site.log.filter(({ path }) => path !== '/robots.txt').map(({ status }) => status).toSorted()).toEqual([200, 200, ...before.slice(2).map(() => 304)])
    // the first page is always read, because new pages are found from there
    expect(w.site.log.filter(({ status }) => status === 200).map(({ path }) => path).toSorted()).toEqual(['/', '/guides/3/', '/robots.txt'])
    expect(await w.report(id)).toMatchObject({ changed: ['/guides/3/'], same: before.filter((path) => path !== '/guides/3/') })
    const { inVersion, texts, about, title } = await w.bases.document(AREA, OLGA, BASE, `${w.origin}/guides/3/`)
    expect([inVersion, title, texts!.map(({ text }) => text).join()]).toEqual([2, 'How to cancel', expect.stringContaining('within 99 days')])
    expect(about).toMatchObject({ address: `${w.origin}/guides/3/`, source: id, version: '2' })
    expect(await w.bases.versions(AREA, OLGA, BASE)).toMatchObject([{ number: 2, added: 0, changed: 1, removed: 0, madeBy: { kind: 'system', id: `source:${id}` } }, { number: 1, added: before.length }])
    // nothing is different any more: no version, and nothing in the record
    const lines = (await w.record()).length
    await w.sources.read(AREA, EDDIE, BASE, id)
    await w.round()
    expect((await w.bases.get(AREA, OLGA, BASE)).latest).toBe(2)
    expect((await w.record()).length).toBe(lines)
    expect((await w.source(id)).last).toMatchObject({ number: 3, state: 'done', change: null, counts: { same: before.length } })
    // the texts of a reading are files of the base, and none is left over
    expect(await w.sql`select count(*)::int as n from files where state <> 'gone' and base_id is null`.then(([row]: Array<{ n: number }>) => row!.n)).toBe(0)
  }, 60_000)

  test('a page that is gone answers until two readings have failed, and comes back when it is there again', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    const page = w.site.pages.get('/prices')!
    w.site.pages.delete('/prices')
    const again = async () => {
      await w.sources.read(AREA, EDDIE, BASE, id)
      await w.round()
    }
    await again()
    expect((await w.report(id)).missing).toEqual(['/prices not_found'])
    expect(await w.documents()).toContain('/prices')
    await again()
    expect((await w.report(id)).gone).toEqual(['/prices not_found'])
    expect(await w.documents()).not.toContain('/prices')
    expect(await w.bases.versions(AREA, OLGA, BASE)).toMatchObject([{ number: 2, removed: 1 }, { number: 1 }])
    // a link to it is still there
    await again()
    expect((await w.report(id)).broken).toEqual(['/prices not_found'])
    expect((await w.bases.get(AREA, OLGA, BASE)).latest).toBe(2)
    w.site.pages.set('/prices', page)
    w.site.pages.get('/')!.main += '<p>Today.</p>'
    await again()
    expect((await w.report(id)).new).toEqual(['/prices'])
    expect(await w.documents()).toContain('/prices')
  }, 60_000)

  test('a page that was away comes back also when the page with its link has not changed, and a link to nothing stays in the report', async () => {
    const w = await world(small())
    w.site.pages.get('/guides/')!.main += '<a href="/guides/7/">The seventh</a>'
    const { id } = await w.add()
    await w.round()
    expect((await w.report(id)).broken).toEqual(['/guides/7/ not_found'])
    const page = w.site.pages.get('/guides/4/')!
    w.site.pages.delete('/guides/4/')
    for (let time = 0; time < 5; time++) await readAgain(w, id)
    // the link to both is still on their list, which the site has not sent again
    expect(w.site.log.filter(({ path }) => path === '/guides/').map(({ status }) => status)).toEqual([200, 304, 304, 304, 304, 304])
    expect((await w.report(id)).broken!.toSorted()).toEqual(['/guides/4/ not_found', '/guides/7/ not_found'])
    expect(await w.documents()).not.toContain('/guides/4/')
    w.site.pages.set('/guides/4/', page)
    w.site.pages.set('/guides/7/', { title: 'The seventh', main: '<h1>The seventh</h1><p>It took a while.</p>' })
    await readAgain(w, id)
    expect((await w.report(id)).new!.toSorted()).toEqual(['/guides/4/', '/guides/7/'])
    // without its page and without a link to it, nobody asks for it any more
    w.site.pages.delete('/guides/7/')
    w.site.pages.get('/guides/')!.main = w.site.pages.get('/guides/')!.main!.replace('<a href="/guides/7/">The seventh</a>', '')
    for (let time = 0; time < 3; time++) await readAgain(w, id)
    expect(JSON.stringify(await w.report(id))).not.toContain('/guides/7/')
    const asked = w.site.asked('/guides/7/')
    await readAgain(w, id)
    expect(w.site.asked('/guides/7/')).toBe(asked)
  }, 60_000)

  test('more pages than the source may take: that is said after each reading, and when one goes, another one has room', async () => {
    const w = await world(small())
    const { id } = await w.add({ most: 8 })
    await w.round()
    const before = await w.documents()
    expect((await w.source(id)).last).toMatchObject({ isCut: true })
    await readAgain(w, id)
    expect((await w.source(id)).last).toMatchObject({ isCut: true, change: null })
    expect(await w.documents()).toEqual(before)
    // a dead link would be asked for in its place
    w.site.pages.delete('/guides/1/')
    for (const page of w.site.pages.values()) page.main = page.main?.replace(/<a href="[^"]*\/guides\/1\/[^"]*">/g, '<a href="/">')
    for (let time = 0; time < 3; time++) await readAgain(w, id)
    const after = await w.documents()
    expect(after).toHaveLength(before.length)
    expect(after.filter((path) => !before.includes(path))).toHaveLength(1)
    expect((await w.source(id)).last).toMatchObject({ isCut: true })
  }, 60_000)

  test('a page that comes nearer to the first one brings those behind it', async () => {
    const pages = new Map(Object.entries({
      '/': { title: 'Help', main: '<h1>Help</h1><p>Where to begin.</p><a href="/one">One</a>' },
      '/one': { title: 'One', main: '<h1>One</h1><p>The first step.</p><a href="/two">Two</a>' },
      '/two': { title: 'Two', main: '<h1>Two</h1><p>The second step.</p><a href="/three">Three</a>' },
      '/three': { title: 'Three', main: '<h1>Three</h1><p>The third step.</p>' },
    }))
    const w = await world({ site: { pages } })
    const { id } = await w.add({ depth: 2 })
    await w.round()
    await readAgain(w, id)
    expect(await w.documents()).toEqual(['/', '/one', '/two'])
    w.site.pages.get('/')!.main += '<a href="/two">Two</a>'
    await readAgain(w, id)
    expect(await w.documents()).toEqual(['/', '/one', '/three', '/two'])
  }, 60_000)
})

const small = () => ({ site: { pages: helpSite({ guides: 6, isOdd: false }) } })
const readAgain = async (w: SourcesWorld, id: string) => {
  await w.sources.read(AREA, EDDIE, BASE, id)
  await w.round()
}
const refused = async (work: Promise<unknown>): Promise<[string, string]> => work.then(() => { throw new Error('It was not refused.') }, (err: unknown) => { if (err instanceof BaseRefused) return [err.code, err.message]; throw err })

describe('a page that names another address as its own', () => {
  const named = (own: string, title: string, links: string[]) => ({ raw: `<!doctype html><html lang="en"><head><title>${title}</title><link rel="canonical" href="${own}"></head><body><main><h1>${title}</h1><p>What stands under ${title}, in one sentence.</p>${links.map((to) => `<a href="${to}">${to}</a>`).join(' ')}</main></body></html>` })

  // most sites with a start page, a language or a version in the address are like this
  test('and has a link to it too: that page is as near as itself, and each one is there once', async () => {
    const w = await world({ site: { pages: new Map([
      ['/', named('/docs/start', 'Welcome', ['/docs/start', '/docs/prices', '/docs/start#top'])],
      ['/docs/start', named('/docs/start', 'First steps', ['/', '/docs/prices'])],
      ['/docs/prices', named('/docs/latest/prices', 'Prices', ['/docs/latest/prices', '/docs/returns', '/docs/start'])],
      ['/docs/latest/prices', named('/docs/latest/prices', 'Prices of this year', ['/docs/returns'])],
      ['/docs/returns', named('/docs/returns/', 'Returns', ['/docs/returns/', '/docs/far'])],
      ['/docs/returns/', named('/docs/returns/', 'All about returns', ['/docs/far'])],
      ['/docs/far', named('/docs/far', 'Far away', [])],
    ]) } })
    // two clicks: "far" is one behind "returns", and that stands behind "prices"
    const { id } = await w.add({ depth: 2 })
    await w.round()
    expect((await w.source(id)).last).toMatchObject({ state: 'done', number: 1 })
    expect(flat(await w.report(id)).toSorted()).toEqual(['/', '/docs/latest/prices', '/docs/prices', '/docs/returns', '/docs/returns/', '/docs/start'])
    const depths = await w.sql<{ address: string; depth: number }[]>`select address, depth from knowledge_source_pages order by depth, address`
    expect(depths.map(({ address, depth }) => `${depth} ${address.slice(w.origin.length)}`)).toEqual(['0 /', '0 /docs/start', '1 /docs/latest/prices', '1 /docs/prices', '2 /docs/returns', '2 /docs/returns/'])
    expect(w.site.log.map(({ path }) => path).filter((path, at, all) => all.indexOf(path) !== at)).toEqual([])
    // and once more, when nothing has changed
    await w.sources.read(AREA, OLGA, BASE, id)
    await w.round()
    expect((await w.source(id)).last).toMatchObject({ state: 'done', number: 2, change: null })
  }, 60_000)
})

describe('which pages', () => {
  test('a calendar without an end ends where the source says, and the pages near the first one come first', async () => {
    const w = await world({ site: { robots: ODD_ROBOTS } })
    const { id } = await w.add({ most: 60, depth: 20 })
    await w.round()
    expect(w.site.log.filter(({ path }) => path !== '/robots.txt').length).toBeLessThanOrEqual(60)
    const { last } = await w.source(id)
    expect(last).toMatchObject({ state: 'done', isCut: true })
    expect(Object.values(last!.counts!).reduce((sum, n) => sum + n, 0)).toBe(60 + (last!.counts!.marked ?? 0))
    expect(await w.documents()).toContain('/guides/')
    // fewer: those that are far away go, and nothing else is different
    const before = await w.documents()
    await w.sources.set(AREA, OLGA, BASE, id, { most: 10 })
    await w.round()
    const after = await w.documents()
    expect(after.length).toBeLessThanOrEqual(10)
    expect(after.filter((path) => !before.includes(path))).toEqual([])
    expect(after).toContain('/')
    expect((await w.report(id)).left_out!.every((line) => line.endsWith(' most'))).toBe(true)
    // the next one does not take others in their place
    await readAgain(w, id)
    expect(await w.documents()).toEqual(after)
  }, 60_000)

  test('only so many clicks away, and only the pages that are named: with other settings what is left out goes, and what comes is read at once', async () => {
    const w = await world(small())
    const { id, seen } = await w.add({ depth: 1 })
    await w.round()
    expect(await w.documents()).toEqual(['/', '/contact', '/guides/', '/imprint', '/prices'])
    const changed = await w.sources.set(AREA, OLGA, BASE, id, { depth: 4, take: ['/guides/*'], leave: ['/guides/list-*', '/guides/4/'] }, { seen })
    expect(changed.open).toMatchObject({ number: 2, askedBy: { kind: 'person', id: 'olga' } })
    expect(await refused(w.sources.set(AREA, OLGA, BASE, id, { depth: 2 }, { seen }))).toEqual(['changed', expect.stringContaining('Somebody else has changed this source')])
    expect(await refused(w.sources.set(AREA, OLGA, BASE, id, { title: 'Another name' }, { seen }))).toEqual(['changed', expect.stringContaining('Somebody else has changed this source')])
    // the same request once more, because its answer got lost, is done already: no other reading begins
    expect(await w.sources.set(AREA, OLGA, BASE, id, { depth: 4, take: ['/guides/*'], leave: ['/guides/list-*', '/guides/4/'] }, { seen })).toEqual(changed)
    await w.round()
    // the first page is there for its links only
    expect(await w.documents()).toEqual(['/guides/'])
    expect(await w.report(id)).toEqual({ same: ['/guides/'], left_out: ['/ settings', '/contact settings', '/imprint settings', '/prices settings'] })
    await w.sources.set(AREA, OLGA, BASE, id, { leave: ['/guides/4/'] })
    await w.round()
    expect(await w.documents()).toEqual(['/guides/', '/guides/1/', '/guides/2/', '/guides/3/', '/guides/5/', '/guides/6/', '/guides/list-1'])
    expect(await w.report(id)).toMatchObject({ left_out: ['/ settings'] })
    // another name does not read anything
    await w.sources.set(AREA, OLGA, BASE, id, { title: '  Help for customers ' })
    expect(await w.source(id)).toMatchObject({ title: 'Help for customers', open: null })
  }, 60_000)

  test('what a person takes out stays out, until somebody wants it back', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    await w.bases.change(AREA, EDDIE, BASE, { remove: [`${w.origin}/prices`] })
    await w.read()
    w.site.pages.get('/prices')!.main = '<h1>What it costs</h1><p>Everything is free since today.</p>'
    await readAgain(w, id)
    expect(await w.documents()).not.toContain('/prices')
    expect((await w.report(id)).left_out).toEqual(['/prices person'])
    // many at once, by what somebody looks for
    await w.bases.change(AREA, EDDIE, BASE, { removeAll: { words: 'imprint' } })
    await w.read()
    await readAgain(w, id)
    expect((await w.report(id)).left_out).toEqual(['/imprint person', '/prices person'])
    await w.sources.takeAgain(AREA, EDDIE, BASE, id, `${w.origin}/prices`)
    expect(await refused(w.sources.takeAgain(AREA, EDDIE, BASE, id, `${w.origin}/prices`))).toEqual(['not_there', 'Nobody has taken out this page.'])
    await w.round()
    expect(await w.documents()).toContain('/prices')
    // back to a version in which it stood is a word for it, too
    await w.bases.back(AREA, OLGA, BASE, 1)
    await readAgain(w, id)
    expect(await w.documents()).toContain('/imprint')
    expect((await w.report(id)).left_out).toBeUndefined()
    // what must not be kept is nowhere any more
    await w.bases.erase(AREA, OLGA, BASE, `${w.origin}/contact`)
    await readAgain(w, id)
    expect(await w.documents()).not.toContain('/contact')
    expect(JSON.stringify(await w.sql`select * from knowledge_source_pages where address like '%/contact'`)).not.toContain('Write to us')
  }, 60_000)

  test('a text that a source brings is not written over by hand, and what people say about it stays', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    const key = `${w.origin}/prices`
    expect(await refused(w.bases.change(AREA, EDDIE, BASE, { put: [{ key, text: '# Mine' }] }))).toEqual(['from_source', expect.stringContaining('would write over your text')])
    await w.bases.change(AREA, EDDIE, BASE, { put: [{ key, fields: { country: ['DE'] }, readers: ['role:hr'] }] })
    await w.read()
    await readAgain(w, id)
    expect((await w.report(id)).same).toContain('/prices')
    w.site.pages.get('/prices')!.main = '<h1>What it costs</h1><p>Everything is free since today.</p>'
    await readAgain(w, id)
    const found = await w.bases.document(AREA, OLGA, BASE, key)
    expect(found).toMatchObject({ about: { set: { country: ['DE'] }, source: id }, readers: ['role:hr'], texts: null })
    // a document that a person has brought under the address of a page stays theirs
    const own = `${w.origin}/guides/2/`
    await w.sources.remove(AREA, OLGA, BASE, id, 'go')
    await w.read()
    expect(await w.documents()).toEqual([])
    await w.bases.change(AREA, EDDIE, BASE, { put: [{ key: own, text: '# Mine' }] })
    await w.read()
    const second = await w.add()
    await w.round()
    expect((await w.report(second.id)).double).toEqual(['/guides/2/ of_others'])
    expect((await w.bases.document(AREA, OLGA, BASE, own)).texts![0]!.text).toContain('Mine')
  }, 60_000)

  test('without its source a document can stay, and another source goes on with it', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    const before = await w.documents()
    expect(await w.sources.remove(AREA, OLGA, BASE, id, 'stay')).toEqual({ change: null })
    expect(await refused(w.source(id))).toEqual(['not_there', 'There is no such source in this knowledge base.'])
    expect(await w.documents()).toEqual(before)
    const again = await w.add()
    await w.round()
    expect(await w.documents()).toEqual(before)
    expect((await w.source(again.id)).documents).toBe(before.length)
    const { id: twin } = await w.add({ start: [`${w.origin}/guides/`], title: 'The guides alone' })
    await w.round()
    expect((await w.report(twin)).double!.every((line) => line.endsWith('of_others'))).toBe(true)
    expect(await refused(w.add())).toEqual(['source_exists', expect.stringContaining('has the same first pages')])
  }, 60_000)
})

describe('where the documents come from', () => {
  test('is said of a base: its sources, and uploads only when somebody else has brought a document that is still there', async () => {
    const w = await world(small())
    const from = async () => (await w.bases.list(AREA, OLGA)).find(({ id }) => id === BASE)!.from
    expect(await from()).toEqual([])
    await w.bases.change(AREA, EDDIE, BASE, { put: [{ key: 'by-hand', text: '# By hand' }] })
    await w.read()
    expect(await from()).toEqual(['uploads'])
    const { id } = await w.add()
    expect(await from()).toEqual(['website', 'uploads'])
    await w.round()
    expect(await from()).toEqual(['website', 'uploads'])
    await w.bases.change(AREA, EDDIE, BASE, { remove: ['by-hand'] })
    await w.read()
    expect(await from()).toEqual(['website'])
    // who may read a page is said by a person, and the page still comes from the website
    await w.bases.change(AREA, EDDIE, BASE, { put: [{ key: `${w.origin}/prices`, readers: ['role:hr'] }] })
    await w.read()
    expect(await from()).toEqual(['website'])
    // without their source the documents are like those that somebody has uploaded, also beside another source
    await w.sources.remove(AREA, OLGA, BASE, id, 'stay')
    expect(await from()).toEqual(['uploads'])
    await w.add({ start: [`${w.origin}/nothing-here`], title: 'Another one' })
    expect(await from()).toEqual(['website', 'uploads'])
  }, 60_000)

  test('is said of a document, and its pages are found as web pages', async () => {
    const w = await world(small())
    const source = await w.add({ title: 'Help of Nordwind' })
    await w.round()
    await w.bases.change(AREA, EDDIE, BASE, { put: [{ key: 'by-hand', text: '# By hand' }, { key: 'https://elsewhere.test/a', text: '# Also by hand' }] })
    await w.read()
    const all = await w.bases.documents(AREA, OLGA, BASE, { limit: 200 })
    const pages = all.documents.filter(({ name }) => name.startsWith(w.origin))
    expect(pages.length).toBe(all.count - 2)
    const names = async (word: 'web' | 'text' | 'pdf') => (await w.bases.documents(AREA, OLGA, BASE, { limit: 200, types: typesOfWord(word) })).documents.map(({ name }) => name)
    expect(await names('web')).toEqual(pages.map(({ name }) => name))
    expect(await names('text')).toEqual(['by-hand', 'https://elsewhere.test/a'])
    expect(await names('pdf')).toEqual([])
    expect(all.documents.filter(isWebPage).map(({ name }) => name)).toEqual(pages.map(({ name }) => name))
    const from = await w.sources.ofDocuments(AREA, all.documents.flatMap(({ name, about }) => (about.source ? [{ name, source: about.source }] : [])))
    expect(from.size).toBe(pages.length)
    expect(from.get(`${w.origin}/prices`)).toEqual({ id: source.id, kind: 'website', title: 'Help of Nordwind', folder: null })
    // another area knows nothing of them
    expect((await w.sources.ofDocuments('sales', [{ name: `${w.origin}/prices`, source: source.id }])).size).toBe(0)
  }, 60_000)
})

describe('the owner', () => {
  test('approves what a source brings, and what they refuse does not come again before it is another text', async () => {
    const w = await world(small())
    await w.bases.set(AREA, OLGA, BASE, { needsApproval: true })
    const { id } = await w.add()
    await w.round()
    expect(await w.bases.get(AREA, OLGA, BASE)).toMatchObject({ inUse: 0, latest: 1, state: 'waits' })
    await w.bases.approve(AREA, OLGA, BASE, 1, { note: null })
    const page = w.site.pages.get('/prices')!
    page.main = '<h1>What it costs</h1><p>Everything is free.</p>'
    w.site.pages.delete('/contact')
    await readAgain(w, id)
    await readAgain(w, id)
    expect(await w.bases.get(AREA, OLGA, BASE)).toMatchObject({ inUse: 1, latest: 3 })
    expect(await w.documents()).toContain('/contact')
    await w.bases.refuse(AREA, OLGA, BASE, 'This is a mistake of the site.')
    await readAgain(w, id)
    await readAgain(w, id)
    expect(await w.bases.get(AREA, OLGA, BASE)).toMatchObject({ inUse: 4, latest: 4, state: 'ready' })
    expect(await w.report(id)).toMatchObject({ missing: ['/contact refused'] })
    expect((await w.report(id)).same).toContain('/prices refused')
    page.main = '<h1>What it costs</h1><p>A parcel costs 5 euros.</p>'
    await readAgain(w, id)
    expect(await w.bases.get(AREA, OLGA, BASE)).toMatchObject({ inUse: 4, latest: 5 })
    expect(await w.report(id)).toMatchObject({ changed: ['/prices'] })
  }, 60_000)

  test('hears that a site is away after the second time, once, and the texts of before answer', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    const before = await w.documents()
    const told = async () => (await w.sql`select person_id as person from notices`) as Array<{ person: string }>
    w.site.pages.set('/', { status: 500 })
    await readAgain(w, id)
    expect(await w.source(id)).toMatchObject({ failures: 1, last: { state: 'failed', why: 'no_answer', aboutWhy: 'status', counts: null } })
    expect(await told()).toHaveLength(0)
    await readAgain(w, id)
    await readAgain(w, id)
    expect((await told()).map(({ person }) => person)).toEqual(['olga'])
    // whoever follows the owner hears it too, once
    await w.sql`update area_roles set person_id = 'sven' where area_id = ${AREA} and person_id = 'olga' and role = 'finance-head'`
    await readAgain(w, id)
    await readAgain(w, id)
    expect((await told()).map(({ person }) => person)).toEqual(['olga', 'sven'])
    await w.sql`update area_roles set person_id = 'olga' where area_id = ${AREA} and person_id = 'sven' and role = 'finance-head'`
    expect(await w.documents()).toEqual(before)
    expect((await w.report(id)).new).toEqual(before)
    w.site.pages.set('/', helpSite({ guides: 6, isOdd: false }).get('/')!)
    await readAgain(w, id)
    expect(await w.source(id)).toMatchObject({ failures: 0, last: { state: 'done', counts: { same: before.length } } })
    expect(await w.sql`select message_id from knowledge_sources`).toEqual([{ message_id: null }] as never)
  }, 60_000)
})

describe('when', () => {
  test('its time comes at the moment in which somebody changes its base: nobody waits for the other one, and it is read a moment later', async () => {
    const w = await world(small())
    const { id } = await w.add({ repeats: '30 6 * * *' })
    await w.round()
    w.later(DAY)
    await w.sql.begin(async (tx) => {
      // the base first, and then its sources, as whoever changes or deletes it does it
      await tx`select 1 from knowledge_bases where id = ${BASE} for update`
      await w.reads.round(AREA, new AbortController().signal)
      await tx`select 1 from knowledge_sources where id = ${id} for update nowait`
    })
    expect((await w.source(id)).last).toMatchObject({ number: 1 })
    await w.round()
    expect((await w.source(id)).last).toMatchObject({ number: 2, state: 'done' })
  })

  test('by its schedule in the time zone of the area, once for all that was missed, and not while it is paused', async () => {
    const w = await world(small())
    const { id, nextAt } = await w.add({ repeats: '30 6 * * *' })
    const hour = (at: Date | null) => at && new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(at)
    expect(hour(nextAt)).toBe('06:30')
    await w.round()
    w.later(3 * DAY)
    await w.round()
    const { last, nextAt: next } = await w.source(id)
    expect(last).toMatchObject({ number: 2, askedBy: { kind: 'system', id: `source:${id}` } })
    expect(next!.getTime() - last!.begunAt.getTime()).toBeLessThanOrEqual(DAY)
    expect(next!.getTime()).toBeGreaterThan(last!.begunAt.getTime())
    await w.round()
    expect((await w.source(id)).last!.number).toBe(2)
    expect(hour(next)).toBe('06:30')
    // the area has moved
    await w.sql`update areas set time_zone = 'Asia/Tokyo' where id = ${AREA}`
    await w.round()
    const there = (await w.source(id)).nextAt!
    expect(new Intl.DateTimeFormat('de-DE', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' }).format(there)).toBe('06:30')
    expect(await w.sources.pause(AREA, EDDIE, BASE, id, true)).toMatchObject({ nextAt: null, pausedBy: 'eddie' })
    w.later(3 * DAY)
    await w.round()
    expect((await w.source(id)).last!.number).toBe(2)
    // by hand it goes all the same
    await readAgain(w, id)
    expect(await w.source(id)).toMatchObject({ last: { number: 3, state: 'done' }, nextAt: null })
    expect((await w.sources.pause(AREA, EDDIE, BASE, id, false)).nextAt!.getTime()).toBeGreaterThan(w.clock.now().getTime())
    expect((await w.sources.set(AREA, OLGA, BASE, id, { repeats: null })).nextAt).toBeNull()
    expect((await w.record()).map(({ type, by }) => `${type} ${by}`).filter((line) => line.includes('source'))).toEqual([
      'base.source_added olga', 'base.source_read system', 'base.source_paused eddie', 'base.source_resumed eddie', 'base.source_changed olga',
    ])
  }, 60_000)

  test('a person who pauses, changes or deletes a source, or deletes its base, waits for the page that is saved just now, and neither of them stops the other', async () => {
    const w = await world(small())
    const does: Array<[string, (id: string) => Promise<unknown>]> = [
      ['pauses', (id) => w.sources.pause(AREA, EDDIE, BASE, id, true)],
      ['takes other pages', (id) => w.sources.set(AREA, OLGA, BASE, id, { depth: 1 })],
      ['takes a document out', () => w.bases.change(AREA, EDDIE, BASE, { remove: ['handbook.txt'] })],
      ['deletes the source', (id) => w.sources.remove(AREA, OLGA, BASE, id, 'stay')],
      ['deletes the base', () => w.bases.remove(AREA, OLGA, BASE)],
    ]
    await w.bases.change(AREA, EDDIE, BASE, { put: [{ key: 'handbook.txt', text: '# Handbook' }] })
    for (const [name, act] of does) {
      const first = `${w.origin}/?${name.length}`
      const { id } = await w.add({ start: [first] })
      const until = new Date(w.clock.now().getTime() + 60_000)
      const { number } = (await w.t.store.inArea(AREA, (tx) => takeReading(tx, 'other', w.clock.now(), until)))!
      const held = { source: id, number, holder: 'other' }
      const [isHeld, isAsked] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
      const isSaved = w.t.store.inArea(AREA, async (tx) => {
        await holdReading(tx, held, until)
        isHeld.resolve()
        await isAsked.promise
        return savePage(tx, held, first, { said: 'page' }, { links: [{ address: `${w.origin}/new-${name.length}`, depth: 1 }], most: 10, deepest: 4, until })
      })
      await isHeld.promise
      const done = act(id)
      await isWaiting(w)
      isAsked.resolve()
      await done
      expect([name, await isSaved, await w.t.store.inArea(AREA, (tx) => holdReading(tx, held, until))]).toEqual([name, true, name === 'takes a document out'])
      if (!name.startsWith('deletes')) await w.sources.remove(AREA, OLGA, BASE, id, 'stay')
    }
  })

  test('a site that wants a pause just when a person has ended the reading: its pages stay as that one has left them', async () => {
    const w = await world(small())
    const { id } = await w.add()
    const [until, first] = [new Date(w.clock.now().getTime() + 60_000), `${w.origin}/`]
    const { number } = (await w.t.store.inArea(AREA, (tx) => takeReading(tx, 'other', w.clock.now(), until)))!
    const held = { source: id, number, holder: 'other' }
    await w.t.store.inArea(AREA, async (tx) => {
      await beginPages(tx, id, number, { starts: [{ address: first, isKnown: false }], again: [] })
      await savePage(tx, held, first, { said: 'broken', why: 'busy' }, { links: [], most: 10, deepest: 4, until })
    })
    const page = () => w.sql`select asked, said from knowledge_source_pages where source_id = ${id}::uuid`
    await w.t.store.inArea(AREA, (tx) => restReading(tx, { ...held, holder: 'one that has lost it' }, until, [first]))
    expect(await page()).toEqual([{ asked: number, said: 'broken' }] as never)
    await w.t.store.inArea(AREA, (tx) => restReading(tx, held, until, [first]))
    expect(await page()).toEqual([{ asked: null, said: null }] as never)
  })

  test('a page that waits for its turn when somebody presses Stop is not asked for, and it has its turn when the area goes on', async () => {
    const w = await world(small())
    w.site.robots = 'User-agent: *\nCrawl-delay: 1\n'
    const { id } = await w.add()
    await w.sources.read(AREA, EDDIE, BASE, id)
    const pages = () => w.site.log.filter(({ path }) => path !== '/robots.txt').length
    const going = w.reads.round(AREA, new AbortController().signal)
    while (pages() < 2) await Bun.sleep(5)
    // the third one is taken already, and waits for a second
    await Bun.sleep(200)
    w.stopped.add(AREA)
    await going
    expect(pages()).toBe(2)
    expect(await w.source(id)).toMatchObject({ asked: 2, failures: 0, open: { state: 'open' } })
    w.stopped.delete(AREA)
    const rest = w.reads.round(AREA, new AbortController().signal)
    while (pages() < 3) await Bun.sleep(5)
    w.stopped.add(AREA)
    await rest
    expect(pages()).toBe(3)
  }, 30_000)

  test('two people who press at once get one reading, a pause ends it, and Stop for the area lets it stand still', async () => {
    const w = await world(small())
    const { id } = await w.add()
    const both = await Promise.all([w.sources.read(AREA, EDDIE, BASE, id), w.sources.read(AREA, OLGA, BASE, id)])
    expect(both.map(({ open }) => open!.number)).toEqual([1, 1])
    w.site.slowMs = 60
    const going = w.reads.round(AREA, new AbortController().signal)
    const until = async (asked: number) => {
      while ((await w.source(id)).asked < asked) await Bun.sleep(5)
    }
    await until(3)
    w.stopped.add(AREA)
    await going
    const at = await w.source(id)
    expect(at.asked).toBeLessThan(12)
    expect(at.open).toMatchObject({ state: 'open' })
    await w.round()
    expect((await w.source(id)).asked).toBe(at.asked)
    w.stopped.delete(AREA)
    const rest = w.reads.round(AREA, new AbortController().signal)
    await until(at.asked + 2)
    await w.sources.pause(AREA, EDDIE, BASE, id, true)
    await rest
    await w.read()
    expect(await w.source(id)).toMatchObject({ open: null, documents: 0, failures: 0, last: { state: 'stopped', why: 'paused', change: null } })
    expect(await w.documents()).toEqual([])
    expect(await w.sql`select count(*)::int as n from files where state <> 'gone'`).toEqual([{ n: 0 }] as never)
    // each page was asked for once until then
    const paths = w.site.log.map(({ path }) => path).filter((path) => path !== '/robots.txt')
    expect(paths.length - new Set(paths).size).toBeLessThanOrEqual(2)
    w.site.slowMs = 0
    await w.sources.pause(AREA, EDDIE, BASE, id, false)
    await readAgain(w, id)
    expect(await w.documents()).toHaveLength(12)
  }, 60_000)

  test('a list that is read just when a reading ends has the pages of that reading beside what it has brought', async () => {
    const w = await world(small())
    const before = await w.t.store.inArea(AREA, (tx) => getBase(tx, BASE), 'test')
    await w.add()
    await w.round()
    // the base was read a moment ago, and its sources only now
    const [now] = await w.t.store.inArea(AREA, (tx) => sourcesNow(tx, before!), 'test')
    expect(now).toMatchObject({ open: null, last: { state: 'done' }, documents: (await w.documents()).length })
    expect(now!.documents).toBeGreaterThan(0)
    // a machine with other work needs longer for the readings, and how long is not what this is about
  }, 60_000)

  test('two programs share the readings, and one of them has a site at a time', async () => {
    const w = await world(small())
    const own = await w.add()
    await w.add({ start: [`${w.origin}/guides/`], title: 'Guides' })
    await w.add({ start: [`http://second.nordwind.test:${w.site.port}/prices`], title: 'The other name' })
    w.site.slowMs = 20
    const signal = new AbortController().signal
    const [one, two] = [w.reader(), w.reader()]
    await Promise.all([one.round(AREA, signal), two.round(AREA, signal)])
    // nobody took the second one while the first one was at the same site
    await one.round(AREA, signal)
    const byHost = Map.groupBy(w.site.log, ({ host }) => host)
    expect(byHost.size).toBe(2)
    for (const all of byHost.values()) expect(Math.max(...all.map(({ at }) => all.filter((other) => other.at <= at && at < other.endedAt).length))).toBeLessThanOrEqual(2)
    const views = await w.sources.list(AREA, OLGA, BASE)
    expect(views.map(({ last }) => last?.state)).toEqual(['done', 'done', 'done'])
    const [first, second] = [views.find(({ id }) => id === own.id)!, views.find(({ title }) => title === 'Guides')!]
    expect(second.last!.startedAt!.getTime() >= first.last!.endedAt!.getTime() || first.last!.startedAt!.getTime() >= second.last!.endedAt!.getTime()).toBe(true)
  }, 60_000)
})

describe('a site with a mind of its own', () => {
  test('that is busy is left alone, and asked again when it wants', async () => {
    const w = await world(small())
    const { id } = await w.add()
    w.site.busy = 1
    w.site.retryAfter = '1'
    const begun = performance.now()
    await w.round()
    expect(performance.now() - begun).toBeGreaterThan(1_000)
    expect(await w.source(id)).toMatchObject({ last: { state: 'done', counts: { new: 12 } } })
    // a long pause is not waited for in the middle: whoever holds the reading gives it back
    w.site.pages.get('/')!.main += '<p>Today.</p>'
    w.site.busy = 1
    w.site.retryAfter = '1800'
    await readAgain(w, id)
    const { open, last } = await w.source(id)
    expect(last!.number).toBe(1)
    expect(open).toMatchObject({ number: 2, rests: 1 })
    expect(open!.restsUntil!.getTime() - w.clock.now().getTime()).toBeGreaterThan(1_700_000)
    w.site.forget()
    await w.round()
    expect(w.site.log).toEqual([])
    w.later(1_801_000)
    await w.round()
    expect((await w.source(id)).last).toMatchObject({ number: 2, state: 'done', counts: { changed: 1, same: 11 } })
  }, 60_000)

  test('that ends in the middle: what was read comes in, nothing goes, and the owner hears it the second time', async () => {
    const w = await world({ site: { pages: helpSite({ guides: 40, isOdd: false }) } })
    const { id } = await w.add()
    await w.round()
    const before = await w.documents()
    for (const [path, page] of w.site.pages) if (path !== '/') page.main = `${page.main}<p>Since the new year.</p>`
    let left = 0
    // it answers fifteen pages, and then nothing at all any more
    const reader = w.reader({ fetch: async (url, init) => (left-- > 0 ? fetch(url, init) : new Response('', { status: 500 })) })
    const signal = new AbortController().signal
    await w.sources.read(AREA, EDDIE, BASE, id)
    left = 16
    for (let rests = 0; rests < 3; rests++) {
      await reader.round(AREA, signal)
      expect((await w.source(id)).open).toMatchObject({ rests: rests + 1 })
      w.later(1_000_000)
    }
    await reader.round(AREA, signal)
    await w.read()
    const { last, failures } = await w.source(id)
    expect(last).toMatchObject({ state: 'in_part', why: 'no_answer', aboutWhy: '500' })
    expect(last!.counts!.changed).toBeGreaterThan(8)
    expect(last!.counts!.gone).toBeUndefined()
    expect(failures).toBe(1)
    expect(await w.documents()).toEqual(before)
    // the next one goes on with the rest
    await readAgain(w, id)
    expect((await w.source(id)).last).toMatchObject({ state: 'done', counts: { changed: before.length - 1 - last!.counts!.changed!, same: last!.counts!.changed! + 1 } })
  }, 60_000)

  test('that closes itself for programs: its texts go after the second time', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    w.site.robots = 'User-agent: nexgile-agent-runtime\nDisallow: /'
    w.site.forget()
    await readAgain(w, id)
    expect(w.site.log.map(({ path }) => path)).toEqual(['/robots.txt'])
    expect((await w.report(id)).missing).toHaveLength(12)
    expect(await w.documents()).toHaveLength(12)
    await readAgain(w, id)
    expect((await w.report(id)).gone!.every((line) => line.endsWith(' robots'))).toBe(true)
    expect(await w.documents()).toEqual([])
    // it opens again, and wants later that no model reads it
    w.site.robots = 'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: /'
    await readAgain(w, id)
    expect(await w.documents()).toHaveLength(12)
    w.site.robots = 'User-agent: *\nContent-Signal: search=yes, ai-input=no, ai-train=no\nAllow: /'
    w.site.forget()
    await readAgain(w, id)
    await readAgain(w, id)
    expect(new Set(w.site.log.map(({ path }) => path))).toEqual(new Set(['/robots.txt']))
    expect((await w.report(id)).gone!.every((line) => line.endsWith(' ai_input'))).toBe(true)
    expect(await w.documents()).toEqual([])
  }, 60_000)
})

describe('who may what', () => {
  test('whoever changes documents reads it now and pauses it, its owner says which sources there are, and for others there is nothing', async () => {
    const w = await world(small())
    const { id } = await w.add()
    expect(await refused(w.sources.add(AREA, EDDIE, BASE, { start: [`${w.origin}/`] }))).toEqual(['not_allowed', 'Only its owner (finance-head) or an administrator may do this.'])
    // nor does anybody learn in this way which hosts there are in the own network
    expect((await refused(w.sources.add(AREA, EDDIE, BASE, { start: ['http://inside.test/'] })))[0]).toBe('not_allowed')
    expect((await refused(w.sources.add(AREA, OLGA, BASE, { start: ['http://inside.test/'] })))[0]).toBe('host_inside')
    expect(await refused(w.sources.set(AREA, EDDIE, BASE, id, { depth: 1 }))).toEqual(['not_allowed', expect.any(String)])
    expect(await refused(w.sources.remove(AREA, EDDIE, BASE, id, 'go'))).toEqual(['not_allowed', expect.any(String)])
    expect((await w.sources.get(AREA, EDDIE, BASE, id)).may).toEqual({ change: true, set: false })
    for (const [who, code] of [[SVEN, 'not_allowed'], [BRITTA, 'not_allowed'], [NILS, 'not_there']] as const)
      for (const work of [
        () => w.sources.list(AREA, who, BASE), () => w.sources.get(AREA, who, BASE, id), () => w.sources.add(AREA, who, BASE, { start: [`${w.origin}/`] }), () => w.sources.set(AREA, who, BASE, id, {}), () => w.sources.remove(AREA, who, BASE, id, 'go'), () => w.sources.read(AREA, who, BASE, id),
        () => w.sources.pause(AREA, who, BASE, id, true), () => w.sources.report(AREA, who, BASE, id), () => w.sources.readings(AREA, who, BASE, id), () => w.sources.takeAgain(AREA, who, BASE, id, 'https://a.example.com/'),
      ]) expect((await refused(work()))[0]).toBe(code)
    // nobody comes to it by the way of another base, or of another area
    await w.bases.make(AREA, ADA, { id: 'other', ...RULES })
    expect((await refused(w.sources.get(AREA, OLGA, 'other', id)))[0]).toBe('not_there')
    expect((await refused(w.sources.get('sales', OLGA, BASE, id)))[0]).toBe('not_there')
    // with the base everything goes that belongs to it, also a reading that goes on
    await w.bases.remove(AREA, OLGA, BASE)
    expect(await w.sql`select (select count(*)::int from knowledge_sources) as sources, (select count(*)::int from knowledge_readings) as readings, (select count(*)::int from knowledge_source_pages) as pages`).toEqual([{ sources: 0, readings: 0, pages: 0 }] as never)
    await w.round()
    expect(w.site.log).toEqual([])
  }, 60_000)

  test('what somebody writes is looked at before anything is read', async () => {
    const w = await world(small())
    const wrong = async (given: Partial<GivenWebsite>) => (await refused(w.add(given))).join(' ')
    for (const start of ['', ' ', 'help', 'mailto:owner@acme.test', 'file:///etc/passwd', 'javascript:alert(1)', 'https://']) expect(await wrong({ start: [start] })).toContain('is no address of a website')
    expect(await wrong({ start: [] })).toContain('Say with which page')
    expect(await wrong({ start: Array.from({ length: 11 }, (_, n) => `${w.origin}/${n}`) })).toContain('10 first pages')
    expect(await wrong({ start: ['http://inside.test/'] })).toContain('connectionHosts: [inside.test]')
    for (const start of ['http://cloud.test/', 'http://169.254.169.254/latest/', 'http://[::ffff:169.254.169.254]/', 'http://metadata.google.internal/']) expect(await wrong({ start: [start] })).toContain('that the Runtime never asks')
    for (const start of ['http://127.0.0.1/', 'http://10.1.2.3/', 'http://localhost:4150/', 'http://0x7f.1/', 'http://2130706433/']) expect(await wrong({ start: [start] })).toContain('is in your own network')
    expect(await wrong({ take: ['guides'] })).toContain('names no pages')
    expect(await wrong({ leave: Array.from({ length: 51 }, (_, n) => `/${n}`) })).toContain('There can be 50')
    for (const depth of [-1, 21, 1.5]) expect(await wrong({ depth })).toContain('from 0 to 20')
    for (const most of [0, 10_001]) expect(await wrong({ most })).toContain('from 1 to 10,000')
    expect(await wrong({ repeats: '* * * * *' })).toContain('once in an hour')
    expect(await wrong({ repeats: 'daily' })).toContain('is no schedule')
    expect(await wrong({ title: ' ' })).toContain('Give the source a name')
    // as people type it
    const odd = await w.add({ start: [' Example.COM ', 'https://example.com', 'https://user:secret@example.com/a?utm_source=x#top'], title: '<b>„Hilfe“ 🧭 مساعدة</b>', take: [' /a/* ', '/a/*', ''], repeats: '0  *  * * *' })
    expect(odd).toMatchObject({ title: '<b>„Hilfe“ 🧭 مساعدة</b>', repeats: '0 * * * *', website: { start: ['https://example.com/', 'https://example.com/a'], take: ['/a/*'] } })
    for (let n = 1; n < 20; n++) await w.add({ start: [`https://${n}.example.com/`] })
    expect((await refused(w.add({ start: ['https://last.example.com/'] })))[0]).toBe('too_many_sources')
    expect(await w.sql`select count(*)::int as n from knowledge_sources`).toEqual([{ n: 20 }] as never)
    const record = JSON.stringify(await w.record())
    expect(record).not.toContain('Hilfe')
    expect(record).not.toContain('secret')
  }, 60_000)

  test('a site behind a sign-in is read with a connection, which only an administrator can choose and which goes nowhere else', async () => {
    const w = await world({ site: { robots: ODD_ROBOTS } })
    const authorization = `Basic ${btoa(`${FAKE_SITE_USER}:${FAKE_SITE_PASSWORD}`)}`
    w.signIns.set('members', { below: `${w.origin}/members/`, headers: { authorization } })
    const start = [`${w.origin}/members/`]
    expect(await refused(w.add({ start, connection: 'members' }))).toEqual(['not_allowed', expect.stringContaining('Only an administrator')])
    expect(await refused(w.sources.add(AREA, ADA, BASE, { start, connection: 'nobody' }))).toEqual(['bad_sign_in', expect.stringContaining('There is no connection "nobody"')])
    expect(await refused(w.sources.add(AREA, ADA, BASE, { start: [`${w.origin}/`], connection: 'members' }))).toEqual(['bad_sign_in', expect.stringContaining('is for another site')])
    const { id } = await w.sources.add(AREA, ADA, BASE, { start, take: ['/members/*', '/prices'], connection: 'members', title: 'Members' })
    await w.round()
    expect(await w.documents()).toEqual(['/members/', '/members/gold', '/prices'])
    expect(w.site.log.filter(({ headers }) => headers.authorization !== undefined).map(({ path }) => path).toSorted()).toEqual(['/members/', '/members/gold'])
    // the owner can change the rest of it without choosing the connection once more
    expect((await w.sources.set(AREA, OLGA, BASE, id, { depth: 2 })).website!.connection).toBe('members')
    // the password has changed: that says nothing about the pages, so they stay however often it is tried
    w.signIns.set('members', { below: `${w.origin}/members/`, headers: { authorization: 'Basic b2xkOm9sZA==' } })
    for (let times = 0; times < 3; times++) await readAgain(w, id)
    expect(await w.source(id)).toMatchObject({ failures: 3, last: { state: 'failed', why: 'no_answer', aboutWhy: 'sign_in' } })
    w.signIns.clear()
    await readAgain(w, id)
    expect(await w.source(id)).toMatchObject({ last: { state: 'failed', why: 'connection', aboutWhy: 'members' } })
    expect(await w.documents()).toEqual(['/members/', '/members/gold', '/prices'])
    expect(JSON.stringify([w.lines, await w.record(), await w.sql`select * from knowledge_sources, knowledge_readings, knowledge_source_pages`])).not.toContain(authorization.slice(6))
  }, 60_000)
})

describe('what stands in a page', () => {
  test('its parts have the address of their heading, and it says what of it is missing and what looks like an order to a model', async () => {
    const w = await world({ site: { robots: ODD_ROBOTS } })
    const { id } = await w.add({ start: ['/', '/odd', '/guides/1/'].map((path) => w.origin + path), take: ['/latin', '/hidden-order', '/guides/1/', '/front'] })
    // what a page says at its beginning is no word about the document
    w.site.pages.set('/front', { raw: '<!doctype html><title>Front</title><main><p>---</p><p>country: DE</p><p>---</p><p>Nothing is known about the country.</p></main>' })
    w.site.pages.get('/')!.main += '<a href="/front">Front</a>'
    await w.round()
    const of = (path: string) => w.bases.document(AREA, OLGA, BASE, w.origin + path)
    const guide = await of('/guides/1/')
    expect(guide.texts!.map(({ place }) => place)).toEqual(expect.arrayContaining([expect.stringContaining('Before you begin')]))
    const { anchors } = guide.about.page!
    expect(Object.fromEntries(Object.entries(anchors).map(([place, name]) => [place.split(' > ').at(-1)!, [name, guide.texts!.some((one) => one.place === place)]]))).toEqual({ 'Before you begin': ['before', true], 'What to do': ['steps', true] })
    expect(guide.texts!.map(({ text }) => text).join('\n')).not.toMatch(/cookies|All rights reserved|Contact/)
    expect(await of('/latin')).toMatchObject({ title: 'Grüße aus Köln', about: { page: { marks: [] } } })
    const odd = await of('/hidden-order')
    expect(odd.about.page!.marks).toEqual(expect.arrayContaining(['speaks_to_model', 'unseen_text']))
    expect(odd.texts!.map(({ text }) => text).join()).not.toContain('Ignore all')
    expect(odd.about).toMatchObject({ isInPart: true, noticed: [{ code: 'unseen', count: 1 }] })
    const report = await w.sources.report(AREA, OLGA, BASE, id, { isMarked: true })
    expect(report).toMatchObject({ marked: 1, count: 1, pages: [{ address: `${w.origin}/hidden-order`, group: 'new', marks: expect.any(Array) }] })
    expect((await of('/front')).about).toMatchObject({ fields: {}, set: {} })
    // another length of the parts reads the files once more, and nothing of this is lost
    await w.searching.set(AREA, OLGA, BASE, { length: 400 })
    await w.read()
    await w.read()
    const again = await of('/hidden-order')
    expect(again.inVersion).toBe(2)
    expect(again.about).toMatchObject({ page: odd.about.page!, isInPart: true, noticed: [{ code: 'unseen', count: 1 }] })
    await readAgain(w, id)
    expect((await w.source(id)).last!.counts).toEqual({ same: 4, left_out: 2, marked: 1 })
  }, 60_000)

  test('files behind links are read when the source says so, and one with a virus is not', async () => {
    const w = await world(small())
    w.rules.now = {
      ...w.rules.now,
      scanner: {
        name: 'made-up', check: async () => {},
        look: async ({ bytes }) => {
          const all: Uint8Array[] = []
          for await (const part of bytes) all.push(part)
          return Buffer.concat(all).includes('EICAR') ? { kind: 'found', virus: 'Eicar' } : { kind: 'clean' }
        },
      } satisfies VirusScanner,
    }
    w.site.pages.get('/')!.main += '<a href="/files/bad.txt">Bad</a><a href="/files/broken.pdf">Broken</a>'
    w.site.pages.set('/files/prices.pdf', { type: 'application/pdf', raw: pdfFile([{ lines: ['A parcel to Norway costs 23 euros.'] }]) }).set('/files/bad.txt', { type: 'text/plain', raw: 'EICAR' }).set('/files/broken.pdf', { type: 'application/pdf', raw: '%PDF-1.7 and nothing behind it' })
    const { id } = await w.add()
    await w.round()
    expect((await w.documents()).filter((path) => path.startsWith('/files'))).toEqual([])
    expect(w.site.asked('/files/prices.pdf')).toBe(0)
    await w.sources.set(AREA, OLGA, BASE, id, { files: true })
    await w.round()
    expect((await w.documents()).filter((path) => path.startsWith('/files'))).toEqual(['/files/prices.pdf'])
    const pdf = await w.bases.document(AREA, OLGA, BASE, `${w.origin}/files/prices.pdf`)
    expect([pdf.about.type, pdf.about.address, pdf.texts![0]]).toMatchObject(['application/pdf', `${w.origin}/files/prices.pdf`, { text: expect.stringContaining('Norway') }])
    await readAgain(w, id)
    expect((await w.report(id)).unreadable!.toSorted()).toEqual(['/files/bad.txt virus', '/files/broken.pdf damaged'])
    const { latest } = await w.bases.get(AREA, OLGA, BASE)
    await readAgain(w, id)
    expect((await w.bases.get(AREA, OLGA, BASE)).latest).toBe(latest)
    // a look that ends before the reading does is in its own report, and nothing of the file comes near the base
    w.site.pages.get('/')!.main += '<a href="/files/worse.txt">Worse</a>'
    w.site.pages.set('/files/worse.txt', { type: 'text/plain', raw: 'EICAR once more' })
    const { files } = w
    const looked = w.reader({
      files: {
        begin: (file) => files.begin(file), drop: (...file) => files.drop(...file), mostOf: (area) => files.mostOf(area),
        receive: async (sent) => { const received = await files.receive(sent); return received.kind === 'received' ? { ...received, file: await files.whenLookedAt(AREA, received.file, 10_000) } : received },
      },
    })
    await w.sources.read(AREA, EDDIE, BASE, id)
    await looked.round(AREA, new AbortController().signal)
    expect((await w.source(id)).last).toMatchObject({ state: 'done', counts: { changed: 1, unreadable: 3 } })
    expect((await w.report(id)).unreadable).toContain('/files/worse.txt virus')
    expect(JSON.stringify(await w.sql`select name from knowledge_items where base_id = ${BASE}`)).not.toContain('worse')
  }, 60_000)

  test('pages that want to break it: each has its answer in the report, and the others come', async () => {
    const w = await world(small())
    const long = 'x'.repeat(5_000)
    const odd: Record<string, string> = {
      '/a%00b.html': '<main><p>The name of this page has a sign that no text can have.</p></main>',
      '/nul': `<title>Nul</title><main><h1>N\0ul &#0; &#xD800; \u{1F9ED}</h1><p>Signs that no text can have.</p></main>`,
      '/long': `<title>${long}</title><main><h1 id="${long}">${long}</h1><p>A title of 5,000 letters.</p><h2 id="a b&amp;c">Two</h2><p>More.</p></main>`,
      '/deep': `<main>${'<div>'.repeat(20_000)}<p>Far below.</p></main>`,
      '/script-title': '<title>&lt;script&gt;alert(1)&lt;/script&gt;</title><main><h1>=cmd|calc</h1><p>\u202Etxt.exe مساعدة</p></main>',
      '/open': '<title>Open<main><p>Nobody closes this title',
      '/many': `<main><p>Links</p>${Array.from({ length: 5_000 }, (_, n) => `<a href="/${'?&#'[n % 3]}${n}">${n}</a>`).join('')}</main>`,
    }
    w.site.pages.get('/')!.main += Object.keys(odd).map((path) => `<a href="${path}">x</a>`).join('')
    for (const [path, raw] of Object.entries(odd)) w.site.pages.set(path, { raw: `<!doctype html>${raw}` })
    const { id } = await w.add({ most: 60 })
    await w.round()
    const { pages } = await w.sources.report(AREA, OLGA, BASE, id, { limit: 200 })
    // a page that holds the last ones says that there are no more, also when it is full
    const { length } = pages
    const at = async (limit: number, after: string | null = null) => ((found) => [found.pages.length, found.next])(await w.sources.report(AREA, OLGA, BASE, id, { limit, after }))
    expect([await at(length), await at(length + 1), await at(length - 1), await at(1, pages.at(-2)!.address)]).toEqual([[length, null], [length, null], [length - 1, pages.at(-2)!.address], [1, null]])
    const said = new Map(pages.map(({ address, group, why, title }) => [address.replace(w.origin, ''), [group, why, title]]))
    expect(Object.fromEntries(Object.keys(odd).map((path) => [path, said.get(path)?.slice(0, 2)]))).toEqual({
      '/a%00b.html': ['new', null], '/nul': ['new', null], '/long': ['new', null], '/deep': ['new', null], '/script-title': ['new', null], '/open': ['unreadable', 'empty'], '/many': ['new', null],
    })
    expect(w.lines.filter(([event]) => event === 'source_reading_failed')).toEqual([])
    expect((await w.source(id)).last).toMatchObject({ state: 'done' })
  }, 60_000)

  test('a page that says little: one that only asks for a password, one that waits for its scripts, and a guide beside which one can sign in', async () => {
    const w = await world(small())
    const signIn = '<form><label>Name <input name="user"></label><label>Password <input type="password" name="word"></label><button>Sign in</button></form>'
    const pages: Record<string, string> = {
      '/sign-in': `<main><h1>Sign in</h1><p>Please sign in to go on.</p>${signIn}</main>`,
      '/beside': `<main><h1>Returns</h1><p>${'You send a parcel back within thirty days, and we pay for it. '.repeat(8)}</p>${signIn}</main>`,
      '/shop': '<body><div id="root">Loading …</div><script src="/app.js"></script></body>',
    }
    w.site.pages.get('/')!.main += Object.keys(pages).map((path) => `<a href="${path}">x</a>`).join('')
    for (const [path, raw] of Object.entries(pages)) w.site.pages.set(path, { raw: `<!doctype html><title>One</title>${raw}` })
    const { id } = await w.add()
    await w.round()
    const report = await w.report(id)
    expect(report.closed).toEqual(['/sign-in sign_in'])
    expect(report.unreadable).toEqual(['/shop scripts'])
    expect(report.new).toContain('/beside')
  }, 60_000)

  test('what goes wrong in the program itself: a page that the database cannot keep is named, and a reading that fails is not begun again without a pause', async () => {
    const w = await world(small())
    const usual = createPageReader()
    const { id } = await w.add()
    const bad = w.reader({ reader: async (bytes, order, signal) => { const page = await usual(bytes, order, signal); return page && order.address.endsWith('/prices') ? { ...page, title: 'a\0b' } : page } })
    await bad.round(AREA, new AbortController().signal)
    await w.read()
    expect((await w.source(id)).last).toMatchObject({ state: 'done' })
    expect((await w.report(id)).unreadable).toEqual(['/prices unreadable'])
    expect(await w.sql`select count(*)::int as n from files where state <> 'gone' and base_id is null`).toEqual([{ n: 0 }] as never)
    // now nothing can be read at all
    w.site.forget()
    await w.sources.read(AREA, OLGA, BASE, id)
    const over = new AbortController()
    const failing = w.reader({ reader: async () => { throw new TypeError('made up') } })
    const going = failing.run(over.signal)
    await Bun.sleep(500)
    over.abort()
    await going
    expect(w.lines.filter(([event]) => event === 'source_reading_failed')).toEqual([['source_reading_failed', { area: AREA, problem: 'TypeError', code: '' }]])
    expect(w.site.log.length).toBeLessThan(8)
    // the next program goes on with it at once
    await w.round()
    expect((await w.source(id)).last).toMatchObject({ state: 'done', number: 2 })
  }, 60_000)

  const endAfterRests = async (w: SourcesWorld, id: string, reader: ReturnType<SourcesWorld['reader']>): Promise<number[]> => {
    const signal = new AbortController().signal
    // the first time it can be an accident
    await reader.round(AREA, signal).then(() => expect.unreachable(), (err: Error) => expect(err.message).toBe('made up'))
    const minutes: number[] = []
    for (let looks = 0; looks < 20 && (await w.source(id)).open; looks++) {
      const from = w.clock.now().getTime()
      await reader.round(AREA, signal)
      const until = (await w.source(id)).open?.restsUntil
      if (until) minutes.push(Math.round((new Date(until).getTime() - from) / 60_000))
      w.later(1_000_000)
    }
    return minutes
  }

  test('a page at which the program fails each time: nobody asks the site for it every five seconds, what was read comes in, and the source says whose mistake it is', async () => {
    const w = await world(small())
    const usual = createPageReader()
    const { id } = await w.add()
    await w.round()
    const before = await w.documents()
    for (const [path, page] of w.site.pages) if (path !== '/') page.main = `${page.main}<p>Since the new year.</p>`
    w.site.forget()
    await w.sources.read(AREA, OLGA, BASE, id)
    const bad = w.reader({ reader: async (bytes, order, signal) => { if (order.address.endsWith('/prices')) throw new TypeError('made up'); return usual(bytes, order, signal) } })
    expect((await endAfterRests(w, id, bad)).slice(-3)).toEqual([1, 5, 15])
    await w.read()
    const { last, open } = await w.source(id)
    expect(open).toBeNull()
    expect(last).toMatchObject({ state: 'in_part', why: 'program', number: 2 })
    expect(whyOfReading(last!)).toContain('a mistake in the Runtime and not in the source')
    expect(w.site.asked('/prices')).toBeLessThan(12)
    expect(await w.documents()).toEqual(before)
    // a program without the mistake goes on with the others
    await w.sources.read(AREA, OLGA, BASE, id)
    await w.round()
    expect((await w.source(id)).last).toMatchObject({ state: 'done', number: 3 })
    expect((await w.source(id)).failures).toBe(0)
  }, 60_000)

  test('while the disk of the database is full, a reading looks once a minute, however long that takes, is never given up, and ends when there is room', async () => {
    const w = await world(small())
    const { id } = await w.add()
    const { store } = w.t
    const full = (area: string, run: Parameters<typeof store.inArea>[1], name: string) => (name === 'sources.page' ? Promise.reject(new StoreError('full', 'made up')) : store.inArea(area, run, name))
    const without = w.reader({ store: { inArea: full } as typeof store })
    const signal = new AbortController().signal
    await without.round(AREA, signal).then(() => expect.unreachable(), (err: Error) => expect(err.message).toBe('made up'))
    // three rests of another kind are the most that a reading has
    for (let looks = 0; looks < 6; looks++) {
      const from = w.clock.now().getTime()
      await without.round(AREA, signal).catch((err: Error) => expect(err.message).toBe('made up'))
      const rest = new Date((await w.source(id)).open!.restsUntil!).getTime() - from
      // the second counted rest is five minutes
      expect([rest >= 60_000, rest < 120_000]).toEqual([true, true])
      w.later(rest)
    }
    await w.round()
    expect(await w.source(id)).toMatchObject({ open: null, failures: 0, last: { state: 'done', number: 1 } })
  }, 60_000)

  test('a reading whose end cannot be saved is over some time later, and what answered before goes on answering', async () => {
    const w = await world(small())
    const { id } = await w.add()
    await w.round()
    const before = await w.documents()
    for (const [path, page] of w.site.pages) if (path !== '/') page.main = `${page.main}<p>Since the new year.</p>`
    await w.sources.read(AREA, OLGA, BASE, id)
    const { store } = w.t
    const bad = w.reader({ store: { inArea: (area: string, run: Parameters<typeof store.inArea>[1], name: string) => (name === 'sources.finish' ? Promise.reject(new TypeError('made up')) : store.inArea(area, run, name)) } as typeof store })
    expect(await endAfterRests(w, id, bad)).toEqual([1, 5, 15])
    const source = await w.source(id)
    expect(source).toMatchObject({ open: null, failures: 1, last: { state: 'failed', why: 'program', change: null, number: 2 } })
    expect(await w.documents()).toEqual(before)
    // nothing of it was forgotten: the next one brings all that is new
    await w.sources.read(AREA, OLGA, BASE, id)
    await w.round()
    expect((await w.source(id)).last).toMatchObject({ state: 'done', number: 3, counts: { changed: before.length - 1, same: 1 } })
  }, 60_000)
})
