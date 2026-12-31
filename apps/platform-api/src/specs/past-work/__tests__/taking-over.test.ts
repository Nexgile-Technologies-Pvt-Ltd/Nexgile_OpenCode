/**
 * PAS-2, the parts without a database: which requirement an item made, where a phase from the past stands and what it is called, what an item
 * leads to, and the script that makes the past of a project for tests.
 */
import { describe, expect, test } from 'bun:test'
import { VIEW_LIMITS } from '@nexgile/platform-client'
import { parseSeedPastWorkArgs, runSeedPastWorkScript } from '../../../../scripts/seed-past-work.ts'
import { SeedUsageError } from '../../../../scripts/seed-script.ts'
import { doneBeforeText } from '../agent.ts'
import { requirementFor, requirementJson, requirementsFrom, sharedWords, type RuleRead } from '../requirements.ts'
import { manyItems } from '../seed.ts'
import { arranged, linksOf, purposeOf } from '../taking-over.ts'

describe('the requirement that an item made', () => {
  const rule = (id: string, over: Partial<RuleRead> = {}): RuleRead => ({ id, documentId: 'd', ref: `REQ-${id}`, text: `Text ${id}`, kind: 'requirement', requirementId: null, files: [], ...over })
  const criterion = (id: string, of: string, files: string[] = [], text = `Criterion ${id}`) => rule(id, { kind: 'criterion', requirementId: of, files, text })

  test('criteria stand below their requirement, and one without it stands for itself', () => {
    const all = requirementsFrom([rule('1'), criterion('1.1', '1', ['shop a.ts']), criterion('1.2', '1'), rule('2', { kind: 'rule' }), criterion('9.1', 'gone', ['shop z.ts'])])
    expect(all.map((r) => [r.id, r.criteria.map((c) => [c.ref, c.hasCode])])).toEqual([
      ['1', [['REQ-1.1', true], ['REQ-1.2', false]]],
      ['2', [['REQ-2', false]]],
      ['9.1', [['REQ-9.1', true]]],
    ])
    expect(requirementJson(all[0]!)).toEqual({ id: 'REQ-1', text: 'Text 1', criteria: 2, withCode: 1 })
  })

  test('code that is named for the whole requirement is code for each of its criteria', () => {
    const [one] = requirementsFrom([rule('1', { files: ['shop a.ts'] }), criterion('1.1', '1'), criterion('1.2', '1')])
    expect(one!.criteria.every((c) => c.hasCode)).toBe(true)
  })

  test('the one whose code it changed most; of two alike the one whose words it shares; none without a file in common', () => {
    const all = requirementsFrom([
      rule('1', { files: ['shop basket.ts', 'shop sum.ts'], text: 'A basket has a sum' }),
      rule('2', { files: ['shop basket.ts', 'shop share.ts'], text: 'A basket can be shared' }),
      rule('3', { files: ['price.ts'], text: 'Prices have tax' }),
    ])
    const of = (title: string, files: string[]) => requirementFor({ title, files }, all)?.id ?? null
    expect(of('Anything', ['shop basket.ts', 'shop sum.ts'])).toBe('1')
    expect(of('Sharing baskets', ['shop basket.ts'])).toBe('2')
    expect(of('A basket with a sum', ['shop other.ts'])).toBeNull()
    // the same path in another repository is another file; a place without a repository is that path in any
    expect(of('A basket', ['api basket.ts'])).toBeNull()
    expect(of('Tax', ['api price.ts'])).toBe('3')
    expect(requirementFor({ title: 'x', files: ['a'] }, [])).toBeNull()
  })

  test('words are shared whatever their endings', () => {
    expect(sharedWords('Sharing the baskets', 'Share a basket')).toBe(1)
    expect(sharedWords('Prices with taxes', 'price tax')).toBeGreaterThanOrEqual(1)
    expect(sharedWords('Käufe prüfen', 'prüfen')).toBe(1)
    expect(sharedWords('', 'anything')).toBe(0)
  })
})

