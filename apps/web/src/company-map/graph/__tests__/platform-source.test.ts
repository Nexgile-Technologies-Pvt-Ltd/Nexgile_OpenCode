/** The graph as the platform keeps it (GRF-1): what is asked and sent goes through the schemas of the routes, so nothing is tried here that the service would refuse. */
import { expect, test } from 'bun:test'
import { COMPANY_MAP_GRAPH_ROUTES, type CompanyMapGraph } from '@nexgile/platform-client'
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

test('places go in one order, as whole numbers, 2,000 at once, and what no request takes is left out', async () => {
  const { client, sent } = clientWith(GRAPH)
  const places = new Map([...Array(2_500).keys()].map((n) => [`object/o-${String(n).padStart(4, '0')}`, { x: n + 0.4, y: 7 - n }] as const).reverse())
  await platformSource(client, ORG).keep('none', new Map([...places, [`group/${'x'.repeat(300)}`, { x: 0, y: 0 }], ['object/far', { x: 2_000_000, y: 0 }], ['object/nowhere', { x: NaN, y: 0 }]]))
  expect(sent.map(({ view, places: { length } }) => [view, length])).toEqual([['none', 2_000], ['none', 500]])
  expect(sent[0]!.places.slice(0, 2)).toEqual([{ key: 'object/o-0000', x: 0, y: 7 }, { key: 'object/o-0001', x: 1, y: 6 }])
})
