/** What the actions on pages and sites say about very large pages, a race for one address, half answers and somebody who is faster (ACT-3, #2137). */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (sign) => sign.charCodeAt(0))
const pages = (): any[] => w.state().pages
const text = (words: string): JsonObject => ({ kind: 'text', text: words })
const notesOf = (outcome: any): string => (outcome.notes ?? []).join(' ')
/** One answer comes otherwise. */
const instead = (of: RegExp, change: (body: any) => unknown, method = '') => w.onTheWay(async ([its, { pathname }], send) => {
  const answer = await send()
  return its.startsWith(method) && of.test(pathname) ? Response.json(change(await answer.json().catch(() => ({}))), { status: answer.status }) : answer
})
const asBefore = () => w.onTheWay((_, send) => send())
const make = (fields: JsonObject = {}): Promise<any> => w.out('make-page', { site, title: 'Limits', blocks: [text('One')], ...fields })
beforeEach(() => w.tell('site', { site: 'Finance', app: 'write', owners: ['mia'] }))

describe('a page', () => {
  test('takes no table without a cell and no picture that is too large', async () => {
    await w.refused('make-page', { site, title: 'X', blocks: [{ kind: 'table', columns: [], rows: [[]] }] }, /table in block 1 is empty/)
    await w.refused('make-page', { site, title: 'X', blocks: [text('x'), { kind: 'table', columns: ['a'], rows: Array.from({ length: 1_000 }, () => ['1', '2', '3', '4', '5']) }] }, /table in block 2 has more than 5,000 cells/)
    const large = new Uint8Array(4 * 1024 * 1024 + 1)
    large.set(PNG)
    await w.refused('make-page', { site, title: 'X', blocks: [{ kind: 'picture', picture: w.file('map.png', large, 'image/png'), alt: 'A map' }] }, /"map\.png" is larger than 4 MB/)
    expect(pages()).toEqual([])
  })
  test('that is very long is read in part, and says so', async () => {
    const { page } = await make({ blocks: ['a', 'b', 'c', 'd', 'e', 'f'].map((sign) => text(sign.repeat(45_000))) })
    const read = await w.done('read-page', { site, page })
    expect((read as any).output.blocks.map((one: any) => one.text[0])).toEqual(['a', 'b', 'c', 'd'])
    expect(notesOf(read)).toMatch(/Its first 4 of 6 blocks/)
  })
  test('that was too long to be kept is not put back by hand, and its versions are named', async () => {
    const { page } = await make({ blocks: Array.from({ length: 9 }, () => text('a'.repeat(45_000))) })
    const changed = await w.out('change-page', { site, page, blocks: [text('new')] })
    expect(changed.before).toEqual({ isTooLong: true })
    await w.refused('put-page-back', { site, page, before: changed.before, version: changed.version }, /too long to be kept.*versions/)
    // the title alone needs no content, so it can go back
    const named = await w.out('change-page', { site, page, title: 'Other' })
    expect(named.before).toEqual({ title: 'Limits' })
    expect((await w.out('put-page-back', { site, page, before: named.before, version: named.version })).title).toBe('Limits')
  })
  test('is made by somebody else at the same moment', async () => {
    w.onTheWay(async ([method, { pathname }], send) => {
      if (method === 'POST' && /\/pages$/.test(pathname)) await w.tell('page', { site: 'Finance', name: 'Limits.aspx', title: 'Limits', html: '<p>Faster</p>', by: 'adam' })
      return send()
    })
    expect(await w.ask('make-page', { site, title: 'Limits', blocks: [text('One')] })).toMatchObject({ message: expect.stringMatching(/Somebody has just made a page "Limits\.aspx"/) })
    expect(pages()).toHaveLength(1)
  })
  test('is made, and Graph does not say what: the next try finds it', async () => {
    instead(/\/pages$/, () => ({}), 'POST')
    const first = await w.ask('make-page', { site, title: 'Limits', blocks: [text('One')] })
    expect(first.kind).toBe('not_known')
    asBefore()
    expect((await w.out('make-page', { site, title: 'Limits', blocks: [text('One')] }, { known: first.written })).name).toBe('Limits.aspx')
    expect(pages()).toHaveLength(1)
  })
  test('without a version is not changed, and a picture needs a place', async () => {
    const { page } = await make()
    instead(/\/microsoft\.graph\.sitePage$/, ({ eTag: _, ...body }) => body)
    await w.refused('change-page', { site, page, blocks: [text('new')] }, /./, 'bad_answer')
    const picture = { kind: 'picture', picture: w.file('map.png', PNG, 'image/png'), alt: 'A map' }
    instead(/\/drive$/, () => ({}))
    await w.refused('make-page', { site, title: 'X', blocks: [picture] }, /./, 'bad_answer')
    instead(/map\.png$/, ({ webUrl: _, ...body }) => body)
    expect((await w.ask('make-page', { site, title: 'Y', blocks: [picture] })).kind).not.toBe('done')
    expect(pages()).toHaveLength(1)
  })
  test('with nothing on it takes blocks before, behind and in the place of all', async () => {
    const { page } = await w.tell('page', { site: 'Finance', name: 'Empty.aspx', title: 'Empty', html: '', by: 'mia' }).then(({ id, page: its }: any) => ({ page: its ?? id }))
    const read = async () => (await w.out('read-page', { site, page })).blocks.map((one: any) => one.text).filter((one: string) => one !== '')
    await w.out('change-page', { site, page, where: 'before', blocks: [text('Two')] })
    await w.out('change-page', { site, page, where: 'before', blocks: [text('One')] })
    await w.out('change-page', { site, page, where: 'after', blocks: [text('Three')] })
    expect(await read()).toEqual(['One', 'Two', 'Three'])
    await w.out('change-page', { site, page, where: 'in_place', blocks: [text('Only')] })
    expect(await read()).toEqual(['Only'])
    // one column takes them all, and the page gets no new section for each change
    await w.out('change-page', { site, page, where: 'after', blocks: [text('More')] })
    expect(pages()[0].layout.horizontalSections).toHaveLength(1)
    await w.refused('change-page', { site, page, where: 'after' }, /Say what to change/)
  })
  test('of a site where a person looks at each page first says so after the yes', async () => {
    const { page } = await make()
    instead(/\/pages\/[^/]+\/microsoft\.graph\.sitePage$/, (body) => ({ ...body, publishingState: { level: 'draft', versionId: '0.2' } }), 'GET')
    const outcome = await w.done('publish-page', { site, page }, { agreed: {} } as never)
    expect(notesOf(outcome)).toMatch(/has a person look at each page first/)
    expect((outcome as any).output.isPublished).toBe(false)
  })
  test('that somebody else changes between a lost answer and the next try stays as they wrote it', async () => {
    const { page } = await make()
    const lost = await w.lost('change-page', { site, page, blocks: [text('Two')] }, () => w.tell('page', { id: page, site: 'Finance', title: 'By Adam', by: 'adam' }), 'never arrives')
    expect(lost).toMatchObject({ code: 'version_changed' })
    expect(pages()[0].title).toBe('By Adam')
    const { before, version } = await w.out('change-page', { site, page, title: 'Mine' })
    expect(await w.lost('put-page-back', { site, page, before, version }, () => w.tell('page', { id: page, site: 'Finance', title: 'Adam again', by: 'adam' }), 'never arrives')).toMatchObject({ code: 'version_changed' })
    expect(pages()[0].title).toBe('Adam again')
  })
})

