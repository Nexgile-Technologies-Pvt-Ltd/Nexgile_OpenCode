/**
 * The runner's one engine workspace, created at start when its config folder has none.
 *
 * Since RUN-10 a client cannot create a workspace in the cloud (`workspaces:create` is `none` in the
 * cloud table), so the runner makes its own before the engine starts: rooted at
 * `NEXGILE_WORKSPACE_ROOT`, and the active one. A config folder that already lists a workspace (a
 * restart, or one seeded with `scripts/dev-workspace.ts`) keeps it. With a platform the runner uses
 * `github/bootstrap-workspace.ts` instead (RUN-03), which adds a project per connected repository.
 *
 * Call it after the environment points `NEXGILE_CONFIG_DIR` at the runner's folder: the engine reads
 * the folder once, when its modules load.
 */
import { mkdirSync } from 'node:fs'

export interface EngineWorkspace {
  id: string
  rootPath: string
  created: boolean
}

export async function ensureEngineWorkspace(root: string, name = 'Workspace'): Promise<EngineWorkspace> {
  const { addWorkspace, ensureConfigDir, loadStoredConfig, saveConfig, setActiveWorkspace } = await import('@nexgile/shared/config')
  ensureConfigDir()
  const stored = loadStoredConfig()
  const existing = stored?.workspaces?.[0]
  if (existing) return { id: existing.id, rootPath: existing.rootPath, created: false }
  if (!stored) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null })
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const workspace = addWorkspace({ name, rootPath: root })
  setActiveWorkspace(workspace.id)
  return { id: workspace.id, rootPath: workspace.rootPath, created: true }
}
