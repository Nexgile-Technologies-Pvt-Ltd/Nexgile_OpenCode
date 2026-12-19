/**
 * The per-client tool allow-list of the Specs MCP server (HND-01 step 3): a first-party OAuth client listed here may
 * call only its tools, whatever scopes its token holds; a client not listed may call every tool its scopes allow.
 *
 * `tools/list` for such a client lists only these tools, and a `tools/call` of another tool answers the tool error
 * `forbidden` (never the `insufficient_scope` challenge: more scope would not help).
 *
 * At launch the list has one entry: SAG-09's Ask the agent chat (`nexgile-specs-agent`), which HND-06 issues short-lived
 * `specs:read` tokens to. It reads only: text in documents is written by other people, so the chat agent proposes and
 * the person applies the change in the web app (SAG-09 step 5). SAG-02's two knowledge read tools, SAG-05's
 * `list_feedback_themes`, SPC-14's `search_specs` and KB-1's `view_knowledge_image` are on it; SAG-05's
 * `submit_feedback` (a write) is not.
 */
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { INTERNAL_AGENT_CLIENT_ID } from '../modules/oauth/internal-agent-client.ts'

/** SAG-09's first-party client for the Ask the agent chat (seeded by migration 0073). */
export const SPECS_AGENT_CLIENT_ID = INTERNAL_AGENT_CLIENT_ID

export const CLIENT_TOOL_ALLOW_LIST: Readonly<Record<string, readonly string[]>> = Object.freeze({
  [SPECS_AGENT_CLIENT_ID]: Object.freeze(['whoami', 'list_projects', 'list_work_items', 'get_work_item', 'list_spec_documents', 'read_spec_document', 'search_specs', 'search_knowledge', 'read_knowledge_file', 'view_knowledge_image', 'list_feedback_themes']),
})

/** The tools `clientId` may call at most (its scopes may narrow them further), or null for every tool. */
export function allowedToolsOf(clientId: string): readonly string[] | null {
  return Object.hasOwn(CLIENT_TOOL_ALLOW_LIST, clientId) ? CLIENT_TOOL_ALLOW_LIST[clientId]! : null
}

/** True when `clientId` may call `tool` by the allow-list (scopes are checked apart). */
export function clientMayCall(clientId: string, tool: string): boolean {
  const allowed = allowedToolsOf(clientId)
  return allowed === null || allowed.includes(tool)
}

/** Problems of the list: an entry naming a tool that does not exist. Checked by a test. */
export function allowListProblems(known: readonly string[] = Object.keys(SPECS_MCP_TOOLS)): string[] {
  const problems: string[] = []
  for (const [client, tools] of Object.entries(CLIENT_TOOL_ALLOW_LIST)) {
    for (const t of tools) if (!known.includes(t)) problems.push(`${client}: ${t} is not a tool of the server`)
  }
  return problems
}
