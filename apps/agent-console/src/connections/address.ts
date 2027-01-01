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
/** `back`: the page that wants this connection, when it was just made (`cameFrom`). */
export const onePath = (area: string, name: string, find = '', back: string | null = null): string => withQuery(areaPath(area, 'connections', 'all', name), { find, back })

/** `?back=releases/1234`: a page of the same area that wants a connection, and to which somebody goes on. Any other text is no way. */
export function cameFrom(area: string, query: URLSearchParams): { what: 'releases' | 'knowledge-bases'; back: string; path: string } | null {
  const back = query.get('back') ?? ''
  const [what, ...rest] = back.split('/')
  const isPlace = (what === 'releases' || what === 'knowledge-bases') && rest.length > 0 && rest.every((part) => /^[\w-]{1,100}$/.test(part))
  return isPlace ? { what, back, path: areaPath(area, what, ...rest) } : null
}

/** The way on from the connection that was just made. A knowledge base hears which one it is, so that its form begins with it. */
export const goOnPath = ({ what, path }: NonNullable<ReturnType<typeof cameFrom>>, made: string): string => withQuery(path, { with: what === 'knowledge-bases' ? made : null })

export interface Wanted {
  /** Null: the person chooses what it is first. */
  kind?: string
  /** Of the kind `app`: the system of the catalogue. */
  app?: string
  /** Of the kind `document_system`: which one. */
  system?: string
  /** The name that a release has for it: the form begins with it. */
  name?: string
  /** Whose account the release wants (`person`, `itself`), and what of a ready system it does and waits for: the form allows that and no more. */
  access?: string
  actions?: readonly string[]
  starts?: readonly string[]
  /** `finance-tests/shop`: the connection whose settings are to be copied. */
  from?: string
  /** The page that wants it (`cameFrom`). */
  back?: string | null
}
export const addPath = (area: string, { kind, app, system, name, access, actions, starts, from, back }: Wanted = {}): string =>
  withQuery(areaPath(area, 'connections', 'new-connection'), { kind, app, system, name, access, actions: actions?.join(','), starts: starts?.join(','), from, back })
