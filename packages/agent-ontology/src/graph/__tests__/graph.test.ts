import { describe, expect, test } from 'bun:test'
import { graphEntryOf, graphKey } from '../entry.ts'
import { entriesIn, findIn, GRAPH_KINDS, type Graph, graphOf, groupsOf, linesAt } from '../index.ts'
import { company, entry, figures, link } from './given.ts'

const keys = ({ boxes }: Graph): string[] => boxes.map(({ key }) => key)
const ends = ({ lines }: Graph): string[] => lines.map(({ from, to, word }) => `${from} ${word ?? '>'} ${to}`)

describe('an entry of the map, as the graph needs it', () => {
  test('an object has its source, its table and its fields, the key first', () => {
    const order = figures().find(({ kind, id }) => kind === 'object' && id === 'order')!
    expect(order).toMatchObject({ title: 'Orders', state: 'approved', owner: 'role:sales-head', sources: ['warehouse'], place: 'trade.orders', also: ['sales orders'] })
    expect(order.fields![0]).toEqual({ name: 'order_no', title: 'Order number', type: 'string', isKey: true })
    expect(order.fields!.find(({ name }) => name === 'net_amount')!.type).toBe('money')
    expect(order.fields!.find(({ name }) => name === 'sales_person')!.isPersonal).toBe(true)
  })
  test('nothing of it but names: no condition, no description, no value of a row', () => {
    const text = JSON.stringify(figures())
    for (const word of ['DACH', 'person.email', 'cancelled', 'What a customer has ordered', 'net_amt', '1486.38']) expect(text).not.toContain(word)
  })
  test('what a person has said has no source', () => {
    expect(figures().find(({ id }) => id === 'average-order')).toMatchObject({ kind: 'number', sources: [], about: ['object/order'], unit: 'EUR' })
  })
  test('a link names things or objects', () => {
    const of = (from: unknown, to: unknown) => graphEntryOf({ kind: 'link', state: 'draft', content: { id: 'a', title: 'belongs to', from, to } })
    expect(of({ thing: 'customer' }, { object: 'order', fields: ['no'] })).toMatchObject({ from: 'thing/customer', to: 'object/order' })
  })
  test('a thing stands in the sources of its parts, and a word is about what it stands for', () => {
    const all = new Map(figures('one-customer').map((one) => [graphKey(one), one]))
    expect(all.get('thing/customer')).toMatchObject({ parts: ['object/account', 'object/kna1', 'object/client'], sources: ['crm', 'erp', 'support'] })
    expect(all.get('thing/order-line')).toMatchObject({ parts: ['object/order-line', 'object/parcel'], sources: ['erp', 'freight'] })
    expect(all.get('word/customer')).toMatchObject({ about: ['thing/customer'], also: ['client', 'buyer'] })
    expect(all.get('word/turnover')).toMatchObject({ about: ['number/turnover'] })
  })
  test('the source that says which there are comes first', () => {
    const thing = (leading?: string) => graphEntryOf({ kind: 'thing', state: 'approved', content: { id: 'c', title: 'Customer', ...(leading && { leading }), in: { crm: { source: 'crm', object: 'a' }, erp: { source: 'erp', object: 'b' }, desk: { source: 'support', object: 'd' } } } })?.sources
    expect([thing('erp'), thing(), thing('nobody')]).toEqual([['erp', 'crm', 'support'], ['crm', 'erp', 'support'], ['crm', 'erp', 'support']])
  })
  test('a draft may miss anything, and may have anything', () => {
    for (const kind of GRAPH_KINDS) {
      for (const odd of [undefined, null, 7, 'x', [], [null, 7, {}], {}, { a: null }]) {
        const made = graphEntryOf({ kind, state: 'draft', content: { id: 'a', title: '', from: odd, to: odd, in: odd, stands_for: odd, fields: odd, key: odd, source: odd, also: odd, object: odd, call: odd, questions: odd, owner: odd, table: odd } as never })!
        expect(made).toMatchObject({ kind, id: 'a', title: 'a', state: 'draft' })
        expect(() => graphOf([made])).not.toThrow()
      }
    }
  })
  test('the variant of a rule does not stand in it', () => expect(graphEntryOf({ kind: 'variant', state: 'draft', content: { id: 'a', title: 'a' } })).toBeNull())
})

