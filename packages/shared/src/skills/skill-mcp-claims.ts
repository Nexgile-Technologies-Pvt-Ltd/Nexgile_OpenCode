/**
 * Configured MCP servers a skill claims (MCP-11, the Coding Agent's SK-25 `mcp-servers`).
 *
 * A skill's front matter `mcp-servers: [<name>, …]` names servers already configured (the
 * workspace's MCP sources, by slug). Their tools then belong to the skill: a session is offered
 * them only once it loaded a skill that claims them, from its next request on. Every skill
 * counts, whatever its modes, so a claimed server is never offered by the back door of another
 * mode. The skills policy's `allowSkillMcp: false` makes `mcp-servers` have no effect.
 */

import { currentSkillsPolicy } from './policy-state.ts'
import type { LoadedSkill } from './types.ts'

/** The names front matter `mcp-servers` lists (a list, or text separated by spaces or commas), or why it cannot be used. */
export function readSkillMcpServers(data: Record<string, unknown>): { names?: string[]; problem?: string } {
  const value = data['mcp-servers']
  if (value === undefined || value === null) return {}
  const names = Array.isArray(value)
    ? value.every(entry => typeof entry === 'string')
      ? (value as string[]).map(entry => entry.trim()).filter(Boolean)
      : undefined
    : typeof value === 'string'
      ? value.split(/[\s,]+/).map(entry => entry.trim()).filter(Boolean)
      : undefined
  if (names === undefined) return { problem: 'it must list MCP server names, as a list or separated by spaces or commas' }
  return names.length > 0 ? { names: [...new Set(names)] } : {}
}

/** The configured servers these skills claim, unless the skills policy turns that off. */
export function claimedSkillMcpServers(skills: readonly Pick<LoadedSkill, 'metadata'>[]): Set<string> {
  const claimed = new Set<string>()
  if (!currentSkillsPolicy().allowSkillMcp) return claimed
  for (const skill of skills) for (const name of skill.metadata.mcpServers ?? []) claimed.add(name)
  return claimed
}

/** The servers `claimed` holds that a session which loaded skills claiming `loaded` may not use. */
export function hiddenSkillMcpServers(claimed: ReadonlySet<string>, loaded: ReadonlySet<string>): Set<string> {
  return new Set([...claimed].filter(name => !loaded.has(name)))
}
