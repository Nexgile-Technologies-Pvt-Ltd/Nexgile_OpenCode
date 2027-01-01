/** The scopes of the tools for the company map at `/mcp` (USE-8), and who has them. Pure: the sign-in, the route and the tools ask here. */
import { MAP_OAUTH_SCOPES, type MapOAuthScope } from '@nexgile/platform-client'
import { MAP_MCP_TOOLS, type MapMcpToolName } from '@nexgile/platform-client/company-map-mcp-tools'
import type { McpPrincipal } from '../actor.ts'
import { isOurs } from '../cowork/scopes.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'

export const MAP_OFF = 'The company map is turned off for other AI tools for now. Tell the person, and do not try again.'
/** An administrator lets other AI tools work with Specs or with threads, and not with the map. */
export const MAP_CLOSED = 'An administrator of the organisation keeps other AI tools out of the company map. Tell the person, and do not try again.'
export const DATA_OFF = 'The systems of the company cannot be asked from other AI tools for now. Its company map can be read. Tell the person, and give no number.'
export const NO_ORGANISATION = 'The person is a member of no organisation whose company map this sign-in may read. Tell them, and do not try again.'

/** The scopes of the company map that an API token has at `/mcp`: they have the same names there. The token of a service looks at the map, and has no person whose rows it could get. */
export const mapScopesOfToken = ({ tokenKind, scopes }: { tokenKind: 'personal' | 'service'; scopes: readonly string[] }): MapOAuthScope[] =>
  tokenKind === 'personal' ? MAP_OAUTH_SCOPES.filter((scope) => scopes.includes(scope)) : scopes.includes('company_map:read') ? ['company_map:read'] : []

/** Whoever proposes something has to see what stands there. */
const holds = (scopes: readonly string[], scope: MapOAuthScope): boolean => scopes.includes(scope) || (scope === 'company_map:read' && scopes.includes('company_map:write'))
/** None of our own agents comes this way: a chat asks with the rights of its turn, and has tools of its own. */
export const mayUse = (principal: Pick<McpPrincipal, 'clientId' | 'scopes'>, name: MapMcpToolName): boolean => !isOurs(principal) && holds(principal.scopes, MAP_MCP_TOOLS[name].scope)
/** Whether the caller hears of these tools at all, also that they are turned off. */
export const namesMap = (principal: Pick<McpPrincipal, 'clientId' | 'scopes'>): boolean => !isOurs(principal) && MAP_OAUTH_SCOPES.some((scope) => principal.scopes.includes(scope))
/** What a client asks for that wants to use this tool. */
export const scopesToUse = (name: MapMcpToolName): MapOAuthScope[] => [...new Set<MapOAuthScope>(['company_map:read', MAP_MCP_TOOLS[name].scope])]

/** The scopes that count in one of these organisations. `asks`: its sources can be asked from other AI tools. */
export const mapScopesOf = (organisations: readonly { asks: boolean }[]): MapOAuthScope[] =>
  organisations.length === 0 ? [] : MAP_OAUTH_SCOPES.filter((scope) => scope !== 'data:read' || organisations.some(({ asks }) => asks))
/** Those that count anywhere: what is turned on for nobody is named to nobody. */
export const mapScopesOpen = (flags: { isOpenForAnybody(key: 'cloud.company_map' | 'cloud.data_agent'): boolean }): MapOAuthScope[] =>
  flags.isOpenForAnybody(COMPANY_MAP_FLAG) ? mapScopesOf([{ asks: flags.isOpenForAnybody('cloud.data_agent') }]) : []
