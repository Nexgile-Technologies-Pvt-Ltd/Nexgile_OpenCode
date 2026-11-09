/**
 * Custom agents (E9-7, KR-123): the session settings a selected agent brings.
 *
 * When a session starts with a custom agent (the workspace's default agent, or
 * one the caller names) or switches to one, the agent's `model`,
 * `permissions.mode` and `mcpServers` apply to the session. Its instructions,
 * resources, tool policy and hooks are applied by the agent backend on every
 * turn (BaseAgent), so edits to the agent file apply without re-selecting it.
 */

import { RESERVED_AGENT_IDS } from '@nexgile/shared/agents'
import { getCustomAgent, type CustomAgentDefinition } from '@nexgile/shared/custom-agents'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { sessionLog } from './runtime'

/** The custom agent an agent id names in a project, or null (built-in or unknown ids). */
export function resolveSessionCustomAgent(
  workspaceRootPath: string,
  workingDirectory: string | undefined,
  agentId: string | null | undefined,
): CustomAgentDefinition | null {
  if (!agentId || RESERVED_AGENT_IDS.includes(agentId)) return null
  try {
    const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory })
    const agent = getCustomAgent({ projectRoot }, agentId)
    return agent && agent.scope !== 'builtin' ? agent : null
  } catch (error) {
    sessionLog.warn(`Custom agent "${agentId}" could not be loaded:`, error)
    return null
  }
}

/** Source slugs with the agent's MCP servers added (order kept, no duplicates). */
export function withAgentSources(current: readonly string[] | undefined, agent: CustomAgentDefinition | null): string[] | undefined {
  if (!agent?.mcpServers?.length) return current ? [...current] : undefined
  const result = [...(current ?? [])]
  for (const slug of agent.mcpServers) if (!result.includes(slug)) result.push(slug)
  return result
}
