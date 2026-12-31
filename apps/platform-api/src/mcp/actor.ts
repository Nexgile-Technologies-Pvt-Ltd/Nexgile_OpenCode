/**
 * Who an MCP tool acts as (HND-01 step 3): the token's person, through the SPC services, never the HTTP routes, so
 * SPC-01's `authorizeSpecs` is the only permission check. The token's OAuth scopes become `specs.<action>` scopes that
 * only narrow the person's role: a token with only `specs:read` acts at most as a Viewer.
 *
 * The token is an OAuth access token of a grant (HND-06), or a personal API token (PLT-14) for a client that cannot
 * sign in through OAuth (HND-04). Such a token belongs to one organisation, so its calls see only that one; the item
 * history and comments name the token ("via <token name>") and the client id is `api_token`.
 */
import { actionsOfScopes } from '../authz/scopes.ts'
import { refOfStart } from '../cowork/task-triggers/origin.ts'
import type { ApiTokenPrincipal, OAuthPrincipal } from '../http/context.ts'
import { principalKey } from '../http/middleware/idempotency.ts'
import type { SpecsActor } from '../specs/authz.ts'
import { agentChatSourceRef, type AgentTurnRef } from './agent-turn.ts'
import { programSourceRef, type ProgramTurnRef } from './program-turn.ts'
import { studioSourceRef, type StudioTurnRef } from './studio-turn.ts'
import { testAgentSourceRef, type TestTurnRef } from './test-turn.ts'

/** The client id of a call made with a personal API token (audit details, the per-client allow-list). */
export const API_TOKEN_CLIENT_ID = 'api_token'

/** A personal API token on `/mcp`, with the token's name where an OAuth grant has its client's name. */
export interface McpTokenPrincipal extends ApiTokenPrincipal {
  tokenKind: 'personal'
  clientId: typeof API_TOKEN_CLIENT_ID
  /** The token's name (PLT-14), as the item history and `whoami` show it. */
  clientName: string
  grantId: null
}

/** Who calls `/mcp`: an OAuth grant's access token, or a personal API token. */
export type McpPrincipal = OAuthPrincipal | McpTokenPrincipal

/** A personal API token as `/mcp` sees it (`name` is the token's name). */
export function mcpTokenPrincipal(principal: ApiTokenPrincipal & { tokenKind: 'personal' }, name: string): McpTokenPrincipal {
  return { ...principal, clientId: API_TOKEN_CLIENT_ID, clientName: name, grantId: null }
}

/**
 * The key of the caller's own limits, stored answers and activity: `oauth:<grant id>` or `token:<token id>`, as
 * PLT-13 keys a principal's stored answers.
 */
export function callerKeyOf(principal: McpPrincipal): string {
  return principalKey(principal) as string
}

/** The one organisation a personal API token's calls may see, or null for an OAuth grant (every one of the person's). */
export function tokenOrgOf(principal: McpPrincipal): string | null {
  return principal.kind === 'api_token' ? principal.orgId : null
}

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

/**
 * `<client name> <version>`, as suggestions and the spec activity keep the source (`source_ref`); a personal API
 * token's name, whatever client uses it. The item history and comments use `historyClientNameOf` instead.
 */
export function sourceRefOf(principal: Pick<McpPrincipal, 'kind' | 'clientName'>, client: McpClientInfo | null): string {
  const ref = client && principal.kind !== 'api_token' ? `${client.name} ${client.version}`.trim() : principal.clientName
  return ref.slice(0, 200)
}

/** The `specs.<action>` names the token's scopes allow. */
export function specsScopesOf(principal: Pick<McpPrincipal, 'scopes'>): string[] {
  return [...actionsOfScopes(principal.scopes)].filter((a) => a.startsWith('specs.')).sort()
}

/**
 * The name the item history and comments show a change under ("via <name>"): the client's registered name (HND-06's
 * client registration, or the first-party app's fixed name), or a personal API token's name. Null when there is
 * none: the history then says "MCP".
 */
export function historyClientNameOf(principal: Pick<McpPrincipal, 'clientName'>): string | null {
  const name = principal.clientName.replace(/\p{Cc}/gu, ' ').trim().slice(0, HISTORY_CLIENT_NAME_MAX_CHARS)
  return name || null
}

/** The longest client name the history and comments keep (their `source_ref` columns hold 300). */
export const HISTORY_CLIENT_NAME_MAX_CHARS = 200

/**
 * The actor of a call: the person through the MCP client (source `mcp`), or, for an Ask the agent turn's token
 * (AGT-2, agent-turn.ts), the person who asked through their chat's agent (source `agent`, `agent-chat:<chat id>`), or,
 * for an automation's `agent_prompt` turn (AUTO-1), its run-as person through the automation (source `automation`).
 * `taskStart` (AUT-2): the start of the task of Cowork whose run calls, as its workspace says; the changes keep it, for the guard against loops.
 */
export function specsActorOf(
  principal: McpPrincipal, client: McpClientInfo | null, turn: AgentTurnRef | null = null, testTurn: TestTurnRef | null = null, programTurn: ProgramTurnRef | null = null,
  studioTurn: Pick<StudioTurnRef, 'chatId'> | null = null, taskStart: string | null = null,
): SpecsActor {
  // TST-4: a test agent turn acts as the person who started the agent run, as their agent
  if (testTurn) return { userId: principal.userId, source: 'agent', sourceRef: testAgentSourceRef(testTurn), scopes: specsScopesOf(principal) }
  // DBR-10: and so does a session through a program whose source is lost
  if (programTurn) return { userId: principal.userId, source: 'agent', sourceRef: programSourceRef(programTurn), scopes: specsScopesOf(principal) }
  // STU-3: and so does an answer of Studio's assistant
  if (studioTurn) return { userId: principal.userId, source: 'agent', sourceRef: studioSourceRef(studioTurn), scopes: specsScopesOf(principal) }
  // AUTO-1: an automation's turn acts as its run-as person with source `automation`, one deeper than its run
  if (turn?.automation) {
    return { userId: principal.userId, source: 'automation', sourceRef: `automation:${turn.automation.automationId}`, chainDepth: turn.automation.chainDepth + 1, scopes: specsScopesOf(principal) }
  }
  if (turn) return { userId: principal.userId, source: 'agent', sourceRef: agentChatSourceRef(turn), scopes: specsScopesOf(principal) }
  const clientName = historyClientNameOf(principal)
  return { userId: principal.userId, source: 'mcp', sourceRef: refOfStart(taskStart) ?? sourceRefOf(principal, client), ...(clientName ? { clientName } : {}), scopes: specsScopesOf(principal) }
}
