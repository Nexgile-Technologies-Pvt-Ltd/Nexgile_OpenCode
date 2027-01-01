/** What the page Alerts and incidents shows stands in its address: the list with what is searched, one incident, or the form of an agent. */
import { type Asked, INCIDENT_FILTERS } from '../incident-paths'

export { type Asked, incidentPath, incidentsPath, INCIDENT_FILTERS, type IncidentFilter, setUpPath } from '../incident-paths'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export type Place = { kind: 'list' } | { kind: 'incident'; id: string } | { kind: 'add' } | { kind: 'change'; id: string } | { kind: 'nothing' }
/** `rest`: what follows `/agents/incidents/`. */
export function placeOf(rest: string): Place {
  const [first = '', second, ...more] = rest.split('/').filter(Boolean)
  if (first === '') return { kind: 'list' }
  if (first === 'set-up' && more.length === 0) return second === undefined ? { kind: 'add' } : UUID.test(second) ? { kind: 'change', id: second.toLowerCase() } : { kind: 'nothing' }
  return second === undefined && UUID.test(first) ? { kind: 'incident', id: first.toLowerCase() } : { kind: 'nothing' }
}

export function askedOf(search: string): Asked {
  const params = new URLSearchParams(search)
  return { state: INCIDENT_FILTERS.find((one) => one === params.get('state')) ?? 'all', query: (params.get('query') ?? '').slice(0, 200) }
}
