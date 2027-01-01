import { describe, expect, test } from 'bun:test'
import { foldedOf, type Graph, graphOf, groupKey, groupsOf } from '../index.ts'
import { company, entry, link } from './given.ts'

const shop = (): Graph => graphOf([
  entry('object', 'customer', { sources: ['crm'] }), entry('object', 'contact', { sources: ['crm'] }), entry('object', 'order', { sources: ['erp'] }), entry('object', 'invoice', { sources: ['erp'] }),
  link('placed', 'object/order', 'object/customer'), link('billed', 'object/order', 'object/invoice'), link('goes', 'object/invoice', 'object/customer', { state: 'draft' }), link('works', 'object/contact', 'object/customer'),
])
describe('folded groups', () => {
  test('nothing is folded: everything stands as it is', () => {
    const graph = shop()
    const { boxes, lines, groups } = foldedOf(graph, groupsOf(graph, 'source'), [])
    expect(boxes).toEqual(graph.boxes)
    expect(lines.map(({ key, count }) => [key, count])).toEqual(graph.lines.map(({ key }) => [key, 1]))
    expect(groups.map(({ name, isFolded }) => [name, isFolded])).toEqual([['crm', false], ['erp', false]])
  })
  test('a folded group is one end of its lines, and those to the same box are one with a number', () => {
    const graph = shop()
    const { boxes, lines } = foldedOf(graph, groupsOf(graph, 'source'), ['erp'])
    expect(boxes.map(({ key }) => key)).toEqual(['object/contact', 'object/customer'])
    // the line inside the folded group is gone; the one between two open boxes stays as it is
    expect(lines.map(({ from, to, count, state, kind }) => ({ from, to, count, state, kind }))).toEqual([
      { from: 'object/contact', to: 'object/customer', count: 1, state: 'approved', kind: 'link' },
      { from: groupKey('erp'), to: 'object/customer', count: 2, state: 'approved', kind: 'link' },
    ])
  })
  test('the only line to another box keeps its word and leads to its entry', () => {
    const graph = graphOf([entry('object', 'customer', { sources: ['crm'] }), entry('object', 'order', { sources: ['erp'] }), link('placed', 'object/order', 'object/customer')])
    const [line] = foldedOf(graph, groupsOf(graph, 'source'), ['erp']).lines
    expect(line).toMatchObject({ key: 'link/placed', word: 'placed', count: 1, entry: { id: 'placed' } })
  })
  test('two folded groups have one line between them, whichever way the lines go', () => {
    const graph = graphOf([entry('object', 'customer', { sources: ['crm'] }), entry('object', 'order', { sources: ['erp'] }), link('a', 'object/order', 'object/customer', { state: 'draft' }), link('b', 'object/customer', 'object/order', { state: 'draft' })])
    const { boxes, lines } = foldedOf(graph, groupsOf(graph, 'source'), ['erp', 'crm'])
    expect(boxes).toEqual([])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ count: 2, state: 'draft', from: groupKey('erp'), to: groupKey('crm') })
    expect(lines[0]!.word).toBeUndefined()
  })
  test('a group that is not there folds nothing, and the one without a name can be folded', () => {
    const graph = graphOf([entry('object', 'customer', { sources: [] }), entry('object', 'order', { sources: ['erp'] })])
    expect(foldedOf(graph, groupsOf(graph, 'source'), ['sap']).boxes).toHaveLength(2)
    expect(foldedOf(graph, groupsOf(graph, 'source'), ['']).boxes.map(({ key }) => key)).toEqual(['object/order'])
  })
  test('nothing ends in the empty and no line counts double, in a large map with any groups folded', () => {
    const graph = graphOf(company(600, 3))
    for (const by of ['source', 'area', 'owner'] as const) {
      const groups = groupsOf(graph, by)
      const folded = groups.filter((_, i) => i % 2 === 0).map(({ name }) => name)
      const { boxes, groups: all, lines } = foldedOf(graph, groups, folded)
      const there = new Set([...boxes.map(({ key }) => key), ...all.filter(({ isFolded }) => isFolded).map(({ key }) => key)])
      expect(lines.every(({ from, to }) => there.has(from) && there.has(to))).toBe(true)
      expect(boxes.length + all.filter(({ isFolded }) => isFolded).reduce((sum, { boxes: inside }) => sum + inside.length, 0)).toBe(graph.boxes.length)
      const home = new Map(all.flatMap(({ key, isFolded, boxes: inside }) => (isFolded ? inside.map((box) => [box.key, key] as const) : [])))
      expect(lines.reduce((sum, { count }) => sum + count, 0)).toBe(graph.lines.filter(({ from, to }) => !home.has(from) || home.get(from) !== home.get(to)).length)
    }
  })
})
