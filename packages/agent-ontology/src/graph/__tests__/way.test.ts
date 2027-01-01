import { describe, expect, test } from 'bun:test'
import { aloneIn, foldedOf, GRAPH_KINDS, type Graph, graphOf, groupKey, groupsOf, type Way, wayBetween, wayIn } from '../index.ts'
import { company, entry, link } from './given.ts'

const shop = () => [
  entry('object', 'customer', { sources: ['crm'] }), entry('object', 'order', { sources: ['erp'] }), entry('object', 'invoice', { sources: ['erp'] }), entry('object', 'complaint', { sources: ['support'] }), entry('object', 'parking', { sources: ['erp'] }),
  link('placed', 'object/order', 'object/customer'), link('billed', 'object/order', 'object/invoice'), link('goes', 'object/invoice', 'object/customer'), link('from', 'object/complaint', 'object/customer'),
]
const says = (way: Way | null): string | null => way && way.boxes.map(({ key }, i) => `${key.split('/')[1]}${way.lines[i] ? ` -${way.lines[i].key}-` : ''}`).join(' ')

describe('the way between two things', () => {
  test('goes over the fewest lines, and a line may be gone along either way', () => {
    expect(says(wayBetween(graphOf(shop()), 'object/invoice', 'object/complaint'))).toBe('invoice -link/goes- customer -link/from- complaint')
    expect(says(wayBetween(graphOf(shop()), 'object/complaint', 'object/invoice'))).toBe('complaint -link/from- customer -link/goes- invoice')
  })
  test('there is none to what stands alone, or to what is not there', () => {
    for (const to of ['object/parking', 'object/nobody', 'link/goes']) expect(wayBetween(graphOf(shop()), 'object/invoice', to)).toBeNull()
    expect(wayBetween(graphOf(shop()), 'object/nobody', 'object/invoice')).toBeNull()
    expect(wayBetween({ boxes: [], lines: [] }, 'object/a', 'object/b')).toBeNull()
  })
  test('from a box to itself there is nothing to go', () => {
    expect(says(wayBetween(graphOf([...shop(), link('self', 'object/invoice', 'object/invoice')]), 'object/invoice', 'object/invoice'))).toBe('invoice')
  })
  test('of two that are as long the one over links that are decided on is taken, and one over a word only when there is no other', () => {
    const at = (...more: Parameters<typeof graphOf>[0]) => says(wayBetween(graphOf([entry('object', 'a'), entry('object', 'b'), entry('object', 'm'), entry('object', 'n'), ...more], { kinds: GRAPH_KINDS }), 'object/a', 'object/b'))
    const word = entry('word', 'both', { about: ['object/a', 'object/b'] })
    const draft = [link('a1', 'object/a', 'object/m', { state: 'draft' }), link('a2', 'object/m', 'object/b')]
    const sure = [link('z1', 'object/a', 'object/n'), link('z2', 'object/b', 'object/n')]
    expect(at(word)).toBe('a -word/both > object/a- both -word/both > object/b- b')
    expect(at(word, ...draft)).toBe('a -link/a1- m -link/a2- b')
    expect(at(word, ...draft, ...sure)).toBe('a -link/z1- n -link/z2- b')
    // one that goes out is not decided on any more
    expect(at(...draft, link('z1', 'object/a', 'object/n', { leaving: true }), link('z2', 'object/b', 'object/n', { leaving: true }))).toBe('a -link/a1- m -link/a2- b')
    // shorter counts before surer
    expect(at(...sure, link('straight', 'object/b', 'object/a', { state: 'draft' }))).toBe('a -link/straight- b')
  })
  test('what stands in the box of a thing is gone through with it', () => {
    const graph = graphOf([...shop(), entry('thing', 'buyer', { parts: ['object/customer'] })])
    expect(says(wayBetween(graph, 'object/invoice', 'object/complaint'))).toBe('invoice -link/goes- buyer -link/from- complaint')
  })
  test('in any map it is as short as it can be, holds together, and the same every time', () => {
    for (const seed of [3, 11, 29]) {
      const graph = graphOf(company(160, seed), { kinds: GRAPH_KINDS })
      const steps = stepsFrom(graph)
      const [first] = graph.boxes
      for (const { key } of graph.boxes) {
        const way = wayBetween(graph, first!.key, key)
        expect(way?.lines.length ?? null).toBe(steps.get(key) ?? null)
        if (!way) continue
        expect([way.boxes[0]!.key, way.boxes.at(-1)!.key]).toEqual([first!.key, key])
        way.lines.forEach(({ from, to }, i) => expect([from, to].sort()).toEqual([way.boxes[i]!.key, way.boxes[i + 1]!.key].sort()))
        expect(new Set(way.boxes.map((box) => box.key)).size).toBe(way.boxes.length)
      }
      expect(says(wayBetween(graph, first!.key, graph.boxes.at(-1)!.key))).toBe(says(wayBetween(graphOf(company(160, seed).reverse(), { kinds: GRAPH_KINDS }), first!.key, graph.boxes.at(-1)!.key)))
    }
  })
  test('in a map of 20,000 entries it is there before somebody notices, also when there is none', () => {
    const graph = graphOf([...company(20_000), entry('object', 'island')])
    const from = performance.now()
    expect(wayBetween(graph, graph.boxes[0]!.key, 'object/island')).toBeNull()
    expect(wayBetween(graph, 'object/e0', 'object/e1')).not.toBeNull()
    expect(performance.now() - from).toBeLessThan(500)
  })
})
/** How many lines each box is away from the first one, worked out another way: every line again and again until nothing gets shorter. */
function stepsFrom({ boxes, lines }: Graph): Map<string, number> {
  const steps = new Map([[boxes[0]!.key, 0]])
  for (let isShorter = true; isShorter; ) {
    isShorter = false
    for (const { from, to } of lines) for (const [a, b] of [[from, to], [to, from]] as const) {
      const over = (steps.get(a) ?? Infinity) + 1
      if (over >= (steps.get(b) ?? Infinity)) continue
      steps.set(b, over)
      isShorter = true
    }
  }
  return steps
}