describe('the graph', () => {
  test('the example: six objects, six numbers, and every line between two of them', () => {
    const graph = graphOf(figures())
    expect(graph.boxes.filter(({ kind }) => kind === 'object')).toHaveLength(6)
    expect(graph.boxes.filter(({ kind }) => kind === 'number')).toHaveLength(6)
    expect(ends(graph)).toContain('object/complaint is about the order object/order')
    expect(ends(graph)).toContain('number/average-order > object/order')
    expect(entriesIn(graph)).toBe(18)
  })
  test('a line stands there only when both of its ends do, whatever is left out', () => {
    const entries = company(300)
    for (const filter of [{}, { kinds: ['object', 'link'] as const }, { source: 'CRM' }, { area: 'Sales' }, { states: ['draft'] as const }, { owner: 'role:sales-head', isApart: true }, { kinds: [] }]) {
      const graph = graphOf(entries, filter)
      const there = new Set(keys(graph))
      for (const { from, to } of graph.lines) expect(there.has(from) && there.has(to)).toBe(true)
      expect(there.size).toBe(graph.boxes.length)
    }
    // the entry at the other end is not among those that came: nothing says that there is one
    expect(graphOf([entry('object', 'a'), link('l', 'object/a', 'object/secret')]).lines).toEqual([])
    expect(JSON.stringify(graphOf([entry('object', 'a'), link('l', 'object/a', 'object/secret')]))).not.toContain('secret')
  })
  test('the same entries in another order give the same graph', () => {
    const entries = company(200)
    expect(graphOf(entries.toReversed())).toEqual(graphOf(entries))
  })
  test('the objects of a thing stand in its box, and their lines begin there', () => {
    const entries = [entry('thing', 'customer', { parts: ['object/crm', 'object/erp'] }), entry('object', 'crm', { sources: ['CRM'] }), entry('object', 'erp', { sources: ['ERP'] }), entry('object', 'order', { sources: ['ERP'] }), link('placed', 'object/order', 'object/erp')]
    const graph = graphOf(entries)
    expect(keys(graph)).toEqual(['object/order', 'thing/customer'])
    expect(graph.boxes[1]).toMatchObject({ sources: ['CRM', 'ERP'], parts: [{ id: 'crm' }, { id: 'erp' }] })
    expect(ends(graph)).toEqual(['object/order placed thing/customer'])
    expect(entriesIn(graph)).toBe(5)
    const apart = graphOf(entries, { isApart: true })
    expect(keys(apart)).toEqual(['object/crm', 'object/erp', 'object/order', 'thing/customer'])
    expect(ends(apart)).toEqual(['object/order placed object/erp', 'thing/customer > object/crm', 'thing/customer > object/erp'])
    // without things in the picture their objects stand there again
    expect(keys(graphOf(entries, { kinds: ['object', 'link'] }))).toEqual(['object/crm', 'object/erp', 'object/order'])
  })
  test('an object that two things claim stands by itself, with a line to both', () => {
    const graph = graphOf([entry('thing', 'a', { parts: ['object/x'] }), entry('thing', 'b', { parts: ['object/x'] }), entry('object', 'x')])
    expect(keys(graph)).toEqual(['object/x', 'thing/a', 'thing/b'])
    expect(ends(graph)).toEqual(['thing/a > object/x', 'thing/b > object/x'])
  })
  test('two links between the same two, both ways, and one from a thing to itself', () => {
    const graph = graphOf([entry('object', 'a'), entry('object', 'b'), link('one', 'object/a', 'object/b'), link('two', 'object/b', 'object/a'), link('self', 'object/a', 'object/a')])
    expect(graph.lines.map(({ key, nth, of }) => [key, nth, of])).toEqual([['link/one', 0, 2], ['link/self', 0, 1], ['link/two', 1, 2]])
  })
  test('nothing, one, and 60 links at one thing', () => {
    expect(graphOf([])).toEqual({ boxes: [], lines: [] })
    expect(graphOf([entry('object', 'a')])).toMatchObject({ boxes: [{ key: 'object/a' }], lines: [] })
    const star = Array.from({ length: 60 }, (_, i) => [entry('object', `o${i}`), link(`l${i}`, `object/o${i}`, 'object/a')]).flat()
    expect(graphOf([entry('object', 'a'), ...star]).lines).toHaveLength(60)
  })
})

describe('groups', () => {
  test('each box is in one group only, and none is lost', () => {
    const graph = graphOf(company(400))
    for (const by of ['source', 'area', 'owner'] as const) {
      const inside = groupsOf(graph, by).flatMap(({ boxes }) => boxes.map(({ key }) => key))
      expect(inside.toSorted()).toEqual(keys(graph))
    }
  })
  test('what stands in several sources is in the group of the one that leads, whatever else is shown', () => {
    const entries = [entry('thing', 'customer', { sources: ['CRM', 'ERP'], parts: ['object/erp'] }), entry('object', 'erp', { sources: ['ERP'] }), entry('object', 'order', { sources: ['ERP'] }), entry('object', 'invoice', { sources: ['ERP'] })]
    const group = (graph: Graph) => groupsOf(graph, 'source').find(({ boxes }) => boxes.some(({ key }) => key === 'thing/customer'))?.name
    expect([graphOf(entries), graphOf(entries, { kinds: ['thing'] }), graphOf(entries, { isApart: true, kinds: GRAPH_KINDS })].map(group)).toEqual(['CRM', 'CRM', 'CRM'])
  })
  test('those without one come last', () => {
    const graph = graphOf([entry('object', 'a'), entry('object', 'b'), entry('object', 'c', { area: 'Sales' })])
    expect(groupsOf(graph, 'area').map(({ name, boxes }) => [name, boxes.length])).toEqual([['Sales', 1], ['', 2]])
  })
})

describe('finding', () => {
  const graph = graphOf([entry('object', 'customer', { title: 'Kunde', also: ['Customer', 'Client'] }), entry('object', 'pricing', { title: 'Customer prices' }), entry('thing', 'street', { title: 'Straße', parts: ['object/road'] }), entry('object', 'road', { title: 'Road of a customer' }), link('l', 'object/pricing', 'object/customer', { title: 'is for a customer' })])
  const titles = (query: string): string[] => findIn(graph, query).map(({ entry: { title } }) => title)
  test('the best first, also by other words, and a link after what it joins', () => expect(titles('customer')).toEqual(['Customer prices', 'Road of a customer', 'is for a customer', 'Kunde']))
  test('capitals, accents and ß do not matter', () => expect([titles('STRASSE'), titles('kúnde')]).toEqual([['Straße'], ['Kunde']]))
  test('a part leads to its thing', () => expect(findIn(graph, 'road of')[0]).toMatchObject({ key: 'thing/street', entry: { id: 'road' } }))
  test('nothing typed finds nothing', () => expect(titles('  ')).toEqual([]))
})

test('from a complaint one sees the way to an order', () => {
  const graph = graphOf(figures())
  expect(linesAt(graph, 'object/complaint').map(({ line, other, isOut }) => [line.word, graphKey(other.entry), isOut])).toContainEqual(['is about the order', 'object/order', true])
})