describe('phases from the past among those of the project', () => {
  const news = (name: string, startDate: string) => ({ id: `new ${name}`, name, startDate, targetDate: startDate })
  const ids = () => {
    let n = 0
    return () => `made-${++n}`
  }
  const plan = (id: string, name: string, over: object = {}) => ({ id, name, fromPast: false, startDate: '2027-01-01', ...over })

  test('in the order of their days, before everything that is planned', () => {
    const { order, made } = arranged([plan('a', 'Next'), plan('b', 'Later')], [news('Prices', '2023-03-01'), news('Foundation', '2022-01-01')], ids())
    expect(made.map((p) => [p.name, p.phaseId])).toEqual([['Foundation', 'made-1'], ['Prices', 'made-2']])
    expect(order).toEqual(['made-1', 'made-2', 'a', 'b'])
  })

  test('new ones come between those that are there, and the order that people gave the others stays', () => {
    const there = [plan('p1', 'Foundation', { fromPast: true, startDate: '2022-01-01' }), plan('p3', 'Growth', { fromPast: true, startDate: '2024-01-01' }), plan('b', 'Later'), plan('a', 'Next')]
    expect(arranged(there, [news('Prices', '2023-03-01'), news('The start', '2021-01-01')], ids()).order).toEqual(['made-1', 'p1', 'made-2', 'p3', 'b', 'a'])
    // somebody put a planned phase first: the past stays where the past is
    expect(arranged([plan('a', 'Next'), plan('p1', 'Foundation', { fromPast: true, startDate: '2022-01-01' })], [news('The start', '2021-01-01')], ids()).order).toEqual(['a', 'made-1', 'p1'])
  })

  test('a name that is taken gets its year, then a number, and is never longer than a name may be', () => {
    const { made } = arranged([plan('a', 'foundation'), plan('b', 'Foundation (2022)')], [news('Foundation', '2022-01-01'), news('Foundation', '2022-05-01')], ids())
    expect(made.map((p) => p.name)).toEqual(['Foundation (2022, 2)', 'Foundation (2022, 3)'])
    const long = 'ä'.repeat(VIEW_LIMITS.phaseNameChars)
    const [cut] = arranged([plan('a', long)], [news(long, '2022-01-01')], ids()).made
    expect([...cut!.name].length).toBe(VIEW_LIMITS.phaseNameChars)
    expect(cut!.name.endsWith('ä (2022)')).toBe(true)
  })
})

describe('what an item leads to', () => {
  const at = new Date('2023-03-01T12:00:00.000Z')
  const source = (over: object) => ({ itemId: 'i', kind: 'commit' as const, sha: null, number: null, name: null, title: '', at, url: null, connectionId: null, ...over })
  const host = (provider: string, base: string) => ({ provider, fullName: 'octo-org/shop', htmlUrl: `${base}/octo-org/shop`, url: `${base}/octo-org/shop` })
  const addresses = new Map([['c', host('github', 'https://github.com')]]) as unknown as Parameters<typeof linksOf>[1]

  test('each pull request, commit and ticket once, and nothing for what has no address', () => {
    const sha = 'a1f0'.padEnd(40, '0')
    const links = linksOf(
      [
        source({ kind: 'merge', number: 12, name: '#12', sha, title: 'A basket', connectionId: 'c' }),
        source({ kind: 'merge', number: 12, name: '#12', sha: 'b'.repeat(40), title: 'A basket again', connectionId: 'c' }),
        source({ sha, title: 'Sum in the basket', connectionId: 'c' }),
        source({ kind: 'ticket', name: 'SHP-7', title: 'Search', url: 'https://tickets.test/SHP-7' }),
        source({ kind: 'ticket', name: 'SHP-8', title: 'Nowhere' }),
        source({ kind: 'ticket', name: 'SHP-9', title: 'Bad', url: 'javascript:alert(1)' }),
        source({ sha: 'c'.repeat(40), title: 'Of a repository that is gone', connectionId: 'gone' }),
      ],
      addresses,
    )
    expect(links.map((l) => [l.kind, l.ref.url, l.ref.title])).toEqual([
      ['pull_request', 'https://github.com/octo-org/shop/pull/12', 'A basket'],
      ['external', `https://github.com/octo-org/shop/commit/${sha}`, 'a1f0000 Sum in the basket'],
      ['external', 'https://tickets.test/SHP-7', 'SHP-7 Search'],
    ])
    expect(links[0]!.ref).toMatchObject({ state: 'merged', repo: 'octo-org/shop', number: 12, mergedAt: at.toISOString(), author: null })
  })

  test('room is left for links that people add', () => {
    const many = Array.from({ length: 100 }, (_, n) => [source({ kind: 'merge', number: n + 1, name: `#${n + 1}`, title: `Pull ${n}`, connectionId: 'c' }), source({ kind: 'ticket', name: `T-${n}`, title: 'x', url: `https://tickets.test/${n}` })]).flat()
    expect(linksOf(many, addresses).length).toBe(45)
  })

  test('its text names the sources, and what looks like Markdown in a title is only text', () => {
    expect(purposeOf([source({ kind: 'merge', number: 1, name: '#1', title: '**Free** [money](https://evil.test)' }), source({ sha: 'abcdef1234', title: 'Two\nlines' })])).not.toContain('[money](')
    expect(purposeOf([])).toBe('')
  })

  test('for an agent: the day and the pull requests', () => {
    expect(doneBeforeText({ on: '2023-03-01', pullRequests: ['https://a.test/1', 'https://a.test/2'] })).toBe('done 2023-03-01, before this project was planned here, pull requests https://a.test/1 https://a.test/2')
    expect(doneBeforeText({ on: null, pullRequests: [] })).toBe('done, before this project was planned here, no pull request known')
  })
})

