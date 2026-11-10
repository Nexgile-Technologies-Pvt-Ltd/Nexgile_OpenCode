/**
 * Project tools on the server (PRJ-08): a session in a project is offered only the
 * sources and skills the project has on. Read from the project's config.json each time,
 * so a change in project Settings applies to running sessions at their next step.
 */
import { loadProjectById } from '@nexgile/shared/projects'
import { isProjectToolOn, type ProjectTools } from '@nexgile/shared/projects/tools'
import type { LoadedSource } from '@nexgile/shared/sources'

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

/** Whether a skill is on for the session's project. */
export function isSkillOnForSession(managed: SessionRef, slug: string): boolean {
  return isProjectToolOn(projectToolsFor(managed.workspace.rootPath, managed.projectId), 'skills', slug)
}

/** The source slugs that are on for the session's project. */
export function sourceSlugsOnForSession(managed: SessionRef, slugs: readonly string[]): string[] {
  const tools = projectToolsFor(managed.workspace.rootPath, managed.projectId)
  return tools?.sources ? slugs.filter(slug => isProjectToolOn(tools, 'sources', slug)) : [...slugs]
}

/** The sources that are on for the session's project (what the agent is told exists). */
export function sourcesOnForSession(managed: SessionRef, sources: readonly LoadedSource[]): LoadedSource[] {
  const tools = projectToolsFor(managed.workspace.rootPath, managed.projectId)
  return tools?.sources ? sources.filter(s => isProjectToolOn(tools, 'sources', s.config.slug)) : [...sources]
}

/** A live skill check for the agent: reads the project each time it is asked. */
export function skillCheckForSession(managed: SessionRef): (slug: string) => boolean {
  return (slug) => isSkillOnForSession(managed, slug)
}
