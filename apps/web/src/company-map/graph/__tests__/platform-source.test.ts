/** The graph as the platform keeps it (GRF-1): what is asked and sent goes through the schemas of the routes, so nothing is tried here that the service would refuse. */
import { expect, test } from 'bun:test'
import { COMPANY_MAP_GRAPH_ROUTES, COMPANY_MAP_OWNER_GONE, type CompanyMapGraph } from '@nexgile/platform-client'
import { type GraphClient, platformSource } from '../platform-source'
import { groupWord, ownerWord, sourceWord } from '../words'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const ANNA = 'person:00000000-0000-4000-8000-000000000101'
const GRAPH: CompanyMapGraph = {
  entries: [{ kind: 'object', id: 'order', title: 'Order', state: 'approved', owner: ANNA, sources: ['erp'] }],
  places: { none: [{ key: 'object/order', x: 8, y: -16 }], source: [{ key: 'group/', x: 0, y: 0 }], area: [], owner: [] },
  people: { [ANNA]: 'Anna Example' }, sources: { erp: 'ERP of Cologne' }, may: { write: true, approve: false },
}
function clientWith(answer: CompanyMapGraph): { client: GraphClient; sent: Array<{ view: string; places: { key: string; x: number; y: number }[] }> } {
  const sent: Array<{ view: string; places: { key: string; x: number; y: number }[] }> = []
  const call = (id: string, { params, body }: { params: unknown; body?: unknown }): Promise<unknown> => {
    expect(params).toEqual({ orgId: ORG })
    if (id === 'companyMapGraph.get') return Promise.resolve(COMPANY_MAP_GRAPH_ROUTES[id].response.parse(answer))
    sent.push(COMPANY_MAP_GRAPH_ROUTES['companyMapGraph.place'].body.parse(body))
    return Promise.resolve(undefined)
  }
  return { client: { call } as unknown as GraphClient, sent }
}

test('an answer of the platform is the graph, with the names of people and of sources', async () => {
  const answer = await platformSource(clientWith(GRAPH).client, ORG).read(new AbortController().signal)
  expect(answer.entries).toEqual(GRAPH.entries)
  expect(answer.mayWrite).toBe(true)
  expect(answer.places.none.get('object/order')).toEqual({ x: 8, y: -16 })
  expect(answer.places.source.get('group/')).toEqual({ x: 0, y: 0 })
  expect(answer.places.owner.size).toBe(0)
  const t = ((key: string) => key) as unknown as Parameters<typeof ownerWord>[0]
  expect([sourceWord('erp', answer.names), sourceWord('crm', answer.names), groupWord(t, 'source', 'erp', answer.names), ownerWord(t, ANNA, answer.names)]).toEqual(['ERP of Cologne', 'crm', 'ERP of Cologne', 'Anna Example'])
  // an account that was deleted has no name, and nobody reads an id
  expect(ownerWord(t, 'person:00000000-0000-4000-8000-000000000999', answer.names)).toBe('companyMap.card.ownerGone')
  expect(ownerWord(t, 'person:anna@acme.test', answer.names)).toBe('anna@acme.test')
})

test('whoever has no name any more is one in the graph: two accounts that were deleted make one group and one choice', async () => {
  const [one, two] = ['person:00000000-0000-4000-8000-000000000998', 'person:00000000-0000-4000-8000-000000000999']
  const order = GRAPH.entries[0]!
  const graph = { ...GRAPH, entries: [{ ...order, owner: one }, { ...order, id: 'invoice', owner: two }, { ...order, id: 'customer' }] }
  const { entries, names } = await platformSource(clientWith(graph).client, ORG).read(new AbortController().signal)
  expect(entries.map(({ owner }) => owner)).toEqual([COMPANY_MAP_OWNER_GONE, COMPANY_MAP_OWNER_GONE, ANNA])
  const t = ((key: string) => key) as unknown as Parameters<typeof ownerWord>[0]
  expect([ownerWord(t, COMPANY_MAP_OWNER_GONE, names), groupWord(t, 'owner', COMPANY_MAP_OWNER_GONE, names)]).toEqual(['companyMap.card.ownerGone', 'companyMap.card.ownerGone'])
})

test('places go in one order, as whole numbers, 2,000 at once, and what no request takes is left out', async () => {
  const { client, sent } = clientWith(GRAPH)
  const places = new Map([...Array(2_500).keys()].map((n) => [`object/o-${String(n).padStart(4, '0')}`, { x: n + 0.4, y: 7 - n }] as const).reverse())
  await platformSource(client, ORG).keep('none', new Map([...places, [`group/${'x'.repeat(300)}`, { x: 0, y: 0 }], ['object/far', { x: 2_000_000, y: 0 }], ['object/nowhere', { x: NaN, y: 0 }]]))
  expect(sent.map(({ view, places: { length } }) => [view, length])).toEqual([['none', 2_000], ['none', 500]])
  expect(sent[0]!.places.slice(0, 2)).toEqual([{ key: 'object/o-0000', x: 0, y: 7 }, { key: 'object/o-0001', x: 1, y: 6 }])
})

test('of a large map the answer is short; the rest is asked for by its keys, with what stands around it, and words are looked for by the service', async () => {
  const asked: Array<{ id: string; query: unknown }> = []
  const { people, sources, places, entries } = GRAPH
  const call = (id: keyof typeof COMPANY_MAP_GRAPH_ROUTES, { query }: { query?: unknown }): Promise<unknown> => {
    asked.push({ id, query })
    if (id === 'companyMapGraph.find') return Promise.resolve(COMPANY_MAP_GRAPH_ROUTES[id].response.parse({ keys: ['object/order'] }))
    if (id === 'companyMapGraph.parts') return Promise.resolve(COMPANY_MAP_GRAPH_ROUTES[id].response.parse({ entries, places, people, sources, more: true }))
    return Promise.resolve(COMPANY_MAP_GRAPH_ROUTES['companyMapGraph.get'].response.parse({ ...GRAPH, short: true, beside: { entries: 2, waiting: 1 } }))
  }
  const [source, { signal }] = [platformSource({ call } as unknown as GraphClient, ORG), new AbortController()]
  expect(await source.read(signal)).toMatchObject({ isShort: true, beside: { entries: 2, waiting: 1 } })
  const part = await source.parts!(['object/order', 'number/sales'], true, signal)
  expect([part.entries, part.isMore, part.names?.['source:erp'], part.places.none.get('object/order')]).toEqual([entries, true, 'ERP of Cologne', { x: 8, y: -16 }])
  await source.parts!(['object/order'], false, signal)
  expect(await source.find!('net amount', signal)).toEqual(['object/order'])
  // what is asked goes through the schemas of the routes: nothing that the service would refuse
  for (const { id, query } of asked.slice(1)) (COMPANY_MAP_GRAPH_ROUTES[id as 'companyMapGraph.parts'].query).parse(query)
  expect(asked.slice(1).map(({ query }) => query)).toEqual([{ of: 'object/order,number/sales', near: 'true' }, { of: 'object/order' }, { words: 'net amount' }])
})
