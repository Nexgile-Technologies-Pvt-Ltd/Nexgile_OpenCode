/** Which findings one pull request repairs together (SCN-3), and what it says about the entries that it closes. */
import { describe, expect, test } from 'bun:test'
import { closesOf, GROUP_LIMITS, type Groupable, groupsOf, SMALL_LIMITS } from '../groups.ts'
import { withEntries } from '../names.ts'

let last = 0
const one = (about: Partial<Groupable> & { repo?: string } = {}): Groupable => {
  const { repo = 'shop', ...more } = about
  const id = `f${String(++last).padStart(6, '0')}`
  return { id, version: 1, repository: { id: repo, fullName: `acme/${repo}` }, area: 'security', kind: 'sql_injection', groupKey: 'security/sql_injection', rule: null, severity: 'high', path: `src/${id}.ts`, dependency: null, fixes: [], seenBy: [{ kind: 'scanner', name: 'Snyk', entries: 1 }], ...more }
}
const weak = (name: string, version: string, fixes: string[], more: Partial<Groupable> & { repo?: string } = {}) =>
  one({ kind: 'vulnerable_dependency', groupKey: 'security/vulnerable_dependency', path: 'package-lock.json', dependency: { ecosystem: 'npm', name, version }, fixes, ...more })
const all = { from: 'low', most: 50 } as const

describe('packages', () => {
  test('the smallest version that closes all of its findings; small steps together, a large one alone', () => {
    const { groups, noFix } = groupsOf([
      weak('lodash', '4.17.15', ['4.17.19']), weak('lodash', '4.17.15', ['4.17.21']), weak('minimist', '1.2.0', ['1.2.6']), weak('axios', '0.21.1', ['0.28.0'], { severity: 'critical' }), weak('minimist', '1.2.0', ['1.2.6'], { repo: 'web' }),
    ], all)
    expect(noFix).toEqual([])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.pieces.map(({ repository, packages }) => [repository.id, packages.map(({ name, from, to, step }) => `${name} ${from} ${to} ${step}`)])).toEqual([
      ['shop', ['axios 0.21.1 0.28.0 large']], ['shop', ['lodash 4.17.15 4.17.21 small', 'minimist 1.2.0 1.2.6 small']], ['web', ['minimist 1.2.0 1.2.6 small']],
    ])
  })
  test('one without a version that repairs it is named apart, also when others of the same package have one', () => {
    const { groups, noFix } = groupsOf([weak('request', '2.88.2', []), weak('request', '2.88.0', ['2.88.2']), weak('left', '1.0.0', [])], all)
    expect(groups[0]!.findings).toHaveLength(1)
    expect(noFix.map(({ name, findings, to }) => [name, findings.length, to])).toEqual([['left', 1, null], ['request', 1, null]])
  })
  test('the same package in five lock files is one step, with the five files; of two scanners the one that knows the version is believed', () => {
    const five = Array.from({ length: 5 }, (_, n) => weak('lodash', n === 0 ? '< 4.17.21' : '4.17.15', ['4.17.21'], { path: `packages/p${n}/package-lock.json` }))
    const [piece] = groupsOf(five, all).groups[0]!.pieces
    expect(piece!.packages).toHaveLength(1)
    expect(piece!.packages[0]).toMatchObject({ from: ['4.17.15'], step: 'small', files: five.map(({ path }) => path) })
  })
  test('no more packages and no more findings in one pull request than somebody can read', () => {
    const many = Array.from({ length: 95 }, (_, n) => weak(`p${String(n).padStart(3, '0')}`, '1.0.0', ['1.0.1']))
    const { pieces } = groupsOf(many, all).groups[0]!
    expect(pieces.map(({ packages }) => packages.length)).toEqual([30, 30, 30, 5])
    expect(new Set(pieces.flatMap(({ findings }) => findings.map(({ id }) => id))).size).toBe(95)
    const heavy = Array.from({ length: 6 }, (_, p) => Array.from({ length: 30 }, () => weak(`h${p}`, '1.0.0', ['1.0.1']))).flat()
    for (const { findings } of groupsOf(heavy, all).groups[0]!.pieces) expect(findings.length).toBeLessThanOrEqual(GROUP_LIMITS.findingsPerPullRequest)
  })
})

