/**
 * BLD-8: the names that a branch may have. They have to go to Git and to the places that keep repositories, so whatever is allowed here is asked of Git
 * itself, once for the names that people think of and once for thousands made by chance.
 */
import { spawnSync } from 'node:child_process'
import { describe, expect, test } from 'bun:test'
import { STUDIO_BRANCH_LIMITS, STUDIO_BRANCH_NAME_PROBLEMS, StudioBranchName, studioBranchNameProblem, studioBranchesMeet, type StudioBranchNameProblem } from '../src/index.ts'

/** The names that Git itself refuses. */
function refusedByGit(names: readonly string[]): string[] {
  const script = 'while IFS= read -r name; do git check-ref-format "refs/heads/$name" || printf "%s\\n" "$name"; done'
  const { status, stdout } = spawnSync('bash', ['-c', script], { input: `${names.join('\n')}\n`, encoding: 'utf8' })
  expect(status).toBe(0)
  return stdout.split('\n').slice(0, -1)
}

const GOOD = ['main', 'next', 'fix/limits', 'größer', 'ein-Zweig_2', 'release/2.0.1', 'a', '#12', 'user+test', 'été/été', '日本語', 'v1.0', "it's", 'a@b', 'a{b}', '50%', 'x'.repeat(STUDIO_BRANCH_LIMITS.name), 'headless', 'refs-1', 'unlock', 'a.locked']
const BAD: Record<StudioBranchNameProblem, string[]> = {
  empty: [''],
  too_long: ['x'.repeat(201), 'ä'.repeat(123)],
  space: [' ', 'a b', ' a', 'a ', 'a\tb', 'a\nb', 'a\u00a0b'],
  sign: ['a~1', 'a^', 'a:b', 'a?', 'a*', 'a[b', 'a\\b', 'a@{1}', 'a\u0007', 'a\u200b', 'a\u202eb', 'a"b', 'a<b', 'a|b', 'a\ud800'],
  slash: ['/', '/a', 'a/', 'a//b'],
  dot: ['.', '..', '.a', 'a.', 'a..b', 'a/.b', 'a./b'],
  dash: ['-', '-a', '--force', 'a/-b'],
  lock: ['a.lock', 'a.lock/b', 'A.LOCK'],
  reserved: ['HEAD', 'head', '@', 'FETCH_HEAD', 'refs/heads/a', 'refs'],
  like_a_commit: ['a'.repeat(40), '0123456789abcdef'.repeat(4), 'A'.repeat(40)],
}

describe('the name of a branch', () => {
  test('names that people use are taken, by Git too', () => {
    expect(GOOD.map((name) => [name, studioBranchNameProblem(name)])).toEqual(GOOD.map((name) => [name, null]))
    expect(refusedByGit(GOOD)).toEqual([])
  })

  test('each other one says why not', () => {
    expect(Object.keys(BAD).sort()).toEqual([...STUDIO_BRANCH_NAME_PROBLEMS].sort())
    for (const [problem, names] of Object.entries(BAD)) {
      expect(names.map((name) => [name, studioBranchNameProblem(name)])).toEqual(names.map((name) => [name, problem as StudioBranchNameProblem]))
      for (const name of names) expect(StudioBranchName.safeParse(name).error?.issues.map(({ message }) => message.length > 10)).toEqual([true])
    }
  })

  test('5,000 names by chance: what is allowed here, Git takes', () => {
    const parts = ['a', 'B', 'ü', '1', '-', '.', '/', '@', '{', '}', '~', '^', ':', '?', '*', '[', ']', '\\', ' ', '.lock', 'HEAD', 'refs', '_', '#', '%', '\u007f', '\u200d', '😀', "'", '$', '!', '&', ';', '(', ')']
    const names = Array.from({ length: 5_000 }, () => Array.from({ length: 1 + Math.floor(Math.random() * 6) }, () => parts[Math.floor(Math.random() * parts.length)]!).join(''))
    const allowed = names.filter((name) => studioBranchNameProblem(name) === null)
    expect(allowed.length).toBeGreaterThan(200)
    expect(refusedByGit(allowed)).toEqual([])
  }, 60_000)

  test('is kept in one way of writing its letters', () => {
    expect(StudioBranchName.parse('gro\u0308ßer')).toBe('größer')
    expect(StudioBranchName.parse('Next')).toBe('Next')
  })

  test('two names that a host or a folder cannot keep beside each other', () => {
    for (const [a, b] of [['new', 'new'], ['new', 'NEW'], ['new', 'new/form'], ['New/Form', 'new'], ['a/b', 'a/b/c'], ['größer', 'GRÖSSER'.replace('SS', 'ß')], ['gro\u0308ßer', 'größer']] as const) {
      expect([a, b, studioBranchesMeet(a, b), studioBranchesMeet(b, a)]).toEqual([a, b, true, true])
    }
    for (const [a, b] of [['new', 'new-form'], ['new', 'newer'], ['a/b', 'a/c'], ['a/b', 'ab']] as const) expect([a, b, studioBranchesMeet(a, b), studioBranchesMeet(b, a)]).toEqual([a, b, false, false])
  })
})
