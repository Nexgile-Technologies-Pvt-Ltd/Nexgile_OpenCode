/** One order out of what several knowledge bases have found (KNW-8): fair between a small and a large one, and between two models. */
import { describe, expect, test } from 'bun:test'
import type { FoundPart } from '../../../search/index.ts'
import { type AnswerOfBase, joinBases, withoutTwins } from '../join.ts'

const SCALE = { from: 0.5, to: 0.9, alike: 0.9 }
let ids = 0
const part = (text: string, likeness: number | null = null, more: Partial<FoundPart> = {}): FoundPart => {
  const id = `row-${++ids}`
  return { document: id, number: 1, of: { id, name: id, title: id, about: {} } as unknown as FoundPart['of'], alsoIn: [], place: '', text, by: 'words', score: 0, likeness, share: 0, ...more } as FoundPart
}
const answer = (base: string, parts: FoundPart[], more: Partial<AnswerOfBase> & { model?: string | null; scale?: typeof SCALE | null; counts?: number[]; of?: number; vectors?: Map<string, Float32Array> } = {}): AnswerOfBase => {
  const { model = null, scale = null, counts, of = 1_000, vectors = new Map(), ...rest } = more
  return { base, by: 'both', meaning: 0.5, answer: { parts, model, toJoin: { scale, words: counts ? { counts, parts: of } : null, vectors } } as unknown as AnswerOfBase['answer'], ...rest }
}
const order = (answers: AnswerOfBase[], question = 'lantern repair') => joinBases(question, answers).map(({ base, text }) => `${base}: ${text}`)

test('a word that is rare over all bases counts more, although it stands in every document of the small base', () => {
  // in the small base "lantern" says nothing. Over both of them it says the most
  const small = answer('small', [part('Every lantern')], { counts: [40, 0], of: 40 })
  const large = answer('large', [part('Every repair')], { counts: [0, 9_000], of: 20_000 })
  expect(order([large, small])).toEqual(['small: Every lantern', 'large: Every repair'])
})

test('of two parts that fit alike, the one from the base for such questions is first. A far better part stays in front, and a base that nobody compared takes nothing from the others', () => {
  const [cars, press] = [answer('cars', [part('a', 0.7), part('far better', 0.88)], { model: 'a', scale: SCALE }), answer('press', [part('b', 0.69), part('c', 0.52)], { model: 'a', scale: SCALE })]
  const inOrder = (fits: Array<readonly [string, number | null]>) => joinBases('lantern repair', [cars, press], new Map(fits)).map(({ text }) => text)
  expect(inOrder([])).toEqual(['far better', 'a', 'b', 'c'])
  expect(inOrder([['cars', 0.1], ['press', 0.9]])).toEqual(['far better', 'b', 'a', 'c'])
  // a model has named one of them, and the meaning brought the other
  expect(inOrder([['cars', null], ['press', 0.9]])).toEqual(['far better', 'a', 'b', 'c'])
  expect(joinBases('lantern repair', [cars, press], new Map([['cars', 1], ['press', 1]])).every(({ score }) => score <= 1)).toBe(true)
})

test('likenesses of two models are compared by what they mean, and not as numbers', () => {
  const one = answer('one', [part('near for its model', 0.62)], { model: 'a', scale: { from: 0.2, to: 0.65, alike: 0.9 } })
  const other = answer('other', [part('far for its model', 0.8)], { model: 'b', scale: { from: 0.78, to: 0.95, alike: 0.9 } })
  expect(order([other, one])).toEqual(['one: near for its model', 'other: far for its model'])
})

test('a base whose meaning nobody could compare is not behind the others for that', () => {
  const withMeaning = answer('meant', [part('a', 0.9), part('b', 0.55), part('c', 0.52)], { model: 'a', scale: SCALE })
  const byWords = answer('words', [part('d'), part('e')])
  const places = order([withMeaning, byWords])
  expect(places.indexOf('words: d')).toBeLessThan(places.indexOf('meant: b'))
  // and with nothing to compare at all, the best ones of each stand in front
  expect(order([answer('x', [part('1'), part('2')]), answer('y', [part('3')])])).toEqual(['x: 1', 'y: 3', 'x: 2'])
})

test('a model without a scale: its nearest part of all its bases counts in full, and one likeness alone is taken as it is', () => {
  const both = [answer('one', [part('best', 0.44), part('last', 0.1)], { model: 'new' }), answer('two', [part('middle', 0.3)], { model: 'new' })]
  expect(order(both)).toEqual(['one: best', 'two: middle', 'one: last'])
  expect(joinBases('zebra', [answer('one', [part('only', 0.7)], { model: 'new' })])[0]!.score).toBeCloseTo(0.7)
})

test('a number of the question comes before everything', () => {
  const found = [answer('one', [part('Everything about a repair', 0.9)], { model: 'a', scale: SCALE }), answer('two', [part('KX-4711 is a lantern', 0.5)], { model: 'a', scale: SCALE })]
  expect(order(found, 'Who may repair KX-4711?')[0]).toBe('two: KX-4711 is a lantern')
  // a base that is searched by the meaning alone has no words to look for it
  expect(order(found.map((one) => ({ ...one, by: 'meaning' as const })), 'Who may repair KX-4711?')[0]).toBe('one: Everything about a repair')
})

test('the same text of two bases stands there once, with both of them, whatever its spaces are', () => {
  const [joined, ...others] = joinBases('lantern', [answer('one', [part('A lantern  comes back.\n', 0.9)], { model: 'a', scale: SCALE }), answer('two', [part('A lantern comes back.', 0.8)], { model: 'a', scale: SCALE })])
  expect(others).toEqual([])
  expect([joined!.base, joined!.alsoInBases.map(({ base }) => base)]).toEqual(['one', ['two']])
  // twice in one base is a matter of that base
  expect(joinBases('lantern', [answer('one', [part('Same'), part('Same')])])[0]!.alsoInBases).toEqual([])
})

describe('Nearly the same', () => {
  const vector = (...numbers: number[]) => Float32Array.from(numbers)
  test('of two bases makes room for something else, by the vectors of one model or by the words', () => {
    const [first, twin, other] = [part('A lantern comes back within thirty days', 0.9), part('Within thirty days a lantern comes back', 0.88), part('A bicycle has two wheels', 0.7)]
    const near = new Map([[`${first.document}#1`, vector(1, 0)], [`${twin.document}#1`, vector(0.99, 0.14)], [`${other.document}#1`, vector(0, 1)]])
    const answers = [answer('one', [first, other], { model: 'a', scale: SCALE, vectors: near }), answer('two', [twin], { model: 'a', scale: SCALE, vectors: near })]
    const { shown, alike } = withoutTwins(joinBases('lantern', answers), answers, 2)
    expect([shown.map(({ text }) => text), alike.map(({ text }) => text)]).toEqual([[first.text, other.text], [twin.text]])
    // with another number it says something else
    const fourteen = part('Within 14 days a lantern comes back', 0.88)
    const thirty = part('A lantern comes back within 30 days', 0.9)
    const others = [answer('one', [thirty, other], { model: 'a', scale: SCALE }), answer('two', [fourteen], { model: 'b', scale: SCALE })]
    expect(withoutTwins(joinBases('lantern', others), others, 2).shown.map(({ base }) => base).toSorted()).toEqual(['one', 'two'])
  })
})
