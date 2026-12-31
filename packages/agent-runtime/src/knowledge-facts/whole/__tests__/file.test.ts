import { describe, expect, test } from 'bun:test'
import { attributeOf, childrenOf, readXml, type XmlElement } from '@nexgile/agent-spec/xml'
import type { FactRow } from '../../../store/index.ts'
import { ofFewDocuments, type SavedFacts } from '../desk.ts'
import { savedAsGraphMl, savedAsJson } from '../file.ts'

const AT = new Date('2031-05-06T07:08:09.000Z')
const side = (id: number, kind: string, main: string, name = main) => ({ id: String(id), kind, name, main })
const fact = (id: number, from: FactRow['from'], to: FactRow['to'], more: Partial<FactRow> = {}): FactRow => ({
  id: String(id), from, link: 'built_into', to, words: `The words of ${id}.`, part: 1, place: 'Page 3', state: 'approved', byRule: false, decidedBy: 'eddie', decidedAt: AT, sure: 90, foundAt: AT,
  document: { name: 'hand:list', title: 'The "list" <of> parts & units', about: {} as FactRow['document']['about'], version: 2 }, ...more,
})
const saved = (pages: FactRow[][], notAsked: string[] = []): SavedFacts => ({
  base: { id: 'plant', title: 'Plant & hall' }, version: 4, count: pages.flat().length, at: AT, notAsked: () => notAsked,
  map: { kinds: [{ id: 'part', title: 'Part', about: 'x' }, { id: 'unit', title: 'Unit', about: '' }], links: [{ id: 'built_into', title: 'is built into', back: 'contains', from: 'part', to: 'unit', one: null, about: '' }], trusted: [] },
  async *pages() { yield* pages },
})
const whole = async (pieces: AsyncGenerator<string>): Promise<string> => (await Array.fromAsync(pieces)).join('')

const PAGES = [
  [fact(1, side(10, 'part', 'P-10'), side(20, 'unit', 'U-1')), fact(2, side(10, 'part', 'P-10', 'p 10'), side(21, 'unit', 'U-2'))],
  [fact(3, side(11, 'part', '<P>&"11"', 'P\u0001-11'), side(20, 'unit', 'U-1', 'Unit 1'), { words: 'Two\nlines \u0007 and a -- sign ]]> 🛠️', sure: null, byRule: true, state: 'draft' })],
]

describe('The facts as a file', () => {
  test('as JSON: each fact with its words, and each thing once with all its names', async () => {
    const file = JSON.parse(await whole(savedAsJson(saved(PAGES))))
    expect(file).toMatchObject({
      format: 'nexgile.facts/v1', base: { id: 'plant', title: 'Plant & hall' }, version: 4, savedAt: AT.toISOString(), count: 3, notAsked: [],
      kinds: [{ id: 'part', title: 'Part' }, { id: 'unit', title: 'Unit' }], links: [{ id: 'built_into', title: 'is built into', back: 'contains', from: 'part', to: 'unit' }],
    })
    expect(file.things).toEqual([{ id: '10', kind: 'part', name: 'P-10', also: ['p 10'] }, { id: '20', kind: 'unit', name: 'U-1', also: ['Unit 1'] }, { id: '21', kind: 'unit', name: 'U-2', also: [] }, { id: '11', kind: 'part', name: '<P>&"11"', also: ['P\u0001-11'] }])
    expect(file.facts).toHaveLength(3)
    expect(file.facts[2]).toEqual({
      id: '3', from: '11', link: 'built_into', to: '20', words: 'Two\nlines \u0007 and a -- sign ]]> 🛠️', place: 'Page 3', state: 'draft', byRule: true, sure: null, foundAt: AT.toISOString(), document: { name: 'hand:list', title: 'The "list" <of> parts & units', version: 2 },
    })
  })

  const dataOf = (element: XmlElement) => Object.fromEntries(childrenOf(element, 'data').map((one) => [attributeOf(one, 'key'), one.text]))
  test('as GraphML: a node for each thing before the first edge that needs it, and signs that XML does not have are gone', async () => {
    const read = readXml(await whole(savedAsGraphMl(saved(PAGES))))
    if (!read.ok) throw new Error(`${read.why} in line ${read.line}`)
    const [graph] = childrenOf(read.root, 'graph', 'http://graphml.graphdrawing.org/xmlns')
    expect(attributeOf(graph!, 'edgedefault')).toBe('directed')
    const seen = new Set<string>()
    for (const one of graph!.children) {
      if (one.name === 'node') seen.add(attributeOf(one, 'id')!)
      else expect([attributeOf(one, 'source'), attributeOf(one, 'target')].every((end) => seen.has(end!))).toBe(true)
    }
    expect(seen).toEqual(new Set(['t10', 't20', 't21', 't11']))
    const [nodes, edges] = [childrenOf(graph!, 'node'), childrenOf(graph!, 'edge')]
    expect(nodes.map(dataOf)).toEqual([{ name: 'P-10', kind: 'Part' }, { name: 'U-1', kind: 'Unit' }, { name: 'U-2', kind: 'Unit' }, { name: '<P>&"11"', kind: 'Part' }])
    expect(dataOf(edges[0]!)).toEqual({ label: 'is built into', link: 'built_into', words: 'The words of 1.', document: 'hand:list', title: 'The "list" <of> parts & units', version: '2', place: 'Page 3', state: 'approved', by_rule: 'false', sure: '90', found_at: AT.toISOString() })
    expect(dataOf(edges[2]!)).toMatchObject({ words: 'Two\nlines \ufffd and a -- sign ]]> 🛠️', by_rule: 'true', state: 'draft' })
    expect(dataOf(edges[2]!)).not.toHaveProperty('sure')
    // each value has a key that says its type
    const keys = childrenOf(read.root, 'key').map((one) => attributeOf(one, 'id'))
    expect([...nodes, ...edges].flatMap((one) => Object.keys(dataOf(one))).every((key) => keys.includes(key))).toBe(true)
  })

  test('a page ends before it names more documents of another system than that one is asked for at once', () => {
    const rows = (system: string, count: number) => Array.from({ length: count }, (_, at) => fact(at + 1, side(10, 'part', 'P'), side(20, 'unit', 'U'), { document: { ...PAGES[0]![0]!.document, name: `${system}${Math.floor(at / 2)}` } }))
    expect(ofFewDocuments(rows('hand:', 1_000))).toHaveLength(1_000)
    expect(ofFewDocuments(rows('sharepoint:', 400))).toHaveLength(400)
    expect(ofFewDocuments(rows('sharepoint:', 401))).toHaveLength(400)
    expect(ofFewDocuments([])).toEqual([])
  })

  test('without a fact, and with a source that nobody could ask, both are whole files', async () => {
    const titles = ['IT Service -- "Guides" & more']
    expect(JSON.parse(await whole(savedAsJson(saved([], titles))))).toMatchObject({ count: 0, facts: [], things: [], notAsked: titles })
    const written = await whole(savedAsGraphMl(saved([], titles)))
    expect(readXml(written).ok).toBe(true)
    expect(written).toContain('<!-- Something can be missing.')
  })
})