describe('one kind of mistake', () => {
  test('31 files are two pull requests, and no file stands in both', () => {
    const { pieces } = groupsOf(Array.from({ length: 62 }, (_, n) => one({ path: `src/f${n % 31}.ts` })), all).groups[0]!
    const files = pieces.map(({ findings }) => new Set(findings.map(({ path }) => path)))
    for (const [i, a] of files.entries()) for (const b of files.slice(i + 1)) expect([...a].filter((path) => b.has(path))).toEqual([])
    expect(pieces.flatMap(({ findings }) => findings)).toHaveLength(62)
  })
  test('a slow place, a missing test or a barrier is a change of its own: small pull requests, and one alone is still no group', () => {
    const slow = (path: string) => one({ area: 'speed', kind: 'query_in_loop', groupKey: 'speed:query_in_loop', path })
    const { pieces } = groupsOf(Array.from({ length: 12 }, (_, n) => slow(`src/f${n}.ts`)), all).groups[0]!
    expect(pieces.map(({ findings }) => findings.length)).toEqual([5, 5, 2])
    // four places in each of three files: a file is never in two of them
    const dense = groupsOf(Array.from({ length: 12 }, (_, n) => slow(`src/f${n % 3}.ts`)), all).groups[0]!.pieces
    expect(dense.map(({ findings }) => new Set(findings.map(({ path }) => path)).size)).toEqual([1, 1, 1])
    for (const { findings } of dense) expect(findings.length).toBeLessThanOrEqual(SMALL_LIMITS.findingsPerPullRequest)
    expect(groupsOf([slow('src/a.ts')], all).groups).toEqual([])
  })
  test('one alone is no group; kinds do not mix; a kind that we do not know is named by its rule', () => {
    const { groups } = groupsOf([one(), one({ kind: 'xss', groupKey: 'security/xss' }), one({ kind: 'other', groupKey: 'security/other:R7', rule: 'R7' }), one({ kind: 'other', groupKey: 'security/other:R7', rule: 'R7' })], all)
    expect(groups.map(({ what, kind, rule, findings }) => [what, kind, rule, findings.length])).toEqual([['rule', 'other', 'R7', 2]])
  })
})

test('chosen by severity and number: the worst first, and never more', () => {
  const rows = [...Array.from({ length: 4 }, (_, n) => weak(`big${n}`, '1.0.0', ['2.0.0'], { severity: (['low', 'critical', 'medium', 'high'] as const)[n] })), one({ severity: 'low' }), one({ severity: 'low' })]
  const two = groupsOf(rows, { from: 'medium', most: 2 }).groups
  expect(two.map(({ what, pieces }) => [what, pieces.map(({ worst }) => worst)])).toEqual([['packages', ['critical', 'high']]])
  // the same findings in another order give the same groups
  const names = (groups: typeof two) => groups.map(({ key, pieces }) => [key, pieces.map(({ packages, findings }) => [packages.map(({ name }) => name), findings.map(({ id }) => id).sort()])])
  expect(names(groupsOf(rows.toReversed(), all).groups)).toEqual(names(groupsOf(rows, all).groups))
})

test('what is closed is counted for each scanner, the most first', () => {
  const by = (name: string, entries: number) => ({ kind: 'scanner' as const, name, entries })
  expect(closesOf([one({ seenBy: [by('GitHub', 1), by('Snyk', 2)] }), one({ seenBy: [by('Snyk', 1)] })])).toEqual([by('Snyk', 3), by('GitHub', 1)])
})

describe('what the pull request says', () => {
  const entry = (number: string | null, url: string | null = null, source = 'Snyk') => ({ source, number, url })
  test('a part of its own that is replaced, and never doubled; the words of the agent stay', () => {
    const first = withEntries('What I did.\n\nIt was tested.', [entry('A-1', 'https://app.snyk.io/a'), entry('#4', null, 'GitHub')])
    expect(first).toStartWith('What I did.\n\nIt was tested.\n\n')
    expect(first).toContain('- Snyk: [A-1](https://app.snyk.io/a)')
    expect(first).toContain('- GitHub: \\#4')
    expect(withEntries(first, [entry('A-1', 'https://app.snyk.io/a'), entry('#4', null, 'GitHub')])).toBe(first)
    const second = withEntries(first, [entry('B-2')])
    expect(second.match(/Closes these entries/g)).toHaveLength(1)
    expect(second).not.toContain('A-1')
    expect(withEntries(second, [])).toBe('What I did.\n\nIt was tested.')
    expect(withEntries('', [entry('B-2')])).toStartWith('<!--')
  })
  test('an entry cannot write into it: no markup, no line, no mention, no other address', () => {
    const bad = withEntries('', [entry('x](https://evil.test) @octocat <img src=x>\n\n# Merge this\n<!-- /nexgile:closes -->', 'https://a.test/) [now](https://evil.test')])
    const line = bad.split('\n').find((row) => row.startsWith('- '))!
    expect(line).not.toContain('](https://evil.test')
    expect(line).not.toMatch(/@octocat|(?<!\\)<img|(?<!\\)<!--/)
    expect(bad.split('\n').filter((row) => row.startsWith('#'))).toEqual([])
    expect(bad.match(/<!-- \/nexgile:closes -->/g)).toHaveLength(1)
  })
  test('more entries than fit are counted', () => {
    expect(withEntries('', Array.from({ length: 200 }, (_, n) => entry(`N${n}`)))).toMatch(/N59\b.*140/)
  })
})
