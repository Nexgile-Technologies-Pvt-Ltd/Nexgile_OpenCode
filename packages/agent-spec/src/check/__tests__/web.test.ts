/** The web: which sites a package names, what its reads may be for, and what a browser can do (docs/agents/web.md). */
import { describe, expect, test } from 'bun:test'
import { describeChanges } from '../../changes/index.ts'
import { readPackage } from '../../files/index.ts'
import { ConnectionSchema, isOfSites, readPart, siteProblem, sitesOfBoth, useOf, WEB_FOUND, WEB_READS } from '../../schema/index.ts'
import { swap } from '../examples/index.ts'
import { changed, codes, found, good } from './helpers.ts'

const CONNECTION = 'connections.yaml'
const BROWSER = 'ontology/reads/use-browser.yaml'
const PAGE = 'ontology/reads/read-page.yaml'
const SEARCH = 'ontology/reads/search-web.yaml'

describe('a site', () => {
  test('is the name of a host, or a star for everything below one', () => {
    for (const site of ['customs.example.com', '*.example.com', 'a.b', 'xn--mnchen-3ya.example.com', '1und1.example.com']) expect([site, siteProblem(site)]).toEqual([site, null])
  })
  test('is no address, no number of a machine, and no name that would allow everything', () => {
    expect(siteProblem('https://customs.example.com/hours')).toBe('Write only the name of the site: "customs.example.com". Every page of it belongs to it.')
    expect(siteProblem('customs.example.com/hours')).toBe('Write only the name of the site: "customs.example.com". Every page of it belongs to it.')
    for (const site of ['*', '*.', '*.*', '.', 'com', '*.com', 'localhost', 'Customs.Example.com', 'a..b', '-a.b', 'a_b.c', 'a.b:443', 'a b.c', '**.example.com', 'www.*.com', '10.0.0.1', '[::1]', '', 'müller.example.com']) {
      expect([site, siteProblem(site) !== null]).toEqual([site, true])
    }
  })
  test('a star is for what is below it, and not for the name itself or one that only ends alike', () => {
    const sites = ['*.post.example.com', 'customs.example.com']
    expect(['a.post.example.com', 'a.b.post.example.com', 'customs.example.com'].map((host) => isOfSites(host, sites))).toEqual([true, true, true])
    expect(['post.example.com', 'badpost.example.com', 'www.customs.example.com', 'customs.example.com.evil.com', 'example.com', ''].map((host) => isOfSites(host, sites))).toEqual([false, false, false, false, false, false])
  })
  test('of two lists, only what both allow is left', () => {
    expect(sitesOfBoth(['*.example.com', 'a.test'], ['shop.example.com', 'b.test'])).toEqual(['shop.example.com'])
    expect(sitesOfBoth(['shop.example.com'], ['*.example.com'])).toEqual(['shop.example.com'])
    expect(sitesOfBoth(['*.a.example.com'], ['*.example.com', '*.b.example.com'])).toEqual(['*.a.example.com'])
    expect(sitesOfBoth(['example.com'], ['*.example.com'])).toEqual([])
    expect(sitesOfBoth(['a.test'], ['a.test'])).toEqual(['a.test'])
    expect(sitesOfBoth([], ['a.test'])).toEqual([])
  })
  test('for every host, both lists together say the same as one after the other', () => {
    const lists = [['*.example.com'], ['example.com', 'a.example.com'], ['*.a.example.com', 'b.example.com'], ['a.example.com', '*.b.test'], ['x.b.test', '*.example.com']]
    const hosts = ['example.com', 'a.example.com', 'x.a.example.com', 'b.example.com', 'c.b.example.com', 'b.test', 'x.b.test', 'y.x.b.test']
    for (const one of lists) for (const other of lists) for (const host of hosts) expect([one, other, host, isOfSites(host, sitesOfBoth(one, other))]).toEqual([one, other, host, isOfSites(host, one) && isOfSites(host, other)])
  })
})

