/** Whose documents an answer may not show goes out of each of its lists. */
import { describe, expect, test } from 'bun:test'
import type { FoundPart, SearchAnswer } from '../../search/index.ts'
import { documentsIn, withoutDocuments } from '../there.ts'

const part = (name: string, ...alsoIn: string[]) => ({ of: { id: name, name, title: name }, number: 1, place: 'part 1', text: name, by: 'words', alsoIn: alsoIn.map((other) => ({ id: other, name: other, title: other })) }) as unknown as FoundPart
const answer = (more: Partial<SearchAnswer>): SearchAnswer => ({ parts: [], under: [], alike: [], underCount: 0, counts: { words: 0, meaning: 0, both: 0 }, ...more }) as SearchAnswer

describe('without the documents that somebody may not read', () => {
  const begins = answer({ begins: [part('contract'), part('secret'), part('secret copy', 'copy')] })
  test('the first parts go out, too, which stand there when nothing fits what was searched (USE-11)', () => {
    expect(documentsIn(begins)).toEqual(['contract', 'secret', 'secret copy', 'copy'])
    const open = withoutDocuments(begins, new Set(['secret', 'secret copy']))
    expect(open.begins!.map(({ of, alsoIn }) => [of.name, alsoIn.length])).toEqual([['contract', 0], ['copy', 0]])
    expect(documentsIn(open)).toEqual(['contract', 'copy'])
  })
  test('an answer that has none gets none', () => {
    expect('begins' in withoutDocuments(answer({ parts: [part('contract')] }), new Set(['secret']))).toBeFalse()
  })
})
