/** Where the pages of the ready connections are: `areas/finance/connections?list=ready` for the catalogue, and `areas/finance/connections/ready/todoist/accounts?connection=to-dos`. */
import { areaPath } from '../state/address.ts'

export const TABS = ['', 'accounts', 'test', 'used-by', 'changes'] as const
export type Tab = (typeof TABS)[number]
export const isTab = (value: string): value is Tab => (TABS as readonly string[]).includes(value)

const withQuery = (path: string, query: Record<string, string | null | undefined>): string => {
  const params = new URLSearchParams(Object.entries(query).filter((one): one is [string, string] => typeof one[1] === 'string' && one[1] !== ''))
  return params.size === 0 ? path : `${path}?${params}`
}

/** The list. The same page also shows all connections of the area. */
export const cataloguePath = (area: string, query: { find?: string; group?: string | null; system?: string | null } = {}): string => withQuery(areaPath(area, 'connections'), { list: 'ready', ...query })
export interface OfSystem {
  tab?: Tab
  connection?: string | null
  /** The one that is shown in full. */
  action?: string | null
  start?: string | null
}
export const systemPath = (area: string, app: string, { tab = '', ...query }: OfSystem = {}): string => withQuery(areaPath(area, 'connections', 'ready', app, ...(tab ? [tab] : [])), query)
/** The page that checks everything with the account of a connection. */
export const checkPath = (area: string, app: string, connection: string): string => withQuery(areaPath(area, 'connections', 'ready', app, 'check'), { connection })

/** What several systems do together, as a ready project shows it: `connections/together/prepare-visit`. */
export const togetherPath = (area: string, project: string): string => areaPath(area, 'connections', 'together', project)

/** The page of the Runtime on which somebody agrees at the system. It is a document of its own, and `to` is the page to come back to. */
export const connectHref = (base: string, { area, connection, whose, to }: { area: string; connection: string; whose: 'area' | 'person'; to: string }): string =>
  `${base}connect?${new URLSearchParams({ area, connection, ...(whose === 'area' && { for: whose }), to })}`
