import { describe, expect, test } from 'bun:test'
import { changesSinceRelease, type ChangedBy } from '../editors.ts'

const by = (version: number, userId: string | null, more: Partial<ChangedBy> = {}): ChangedBy => ({ version, madeBy: 'person', userId, restoredFrom: null, ...more })
const found = (versions: ChangedBy[], released: number[], upTo = versions.length) => changesSinceRelease(versions, released, upTo).map(({ version, userId }) => `${version} ${userId}`)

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
})
