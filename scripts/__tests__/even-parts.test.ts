/** Test files shared out over the jobs of GitHub by the time they take (scripts/ci/even-parts.ts): the server's and the browser tests. */
import { describe, expect, test } from 'bun:test'
import { LONG_FILES, secondsOf, stackFiles } from '../../apps/web/e2e/scripts/stack-part'
import { evenPart, readPart } from '../ci/even-parts'

describe('readPart', () => {
  test('a part of a whole', () => {
    expect(readPart('1/6')).toEqual({ part: 1, parts: 6 })
    expect(readPart('12/12')).toEqual({ part: 12, parts: 12 })
  })

  test('anything else is refused, so a job never runs nothing or everything by mistake', () => {
    for (const text of [undefined, '', '1', '0/6', '7/6', '6', '/6', '1/', '1/0', '-1/6', '1/6/2', '01/6', '1 / 6', '${{ matrix.part }}/6']) expect({ text, is: readPart(text) }).toEqual({ text, is: null })
  })
})

describe('evenPart', () => {
  /** `b 9` takes nine seconds. */
  const seconds = (file: string) => Number(file.split(' ')[1])
  const partsOf = (files: string[], parts: number, of: (file: string) => number) => Array.from({ length: parts }, (_, i) => evenPart(files, { part: i + 1, parts }, of))

  test('two long files are not in one part, and a part keeps the order of the files', () => {
    expect(partsOf(['a 1', 'b 9', 'c 1', 'd 8', 'e 1'], 2, seconds)).toEqual([['b 9', 'c 1'], ['a 1', 'd 8', 'e 1']])
  })

  test('the parts are the same on every machine, in whatever order it lists the files', () => {
    const files = ['a 2', 'b 2', 'c 2', 'd 2', 'e 2']
    const sorted = (parts: string[][]) => parts.map((part) => [...part].sort())
    expect(sorted(partsOf([...files].reverse(), 3, seconds))).toEqual(sorted(partsOf(files, 3, seconds)))
  })

  test('more parts than files: some are empty', () => {
    expect(partsOf(['a 1'], 3, seconds)).toEqual([['a 1'], [], []])
  })

  test.each(['chromium', 'firefox', 'webkit'] as const)('the browser tests in %s: each file is in exactly one of the 16 parts, and the parts take as long to a tenth', (engine) => {
    const files = stackFiles()
    const seconds = (file: string) => secondsOf(file, engine)
    expect(files.length).toBeGreaterThan(800)
    for (const file of ['beta.e2e.ts', 'specs/specs-every-page.e2e.ts', 'studio/laws.e2e.ts']) expect(files).toContain(file)
    const parts = partsOf(files, 16, seconds)
    expect(parts.flat().sort()).toEqual(files)
    const times = parts.map((part) => part.reduce((sum, file) => sum + seconds(file), 0))
    expect(Math.max(...times)).toBeLessThan(Math.min(...times) * 1.1)
    // The longest are named as Playwright names them, so they are found
    expect(files.filter((file) => file in LONG_FILES).length).toBeGreaterThan(Object.keys(LONG_FILES).length / 2)
  })

  test('each long browser test file has a time for each of the three browsers, and is long in one of them', () => {
    expect(Object.entries(LONG_FILES).filter(([, times]) => times.length !== 3 || times.some((time) => !(time > 0)) || Math.max(...times) < 180)).toEqual([])
    expect(secondsOf('specs/specs-every-page.e2e.ts', 'webkit')).toBeGreaterThan(secondsOf('specs/specs-every-page.e2e.ts'))
    expect(secondsOf('no-such.e2e.ts', 'webkit')).toBeGreaterThan(secondsOf('no-such.e2e.ts'))
  })

  test('of Cowork alone: what stands beside the folders, without the company map', () => {
    const files = stackFiles('cowork')
    expect(files.length).toBeGreaterThan(200)
    for (const file of ['beta.e2e.ts', 'keyboard.e2e.ts', 'tasks.e2e.ts']) expect(files).toContain(file)
    expect(files.filter((file) => file.includes('/') || file.startsWith('company-map'))).toEqual([])
    expect(() => stackFiles('nothing')).toThrow('No area "nothing"; there are: cowork')
  })
})
