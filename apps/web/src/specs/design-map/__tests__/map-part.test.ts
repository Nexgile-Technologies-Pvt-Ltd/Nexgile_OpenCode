import { describe, expect, test } from 'bun:test'
import type { MapPart } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { inOrder, shownMap, type ShownItem } from '../map-model'
import { isUnnamed, systemOfPart } from '../map-part'
import { sceneOfMap } from '../map-scene'
import { legendOf } from '../map-states'
import { boxWords, spokenWords } from '../map-words'

const place = (column: number) => ({ column, band: 'middle' as const, row: 0 })
/** Basket is theirs; what stands behind the other two is not told. */
const PART: MapPart = {
  boxes: [
    { id: 'a', name: null, kind: null, place: place(0) },
    { id: 'b', name: 'Basket', kind: 'service', place: place(1) },
    { id: 'c', name: null, kind: null, place: place(2) },
  ],
  arrows: [{ from: 'a', to: 'b', word: null }, { from: 'b', to: 'c', word: null }],
}

const t = en as never
const system = systemOfPart(PART)
const map = shownMap(system, null, { part: null, groups: [] }, 'features', false)
const item = (id: string) => inOrder(map).find((i) => i.id === id) as ShownItem

describe('the map for somebody with a part of the project', () => {
  test('has a box of each part, and a name on theirs only', () => {
    expect(system.boxes.map((box) => [box.id, box.name, isUnnamed(box)])).toEqual([['a', '', true], ['b', 'Basket', false], ['c', '', true]])
    expect(boxWords(t, item('a'), map.about)).toMatchObject({ name: '', line: null, state: { is: 'hidden', words: '' } })
    expect(boxWords(t, item('b'), map.about)).toMatchObject({ name: 'Basket', state: null })
  })

  test('says of a box that is not theirs only that it is not, and names none in the arrows of theirs', () => {
    expect(spokenWords(t, map, item('a'), 'en')).toBe('Another part of the system. None of your features lives there.')
    const said = spokenWords(t, map, item('b'), 'en')
    expect(said).toStartWith('Basket')
    expect(said).not.toContain('undefined')
    expect(said).not.toMatch(/, ,|: ?\.|to \.|from \./)
  })

  test('explains the grey boxes, and nothing about the others', () => {
    expect(legendOf(t, map, null).map(({ is, words, means }) => [is, `${words}: ${means}`])).toEqual([['hidden', 'Another part: none of your features lives there']])
  })

  test('is laid out as every map is, where a box without a word has a size too', () => {
    const scene = sceneOfMap(map, (one) => boxWords(t, one, map.about), (text) => text.length * 7)
    expect(scene.boxes.map(({ item: { id }, width, height, name }) => [id, width > 40 && height > 20, name])).toEqual([['a', true, []], ['b', true, ['Basket']], ['c', true, []]])
  })
})
