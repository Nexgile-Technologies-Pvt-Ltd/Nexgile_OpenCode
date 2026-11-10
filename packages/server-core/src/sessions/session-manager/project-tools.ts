/**
 * Project tools on the server (PRJ-08): a session in a project is offered only the
 * sources and skills the project has on (and, for skills, not Off in Settings → Skills).
 * Read from the config files each time, so a change in Settings applies to running sessions
 * at their next step.
 */
import { loadProjectById } from '@nexgile/shared/projects'
import { isProjectToolOn, type ProjectTools } from '@nexgile/shared/projects/tools'
import type { LoadedSource } from '@nexgile/shared/sources'
import { isSkillRunnable, skillOverrideResolver, type SkillOverrideState } from '@nexgile/shared/skills'
import { isMcpServersEnabled } from '@nexgile/shared/mcp-config/servers-enabled'

/** The session's project tools, or undefined when it has no project (or the project narrows nothing). */
export function projectToolsFor(workspaceRootPath: string, projectId: string | undefined): ProjectTools | undefined {
  if (!projectId) return undefined
  try {
    return loadProjectById(workspaceRootPath, projectId)?.config.tools
  } catch {
    return undefined
  }
}

interface SessionRef {
  workspace: { rootPath: string }
  projectId?: string
}

/** Whether a source is on for the session's project. */
export function isSourceOnForSession(managed: SessionRef, slug: string): boolean {
  return isProjectToolOn(projectToolsFor(managed.workspace.rootPath, managed.projectId), 'sources', slug)
}

/**
 * Whether a skill is on for the session: on for its project (PRJ-08) and not Off in
 * Settings → Skills (SKL-05). Name only and Slash only skills still run (`/name`, mentions).
 */
export function isSkillOnForSession(managed: SessionRef, slug: string): boolean {
  return skillCheckForSession(managed)(slug)
}

/** The source slugs that are on for the session's project. */
export function sourceSlugsOnForSession(managed: SessionRef, slugs: readonly string[]): string[] {
  const tools = projectToolsFor(managed.workspace.rootPath, managed.projectId)
  return tools?.sources ? slugs.filter(slug => isProjectToolOn(tools, 'sources', slug)) : [...slugs]
}

/** The sources that are on for the session's project (what the agent is told exists). */
export function sourcesOnForSession(managed: SessionRef, sources: readonly LoadedSource[]): LoadedSource[] {
  // Enable MCP Servers off (MCP-04): the agent is not told of MCP servers at all
  const mcpOn = isMcpServersEnabled()
  const listed = mcpOn ? sources : sources.filter(s => s.config.type !== 'mcp')
  const tools = projectToolsFor(managed.workspace.rootPath, managed.projectId)
  return tools?.sources ? listed.filter(s => isProjectToolOn(tools, 'sources', s.config.slug)) : [...listed]
}

/** How long a skill check reuses the skill choices it read: one message checks every skill at once. */
const SKILL_CHOICES_REUSE_MS = 1_000

/** A live skill check for the agent: reads the project each time, and the skill choices again after a second. */
export function skillCheckForSession(managed: SessionRef): (slug: string) => boolean {
  let choices: { at: number; stateOf: (slug: string) => SkillOverrideState } | null = null
  return (slug) => {
    if (!isProjectToolOn(projectToolsFor(managed.workspace.rootPath, managed.projectId), 'skills', slug)) return false
    const now = Date.now()
    if (!choices || now - choices.at > SKILL_CHOICES_REUSE_MS) {
      choices = { at: now, stateOf: skillOverrideResolver(managed.workspace.rootPath) }
    }
    return isSkillRunnable(choices.stateOf(slug))
  }
}
