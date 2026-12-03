/**
 * Who an MCP tool acts as (HND-01 step 3): the token's person, through the SPC services, never the HTTP routes, so
 * SPC-01's `authorizeSpecs` is the only permission check. The token's OAuth scopes become `specs.<action>` scopes that
 * only narrow the person's role: a token with only `specs:read` acts at most as a Viewer.
 */
import { actionsOfScopes } from '../authz/scopes.ts'
import type { OAuthPrincipal } from '../http/context.ts'
import type { SpecsActor } from '../specs/authz.ts'

/** The MCP client as its `initialize` named itself (`clientInfo`), each part cut to 100 characters. */
export interface McpClientInfo {
  name: string
  version: string
}

/** The longest `name` and `version` kept from `initialize`. */
export const CLIENT_INFO_MAX_CHARS = 100

/** `clientInfo` of an `initialize` request's params, cut to 100 characters each; null when it has no name. */
export function clientInfoOf(params: unknown): McpClientInfo | null {
  const info = (params as { clientInfo?: unknown } | null | undefined)?.clientInfo as { name?: unknown; version?: unknown } | undefined
  if (!info || typeof info !== 'object') return null
  const name = typeof info.name === 'string' ? clean(info.name) : ''
  if (!name) return null
  const version = typeof info.version === 'string' ? clean(info.version) : ''
  return { name, version }
}

function clean(value: string): string {
  // One line of text: control characters would end up in the audit log and the item history.
  return value.replace(/\p{Cc}/gu, ' ').trim().slice(0, CLIENT_INFO_MAX_CHARS)
}

/** `<client name> <version>`, as the item history and suggestions show the source (`source_ref`). */
export function sourceRefOf(principal: Pick<OAuthPrincipal, 'clientName'>, client: McpClientInfo | null): string {
  const ref = client ? `${client.name} ${client.version}`.trim() : principal.clientName
  return ref.slice(0, 200)
}

/** The `specs.<action>` names the token's OAuth scopes allow. */
export function specsScopesOf(principal: Pick<OAuthPrincipal, 'scopes'>): string[] {
  return [...actionsOfScopes(principal.scopes)].filter((a) => a.startsWith('specs.')).sort()
}

export function specsActorOf(principal: OAuthPrincipal, client: McpClientInfo | null): SpecsActor {
  return { userId: principal.userId, source: 'mcp', sourceRef: sourceRefOf(principal, client), scopes: specsScopesOf(principal) }
}
