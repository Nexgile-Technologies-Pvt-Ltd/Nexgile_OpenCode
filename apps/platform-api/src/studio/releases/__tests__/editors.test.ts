import { describe, expect, test } from 'bun:test'
import { changesSinceRelease, type CameBack, type ChangedBy } from '../editors.ts'

const by = (version: number, userId: string | null, more: Partial<ChangedBy> = {}): ChangedBy => ({ version, madeBy: 'person', userId, writtenBy: [], restoredFrom: null, ...more })
const found = (versions: ChangedBy[], released: number[], upTo = versions.length, cameBack: CameBack[] = []) => changesSinceRelease(versions, released, upTo, cameBack).map(({ version, userId }) => `${version} ${userId}`)

describe('who changed something since the last release', () => {
  test('before the first release: everybody', () => {
    expect(found([by(1, 'eva'), by(2, 'ben'), by(3, 'eva')], [])).toEqual(['1 eva', '2 ben', '3 eva'])
  })

  test('after one: only who came later, and nobody who comes after the version that is asked about', () => {
    const versions = [by(1, 'eva'), by(2, 'ben'), by(3, 'mia'), by(4, 'tom')]
    expect(found(versions, [2])).toEqual(['3 mia', '4 tom'])
    expect(found(versions, [2], 3)).toEqual(['3 mia'])
    expect(found(versions, [1, 2])).toEqual(['3 mia', '4 tom'])
    // a release of a later version says nothing about this one
    expect(found(versions, [1, 4], 3)).toEqual(['2 ben', '3 mia'])
  })

  test('the approval of an entry of the map is no change, and one by the assistant is a change of the person who took it', () => {
    expect(found([by(1, 'eva'), by(2, 'mia', { madeBy: 'review' }), by(3, 'ben', { madeBy: 'assistant' }), by(4, null, { madeBy: 'git' })], [])).toEqual(['1 eva', '3 ben', '4 null'])
  })

  test('a version that was brought back brings those along who wrote it, when nobody released it', () => {
    // version 4 was released without what Ben had written in 2, and 5 takes it again
    const versions = [by(1, 'eva'), by(2, 'ben'), by(3, 'eva', { restoredFrom: 1 }), by(4, 'mia'), by(5, 'tom', { restoredFrom: 2 })]
    expect(found(versions, [4])).toEqual(['1 eva', '2 ben', '5 tom'])
    // the release of 1 covers what is before it
    expect(found(versions, [1, 4])).toEqual(['2 ben', '5 tom'])
    // and that of 2 everything that comes back
    expect(found(versions, [2, 4])).toEqual(['5 tom'])
  })

  test('two versions that bring each other back end', () => {
    expect(found([by(1, 'eva'), by(2, 'ben', { restoredFrom: 1 }), by(3, 'mia', { restoredFrom: 2 }), by(4, 'tom', { restoredFrom: 2 })], [3])).toEqual(['1 eva', '2 ben', '4 tom'])
  })

  test('everybody whose words an approval brought in, each once for a version, and not who approved', () => {
    const versions = [by(1, 'eva'), by(2, 'mia', { madeBy: 'review', writtenBy: ['ben', 'tom'] }), by(3, 'ben', { writtenBy: ['ben', 'eva'] }), by(4, 'mia', { madeBy: 'review', writtenBy: [null] })]
    expect(found(versions, [])).toEqual(['1 eva', '2 ben', '2 tom', '3 ben', '3 eva', '4 null'])
    expect(found(versions, [2])).toEqual(['3 ben', '3 eva', '4 null'])
    // what is brought back with a whole version has its writers too
    expect(found([...versions, by(5, 'eva'), by(6, 'eva', { restoredFrom: 2 })], [5])).toEqual(['1 eva', '2 ben', '2 tom', '6 eva'])
  })

  describe('an entry that came back', () => {
    // Ben wrote it in 2 and Tom in 4, Eva took it out in 6, and Mia approved it again in 8
    const versions = [by(1, 'eva'), by(2, 'ben'), by(3, 'mia'), by(4, 'tom'), by(5, 'mia'), by(6, 'eva'), by(7, 'eva'), by(8, 'mia', { madeBy: 'review', writtenBy: ['eva'] })]
    const back: CameBack[] = [{ version: 8, lastIn: 5, wrote: [2, 4] }]

    test('has the authors of its words before it was out, and nobody else of these versions', () => {
      expect(found(versions, [7], 8, back)).toEqual(['2 ben', '4 tom', '8 eva'])
    })

    test('not those whose words a release had', () => {
      expect(found(versions, [2, 7], 8, back)).toEqual(['4 tom', '8 eva'])
      expect(found(versions, [3, 7], 8, back)).toEqual(['4 tom', '8 eva'])
      expect(found(versions, [5, 7], 8, back)).toEqual(['8 eva'])
      // the version that was released before it came in the first time says nothing about it, and neither does the one without it
      expect(found(versions, [1, 6], 8, back)).toEqual(['2 ben', '4 tom', '7 eva', '8 eva'])
    })

    test('counts for a release that is asked about, and not for one before it', () => {
      expect(found(versions, [7], 7, back)).toEqual([])
    })

    test('does not hide what else counts, also when it comes back twice', () => {
      // all of 1 to 7 is new here, although 2 and 4 count alone too
      expect(found(versions, [], 8, back)).toEqual(['1 eva', '2 ben', '3 mia', '4 tom', '5 mia', '6 eva', '7 eva', '8 eva'])
      const longer = [...versions, by(9, 'eva'), by(10, 'eva'), by(11, 'mia', { madeBy: 'review' }), by(12, 'tom', { restoredFrom: 4 })]
      expect(found(longer, [10], 11, [...back, { version: 11, lastIn: 8, wrote: [2, 4, 8] }])).toEqual(['2 ben', '4 tom', '8 eva'])
      expect(found(longer, [10], 12, [...back, { version: 11, lastIn: 8, wrote: [2, 4, 8] }])).toEqual(['1 eva', '2 ben', '3 mia', '4 tom', '8 eva', '12 tom'])
    })

    test('does not hide what a version of its own had brought back', () => {
      // 4 counts alone, and is found before the walk from 5, which has to go on below it
      const all = Array.from({ length: 12 }, (_, index) => by(index + 1, `p${index + 1}`, index + 1 === 8 ? { restoredFrom: 5 } : {}))
      expect(found(all, [10], 12, [{ version: 12, lastIn: 8, wrote: [8] }, { version: 11, lastIn: 4, wrote: [4] }])).toEqual([1, 2, 3, 4, 5, 8, 11, 12].map((version) => `${version} p${version}`))
    })
  })
})
