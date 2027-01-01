/**
 * The tools for the company map at `/mcp` (USE-8, docs/cloud/company-map-from-other-tools.md). Their names, arguments and descriptions stand in
 * `packages/platform-client/src/company-map-mcp-tools.ts`. None of them approves, and none of them changes what counts.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { MAP_MCP_LIMITS, MAP_MCP_TOOL_NAMES, MAP_MCP_TOOLS, type MapMcpToolInput, type MapMcpToolName, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import type { OrgTx } from '@nexgile/db'
import type { Viewer } from '../../company-map/access.ts'
import { registerSpecsTool, type McpToolContext, type McpToolDeps } from '../tools/define.ts'
import { enter, type MapCaller, type MapOrganisation, named } from './access.ts'
import { askData, explainData } from './ask.ts'
import { readMap, searchMap } from './find.ts'
import { proposeForMap } from './propose.ts'
import { DATA_OFF, mayUse } from './scopes.ts'

type Run<N extends MapMcpToolName> = (deps: McpToolDeps, input: MapMcpToolInput<N>, ctx: McpToolContext) => Promise<{ result: MapMcpToolOutput<N>; text: string }>

const looking = <T>(deps: McpToolDeps, ctx: McpToolContext, slug: string | undefined, run: (tx: OrgTx, at: { org: MapOrganisation; viewer: Viewer }) => Promise<T>): Promise<T> => {
  const org = named(ctx, slug)
  return deps.app.db.withOrg(org.id, async (tx) => run(tx, { org, viewer: await enter(deps, tx, ctx, org, 'company_map.read') }), { userId: ctx.principal.userId, name: 'mcp.company_map.look' })
}

const RUNS: { [N in MapMcpToolName]: Run<N> } = {
  company_map_search: (deps, { query, organisation }, ctx) => looking(deps, ctx, organisation, (tx, at) => searchMap(deps, tx, ctx, at, query)),
  company_map_read: (deps, { entries, organisation }, ctx) => looking(deps, ctx, organisation, (tx, at) => readMap(deps, tx, ctx, at, entries)),
  data_ask: askData,
  data_explain: explainData,
  company_map_propose: proposeForMap,
}
/** A question ends by its own clock, and says so. This one is for a question that does not hear it. */
const TIMEOUTS: Partial<Record<MapMcpToolName, number>> = { data_ask: (MAP_MCP_LIMITS.askSeconds + 90) * 1000 }

/** The tools that this caller has, by its scopes. None while no organisation of theirs has them. */
export function mapToolsOf(ctx: McpToolContext): MapMcpToolName[] {
  const { organisations } = ctx.companyMap ?? { organisations: [] }
  if (organisations.length === 0) return []
  return MAP_MCP_TOOL_NAMES.filter((name) => mayUse(ctx.principal, name) && (MAP_MCP_TOOLS[name].scope !== 'data:read' || organisations.some(({ asks }) => asks)))
}

/** Why a tool that the sign-in is for is not there now. */
export const mapOffWords = ({ organisations, without }: MapCaller): string => (organisations.length === 0 ? without : DATA_OFF)

export function registerMapMcpTools(server: McpServer, deps: McpToolDeps, ctx: McpToolContext): void {
  for (const name of mapToolsOf(ctx)) {
    const run = RUNS[name] as Run<MapMcpToolName>
    registerSpecsTool(server, name, (input, call) => run(deps, input as MapMcpToolInput<MapMcpToolName>, call), ctx, MAP_MCP_TOOLS[name], undefined, TIMEOUTS[name])
  }
}
