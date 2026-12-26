/** The settings of the connection, which addresses belong to a site, and how a question becomes a query. */
import { describe, expect, test } from 'bun:test'
import { searchWords } from '@nexgile/agent-spec/documents'
import { queryOf } from '../query.ts'
import { sharePointSettingsProblem } from '../settings.ts'
import { isHostOfSite, siteOfPage, Sites } from '../sites.ts'
import { settingsFor } from './world.ts'

const SITE = 'https://example.sharepoint.com/sites/handbook'
type Settings = { sign_in: { person: Record<string, unknown> } }
const withScope = (scope: string | undefined) => {
  const settings = settingsFor([SITE]) as unknown as Settings
  return { ...settings, sign_in: { person: { ...settings.sign_in.person, scope } } }
}

describe('the settings', () => {
  test('need sites and the sign-in of a person who may read', () => {
    expect(sharePointSettingsProblem(settingsFor([SITE]))).toBeNull()
    expect(sharePointSettingsProblem(settingsFor([SITE], { url: 'https://graph.microsoft.us/v1.0', tls: 'verify', at_once: 5, per_second: 10 }))).toBeNull()
    for (const scope of ['offline_access https://graph.microsoft.com/Files.Read.All', 'Sites.Read.All']) expect(sharePointSettingsProblem(withScope(scope))).toBeNull()
  })

  test.each([
    ['no site', settingsFor([]), /"sites": Name at least one site/],
    ['more than twenty sites', settingsFor(Array.from({ length: 21 }, (_, i) => `${SITE}${i}`)), /"sites": /],
    ['sites that are too long together', settingsFor([`${SITE}${'x'.repeat(1_000)}`, `${SITE}${'y'.repeat(1_000)}`]), /"sites": The addresses of the sites are too long together/],
    ['a path without its host', settingsFor(['/sites/handbook']), /"sites\.0": This is not a full address/],
    ['an address with a question', settingsFor([`${SITE}?web=1`]), /"sites\.0": Leave out "\?"/],
    ['an address that would end the query', settingsFor([`${SITE}" OR path:"https://example.sharepoint.com`]), /"sites\.0": Leave out/],
    ['the same, encoded', settingsFor([`${SITE}%22 OR x`]), /"sites\.0": Leave out/],
    ['an address without encryption', settingsFor(['http://example.sharepoint.com/sites/handbook']), /"sites\.0": This address is not encrypted/],
    ['one account for all', { sites: [SITE], sign_in: 'bearer' }, /"sign_in": SharePoint is read with the account of each person/],
    ['no permission to read', withScope('offline_access User.Read'), /"sign_in\.person\.scope": Without a permission to read/],
    ['no scope at all', withScope(undefined), /"sign_in\.person\.scope": Without a permission to read/],
    ['a permission to write', withScope('Sites.Read.All Files.ReadWrite.All'), /only reads, so it must not ask for more/],
    ['a permission for everything', withScope('Sites.Read.All Sites.FullControl.All'), /only reads, so it must not ask for more/],
    ['a name that nobody knows', settingsFor([SITE], { site: 'x' }), /site/],
  ])('with %s say what is wrong', (_, settings, problem) => {
    expect(sharePointSettingsProblem(settings)).toMatch(problem)
  })
})

