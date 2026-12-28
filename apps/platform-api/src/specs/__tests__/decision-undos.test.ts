/**
 * LIV-5: what is kept of a decision for its undo, without a database: which places may come back when some suggestions may not, and
 * when a decision is not kept at all. How it is stored and undone is in decision-undos.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { yjsAdapter } from '@nexgile/spec-editor'
import { keptPlaces, UNDO_BYTES_MAX, wholePlaces, type KeptPlace } from '../decision-undos.ts'

const place = (...ids: string[]) => ({ ids, after: [], before: [], words: true, beside: null, start: ids[0], end: ids[0] }) as unknown as KeptPlace
const back = (places: KeptPlace[], ...may: string[]) => wholePlaces({ places }, new Set(may)).map((p) => p.ids.join('+'))

describe('which places come back', () => {
  test('all of them when every suggestion may wait again', () => {
    expect(back([place('a'), place('a', 'b'), place('c')], 'a', 'b', 'c')).toEqual(['a', 'a+b', 'c'])
    expect(back([], 'a')).toEqual([])
  })
  test('one that may not keeps its places, and with them every suggestion that shares one', () => {
    expect(back([place('a'), place('b'), place('c')], 'a', 'c')).toEqual(['a', 'c'])
    expect(back([place('a'), place('a', 'b'), place('c')], 'a', 'c')).toEqual(['c'])
  })
  test('also over several places, in whichever order they stand', () => {
    expect(back([place('a'), place('a', 'b'), place('b', 'c'), place('c', 'd'), place('e')], 'a', 'b', 'c', 'e')).toEqual(['e'])
    expect(back([place('c', 'd'), place('b', 'c'), place('a', 'b'), place('a'), place('e')], 'b', 'c', 'd', 'e')).toEqual(['e'])
  })
})

describe('what is kept', () => {
  const kind = 'design'
  const doc = yjsAdapter.fromMarkdown('# Design\n\nThe answer comes soon.\n', kind)
  const now = yjsAdapter.read(doc, kind)
  const found = yjsAdapter.findQuote(doc, kind, { exact: 'soon', prefix: '', suffix: '' })
  /** "soon" stands where `before` stood. */
  const decided = (before: string, to = found.to!) => {
    const { schema } = now.type
    const line = (text: string) => schema.node('paragraph', null, [schema.text(text)]).content
    return [{ from: found.from!, to, after: line('soon'), before: line(before), ids: ['a'] }]
  }
  test('each place with what stood there and whose it is', () => {
    const kept = keptPlaces(doc, yjsAdapter, kind, decided('fast enough'))!
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ ids: ['a'], words: true, after: [{ type: 'text', text: 'soon' }], before: [{ type: 'text', text: 'fast enough' }] })
    const { start, end } = kept[0]!
    expect(yjsAdapter.resolveAnchors(doc, kind, [{ start, end, quote: { exact: '', prefix: '', suffix: '' } }])).toMatchObject([{ from: found.from, to: found.to }])
  })
  test('nothing when the places are not known, or not what stands there', () => {
    expect(keptPlaces(doc, yjsAdapter, kind, null)).toBeNull()
    expect(keptPlaces(doc, yjsAdapter, kind, decided('fast enough', now.content.size + 1))).toBeNull()
    const [one] = decided('fast enough')
    expect(keptPlaces(doc, yjsAdapter, kind, [{ ...one!, after: one!.before }])).toBeNull()
  })
  test('up to the most that is kept for one decision, counted in bytes; more than that is not kept', () => {
    // "ü" has two bytes: a text of half as many characters is already too much
    expect(keptPlaces(doc, yjsAdapter, kind, decided('u'.repeat(UNDO_BYTES_MAX / 2)))).toHaveLength(1)
    expect(keptPlaces(doc, yjsAdapter, kind, decided('ü'.repeat(UNDO_BYTES_MAX / 2)))).toBeNull()
  })
})
