import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { closePackageReading } from '../../reading/index.ts'
import type { Point } from '../history.ts'
import { Past, type PastFiles } from '../past.ts'
import { differencesOf, saidIn } from '../said.ts'

// the reader of the packages starts a program of its own, which takes a while on a busy machine
setDefaultTimeout(60_000)
afterAll(closePackageReading)

const RULE = (limit: string, more = '') => `id: refund\nlimit: ${limit}   # in EUR\nrows:\n  - { id: small, most: 5 }\nto: [desk, head]\n${more}`

describe('what two contents of a file say differently', () => {
  test('each single value has a place of its own', () => {
    expect(differencesOf({ path: 'a.yaml', before: RULE('1'), after: RULE('2', 'title: New\n') })).toEqual({ places: [['limit'], ['title']] })
    expect(differencesOf({ path: 'a.yaml', before: RULE('1', 'title: Old\n'), after: RULE('1') })).toEqual({ places: [] })
    // a new file, and a list whose items have no name: its second item is another one as soon as the first goes
    expect(differencesOf({ path: 'a.yaml', before: null, after: RULE('2') })).toEqual({ places: [['limit'], ['rows', 'small', 'most']] })
    expect(differencesOf({ path: 'a.yaml', before: RULE('1'), after: RULE('1').replace('desk, ', '') })).toEqual({ places: [] })
  })
  test('of a text, or a file that cannot be read, it is the pieces that only the second one has', () => {
    expect(differencesOf({ path: 'a.md', before: 'One.\n\nTwo.\n', after: 'One.\n\nThree.\n\nTwo.' })).toEqual({ pieces: ['Three.'] })
    expect(differencesOf({ path: 'a.md', before: 'One.\n\nTwo.\n', after: 'Two.' })).toEqual({ pieces: [] })
    expect(differencesOf({ path: 'a.yaml', before: 'limit: [', after: 'limit: 1\n' })).toEqual({ pieces: ['limit: 1'] })
  })
  test('what others say there', () => {
    expect(saidIn({ path: 'a.yaml', contents: [RULE('1'), 'id: refund\n', '['], asked: { places: [['limit'], ['rows', 'small', 'most']] } })).toEqual([[1, 5], [undefined, undefined], [undefined, undefined]])
    expect(saidIn({ path: 'a.md', contents: ['One.\n\nTwo.', 'Two. \n'], asked: { pieces: ['One.', 'Two.'] } })).toEqual([[true, true], [false, true]])
  })
})

describe('what a file said in all its versions', () => {
  /** `main` said 1, 2, …, one content for each version, and had no file from version 41 to 44. */
  const reads: number[][] = []
  const files: PastFiles = {
    past: async () => Array.from({ length: 50 }, (_, at) => at + 1).filter((version) => version < 41 || version > 44).map((version) => ({ branch: 'main', from: version, to: version === 50 ? null : version + 1, sha256: `sum ${version % 45}` })),
    words: async (_, __, from) => {
      reads.push([...from])
      return new Map(from.map((version) => [version, `limit: ${version % 45}\n`]))
    },
  }
  const past = () => Past.of(files, 'a.yaml', { places: [['limit']] }, ['main', 'gone'], (branch) => branch === 'main')
  const at = (version: number, branch = 'main'): Point => ({ branch, version })

  test('is read when somebody asks, the newest first, and each content once', async () => {
    const one = await past()
    expect(await one.ask(() => one.about(0)(at(50)))).toEqual({ value: 5, since: 50 })
    expect(reads).toEqual([[...Array.from({ length: 14 }, (_, nth) => 27 + nth), 45, 46, 47, 48, 49, 50]])
    expect(await one.ask(() => one.about(0)(at(30)))).toEqual({ value: 30, since: 30 })
    expect(reads).toHaveLength(1)
    // versions 1 to 5 say the same as 46 to 50, and those are known
    expect(await one.ask(() => one.about(0)(at(3)))).toEqual({ value: 3, since: 3 })
    expect(reads).toHaveLength(1)
    expect(await one.ask(() => one.about(0)(at(6)))).toEqual({ value: 6, since: 6 })
    expect(reads[1]).toEqual([6])
  })
  test('a version without the file says nothing, and of a branch that is gone nobody knows', async () => {
    const one = await past()
    expect(await one.ask(() => [one.about(0)(at(42)), one.about(0)(at(3, 'gone'))])).toEqual([{ value: undefined, since: 41 }, null])
  })
})
