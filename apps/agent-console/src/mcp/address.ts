/** Where the pages of the MCP servers are: `areas/finance/connections?list=mcp`, `connections/new-mcp` and `connections/<name>`. */
import { areaPath } from '../state/address.ts'

/** The list. The same page also shows the catalogue of ready connections, in an area that has it. */
export const serversPath = (area: string, search = ''): string => `${areaPath(area, 'connections')}?${new URLSearchParams({ list: 'mcp', ...(search !== '' && { search }) })}`
export const serverPath = (area: string, name: string): string => areaPath(area, 'connections', name)
export const newServerPath = (area: string): string => areaPath(area, 'connections', 'new-mcp')
