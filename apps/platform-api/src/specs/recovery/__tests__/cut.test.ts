/** WHL-1: which features of a tree are cut into branches, and the places that a branch has. */
import { describe, expect, test } from 'bun:test'
import { RECOVERY_LIMITS } from '@nexgile/platform-client'
import type { ProductFeature } from '@nexgile/spec-model/product-tree'
import { keptFeatures, placesOfBranch, wordsOfBranch } from '../cut.ts'

const row = (id: string, parentId: string | null, over: Partial<ProductFeature> = {}): ProductFeature => ({ id, parentId, position: 1, code: id.toUpperCase(), name: `Feature ${id}`, sentence: 'Does it.', places: [], sources: [], differences: [], files: 0, requirements: null, state: 'in', reason: null, leftWith: null, documentId: null, changed: [], changedBy: null, approvedAt: null, version: 1, ...over })

const R1 = { repositoryId: 'r1', repository: 'acme/shop' }
const R2 = { repositoryId: 'r2', repository: 'acme/web' }

describe('the features that stay', () => {
  test('what a person left out goes, and what is below it goes under the next one above', () => {
    const rows = [row('a', null), row('b', 'a', { state: 'left_out' }), row('c', 'b'), row('d', 'c', { state: 'left_out' }), row('e', 'd'), row('f', null, { state: 'left_out' }), row('g', 'f')]
    expect(keptFeatures(rows).map((r) => [r.id, r.parentId])).toEqual([['a', null], ['c', 'a'], ['e', 'c'], ['g', null]])
    expect(keptFeatures([])).toEqual([])
  })
})

describe('the places of a branch', () => {
  test('each once for each repository, and none that another feature writes down', () => {
    const places = placesOfBranch([
      { places: [{ ...R1, path: 'src/a/', files: 3 }, { ...R2, path: '*', files: 1 }] },
      { places: [{ ...R1, path: 'src/a/', files: 2 }, { ...R1, path: 'lib/x.ts', files: 1 }, { ...R1, path: 'lib/', files: 9, alsoRead: true }, { ...R1, repositoryId: null, path: 'gone/', files: 4 }] },
    ])
    expect(Object.fromEntries(places)).toEqual({ r1: [{ path: 'lib/x.ts', files: 1 }, { path: 'src/a/', files: 5 }], r2: [{ path: '*', files: 1 }] })
    expect(placesOfBranch([{ places: [] }]).size).toBe(0)
  })

  test('of too many the largest stay', () => {
    const many = Array.from({ length: RECOVERY_LIMITS.filesPerAreaMax + 5 }, (_, i) => ({ repositoryId: 'r', repository: 'acme/r', path: `f${String(i).padStart(4, '0')}`, files: i < 5 ? 1 : 2 }))
    const places = placesOfBranch([{ places: many }]).get('r')!
    expect(places).toHaveLength(RECOVERY_LIMITS.filesPerAreaMax)
    expect(places[0]!.path).toBe('f0005')
  })
})

describe('what a branch is about, for the search in what people wrote (SOU-1)', () => {
  const place = (path: string) => ({ repositoryId: 'r', repository: 'acme/shop', path, files: 3 })
  test('the words of its names and of its places take turns, and those that say nothing are left out', () => {
    const words = wordsOfBranch([
      { name: 'Returns and refunds', places: [place('src/rma/lateFees/')] },
      { name: 'VAT of a return', places: [place('src/rma/tax.ts')] },
    ])
    expect(words.slice(0, 2).sort()).toEqual(['returns', 'rma'])
    for (const word of ['refunds', 'vat', 'late', 'fees', 'tax']) expect(words).toContain(word)
    // "returns" and "return" are one word for a search, and "src" is about code
    for (const word of ['and', 'of', 'return', 'src']) expect(words).not.toContain(word)
  })
  test('a branch whose features are only planned is looked for by their names', () => {
    expect(wordsOfBranch([{ name: 'Gift cards', places: [] }])).toEqual(['gift', 'cards'])
  })
})
