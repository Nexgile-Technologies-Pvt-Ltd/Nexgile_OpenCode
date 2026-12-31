/** Versions of the ecosystems (SCN-3): their order, the smallest one that repairs, and how large the step to it is. */
import { describe, expect, test } from 'bun:test'
import { compareVersions, highest, isRange, smallestFix, stepOf } from '../versions.ts'

describe('order', () => {
  // each list from the oldest to the newest, as the documents of the ecosystem order it
  const lists: Record<string, string[]> = {
    'semver.org, 11': ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '2.0.0', '2.1.0', '2.1.1', '2.1.10'],
    'PEP 440': ['1.0a1', '1.0b2', '1.0rc1', '1.0', '1.0.post1', '1.1', '1!0.1'],
    Maven: ['2.17.0-alpha1', '2.17.0-beta', '2.17.0-rc1', '2.17.0', '2.17.1', '2.18'],
    'go.dev/ref/mod': ['v0.0.0-20200622213623-75b288015ac9', 'v0.0.0-20211215153901-e495a2d5b3d3', 'v0.17.0', 'v0.17.1-0.20231208183426-59e1219f5d8e', 'v0.17.1', 'v0.18.0', 'v1.0.0'],
    Debian: ['1.1.1n-0+deb11u3', '1.1.1w-0', '1:1.0'],
  }
  for (const [name, list] of Object.entries(lists)) {
    test(name, () => {
      for (let i = 0; i < list.length; i++) for (let j = 0; j < list.length; j++) expect([list[i], list[j], Math.sign(compareVersions(list[i]!, list[j]!)!)]).toEqual([list[i], list[j], Math.sign(i - j)])
    })
  }
  test('one of the day comes before the version', () => expect([compareVersions('1.0.dev4', '1.0'), compareVersions('4.0.0-SNAPSHOT', '4.0.0')]).toEqual([-1, -1]))
  test('the same version, written in another way', () => {
    for (const [a, b] of [['1.0', '1.0.0'], ['v1.2.3', '1.2.3'], ['=1.2.3', '1.2.3'], ['1.2.3+build.5', '1.2.3'], ['5.3.0.RELEASE', '5.3.0'], ['5.6.15.Final', '5.6.15'], ['32.0.0-jre', '32.0.0']] as const) expect([a, b, compareVersions(a, b)]).toEqual([a, b, 0])
  })
  test('what is no version is compared with nothing', () => {
    for (const no of ['', 'latest', 'unknown', '*', '   ', 'x'.repeat(5_000)]) expect([no.slice(0, 9), compareVersions(no, '1.0.0'), compareVersions('1.0.0', no)]).toEqual([no.slice(0, 9), null, null])
  })
})

describe('the smallest version that repairs', () => {
  const cases: Array<[string | null, string[], string | null]> = [
    ['4.17.15', ['5.0.0', '4.17.21', '3.10.2'], '4.17.21'],
    ['3.10.0', ['5.0.0', '4.17.21', '3.10.2'], '3.10.2'],
    ['4.17.21', ['4.17.21', '4.17.20'], null],
    ['5.1.0', ['4.17.21'], null],
    [null, ['5.0.0', '4.17.21'], '4.17.21'],
    ['>= 4.0.0, < 4.17.21', ['4.17.21'], '4.17.21'],
    ['1.0.0', [], null],
    ['1.0.0', ['see the notes'], 'see the notes'],
    ['2.0.0-rc.1', ['2.0.0'], '2.0.0'],
  ]
  for (const [now, fixes, wanted] of cases) test(`${now} with ${fixes.join(', ') || 'nothing'}`, () => expect(smallestFix(now, fixes)).toBe(wanted))
  test('one version for all of its findings', () => {
    expect(highest(['4.17.19', '4.17.21', '4.17.9'])).toBe('4.17.21')
    expect(highest([])).toBeNull()
  })
})

describe('how large the step is', () => {
  const cases: Array<[string | null, string, ReturnType<typeof stepOf>]> = [
    ['4.17.15', '4.17.21', 'small'], ['4.16.0', '4.17.21', 'medium'], ['4.17.15', '5.0.0', 'large'], ['0.21.1', '0.21.2', 'small'], ['0.21.1', '0.28.0', 'large'],
    ['1:2.0', '2:2.0', 'large'], [null, '1.0.0', 'unknown'], ['< 4.17.21', '4.17.21', 'unknown'], ['latest', '1.0.0', 'unknown'], ['1.0.0', 'see the notes', 'unknown'],
  ]
  for (const [from, to, wanted] of cases) test(`${from} to ${to}`, () => expect(stepOf(from, to)).toBe(wanted))
  test('a range is no version', () => expect(['>=1', '^1.2.0', '~1.2', '1.2.0 || 2.0.0', '1.x, 2.x', '1.2.3', ' 1.2.3 '].map(isRange)).toEqual([true, true, true, true, true, false, false]))
})
