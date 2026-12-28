/** Where the pages for agents of other platforms are: `areas/finance/connections?list=agents`, `connections/new-a2a` and `connections/a2a/<name>`. */
import { areaPath } from '../state/address.ts'

/** The list. The same page also shows the catalogue of ready connections and the MCP servers, in an area that has them. */
export const agentsPath = (area: string, search = '', card = ''): string => `${areaPath(area, 'connections')}?${new URLSearchParams({ list: 'agents', ...(search !== '' && { search }), ...(card !== '' && { card }) })}`
/** Null: a new one. */
export const agentPath = (area: string, name: string | null): string => (name === null ? areaPath(area, 'connections', 'new-a2a') : areaPath(area, 'connections', 'a2a', name))