describe('a site', () => {
  test('is found by the longest part of the address that is one', async () => {
    const made = await w.out('make-site-below', { site, name: 'Audit' })
    for (const address of [`${made.site}/Shared Documents/2026/Loan.txt`, `${made.site}/Lists/Approvals/AllItems.aspx?x=1#y`, `${made.site}/2026/anything`]) expect((await w.out('find-libraries', { site: address })).length).toBeGreaterThan(0)
    expect((await w.ask('find-libraries', { site: 'https://fabrikam.sharepoint.com/sites/nobody/x' })).kind).toBe('refused')
    for (const address of ['', 'finance', 'ftp://fabrikam.sharepoint.com/sites/finance', 'https://']) await w.refused('find-libraries', { site: address }, /This is no address of a site/)
  })
  test('is made by somebody else at the same address after a lost answer', async () => {
    const input = { site, name: 'Audit' }
    await w.out('make-site-below', input)
    const url = `${site}/audit`
    instead(/\/_api\/web$/i, (body) => (body.Author === undefined ? body : { ...body, Author: { Id: 999 } }))
    expect(await w.ask('make-site-below', input, { known: { url } })).toMatchObject({ kind: expect.stringMatching(/not_sent|not_known|refused/), message: expect.stringMatching(/Somebody else has made a site/) })
  })
  test('needs a name, and is found by its number too', async () => {
    await w.refused('make-site-below', { site, name: '  ' }, /The site needs a name/)
    let number = ''
    w.onTheWay(async ([, { pathname }], send) => {
      const answer = await send()
      if (/\/sites\/[^/]+:\/sites\/finance$/.test(decodeURIComponent(pathname))) number = ((await answer.clone().json()) as any).id
      return answer
    })
    const libraries = await w.out('find-libraries', { site })
    asBefore()
    expect(number).toMatch(/^fabrikam\.sharepoint\.com,/)
    expect(await w.out('find-libraries', { site: number })).toEqual(libraries)
  })
  test('is made, and SharePoint does not show it: nobody says that it is there', async () => {
    let isMade = false
    w.onTheWay(async ([, { pathname }], send) => {
      if (/webinfos\/add$/i.test(pathname)) isMade = true
      return isMade && /:\/sites\/finance\/audit$/.test(decodeURIComponent(pathname)) ? Response.json({ error: { code: 'itemNotFound', message: 'Requested site could not be found' } }, { status: 404 }) : send()
    })
    expect((await w.ask('make-site-below', { site, name: 'Audit' })).kind).toBe('not_known')
  })
  test('half an answer to a search, and to what lies in a site', async () => {
    instead(/\/search\/query$/, () => ({ value: [{}] }))
    await w.refused('find-in-site', { site, words: 'loan' }, /./, 'bad_answer')
    asBefore()
    const made = await w.out('make-site-below', { site, name: 'Audit' })
    instead(/\/_api\/web\/lists$/i, () => ({}))
    expect((await w.ask('delete-site-below', { site: made.site })).kind).not.toBe('done')
    asBefore()
    expect(await w.out('list-sites-below', { site })).toHaveLength(1)
  })
})
