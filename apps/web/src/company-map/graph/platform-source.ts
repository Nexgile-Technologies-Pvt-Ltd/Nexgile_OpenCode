/** The graph of the company map as the platform keeps it (GRF-1): what this person may see of it, and the places of the boxes, which are for everybody. */
import { COMPANY_MAP_GRAPH_KINDS as KINDS, COMPANY_MAP_GRAPH_LIMITS as L, type CompanyMapGraph, type CompanyMapGraphPlace, type COMPANY_MAP_GRAPH_ROUTES, type PlatformClient } from '@nexgile/platform-client'
import { hearLine, hearMap, type EventsClient } from '../live'
import type { GraphSource, MapAnswer, Places } from './source'
import { ownerOf } from './words'

export type GraphClient = Pick<PlatformClient<typeof COMPANY_MAP_GRAPH_ROUTES>, 'call'> & EventsClient

const isNear = (value: number): boolean => Math.abs(value) <= L.far
/** In one order, so that two people who keep the same places do not wait for each other. What no request takes, such as a group with a very long name, finds its place by itself each time. */
const toKeep = (places: Places): CompanyMapGraphPlace[] =>
  [...places].map(([key, { x, y }]) => ({ key, x: Math.round(x), y: Math.round(y) })).filter(({ key, x, y }) => key.length <= L.keyChars && isNear(x) && isNear(y)).sort((a, b) => (a.key < b.key ? -1 : 1))

const placesOf = (kept: readonly CompanyMapGraphPlace[]): Places => new Map(kept.map(({ key, x, y }) => [key, { x, y }]))

const said = ({ entries, places, people, sources }: Pick<CompanyMapGraph, 'entries' | 'places' | 'people' | 'sources'>): Pick<MapAnswer, 'entries' | 'places' | 'names'> => ({
  entries: entries.map((entry) => (entry.owner ? { ...entry, owner: ownerOf(entry.owner, people) } : entry)),
  names: { ...people, ...Object.fromEntries(Object.entries(sources).map(([key, name]) => [`source:${key}`, name])) },
  places: { none: placesOf(places.none), source: placesOf(places.source), area: placesOf(places.area), owner: placesOf(places.owner) },
})

export function platformSource(client: GraphClient, orgId: string): GraphSource {
  const params = { orgId }
  return {
    async read(signal) {
      const { may, short, beside, ...graph } = await client.call('companyMapGraph.get', { params }, { signal })
      return { ...said(graph), mayWrite: may.write, mayApprove: may.approve, ...(short && { isShort: true }), ...(beside && { beside }) }
    },
    async parts(keys, isNear, signal) {
      const { more, ...graph } = await client.call('companyMapGraph.parts', { params, query: { of: keys.join(','), ...(isNear && { near: 'true' as const }) } }, { signal })
      return { ...said(graph), ...(more && { isMore: true }) }
    },
    find: async (words, signal) => (await client.call('companyMapGraph.find', { params, query: { words } }, { signal })).keys,
    async keep(view, places) {
      const all = toKeep(places)
      for (let from = 0; from < all.length; from += L.places) await client.call('companyMapGraph.place', { params, body: { view, places: all.slice(from, from + L.places) } })
    },
    lookers: {
      say: ({ entry, ...here }) => client.call('companyMapGraph.here', { params, body: { ...here, entry: entry !== null && entry.length <= L.keyChars ? entry : null } }),
      hear: (listener) => hearLine(client, orgId, listener),
    },
    // an entry of another kind, such as the rule that matches two lists, does not stand in the graph
    hear: (onChange) => hearMap(client, orgId, (event) => { if (event.type === 'map') onChange(null); else if ((KINDS as readonly string[]).includes(event.kind)) onChange(`${event.kind}/${event.id}`) }),
  }
}
