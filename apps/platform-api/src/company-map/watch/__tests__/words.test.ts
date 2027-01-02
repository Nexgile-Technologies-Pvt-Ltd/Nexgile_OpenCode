/** CMP-8: which words of its numbers a source does not use any more, and when that says nothing. */
import { describe, expect, test } from 'bun:test'
import type { ChosenWord, SourceChange } from '@nexgile/agent-ontology/evidence'
import type { Shares } from '../partners.ts'
import { areOthers, type CountedWords, digestOfWords, MOST_OTHERS, placeOfWord, wordsGone, wordsToCount } from '../words.ts'

const word = (text: string, more: Partial<ChosenWord> = {}): ChosenWord => ({ object: 'complaint', field: 'state', column: 'state', word: text, ...more })
const counted = (rows: Record<string, number>, others: number, more: Partial<CountedWords> = {}): CountedWords => ({ field: 'state', table: { schema: 'sales', name: 'complaints' }, column: 'state', words: Object.keys(rows), rows: Object.values(rows), others, ...more })
const OPEN = word('open')

/** One entry through several nights: what was found, and what is remembered of it. */
function nights(chosen: readonly ChosenWord[] = [OPEN], digest = 'd1') {
  let [shares, changes]: [Shares | null, SourceChange[]] = [null, []]
  return (found: CountedWords | null, { isRight = false, as = digest }: { isRight?: boolean; as?: string } = {}): string[] => {
    const now = wordsGone(chosen, new Map(found ? [['complaint', [found]]] : []), shares, { digest: as, earlier: changes, isRight: () => isRight })
    shares = { digest: as, of: {}, words: now.words }
    changes = now.changes
    return changes.map(({ was }) => was!)
  }
}

describe('a word that no row has any more', () => {
  test('is a change when other words came with the same night, before it, or after it', () => {
    const same = nights()
    expect([same(counted({ open: 40 }, 1)), same(counted({ open: 0 }, 2))]).toEqual([[], ['open']])
    const slowly = nights()
    // the new release writes the new word from now on, and the old ones are closed one after the other
    expect([slowly(counted({ open: 40 }, 1)), slowly(counted({ open: 12 }, 2)), slowly(counted({ open: 1 }, 2)), slowly(counted({ open: 0 }, 2))]).toEqual([[], [], [], ['open']])
    const later = nights()
    expect([later(counted({ open: 1 }, 1)), later(counted({ open: 0 }, 1)), later(counted({ open: 0 }, 2))]).toEqual([[], [], ['open']])
  })

  test('is none when the last complaint was closed, when the table is empty, and when the word was never there', () => {
    const closed = nights()
    expect([closed(counted({ open: 3 }, 2)), closed(counted({ open: 0 }, 2)), closed(counted({ open: 5 }, 2)), closed(counted({ open: 0 }, 1))]).toEqual([[], [], [], []])
    const empty = nights()
    expect([empty(counted({ open: 3 }, 2)), empty(counted({ open: 0 }, 0)), empty(counted({ open: 3 }, 2))]).toEqual([[], [], []])
    const never = nights()
    expect([never(counted({ open: 0 }, 2)), never(counted({ open: 0 }, 9))]).toEqual([[], []])
  })

  test('is one in another table or another column, however many words there are', () => {
    const moved = nights()
    expect([moved(counted({ open: 40 }, 3)), moved(counted({ open: 0 }, 2, { table: { schema: 'neu', name: 'faelle' }, column: 'status' }))]).toEqual([[], ['open']])
    const same = nights()
    expect([same(counted({ open: 40 }, 3)), same(counted({ open: 40 }, 3, { column: 'status' })), same(counted({ open: 0 }, 3, { column: 'status' }))]).toEqual([[], [], []])
  })

  test('says nothing in a column with names or numbers, where each row can be the last one of its value', () => {
    const many = nights()
    expect([many(counted({ open: 4 }, MOST_OTHERS)), many(counted({ open: 0 }, MOST_OTHERS + 1))]).toEqual([[], []])
  })

  test('stays said until the word is there again or somebody says that it is right, and a night without an answer changes nothing', () => {
    const night = nights()
    night(counted({ open: 40 }, 1))
    expect([night(counted({ open: 0 }, 2)), night(null), night(counted({ open: 0 }, 1)), night(counted({ open: 0 }, 0)), night(counted({ open: 2 }, 2))]).toEqual([['open'], ['open'], ['open'], ['open'], []])
    expect([night(counted({ open: 0 }, 3)), night(counted({ open: 0 }, 3), { isRight: true }), night(counted({ open: 0 }, 9))]).toEqual([['open'], [], []])
    // and once more when it was there again and went again with new ones
    expect([night(counted({ open: 1 }, 9)), night(counted({ open: 0 }, 10))]).toEqual([[], ['open']])
  })

  test('another text of the entry begins anew', () => {
    const night = nights()
    night(counted({ open: 40 }, 1))
    expect([night(counted({ open: 0 }, 2), { as: 'd2', isRight: true }), night(counted({ open: 0 }, 3), { as: 'd2' })]).toEqual([[], []])
  })

  test('each word is for itself, and says the place and nothing that only the source has', () => {
    const chosen = [OPEN, word('lost'), word('3', { field: 'kind', column: 'KIND', isNumber: true })]
    const at = (rows: Record<string, number>, others: number, kind: CountedWords) => new Map([['complaint', [counted(rows, others), kind]]])
    const first = wordsGone(chosen, at({ open: 4, lost: 2 }, 1, counted({ 3: 7 }, 2, { field: 'kind', column: 'KIND' })), null, { digest: 'd', earlier: [], isRight: () => false })
    const next = wordsGone(chosen, at({ open: 4, lost: 0 }, 2, counted({ 3: 0 }, 3, { field: 'kind', column: 'KIND' })), { digest: 'd', of: {}, words: first.words }, { digest: 'd', earlier: [], isRight: () => false })
    expect(next.changes.map(({ code, effect, table, column, was, is, fact }) => [code, effect, table.name, column, was, is, fact])).toEqual([
      ['word', 'maybe', 'complaints', 'state', 'lost', null, 'No row of the table "sales.complaints" has "lost" in the column "state" any more. The source may write it in another way now.'],
      ['word', 'maybe', 'complaints', 'KIND', '3', null, 'No row of the table "sales.complaints" has "3" in the column "KIND" any more. The source may write it in another way now.'],
    ])
  })
})

test('what is counted does not hang on the order of the numbers, and a source is looked at again only when something else came out', () => {
  const all = [word('open'), word('3', { field: 'kind', isNumber: true }), word('lost'), word('open'), word('x', { object: 'order' })]
  const [one, two] = [wordsToCount(all), wordsToCount(all.toReversed())]
  expect(one.get('complaint')).toEqual([{ field: 'kind', words: ['3'], isNumber: true }, { field: 'state', words: ['lost', 'open'] }])
  expect([...two].toSorted()).toEqual([...one].toSorted())
  expect(digestOfWords('a', one.get('complaint')!)).toBe(digestOfWords('a', two.get('complaint')!))
  expect(digestOfWords('b', one.get('complaint')!)).not.toBe(digestOfWords('a', one.get('complaint')!))
  const before = [counted({ open: 40 }, 2)]
  expect([null, [counted({ open: 39 }, 2)], [counted({ open: 0 }, 2)], [counted({ open: 40 }, 3)], [counted({ open: 40 }, 2, { column: 'status' })]].map((now) => (now === null ? areOthers(before, null) : areOthers(now, before)))).toEqual([true, false, true, true, true])
  expect(placeOfWord(OPEN)).toBe('word complaint.state "open"')
})
