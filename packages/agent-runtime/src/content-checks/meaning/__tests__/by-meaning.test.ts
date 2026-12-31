/** GRD-7: what follows when the two small models speak of the same words, and which of them is asked at all. */
import { describe, expect, test } from 'bun:test'
import type { ContentShape } from '../../../contracts/index.ts'
import type { FoundPlace } from '../../places/find-places.ts'
import { findByMeaning } from '../by-meaning.ts'
import type { FoundMeaning } from '../find-meanings.ts'

const TEXT = 'Weber GmbH in Kent, Anna Weber, Essen'
const at = <Kind extends string>(kind: Kind, words: string, more = {}) => ({ kind, start: TEXT.indexOf(words), end: TEXT.indexOf(words) + words.length, sure: 1, ...more })

function finderWith(names: FoundMeaning[], places: FoundPlace[]) {
  const asked: string[] = []
  return {
    asked,
    find: async (texts: readonly string[]) => (asked.push(`names ${texts.length}`), texts.map(() => names)),
    places: async (texts: readonly string[]) => (asked.push(`places ${texts.length}`), texts.map(() => places)),
  }
}
const words = (found: ReadonlyArray<{ kind: string; start: number; end: number }>) => found.map(({ kind, start, end }) => `${kind} ${TEXT.slice(start, end)}`)
const look = async (names: FoundMeaning[], places: FoundPlace[], kinds: ContentShape[], strictWith?: (kind: ContentShape) => number) =>
  words((await findByMeaning(finderWith(names, places), [TEXT], Object.assign(new Set(kinds), strictWith && { strictWith })))[0]!)

describe('who is asked', () => {
  test('only the model that knows a kind for which there is a rule', async () => {
    const seen = async (kinds: ContentShape[], options = {}) => {
      const finder = finderWith([], [])
      const found = await findByMeaning(finder, ['a', 'b'], new Set(kinds), options)
      return [found.length, ...finder.asked]
    }
    expect(await seen(['name'])).toEqual([2, 'names 2'])
    expect(await seen(['town', 'card'])).toEqual([2, 'places 2'])
    expect(await seen(['address', 'job'])).toEqual([2, 'names 2', 'places 2'])
    expect(await seen(['card'])).toEqual([2])
    // nobody may be named, whatever the rules say, and the same texts in another spelling are looked at for names alone
    expect(await seen(['region'], { noNames: true, others: ['A', 'B'] })).toEqual([4, 'names 4', 'places 2'])
  })

  test('of what a word can be, the likeliest kind with a rule', async () => {
    const kent = [at('region', 'Kent'), at('town', 'Kent')]
    expect(await look([], kent, ['town', 'region'])).toEqual(['region Kent'])
    expect(await look([], kent, ['town'])).toEqual(['town Kent'])
    expect(await look([], kent, ['job'])).toEqual([])
  })
})

describe('when both speak of the same words', () => {
  const weber = at('name', 'Weber')
  const firm = at('organisation', 'Weber GmbH')
  test('a name inside of an organisation is a part of it', async () => {
    expect(await look([weber], [firm], ['name', 'organisation'])).toEqual(['organisation Weber GmbH'])
    // the area is stricter with names: then nothing of the name goes through because it is in a firm
    expect(await look([weber], [firm], ['name', 'organisation'], (kind) => (kind === 'name' ? 2 : 1))).toEqual(['name Weber', 'organisation Weber GmbH'])
    expect(await look([weber], [firm], ['name'])).toEqual(['name Weber'])
  })
  test('a person stays somebody, whatever a part of the name can be', async () => {
    expect(await look([at('name', 'Anna Weber')], [{ kind: 'town', start: 20, end: 24, sure: 1 }], ['name', 'town'])).toEqual(['name Anna Weber'])
  })
  test('a word that is hardly a name is the town that it is', async () => {
    const hardly = at('name', 'Essen', { isHardlyAName: true })
    expect(await look([hardly], [at('town', 'Essen')], ['name', 'town'])).toEqual(['town Essen'])
    expect(await look([at('name', 'Essen')], [at('town', 'Essen')], ['name', 'town'])).toEqual(['name Essen'])
  })
})