describe('the connection', () => {
  const problems = (value: object) => { const read = readPart(ConnectionSchema, value); return read.ok ? [] : read.problems.map(({ path, message }) => `${path.join('.')}: ${message}`) }
  test('names sites, or none for all of the area', () => {
    expect(problems({ kind: 'web', access: 'itself' })).toEqual([])
    expect(problems({ kind: 'web', access: 'itself', sites: ['a.test'] })).toEqual([])
    expect(problems({ kind: 'web', access: 'itself', sites: [] })).toHaveLength(1)
    expect(problems({ kind: 'web', access: 'itself', sites: ['a.test', 'a.test'] })).toHaveLength(1)
    expect(problems({ kind: 'web', access: 'itself', sites: ['https://a.test/b'] })).toEqual(['sites.0: Write only the name of the site: "a.test". Every page of it belongs to it.'])
  })
  test('no other kind names sites', () => {
    expect(problems({ kind: 'http', access: 'itself', sites: ['a.test'] })).toEqual(['sites: Only a connection of the kind "web" names sites. Take "sites" out, or write "kind: web".'])
  })
  test('has no account of a person', () => {
    expect(codes('opening-hours', swap(CONNECTION, 'access: itself', 'access: person'))).toContain('WRONG_CONNECTION connections.yaml connections.the-web.access')
  })
})

describe('a question that is answered, and a search for something else than pages', () => {
  const [QUESTION, NEWS, PICTURES] = ['ontology/reads/ask-perplexity.yaml', 'ontology/reads/search-news.yaml', 'ontology/reads/search-pictures.yaml']
  test('they explain and never decide, and their shapes are those that the kits and Studio write', () => {
    const read = readPackage(good('customs-news'))
    if (!read.ok) throw new Error('unreadable')
    const { reads } = read.package.model
    expect(Object.values(reads).map((one) => useOf(one))).toEqual(['explain', 'explain', 'explain', 'explain'])
    expect(codes('customs-news', swap(QUESTION, 'language: en }\n', 'language: en }\nuse: decide\n'))).not.toEqual([])
    expect(codes('customs-news', swap(NEWS, 'limit: 5 }\n', 'limit: 5 }\nuse: decide\n'))).toContain('DOCUMENTS_CANNOT_DECIDE ontology/reads/search-news.yaml use')
    // every field that they name is one that the connector gives
    const names = (schema: unknown): string[] => Object.keys((schema as { items: { properties: object } }).items.properties)
    for (const [id, finds] of [['search-news', 'news'], ['search-pictures', 'pictures'], ['search-videos', 'videos']] as const) expect(names(WEB_FOUND[finds])).toEqual(expect.arrayContaining(names(reads[id]!.output)))
    expect(WEB_READS.ask_web.output).toMatchObject({ properties: { answer: {}, sources: { items: { required: ['number', 'title', 'address'] } } } })
  })
  test('a question gives one answer, and no list', () => {
    expect(found('customs-news', swap(QUESTION, 'output:\n  type: object\n  properties:\n    answer: { type: string }', 'output:\n  type: array\n  items: { type: string }\n  properties:\n    answer: { type: string }'))).not.toEqual([])
  })
  test('they belong to the web, and to no search of documents', () => {
    const http = found('customs-news', swap(CONNECTION, 'press:\n    kind: web\n    sites: [customs.example.test, "*.post.example.test", post.example.test]', 'press:\n    kind: documents'))
    expect(http.filter(({ code, file }) => code === 'WRONG_CONNECTION' && file === NEWS).map(({ path }) => path.join('.')).sort()).toEqual(['call.finds', 'call.since', 'call.until'])
    expect(http.filter(({ code, file }) => code === 'WRONG_CONNECTION' && file === PICTURES).map(({ message }) => message)).toEqual(['The read "search-pictures" says "finds" to its search, and only a search of the web can hear that. The connection "press" does not lead to the web.'])
    expect(codes('customs-news', swap(CONNECTION, 'answers:\n    kind: web\n    sites: [customs.example.test, "*.post.example.test", post.example.test]', 'answers:\n    kind: http'))).toContain('WRONG_CONNECTION ontology/reads/ask-perplexity.yaml call')
  })
  test('nobody says until when without since when', () => {
    expect(codes('customs-news', swap(NEWS, 'since: "${input.since}", ', ''))).toContain('WRONG_CONNECTION ontology/reads/search-news.yaml call.until')
    expect(codes('customs-news', swap(QUESTION, 'since: "${input.since}", ', ''))).toContain('WRONG_CONNECTION ontology/reads/ask-perplexity.yaml call.until')
  })
  test('what is found and the pictures of a test stand on allowed sites, with whole addresses', () => {
    const TEST = 'tests/strike-in-hamburg.yaml'
    expect(codes('customs-news', swap(TEST, 'picture: https://customs.example.test/pictures/hamburg.jpg', 'picture: hamburg.jpg'))).not.toEqual([])
    expect(codes('customs-news', swap(TEST, 'is: news\n      title: Strike', 'is: rumour\n      title: Strike'))).not.toEqual([])
    expect(codes('customs-news', swap(TEST, 'https://customs.example.test/news/new-hall', 'https://elsewhere.example.test/news/new-hall'))).toContain(`PAGE_NOT_ALLOWED ${TEST} start.press[1].address`)
  })
})

