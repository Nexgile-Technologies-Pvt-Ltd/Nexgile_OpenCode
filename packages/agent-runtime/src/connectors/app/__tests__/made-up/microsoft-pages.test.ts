/** Pages of the made-up SharePoint (ACT-3, #2137): written in blocks from what a case knows, changed at one place, shown to people, and taken back. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, MIA, microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (sign) => sign.charCodeAt(0))
const pages = (): any[] => w.state().pages
const written = (fields: JsonObject = {}): Promise<any> => w.tell('page', { site: 'Finance', name: 'Limits.aspx', title: 'Travel limits', html: '<p>Hotels up to 100 EUR</p>', by: 'adam', published: true, ...fields })
const kinds = ({ blocks }: any): string[] => blocks.map(({ kind }: any) => kind)
const texts = ({ blocks }: any): string[] => blocks.map(({ text }: any) => text)
// what an agent writes needs the yes of the site
beforeEach(() => w.tell('site', { site: 'Finance', app: 'write' }))
const notesOf = (outcome: any): string => (outcome.notes ?? []).join(' ')

describe('a new page', () => {
  test('from every kind of block, and it reads as it was written', async () => {
    const blocks: JsonObject[] = [
      { kind: 'heading', text: 'Travel limits 2027' }, { kind: 'text', text: 'New from <January> & later.\nAsk "Finance".' }, { kind: 'list', items: ['Hotel', 'Train <b>'] },
      { kind: 'table', columns: ['Country', 'Hotel'], rows: [['Germany', '120 EUR'], ['France', '150 EUR & more']] }, { kind: 'picture', picture: w.file('map.png', PNG, 'image/png'), alt: 'Where the limits hold' }, { kind: 'link', text: 'The form', address: 'https://forms.fabrikam.test/travel?a=1&b=2' },
    ]
    const made = await w.out('make-page', { site, title: 'Travel limits 2027', about: 'What a night may cost', blocks })
    expect(made).toMatchObject({ name: 'Travel-limits-2027.aspx', title: 'Travel limits 2027', about: 'What a night may cost', isPublished: false, isNews: false, language: null, changedBy: MIA, link: `${site}/SitePages/Travel-limits-2027.aspx` })
    const read = await w.out('read-page', { site, page: made.page })
    expect(kinds(read)).toEqual(['heading', 'text', 'list', 'table', 'picture', 'link'])
    expect(read.blocks[1].text).toBe('New from <January> & later.\nAsk "Finance".')
    expect(read.blocks[2].text).toContain('Train <b>')
    expect(read.blocks[3].rows).toEqual([['Country', 'Hotel'], ['Germany', '120 EUR'], ['France', '150 EUR & more']])
    expect(read.blocks[4]).toMatchObject({ text: 'Where the limits hold', address: expect.stringMatching(/^\/sites\/finance\/Shared Documents\/SitePages\/Travel-limits-2027\/5-[\da-f]{8}-map\.png$/) })
    expect(read.blocks[5]).toMatchObject({ text: 'The form', address: 'https://forms.fabrikam.test/travel?a=1&b=2' })
    // nobody sees a draft who only reads
    expect(pages()[0]).toMatchObject({ everybody_sees: null, version: '0.1' })
    // by its address too
    expect((await w.out('read-page', { site, page: made.link })).page).toBe(made.page)
  })
  test('no text gets a script or a hidden part into it', async () => {
    const evil = '<script>alert(1)</script><img src=x onerror=alert(1)>"\'><a href="javascript:x">'
    await w.out('make-page', { site, title: evil, blocks: [{ kind: 'text', text: evil }, { kind: 'heading', text: evil }, { kind: 'list', items: [evil] }, { kind: 'table', columns: [evil], rows: [[evil]] }, { kind: 'link', text: evil, address: 'https://a.test/"><script>' }] })
    const html = JSON.stringify(pages()[0].layout)
    expect(html).not.toMatch(/<script|<img|onerror=alert\(1\)>[^&]*<a|href=\\"javascript/i)
    for (const address of ['javascript:alert(1)', 'http://a.test', 'data:text/html,x', '//a.test', 'file:///etc']) await w.refused('make-page', { site, title: 'X', blocks: [{ kind: 'link', text: 'x', address }] }, /"https:\/\/" or "mailto:"/)
  })
  test('what a block needs is named, and nothing is made', async () => {
    for (const [block, words] of [
      [{ kind: 'text' }, /Block 1 is a text and has no "text"/], [{ kind: 'table', rows: [] }, /empty|rows/], [{ kind: 'picture', picture: w.file('a.png', PNG, 'image/png') }, /"alt"/],
      [{ kind: 'picture', picture: w.file('a.svg', '<svg/>', 'image/svg+xml'), alt: 'x' }, /SVG/], [{ kind: 'picture', picture: w.file('a.pdf', 'x'), alt: 'x' }, /no picture/],
      [{ kind: 'table', rows: Array.from({ length: 1_001 }, () => ['a', 'b', 'c', 'd', 'e']) }, /5,000 cells|rows/],
    ] as Array<[JsonObject, RegExp]>) await w.refused('make-page', { site, title: 'X', blocks: [block] }, words)
    await w.refused('make-page', { site, title: ' ', blocks: [{ kind: 'text', text: 'x' }] }, /title/)
    expect(pages()).toEqual([])
  })
  test('a name is there once', async () => {
    await written()
    await w.refused('make-page', { site, title: 'Limits', blocks: [{ kind: 'text', text: 'x' }] }, /"Limits\.aspx" already/)
    expect((await w.out('make-page', { site, title: '???', blocks: [{ kind: 'text', text: 'x' }], isNews: true }))).toMatchObject({ name: 'Page.aspx', isNews: true })
  })
})

describe('changing', () => {
  test('one block, words behind it, the title, and everything back as it was', async () => {
    const { id: page } = await written({ html: '<h2>Limits</h2>', parts: [{ '@odata.type': '#microsoft.graph.textWebPart', innerHtml: '<p>Hotel 100</p>' }] })
    const before = await w.out('read-page', { site, page })
    const [, hotel] = before.blocks
    const changed = await w.done('change-page', { site, page, title: 'Limits 2027', block: hotel.block, where: 'in_place', blocks: [{ kind: 'text', text: 'Hotel 120' }] }) as any
    expect(texts(await w.out('read-page', { site, page }))).toEqual(['Limits', 'Hotel 120'])
    expect(notesOf(changed)).toMatch(/still see the page as it was/)
    expect(changed.output).toMatchObject({ title: 'Limits 2027', isPublished: false })
    expect(pages()[0]).toMatchObject({ everybody_sees: 'Travel limits' })
    const at = (await w.out('read-page', { site, page })).blocks[0].block
    await w.out('change-page', { site, page, block: at, where: 'before', blocks: [{ kind: 'text', text: 'First' }] })
    await w.out('change-page', { site, page, blocks: [{ kind: 'text', text: 'Last' }] })
    expect(texts(await w.out('read-page', { site, page }))).toEqual(['First', 'Limits', 'Hotel 120', 'Last'])
    // somebody has changed it since, so the first change does not go back by itself
    await w.refused('put-page-back', { site, page, before: changed.output.before, version: changed.output.version }, /Somebody has changed the page since/)
    const whole = await w.out('change-page', { site, page, where: 'in_place', blocks: [{ kind: 'text', text: 'Only this' }] })
    expect(texts(await w.out('read-page', { site, page }))).toEqual(['Only this'])
    await w.out('put-page-back', { site, page, before: whole.before, version: whole.version })
    expect(texts(await w.out('read-page', { site, page }))).toEqual(['First', 'Limits', 'Hotel 120', 'Last'])
  })
  test('a part that no block can say stays as it was, and one that Graph does not take is named', async () => {
    const part = (id: string) => ({ '@odata.type': '#microsoft.graph.standardWebPart', webPartType: id, data: { dataVersion: '1.0', title: 'Handbook', properties: { layoutId: 'Grid', file: 'https://a.test' }, serverProcessedContent: { searchablePlainTexts: [{ key: 'title', value: 'Payroll' }] } } })
    const embed = 'b7dd04e1-19ce-4b24-9132-b60a1c2b910d'
    const { id: page } = await written({ parts: [part(embed)] })
    const read = await w.out('read-page', { site, page })
    expect(read.blocks.at(-1)).toMatchObject({ kind: 'other', text: 'Handbook\nPayroll' })
    await w.out('change-page', { site, page, blocks: [{ kind: 'text', text: 'New' }] })
    expect(kinds(await w.out('read-page', { site, page }))).toEqual(['text', 'other', 'text'])
    const parts = pages()[0].layout.horizontalSections[0].columns[0].webparts
    expect(parts.find((one: any) => one.webPartType)).toMatchObject({ webPartType: embed, data: { title: 'Handbook', properties: { layoutId: 'Grid', file: 'https://a.test' } } })

    const { id: other } = await written({ name: 'Other.aspx', parts: [part('00000000-1111-4222-8333-444444444444')] })
    expect(await w.ask('change-page', { site, page: other, blocks: [{ kind: 'text', text: 'New' }] })).toMatchObject({ code: 'server_refused', message: expect.stringContaining('not supported') })
    // its title and description do not touch the content
    expect(await w.out('change-page', { site, page: other, title: 'Another title' })).toMatchObject({ title: 'Another title' })
  })
  test('what is no change, a block that is gone, and an old version', async () => {
    const { id: page } = await written()
    await w.refused('change-page', { site, page }, /what to change/)
    await w.refused('change-page', { site, page, block: '00000000-0000-4000-8000-000000000000', blocks: [{ kind: 'text', text: 'x' }] }, /no such block/)
    const { version } = await w.done('read-page', { site, page })
    await written({ id: page, title: 'Adam was here' })
    expect(await w.ask('change-page', { site, page, title: 'Mine' }, { expectVersion: version } as never)).toMatchObject({ code: 'version_changed' })
    await w.refused('read-page', { site, page: 'Nothing.aspx' }, /no page "Nothing\.aspx"/)
    await w.refused('read-page', { site, page: 'limits' }, /neither the address/)
  })
  test('a page that somebody works on says who that is', async () => {
    const { id: page } = await written()
    await written({ id: page, title: 'Being written', out: true, published: false })
    for (const [action, more] of [['change-page', { title: 'x' }], ['publish-page', {}], ['delete-page', {}]] as const) {
      const outcome = await w.ask(action, { site, page, ...more })
      expect({ action, ...outcome }).toMatchObject({ action, code: 'bad_input', message: expect.stringContaining(`worked on by ${ADAM}`) })
    }
  })
  test('in two languages, only one of them is changed, and that is said', async () => {
    const { id: page } = await written()
    const { address: german } = await written({ language: 'de', title: 'Reisegrenzen' })
    const all = await w.out('list-pages', { site })
    expect(all.map(({ title, language }: any) => [title, language]).sort()).toEqual([['Reisegrenzen', 'de'], ['Travel limits', null]])
    expect(notesOf(await w.done('change-page', { site, page, title: 'Limits' }))).toMatch(/also there in German/)
    expect(notesOf(await w.done('change-page', { site, page: german, title: 'Grenzen' }))).toMatch(/also there in the first language/)
    expect((await w.out('read-page', { site, page: 'Limits.aspx' })).language).toBeNull()
    expect((await w.out('read-page', { site, page: 'SitePages/de/Limits.aspx' })).title).toBe('Grenzen')
  })
})

describe('shown to people', () => {
  test('after somebody has read it, hidden again, and deleted into the bin', async () => {
    const made = await w.out('make-page', { site, title: 'Limits', blocks: [{ kind: 'text', text: 'Hotel 120' }, { kind: 'link', text: 'Form', address: 'https://a.test/' }] })
    const at = { site, page: made.page }
    expect(await w.shown('publish-page', at)).toEqual({ parts: [{ title: 'Limits', text: 'Hotel 120\n\nForm: https://a.test/' }], facts: [{ kind: 'stands_in', value: made.link }] })
    expect(await w.agreed('publish-page', at)).toMatchObject({ isPublished: true })
    expect(pages()[0]).toMatchObject({ everybody_sees: 'Limits', version: '1.0' })
    expect(notesOf(await w.done('publish-page', at))).toMatch(/already/)
    expect((await w.out('list-pages', { site, isPublished: true })).length).toBe(1)
    expect(await w.out('unpublish-page', at)).toMatchObject({ isPublished: false })
    expect(pages()[0]).toMatchObject({ everybody_sees: null })
    await w.refused('unpublish-page', at, /not published/)
    const gone = await w.agreed('delete-page', at)
    expect(gone).toEqual({ title: 'Limits', name: 'Limits.aspx', thrown: 'Limits.aspx' })
    expect(pages()).toEqual([])
    await w.out('bring-back-file', { site, thrown: gone.thrown })
    expect(pages()).toMatchObject([{ title: 'Limits' }])
  })
  test('found by words in the title, and only of a site that may be opened', async () => {
    await written()
    await written({ name: 'Parking.aspx', title: 'Parking', published: false })
    expect((await w.out('list-pages', { site, words: 'LIMITS travel' })).map(({ title }: any) => title)).toEqual(['Travel limits'])
    expect((await w.out('list-pages', { site, isPublished: false })).map(({ title }: any) => title)).toEqual(['Parking'])
    await w.signInForSites('mia')
    expect((await w.out('list-pages', { site })).length).toBe(2)
    await w.tell('site', { site: 'Finance', app: 'read' })
    expect(await w.ask('make-page', { site, title: 'X', blocks: [{ kind: 'text', text: 'x' }] })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await w.tell('site', { site: 'Finance', app: null })
    expect(await w.ask('list-pages', { site })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
})
