/** What the settings of a repository say about a pull request and its files, and what its limits leave (PRQ-2). */
import { describe, expect, test } from 'bun:test'
import { linesGone } from '../answers.ts'
import { isAccountOf, isBranchOf, matcherOf } from '../patterns.ts'
import { leftOut } from '../pull-request-job.ts'
import { lastAnswerUsd, LEAST_ROOM_USD, mayCost, roomIn, utcMonth } from '../room.ts'

describe('names with stars', () => {
  test('files and folders', () => {
    const fits: Array<[string, string[], string[]]> = [
      ['docs/', ['docs/a.md', 'docs/x/b.md', 'src/docs/c.md'], ['docs', 'docs2/a.md', 'mydocs/a.md']],
      ['docs/**', ['docs/a.md', 'docs/x/b.md'], ['src/docs/c.md']],
      ['*.snap', ['a.snap', 'x/y/b.snap'], ['a.snap.ts']],
      ['CHANGELOG.md', ['CHANGELOG.md', 'packages/a/CHANGELOG.md'], ['CHANGELOG.mdx', 'changelog.md']],
      ['/README.md', ['README.md'], ['docs/README.md']],
      ['src/generated/*.ts', ['src/generated/a.ts'], ['src/generated/x/a.ts', 'lib/src/generated/a.ts']],
      ['src/**/gen', ['src/gen/a.ts', 'src/a/b/gen/c.ts'], ['src/a/gene/c.ts']],
      ['./dist', ['dist/a.js'], ['distance.ts']],
      ['a?c', ['abc', 'x/abc'], ['ac', 'abbc']],
      ['[a].(b)+$', ['[a].(b)+$'], ['a.b']],
    ]
    for (const [pattern, yes, no] of fits) {
      const isIt = matcherOf([pattern])
      expect([pattern, yes.filter((p) => !isIt(p)), no.filter(isIt)]).toEqual([pattern, [], []])
    }
    for (const nothing of [[], [''], ['  '], ['/']]) expect(matcherOf(nothing)('a.ts')).toBe(false)
  })

  test('a pattern that would send an expression back and forth is answered at once', () => {
    const at = performance.now()
    expect(matcherOf([`${'*a'.repeat(100)}b`])('a'.repeat(1_000))).toBe(false)
    expect(matcherOf([`${Array.from({ length: 60 }, () => '**/a').join('/')}/c`])('a/'.repeat(500) + 'b')).toBe(false)
    expect(performance.now() - at).toBeLessThan(500)
  })

  test('branches: none named are all, and the case counts', () => {
    const fits: Array<[string[], string, boolean]> = [
      [[], 'x', true], [['', ' '], 'x', true], [['main'], 'main', true], [['main'], 'Main', false], [['main'], 'main2', false], [['release/*'], 'release/1', true], [['release/*'], 'release/1/fix', false], [['release/**'], 'release/1/fix', true], [['release/*'], 'release', false],
      [['dev', 'v*'], 'v2.0', true], [['*'], 'main', true], [['*'], 'a/b', false],
    ]
    for (const [patterns, branch, wanted] of fits) expect([patterns, branch, isBranchOf(patterns, branch)]).toEqual([patterns, branch, wanted])
  })

  test('accounts: with and without @, in whatever letters', () => {
    expect(isAccountOf(['@Olivia'], 'olivia')).toBe(true)
    expect(isAccountOf(['*[bot]'], 'updates[bot]')).toBe(true)
    expect(isAccountOf(['*[bot]'], 'robot')).toBe(false)
    expect(isAccountOf(['olivia'], null)).toBe(false)
    expect(isAccountOf(['@', ''], 'olivia')).toBe(false)
  })
})

describe('what is left out', () => {
  const s = { forks: false, branches: ['main'], authors: [] as string[], authorsNot: ['*[bot]'] }
  const pr = { fork: false, baseRef: 'main', author: 'olivia' }
  test('by branch, fork and account; who asks gets the first and the last all the same, and never a fork that nobody allowed', () => {
    expect(leftOut(s, pr, 'host')).toBeNull()
    expect(leftOut(s, { ...pr, baseRef: 'try' }, 'host')).toBe('branch')
    expect(leftOut(s, { ...pr, author: 'x[bot]' }, 'host')).toBe('author')
    expect(leftOut(s, { ...pr, fork: true }, 'host')).toBe('fork')
    expect(leftOut({ ...s, authors: ['adam'] }, pr, 'host')).toBe('author')
    expect(leftOut({ ...s, authors: ['adam'], authorsNot: ['adam'] }, { ...pr, author: 'adam' }, 'host')).toBe('author')
    // a host that does not name the author: one that asks for certain ones does not get everybody
    expect(leftOut({ ...s, authors: ['adam'] }, { ...pr, author: undefined }, 'host')).toBe('author')
    expect(leftOut(s, { ...pr, author: undefined }, 'host')).toBeNull()
    for (const asks of ['person', 'again'] as const) {
      expect(leftOut(s, { ...pr, baseRef: 'try', author: 'x[bot]' }, asks)).toBeNull()
      expect(leftOut(s, { ...pr, fork: true }, asks)).toBe('fork')
      expect(leftOut({ ...s, forks: true }, { ...pr, fork: true }, asks)).toBeNull()
    }
  })
})