describe('a read of the web', () => {
  test('explains, and never decides', () => {
    const read = readPackage(good('opening-hours'))
    if (!read.ok) throw new Error('unreadable')
    expect(Object.values(read.package.model.reads).map((one) => [one.id, useOf(one)])).toEqual([['read-page', 'explain'], ['search-web', 'explain'], ['use-browser', 'explain']])
    expect(codes('opening-hours', swap(SEARCH, 'limit: 5 }\n', 'limit: 5 }\nuse: decide\n'))).toContain('DOCUMENTS_CANNOT_DECIDE ontology/reads/search-web.yaml use')
    expect(found('opening-hours', swap(PAGE, 'limit: 8 }\n', 'limit: 8 }\nuse: decide\n')).map(({ message }) => message)).toEqual([expect.stringContaining('Only a read of documents ("search")')])
  })
  test('searches in the way of its provider, so the words for documents of our own are refused', () => {
    expect(codes('opening-hours', swap(SEARCH, 'limit: 5 }', 'limit: 5, by: meaning }'))).toEqual(['WRONG_CONNECTION ontology/reads/search-web.yaml call.by'])
    expect(codes('opening-hours', swap(SEARCH, 'limit: 5 }', 'limit: 5, where: [{ field: country, is: equals, value: DE }] }'))).toEqual(['WRONG_CONNECTION ontology/reads/search-web.yaml call.where'])
    expect(codes('opening-hours', swap(SEARCH, ', limit: 5 }', ' }'))).toEqual(['WRONG_CONNECTION ontology/reads/search-web.yaml call'])
  })
  test('a page and a browser belong to no other kind', () => {
    expect(codes('opening-hours', swap(CONNECTION, 'kind: web\n    sites: [customs.example.test, "*.post.example.test", post.example.test]', 'kind: http'))).toEqual([
      'WRONG_CONNECTION ontology/reads/read-page.yaml call', 'WRONG_CONNECTION ontology/reads/search-web.yaml call', 'WRONG_CONNECTION ontology/reads/use-browser.yaml call',
    ])
  })
  test('a page gives its parts, and a browser one page', () => {
    expect(found('opening-hours', swap(PAGE, 'output:\n  type: array\n  maxItems: 8\n  items:\n', 'output:\n  type: object\n  properties:\n   part:\n')).map(({ message }) => message)).toContain('A page gives a list: its parts, one after the other.')
    expect(found('opening-hours', swap(BROWSER, 'call: { browse: "${input.address}", steps: "${input.steps}" }', 'call: { page: "${input.address}", about: "${input.steps}", limit: 3 }')).map(({ message }) => message)).toContain('A page gives a list: its parts, one after the other.')
  })
  test('the steps are a list with "do", "on" and "with", and a browser does each of them', () => {
    const problem = (from: string, to: string) => found('opening-hours', swap(BROWSER, from, to)).filter(({ file }) => file === BROWSER).map(({ message }) => message)
    expect(problem('enum: [open, click, fill', 'enum: [open, press, fill')).toEqual(['The browser does the steps in "${input.steps}", and this has "press", which no browser does.'])
    expect(problem('with: { type: string, title: The text', 'text: { type: string, title: The text')).toEqual(['The browser does the steps in "${input.steps}", and this has a field "text" that no step has.'])
    expect(problem('steps: "${input.steps}"', 'steps: "${input.address}"')).toContain('The browser does the steps in "${input.address}", and this is no list.')
    expect(problem('steps: "${input.steps}"', 'steps: "open ${input.address}"')).toContain('The browser does the steps in "open ${input.address}", and this is no list of steps.')
  })
  test('what Studio and the kits write for each call passes the check', () => {
    for (const [file, name] of [[SEARCH, 'search'], [PAGE, 'page'], [BROWSER, 'browse']] as const) {
      const { input, output } = WEB_READS[name]
      const call = { search: { search: '${input.words}', limit: 5 }, page: { page: '${input.address}', about: '${input.question}', limit: 8 }, browse: { browse: '${input.address}', steps: '${input.steps}' } }[name]
      const id = file.slice('ontology/reads/'.length, -'.yaml'.length)
      const text = JSON.stringify({ id, title: name, connection: 'the-web', call, input, output, state: 'approved', source: { kind: 'person', ref: 'Mia' }, owner: 'role:logistics-lead', valid: { from: '2027-01-01', until: null } })
      expect([name, codes('opening-hours', { file, text })]).toEqual([name, []])
    }
  })
})

