/** The sites of the made-up SharePoint and what is in them (ACT-3, #2137): found, searched, and a site below another one made and deleted. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld, MIA } from './microsoft-world.ts'

const w = microsoftWorld()
const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
const names = (all: any[]): string[] => all.map(({ name }) => name)
const lies = async (path: string, more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'Finance', path, text: 'Some words', by: 'adam', ...more })).id

describe('sites', () => {
  test('are found by words in their names, and only those that the account may open', async () => {
    expect(await w.out('find-sites', { words: 'fin' })).toEqual([{ site: FINANCE, name: 'Finance', about: null, link: FINANCE, madeAt: '2026-01-01T00:00:00Z', changedAt: '2026-01-01T00:00:00Z' }])
    expect(await w.out('find-sites', { words: 'HR' })).toEqual([])
    await w.signIn('nora')
    expect(names(await w.out('find-sites', { words: 'HR' }))).toEqual(['HR'])
    await w.signIn('mia', [], 'Sites.Selected')
    expect(await w.ask('find-sites', { words: 'fin' })).toMatchObject({ code: 'right_missing' })
  })
  test('one by its address, also by that of a page in it', async () => {
    for (const site of [FINANCE, `${FINANCE}/SitePages/Home.aspx`, `${FINANCE}/`]) expect(await w.out('read-site', { site })).toMatchObject({ site: FINANCE, name: 'Finance' })
    expect((await w.ask('read-site', { site: 'https://fabrikam.sharepoint.com/sites/hr' })).kind).toBe('refused')
    expect(await w.ask('read-site', { site: 'https://fabrikam.sharepoint.com/sites/nothing' })).toMatchObject({ code: 'not_found' })
    for (const site of ['Finance', '', 'https://example.test/sites/finance']) await w.refused('read-site', { site }, /./)
  })
})

describe('a site below', () => {
  beforeEach(() => w.tell('site', { site: 'Finance', owners: ['mia'] }))
  test('is made with the rights of the one above, and deleted after somebody has seen what is in it', async () => {
    const made = await w.out('make-site-below', { site: FINANCE, name: 'Prüfung & Audit 2027', about: 'For the auditors' })
    expect(made).toMatchObject({ site: `${FINANCE}/prufung-audit-2027`, name: 'Prüfung & Audit 2027', about: 'For the auditors' })
    expect(names(await w.out('list-sites-below', { site: FINANCE }))).toEqual(['Prüfung & Audit 2027'])
    expect(await w.out('read-who-may-open', { site: made.site })).toMatchObject({ isInherited: true })
    await w.refused('make-site-below', { site: FINANCE, name: 'Prüfung & Audit 2027' }, /already/)
    // one below that one, and then the upper one stays until it is gone
    const deeper = await w.out('make-site-below', { site: made.site, name: 'Evidence' })
    expect(deeper.site).toBe(`${made.site}/evidence`)
    await w.refused('delete-site-below', { site: made.site }, /Delete those first/)
    expect(await w.agreed('delete-site-below', { site: deeper.site })).toEqual({ name: 'Evidence' })
    const { library } = (await w.out('find-libraries', { site: made.site }))[0]
    await w.out('put-file', { library, content: w.file('Plan.txt', 'x', 'text/plain') })
    expect(await w.shown('delete-site-below', { site: made.site })).toMatchObject({ parts: [{ title: 'Prüfung & Audit 2027', text: expect.stringContaining('Documents') }], records: 1, facts: [{ kind: 'stands_in', value: made.site }] })
    await w.agreed('delete-site-below', { site: made.site })
    expect(await w.out('list-sites-below', { site: FINANCE })).toEqual([])
    // it lies in the bin of the site above it
    const [gone] = await w.out('list-thrown-away', { site: FINANCE })
    expect(gone).toMatchObject({ kind: 'site', thrownBy: MIA })
    await w.out('bring-back-file', { site: FINANCE, thrown: gone.thrown })
    expect(names(await w.out('list-sites-below', { site: FINANCE }))).toEqual(['Prüfung & Audit 2027'])
  })
  test('with an address that somebody says, and without one that cannot be', async () => {
    expect(await w.out('make-site-below', { site: FINANCE, name: '監査', address: 'audit_1' })).toMatchObject({ site: `${FINANCE}/audit_1`, name: '監査' })
    await w.refused('make-site-below', { site: FINANCE, name: '監査' }, /"address"/)
    for (const address of ['a/b', '../x', 'a?b', "a'b", '-', 'x'.repeat(70)]) expect((await w.ask('make-site-below', { site: FINANCE, name: 'X', address })).kind).not.toBe('done')
    await w.refused('make-site-below', { site: FINANCE, name: '  ' }, /name/)
  })
  test('a first site is never deleted, and nobody but an owner makes one', async () => {
    await w.refused('delete-site-below', { site: FINANCE }, /below no other one/)
    await w.tell('site', { site: 'Finance', owners: ['olivia'], members: ['mia'] })
    expect(await w.ask('make-site-below', { site: FINANCE, name: 'Mine' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
})

describe('looking in a site', () => {
  test('finds pages, files, lists and entries, each with its link, and nothing of another site', async () => {
    const file = await lies('Travel limits.docx', { text: 'The limits for hotels' })
    await lies('Travel limits 2.docx', { in: 'Everybody', text: 'limits' })
    await w.tell('page', { site: 'Finance', name: 'Limits.aspx', title: 'Travel limits 2027', html: '<p>Hotels up to 120 EUR</p>', published: true })
    await w.tell('list_item', { list: 'Approvals', fields: { Title: 'Travel limits' } })
    const found = await w.out('find-in-site', { site: FINANCE, words: 'limits' })
    expect(found.every(({ link }: any) => link.startsWith(FINANCE))).toBe(true)
    expect(found.map(({ kind }: any) => kind).sort()).toEqual(expect.arrayContaining(['entry', 'file', 'page']))
    expect(found.find(({ kind }: any) => kind === 'file')).toMatchObject({ name: 'Travel limits.docx', file, library: expect.any(String), link: expect.stringContaining(`${FINANCE}/`) })
    for (const kind of ['page', 'file', 'entry']) expect((await w.out('find-in-site', { site: FINANCE, words: 'limits', kind })).map((one: any) => one.kind)).toEqual([kind])
    expect(names(await w.out('find-in-site', { site: FINANCE, words: 'approvals', kind: 'list' }))).toEqual(['Approvals'])
  })
  test('words lead nowhere else, and have to be there', async () => {
    await lies('Secret.docx', { in: 'Everybody', text: 'payroll' })
    for (const words of ['payroll" OR path:"https://fabrikam.sharepoint.com/sites/everybody', 'payroll OR payroll', '“payroll” NOT']) expect(await w.out('find-in-site', { site: FINANCE, words })).toEqual([])
    await w.refused('find-in-site', { site: FINANCE, words: ' " " ' }, /"words"/)
  })
  test('words are whole, and with a star only their beginning counts', async () => {
    await lies('Contract.txt', { text: 'with a partner' })
    await lies('Contracts 2027.txt', { text: 'with many partners' })
    const found = async (words: string) => names(await w.out('find-in-site', { site: FINANCE, words, kind: 'file' })).sort()
    expect(await found('contract')).toEqual(['Contract.txt'])
    expect(await found('contr')).toEqual([])
    expect(await found('contr*')).toEqual(['Contract.txt', 'Contracts 2027.txt'])
    expect(await found('contr* partners')).toEqual(['Contracts 2027.txt'])
    expect(await found('*ontract* & partner')).toEqual([])
    await w.refused('find-in-site', { site: FINANCE, words: '* - *' }, /"words"/)
  })
  test('the kinds of content that the company has made', async () => {
    await w.tell('content_kind', { site: 'Finance', name: 'Contract', about: 'With a partner' })
    const own = await w.out('list-content-kinds', { site: FINANCE })
    expect(own).toMatchObject([{ name: 'Contract', about: 'With a partner', isBuiltIn: false }])
    expect((await w.out('list-content-kinds', { site: FINANCE, alsoBuiltIn: true })).length).toBeGreaterThan(own.length)
  })
})