describe('a way in a picture with folded groups', () => {
  const lit = (folded: string[]): string[] => {
    const graph = graphOf(shop())
    return [...wayIn(foldedOf(graph, groupsOf(graph, 'source'), folded), wayBetween(graph, 'object/order', 'object/complaint')!)].sort()
  }
  test('goes over the group in the place of what is in it', () => {
    expect(lit([])).toEqual(['link/from', 'link/placed', 'object/complaint', 'object/customer', 'object/order'])
    const erp = groupKey('erp')
    // two lines join the folded group and the customer, so they are one with a key of its own
    expect(lit(['erp'])).toEqual([erp, `${erp} object/customer`, 'link/from', 'object/complaint', 'object/customer'])
    expect(lit(['erp', 'crm', 'support'])).toEqual([groupKey('crm'), `${groupKey('crm')} ${groupKey('erp')}`, erp, groupKey('support'), 'link/from'].sort())
  })
  test('a way inside one folded group is that group', () => {
    const graph = graphOf(shop())
    expect([...wayIn(foldedOf(graph, groupsOf(graph, 'source'), ['erp']), wayBetween(graph, 'object/order', 'object/invoice')!)]).toEqual([groupKey('erp')])
  })
})

describe('what stands alone', () => {
  const alone = (...entries: Parameters<typeof graphOf>[0]): string[] => [...aloneIn(graphOf(entries, { kinds: GRAPH_KINDS }))].sort()
  test('no link joins it with another one', () => {
    expect(alone(...shop())).toEqual(['object/parking'])
    expect(alone()).toEqual([])
  })
  test('a word about it, or a link to itself, joins it with nothing; the word itself does not stand alone', () => {
    expect(alone(...shop(), entry('word', 'car-park', { about: ['object/parking'] }), link('next-to', 'object/parking', 'object/parking'))).toEqual(['object/parking'])
    expect(alone(...shop(), entry('word', 'weather'), entry('number', 'rain', { about: ['object/gone'] }))).toEqual(['number/rain', 'object/parking', 'word/weather'])
  })
  test('a part belongs to its thing, and the thing stands alone until a link joins it or one of its parts', () => {
    const thing = [entry('thing', 'place', { parts: ['object/parking', 'object/yard'] }), entry('object', 'yard')]
    expect(alone(...shop(), ...thing)).toEqual(['thing/place'])
    expect([...aloneIn(graphOf([...shop(), ...thing], { kinds: GRAPH_KINDS, isApart: true }))]).toEqual(['thing/place'])
    expect(alone(...shop(), ...thing, link('owns', 'object/customer', 'object/yard'))).toEqual([])
  })
  test('as a filter it means the whole map, whatever else is left out', () => {
    const entries = [...shop(), entry('word', 'weather'), entry('number', 'turnover', { about: ['object/order'] })]
    const keys = (filter: Parameters<typeof graphOf>[1]) => graphOf(entries, { ...filter, isAlone: true }).boxes.map(({ key }) => key)
    expect(keys({})).toEqual(['object/parking', 'word/weather'])
    expect(keys({ kinds: ['object'] })).toEqual(['object/parking'])
    // the links and the orders are not shown, but they are in the map
    expect(keys({ kinds: ['number'] })).toEqual([])
    expect(keys({ source: 'crm' })).toEqual([])
    expect(graphOf(entries, { isAlone: true }).lines).toEqual([])
  })
})