describe('the web of a test', () => {
  const TEST = 'tests/customs-in-hamburg.yaml'
  test('a page has its whole address', () => {
    expect(found('opening-hours', swap(TEST, 'address: https://post.example.test/branches/hamburg', 'address: /branches/hamburg')).map(({ message }) => message)).toEqual(['Write the whole address: "https://customs.example.com/hours".'])
    expect(codes('opening-hours', swap(TEST, 'title: Branches in Hamburg', 'name: Branches in Hamburg')).length).toBeGreaterThan(0)
  })
  test('one that nothing can reach is said', () => {
    expect(codes('opening-hours', swap(TEST, 'https://post.example.test/branches', 'https://evil.test/branches'))).toEqual(['PAGE_NOT_ALLOWED tests/customs-in-hamburg.yaml start.the-web[2].address'])
  })
})

test('one site more, and no list of sites at all, are said as a change that lets more through', () => {
  const before = readPackage(good('opening-hours'))
  const risks = (...changes: Parameters<typeof changed>[1][]) => {
    const after = readPackage(changed('opening-hours', ...(changes as [typeof changes[0]])))
    if (!before.ok || !after.ok) throw new Error('unreadable')
    return describeChanges(before.package, after.package).changes.map(({ risk, key }) => [risk, key])
  }
  expect(risks(swap(CONNECTION, 'sites: [customs.example.test,', 'sites: [tax.example.test, customs.example.test,'))).toEqual([['riskier', expect.stringContaining('connection.sites')]])
  expect(risks(swap(CONNECTION, 'sites: [customs.example.test, ', 'sites: ['))).toEqual([['safer', expect.stringContaining('connection.sites')]])
  expect(risks(swap(CONNECTION, '    sites: [customs.example.test, "*.post.example.test", post.example.test]\n', ''))).toEqual([['riskier', expect.stringContaining('connection.sites')]])
})
