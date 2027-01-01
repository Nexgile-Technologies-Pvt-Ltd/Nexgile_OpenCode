/** One thing with what goes with it, for a phone (GRF-4). How it is pressed: `apps/web/e2e/company-map-graph.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { type Graph, type GraphEntry, graphOf } from '@nexgile/agent-ontology/graph'
import { company, EXAMPLE } from '../../../dev/map-sample'
import { aroundOf, middleOf, type Neighbour } from '../around'

const graph = graphOf(EXAMPLE)
const keys = (all: readonly Neighbour[]): string[] => all.map(({ box }) => box.key)
const around = (middle: string, of: Graph = graph) => {
  const { above, below, loops } = aroundOf(of, middle)!
  return { above: keys(above), below: keys(below), loops: loops.map(({ key }) => key) }
}
const link = (id: string, from: string, to: string): GraphEntry => ({ kind: 'link', id, title: id, state: 'approved', sources: ['ERP'], from, to })

describe('what stands around one thing', () => {
  test('above it what leads to it, below it what it leads to, and then the numbers and words about it', () => {
    expect(around('object/order')).toEqual({ above: [], below: ['thing/customer', 'object/invoice', 'object/product', 'number/turnover'], loops: [] })
    expect(around('object/invoice')).toEqual({ above: ['object/order'], below: ['thing/customer'], loops: [] })
    expect(around('thing/customer').above).toEqual(['object/complaint', 'object/contract', 'object/invoice', 'object/order'])
    expect(aroundOf(graph, 'object/invoice')!.above[0]!.links.map(({ key }) => key)).toEqual(['link/billed-as'])
    expect(aroundOf(graph, 'object/order')!.below[3]!.links).toEqual([])
  })
  test('something with links in both directions stands there once, with each of them, and a link to itself stands with the middle', () => {
    const both = graphOf([...EXAMPLE, link('back', 'object/invoice', 'object/order'), link('again', 'object/order', 'object/invoice'), link('follows', 'object/order', 'object/order')])
    expect(around('object/order', both)).toEqual({ above: ['object/invoice'], below: ['thing/customer', 'object/product', 'number/turnover'], loops: ['link/follows'] })
    expect(aroundOf(both, 'object/order')!.above[0]!.links.map(({ key }) => key).sort()).toEqual(['link/again', 'link/back', 'link/billed-as'])
  })
  test('shows from everywhere the same lines as the whole map: nothing is missing and nothing is made up', () => {
    for (const one of [graph, graphOf(company(200))]) {
      const seen = new Map<string, number>()
      for (const { key } of one.boxes) {
        const { above, below, loops } = aroundOf(one, key)!
        for (const line of [...[...above, ...below].flatMap(({ links }) => links), ...loops]) seen.set(line.key, (seen.get(line.key) ?? 0) + 1)
        expect(new Set(keys([...above, ...below]))).toEqual(new Set(one.lines.filter(({ from, to }) => from !== to && (from === key || to === key)).map(({ from, to }) => (from === key ? to : from))))
      }
      for (const line of one.lines) if (line.kind === 'link') expect(seen.get(line.key)).toBe(line.from === line.to ? 1 : 2)
    }
  })
  test('is nothing for what is not in the picture', () => {
    expect(aroundOf(graph, 'object/nothing')).toBeNull()
    expect(aroundOf(graphOf([]), 'object/order')).toBeNull()
  })
})

describe('which one stands in the middle', () => {
  test('what is open, and a part stands in the thing that it belongs to', () => {
    expect(middleOf(graph, 'object/product', 'object/order')).toBe('object/product')
    expect(middleOf(graph, 'object/crm-account', null)).toBe('thing/customer')
  })
  test('of a link the end at which somebody is already', () => {
    expect(middleOf(graph, 'link/billed-as', null)).toBe('object/order')
    expect(middleOf(graph, 'link/billed-as', 'object/order')).toBe('object/order')
    expect(middleOf(graph, 'link/billed-as', 'object/invoice')).toBe('object/invoice')
  })
  test('with nothing open what stood there last, as long as it is there, and else what most hangs on', () => {
    expect(middleOf(graph, null, 'object/product')).toBe('object/product')
    expect(middleOf(graph, 'object/gone', 'object/product')).toBe('object/product')
    expect(middleOf(graph, null, 'object/gone')).toBe('thing/customer')
    expect(middleOf(graph, null, null)).toBe('thing/customer')
    expect(middleOf(graphOf([]), null, null)).toBeNull()
  })
})