describe('what the limits leave', () => {
  const none = { limitPrUsd: null, limitDayUsd: null, limitMonthUsd: null }
  const spent = { dayUsd: 0, monthUsd: 0, prUsd: 0, heldUsd: 0 }
  test('the smallest of the three, counted in hundredths of a cent; of two that are the same the longer one is named', () => {
    expect(roomIn(none, 2, spent)).toEqual({ usd: 2, by: 'pull_request' })
    expect(roomIn({ ...none, limitPrUsd: 0.3 }, 2, { ...spent, prUsd: 0.1 })).toEqual({ usd: 0.2, by: 'pull_request' })
    expect(roomIn({ ...none, limitDayUsd: 1 }, 2, { ...spent, dayUsd: 0.7, heldUsd: 0.1 })).toEqual({ usd: 0.2, by: 'day' })
    expect(roomIn({ ...none, limitDayUsd: 1, limitMonthUsd: 1 }, 2, spent)).toEqual({ usd: 1, by: 'month' })
    // what others hold does not take from the pull request's own
    expect(roomIn({ ...none, limitPrUsd: 1 }, 2, { ...spent, heldUsd: 5 })).toEqual({ usd: 1, by: 'pull_request' })
    expect(roomIn({ ...none, limitMonthUsd: 1 }, 2, { ...spent, monthUsd: 1.5 }).usd).toBe(-0.5)
  })
  test('full, room, or wait for the others that hold it', () => {
    const month = { ...none, limitMonthUsd: 1 }
    expect(mayCost(month, 2, { ...spent, monthUsd: 0.97 })).toEqual({ room: { usd: 0.03, by: 'month' }, isFull: true })
    expect(mayCost(month, 2, { ...spent, monthUsd: 0.5, heldUsd: 0.48 })).toBeNull()
    expect(mayCost(month, 2, { ...spent, monthUsd: 0.5, heldUsd: 0.4 })).toEqual({ room: { usd: 0.1, by: 'month' }, isFull: false })
    expect(mayCost(month, 2, { ...spent, monthUsd: 1 - LEAST_ROOM_USD })?.isFull).toBe(false)
  })
  test('a part is kept back for the answer that an agent writes when it is stopped', () => expect([lastAnswerUsd(1), lastAnswerUsd(20), lastAnswerUsd(0)]).toEqual([0.15, 0.2, 0]))
  test('a month of UTC, also in a leap year and at the end of a year', () => {
    const of = (at: string) => Object.values(utcMonth(Date.parse(at))).map((d) => d.toISOString().slice(0, 16))
    expect(of('2028-02-29T23:59:59Z')).toEqual(['2028-02-01T00:00', '2028-03-01T00:00'])
    expect(of('2026-12-31T23:59:59Z')).toEqual(['2026-12-01T00:00', '2027-01-01T00:00'])
  })
})

describe('whether the lines of a finding are gone', () => {
  const changed = (path: string, patch: string | null, more: Record<string, unknown> = {}) => ({ path, previousPath: null, status: 'modified', additions: 1, deletions: 1, patch, ...more }) as never
  const patch = '@@ -1,2 +1,2 @@\n-export const old = 1\n+export const total = 2\n export const same = 3'
  const f = (code: string, side: 'new' | 'old' | null = 'new', path = 'a.ts') => ({ path, side, code })
  test('changed, taken away, or a file that is out of the change; else, and when nobody can tell, not', () => {
    const gone = linesGone([changed('a.ts', patch), changed('big.ts', null), changed('new.ts', patch, { previousPath: 'was.ts' })], true)
    expect([gone(f('export const total = 2')), gone(f('  export const total = 2 ')), gone(f('export const same = 3'))]).toEqual([false, false, false])
    expect([gone(f('export const total = 1')), gone(f('export const total = 2\nreturn total')), gone(f('export const old = 1', 'old')), gone(f('export const older = 1', 'old'))]).toEqual([true, true, false, true])
    expect([gone(f('x = 1', 'new', 'none.ts')), gone(f('export const total = 2', 'new', 'was.ts')), gone(f('x = 1', 'new', 'big.ts')), gone(f('x = 1', null)), gone(f('}')), gone(f(''))]).toEqual([true, false, false, false, false, false])
    // the host listed only the first files
    expect(linesGone([], false)(f('x = 1'))).toBe(false)
    expect(linesGone([], true)(f('x = 1'))).toBe(true)
  })
  test('a line with a hidden secret, and the cut end of a long text, say nothing', () => {
    const gone = linesGone([changed('a.ts', patch)], true)
    expect(gone(f('key = "[REDACTED]"'))).toBe(false)
    expect(gone(f(`${'export const total = 2\n'.repeat(90)}exp`.slice(0, 2_000)))).toBe(false)
  })
})