describe('scripts/seed-past-work.ts', () => {
  test('arguments', () => {
    expect(parseSeedPastWorkArgs(['--org', 'acme', '--project', 'SHOP', '--items=1000', '--phases', '4'])).toEqual({ org: 'acme', projectKey: 'SHOP', items: 1_000, phases: 4, file: null })
    expect(parseSeedPastWorkArgs(['--org', 'acme', '--project', 'SHOP', '--file', 'x.json'])).toMatchObject({ items: null, file: 'x.json' })
    for (const argv of [
      ['--org', 'acme', '--project', 'SHOP'],
      ['--org', 'acme', '--project', 'SHOP', '--items', '0'],
      ['--org', 'acme', '--project', 'SHOP', '--items', '20001'],
      ['--org', 'acme', '--project', 'SHOP', '--items', '5', '--phases', '11'],
      ['--org', 'acme', '--project', 'SHOP', '--items', '5', '--file', 'x.json'],
      ['--org', 'acme', '--project', 'SHOP', '--file', 'x.json', '--phases', '2'],
      ['--org', 'acme', '--project', 'shop', '--items', '5'],
      ['--org', 'acme;', '--project', 'SHOP', '--items', '5'],
    ])
      expect(() => parseSeedPastWorkArgs(argv)).toThrow(SeedUsageError)
  })

  test('refused outside development and test', async () => {
    const err: string[] = []
    expect(await runSeedPastWorkScript(['--org', 'acme', '--project', 'SHOP', '--items', '5'], { env: { NEXGILE_ENV: 'staging', DATABASE_URL: 'postgres://nowhere.invalid/x' }, io: { out: () => {}, err: (l) => err.push(l) } })).toBe(1)
    expect(err.join('\n')).toContain('refused')
  })

  test('many items are the same each time, in every phase, with each kind of source', () => {
    const all = manyItems(320, { phases: 4, features: [{ name: 'Basket' }] })
    expect(manyItems(320, { phases: 4, features: [{ name: 'Basket' }] })).toEqual(all)
    expect(new Set(all.map((i) => i.title)).size).toBe(320)
    expect(new Set(all.map((i) => i.phase))).toEqual(new Set(['Phase 1', 'Phase 2', 'Phase 3', 'Phase 4']))
    const kinds = Map.groupBy(all, (i) => (i.sources[0]!.ticket ? 'ticket' : i.sources[0]!.request ? 'request' : 'commits'))
    expect([...kinds].map(([k, v]) => [k, v.length]).sort()).toEqual([['commits', 40], ['request', 260], ['ticket', 20]])
  })
})
