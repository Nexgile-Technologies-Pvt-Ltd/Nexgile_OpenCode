/**
 * Where the pages of the connections are: `areas/finance/connections` for all of them, `connections/all/orders-old` for one, beside the list where the window
 * has room for both, and `connections/new-connection` for whoever wants to add one.
 */
import { areaPath } from '../state/address.ts'

const withQuery = (path: string, query: Readonly<Record<string, string | null | undefined>>): string => {
  const params = new URLSearchParams(Object.entries(query).filter((one): one is [string, string] => typeof one[1] === 'string' && one[1] !== ''))
  return params.size === 0 ? path : `${path}?${params}`
}

/** `find`: what somebody looks for in the list. */
export const connectionsPath = (area: string, find = ''): string => withQuery(areaPath(area, 'connections'), { find })
export const onePath = (area: string, name: string, find = ''): string => withQuery(areaPath(area, 'connections', 'all', name), { find })

export interface Wanted {
  /** Null: the person chooses what it is first. */
  kind?: string
  /** Of the kind `app`: the system of the catalogue. */
  app?: string
  /** Of the kind `document_system`: which one. */
  system?: string
  /** `finance-tests/shop`: the connection whose settings are to be copied. */
  from?: string
}
export const addPath = (area: string, { kind, app, system, from }: Wanted = {}): string => withQuery(areaPath(area, 'connections', 'new-connection'), { kind, app, system, from })