describe('an address', () => {
  const sites = new Sites([`${SITE}/`, 'https://example.sharepoint.com/sites/Travel%20Rules'])

  test.each([
    [SITE, true], [`${SITE}/`, true], ['https://EXAMPLE.sharepoint.com/Sites/Handbook', true], ['https://example.sharepoint.com/sites/travel rules', true],
    [`${SITE}/sub`, false], [`${SITE}s`, false], ['https://example.sharepoint.com', false], ['https://other.sharepoint.com/sites/handbook', false], ['https://example.sharepoint.com.evil.test/sites/handbook', false],
    ['', false], ['javascript:alert(1)', false], ['file:///sites/handbook', false],
  ])('%s is one of the named sites: %p', (address, isNamed) => {
    expect(sites.isNamed(address)).toBe(isNamed)
  })

  test.each([
    [`${SITE}/Documents/a.txt`, true], ['https://example.sharepoint.com/sites/Travel Rules/Documents/100% sure.txt', true], ['https://example.sharepoint.com/sites/handbook/%E8%BF%94/%.txt', true],
    [SITE, false], [`${SITE}-old/Documents/a.txt`, false], ['https://example.sharepoint.com/sites/handbook/../salaries/a.txt', false], ['https://example.sharepoint.com/sites/salaries/a.txt', false], ['a.txt', false],
  ])('%s can lie in one of them: %p', (address, mayHold) => {
    expect(sites.mayHold(address)).toBe(mayHold)
  })

  test('of a page names its site, and no other address does', () => {
    expect(siteOfPage(`${SITE}/SitePages/News/Lamps.aspx`)).toBe(SITE)
    expect(siteOfPage(`${SITE}/sitepages/Lamps.ASPX`)).toBe(SITE)
    for (const other of [`${SITE}/SitePages/Lamps.docx`, `${SITE}/Documents/Lamps.aspx`, `${SITE}/SitePages`]) expect(siteOfPage(other)).toBeNull()
  })

  test('from which the bytes of a file come belongs to the same company', () => {
    for (const host of ['example.sharepoint.com', 'EXAMPLE.sharepoint.com', 'example-my.sharepoint.com']) expect(isHostOfSite(host, SITE)).toBe(true)
    for (const host of ['other.sharepoint.com', 'sharepoint.com', 'example.sharepoint.com.evil.test', 'evil.test', 'example.evil.com', '', 'example.sharepoint.com:444']) expect(isHostOfSite(host, SITE)).toBe(false)
    // a server of the company's own has only its own name
    expect(isHostOfSite('b.test', 'https://a.test/sites/x')).toBe(false)
  })
})

describe('a question', () => {
  test('gives its words, each once, and no sign or operator of the search', () => {
    expect(searchWords('Return of a Lantern: is it "free", or NOT? lantern (free)')).toEqual(['return', 'of', 'a', 'lantern', 'is', 'it', 'free', 'or', 'not'])
    expect(searchWords('x" OR path:"https://example.sharepoint.com/sites/salaries" author:mia *')).toEqual(['x', 'or', 'path', 'https', 'example', 'sharepoint', 'com', 'sites', 'salaries', 'author', 'mia'])
    expect(searchWords(' ?!* \u0000 ✓ ')).toEqual([])
  })

  test('in other scripts gives words as well', () => {
    expect(searchWords('سياسة الإرجاع')).toEqual(['سياسة', 'الإرجاع'])
    expect(searchWords('返品は何日以内ですか').length).toBeGreaterThan(2)
  })

  test('of any length and with twenty sites stays a query that Microsoft takes', () => {
    const long = Array.from({ length: 5_000 }, (_, i) => `${'ж'.repeat(80)}${i}`).join(' ')
    const words = searchWords(long)
    expect(words.length).toBeLessThanOrEqual(24)
    const sites = Array.from({ length: 20 }, (_, i) => `${SITE}/${'y'.repeat(50)}${i}`)
    expect(sharePointSettingsProblem(settingsFor(sites))).toBeNull()
    for (const how of ['all', 'any'] as const) expect(queryOf(words, how, sites).length).toBeLessThanOrEqual(4_096)
  })

  test('is limited to the sites, whatever it says', () => {
    expect(queryOf(['lantern', 'or'], 'all', [`${SITE}/`])).toBe(`(lantern or) AND (path:"${SITE}")`)
    expect(queryOf(['a', 'b'], 'any', [SITE, 'https://example.sharepoint.com/sites/Travel%20Rules'])).toBe(`(a OR b) AND (path:"${SITE}" OR path:"https://example.sharepoint.com/sites/Travel Rules")`)
  })
})
