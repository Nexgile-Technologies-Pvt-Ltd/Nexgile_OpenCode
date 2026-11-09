import { describe, expect, it } from 'bun:test'
import { comparePathMatches, fuzzyMatch, fuzzyMatchPath, highlightRuns, type PathMatch } from '../fuzzy-match'

function rank(query: string, paths: string[]): string[] {
  return paths
    .map(path => ({ path, match: fuzzyMatchPath(query, path) }))
    .filter((r): r is { path: string; match: PathMatch } => r.match !== null)
    .sort(comparePathMatches)
    .map(r => r.path)
}

describe('fuzzyMatch', () => {
  it('matches characters in order, ignoring case and spaces', () => {
    expect(fuzzyMatch('tgth', 'Toggle Theme')).not.toBeNull()
    expect(fuzzyMatch('toggle theme', 'Toggle Theme')).not.toBeNull()
    expect(fuzzyMatch('TOGGLE', 'Toggle Theme')).not.toBeNull()
    expect(fuzzyMatch('htt', 'Toggle Theme')).toBeNull()
    expect(fuzzyMatch('themes', 'Toggle Theme')).toBeNull()
  })

  it('matches everything with an empty query', () => {
    expect(fuzzyMatch('', 'anything')).toEqual({ score: 0, positions: [] })
    expect(fuzzyMatch('   ', 'anything')).toEqual({ score: 0, positions: [] })
  })

  it('returns the positions of the best alignment', () => {
    // Word starts win over the first occurrence of each letter
    expect(fuzzyMatch('tt', 'Toggle Theme')!.positions).toEqual([0, 7])
    expect(fuzzyMatch('ab', 'xaxb_ab')!.positions).toEqual([5, 6])
    expect(fuzzyMatch('abc', 'abc')!.positions).toEqual([0, 1, 2])
  })

  it('scores consecutive and word-start matches above scattered ones', () => {
    const consecutive = fuzzyMatch('side', 'Toggle Sidebar')!.score
    const scattered = fuzzyMatch('side', 'Show Inline Diff Editor')!.score
    expect(consecutive).toBeGreaterThan(scattered)
    expect(fuzzyMatch('fb', 'fooBar')!.score).toBeGreaterThan(fuzzyMatch('fb', 'foobar')!.score)
    expect(fuzzyMatch('abc', 'abc')!.score).toBeGreaterThan(fuzzyMatch('abc', 'abcd')!.score)
  })
})

describe('fuzzyMatchPath', () => {
  it('prefers matches in the file name and gives positions in the whole path', () => {
    const match = fuzzyMatchPath('util', 'src/deep/util.ts')!
    expect(match.inName).toBe(true)
    expect(match.positions).toEqual([9, 10, 11, 12])
    expect(highlightRuns('src/deep/util.ts', match.positions)).toEqual([
      { text: 'src/deep/', match: false },
      { text: 'util', match: true },
      { text: '.ts', match: false },
    ])
  })

  it('falls back to the whole path, and uses it when the query has a slash', () => {
    const across = fuzzyMatchPath('srcidx', 'src/index.ts')!
    expect(across.inName).toBe(false)
    expect(across.positions).toEqual([0, 1, 2, 4, 6, 8])
    expect(fuzzyMatchPath('src/in', 'src/index.ts')!.inName).toBe(false)
    expect(fuzzyMatchPath('zzz', 'src/index.ts')).toBeNull()
  })

  it('ranks file-name matches, then score, then shorter paths', () => {
    const paths = [
      'docs/button-guide.md',
      'src/components/ui/button.tsx',
      'src/b/u/t/t/o/n.ts',
      'button.tsx',
      'test/components/button.test.tsx',
    ]
    expect(rank('button', paths)).toEqual([
      'button.tsx',
      'src/components/ui/button.tsx',
      // Same score (a prefix of the name): the shorter path first
      'docs/button-guide.md',
      'test/components/button.test.tsx',
      'src/b/u/t/t/o/n.ts',
    ])
    // Across folders: word starts after a slash count
    expect(rank('uibtn', paths)).toEqual(['src/components/ui/button.tsx'])
  })

  it('is fast enough for Quick Open on a large repository', () => {
    const paths = Array.from({ length: 20_000 }, (_, i) => `packages/pkg-${i % 50}/src/components/feature-${i}/SomeComponentName${i}.tsx`)
    const start = performance.now()
    const found = rank('scn123', paths)
    const elapsed = performance.now() - start
    expect(found.length).toBeGreaterThan(0)
    expect(elapsed).toBeLessThan(1500)
  })
})
