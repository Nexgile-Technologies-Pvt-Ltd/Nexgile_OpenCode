/** The graph of the company map as the platform keeps it (GRF-1): what this person may see of it, and the places of the boxes, which are for everybody. */
import { COMPANY_MAP_GRAPH_LIMITS as L, type CompanyMapGraphPlace, type COMPANY_MAP_GRAPH_ROUTES, type PlatformClient } from '@nexgile/platform-client'
import { hearMap, type EventsClient } from '../live'
import type { GraphSource, Places } from './source'

export type GraphClient = Pick<PlatformClient<typeof COMPANY_MAP_GRAPH_ROUTES>, 'call'> & EventsClient

const isNear = (value: number): boolean => Math.abs(value) <= L.far
/** In one order, so that two people who keep the same places do not wait for each other. What no request takes, such as a group with a very long name, finds its place by itself each time. */
const toKeep = (places: Places): CompanyMapGraphPlace[] =>
  [...places].map(([key, { x, y }]) => ({ key, x: Math.round(x), y: Math.round(y) })).filter(({ key, x, y }) => key.length <= L.keyChars && isNear(x) && isNear(y)).sort((a, b) => (a.key < b.key ? -1 : 1))

const placesOf = (kept: readonly CompanyMapGraphPlace[]): Places => new Map(kept.map(({ key, x, y }) => [key, { x, y }]))

export function platformSource(client: GraphClient, orgId: string): GraphSource {
  const params = { orgId }
  return {
    async read(signal) {
      const { entries, places, people, sources, may } = await client.call('companyMapGraph.get', { params }, { signal })
      return {
        entries, mayWrite: may.write, names: { ...people, ...Object.fromEntries(Object.entries(sources).map(([key, name]) => [`source:${key}`, name])) },
        places: { none: placesOf(places.none), source: placesOf(places.source), area: placesOf(places.area), owner: placesOf(places.owner) },
      }
    },
    async keep(view, places) {
      const all = toKeep(places)
      for (let from = 0; from < all.length; from += L.places) await client.call('companyMapGraph.place', { params, body: { view, places: all.slice(from, from + L.places) } })
    },
    hear: (onChange) => hearMap(client, orgId, onChange),
  }
}
