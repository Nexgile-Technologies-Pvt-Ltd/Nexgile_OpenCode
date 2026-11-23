import { getDefaultLlmConnection, getLlmConnection, getWorkspaces } from '@nexgile/shared/config'
import { loadWorkspaceProjects, updateProject } from '@nexgile/shared/projects'
import { readThreadsIndex, updateThreads } from '@nexgile/shared/threads'
import type { ProjectModelChoice } from '@nexgile/shared/threads/project-settings'
import { sessionLog } from '../../sessions/session-manager/runtime'

/** Repair saved project profiles as well as their live sessions when a connection is deleted. */
export function recoverProjectConnections(removed?: string): Array<{ workspaceId: string; projectId: string }> {
  const slug = getDefaultLlmConnection()
  const target = slug ? getLlmConnection(slug) : undefined
  if (!target) return []
  const missing = (connection?: string) => !!connection && (removed ? connection === removed : !getLlmConnection(connection))
  const changed: Array<{ workspaceId: string; projectId: string }> = []
  const replace = (choice: ProjectModelChoice | undefined): ProjectModelChoice | undefined =>
    missing(choice?.connection) ? { ...choice, connection: target.slug, model: target.defaultModel } : choice
  for (const workspace of getWorkspaces()) {
    try {
      for (const { config } of loadWorkspaceProjects(workspace.rootPath)) {
        try {
          let dirty = false
          const threadSettings = { ...config.threadSettings }
          for (const key of ['coordinator', 'threads'] as const) {
            if (missing(threadSettings[key]?.connection)) {
              threadSettings[key] = replace(threadSettings[key])
              dirty = true
            }
          }
          const sessionDefaults = missing(config.sessionDefaults?.llmConnection)
            ? { ...config.sessionDefaults, llmConnection: target.slug, model: target.defaultModel }
            : config.sessionDefaults
          if (dirty || sessionDefaults !== config.sessionDefaults) {
            updateProject(workspace.rootPath, config.slug, { threadSettings, sessionDefaults })
            dirty = true
          }
          if (readThreadsIndex(workspace.rootPath, config.slug).threads.some(thread => missing(thread.profile?.connection))) {
            updateThreads(workspace.rootPath, config.slug, threads => {
              for (const thread of threads) thread.profile = replace(thread.profile)
            })
            dirty = true
          }
          if (dirty) changed.push({ workspaceId: workspace.id, projectId: config.id })
        } catch (error) {
          sessionLog.warn(`Could not recover project connections for ${config.id}:`, error)
        }
      }
    } catch (error) {
      sessionLog.warn(`Could not load projects for connection recovery in ${workspace.id}:`, error)
    }
  }
  return changed
}
