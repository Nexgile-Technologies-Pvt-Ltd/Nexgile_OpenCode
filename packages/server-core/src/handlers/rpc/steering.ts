import { existsSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { SteeringFile, SteeringFileInput, SteeringListResult, SteeringScope } from '@nexgile/shared/steering'
import { pickSaved } from '@nexgile/shared/utils/same-saved'
import type { HandlerDeps } from '../handler-deps'
import { refuseIfChangedSince } from './changed-meanwhile'

/** What the page of a rule file changes: two people may have it open. */
const STEERING_FIELDS = ['inclusion', 'fileMatchPattern', 'description', 'body'] as const satisfies readonly (keyof SteeringFileInput)[]

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.steering.LIST,
  RPC_CHANNELS.steering.GET,
  RPC_CHANNELS.steering.CREATE,
  RPC_CHANNELS.steering.SAVE,
  RPC_CHANNELS.steering.DELETE,
] as const

function assertScope(scope: unknown): asserts scope is SteeringScope {
  if (scope !== 'workspace' && scope !== 'global' && scope !== 'team') throw new Error(`Invalid steering scope: ${String(scope)}`)
}

/** Team steering (managed settings, issue #79) can be read but never written from the app. */
function assertWritableScope(scope: unknown): asserts scope is SteeringScope {
  assertScope(scope)
  if (scope === 'team') throw new Error('Team steering is managed by your organisation and cannot be changed in the app.')
}

/**
 * Steering files (E6-1). Every call names the workspace and the caller's
 * working directory (the active session's, when there is one): the project
 * root `.nexgile/steering/` belongs to is resolved from them like a session
 * does (working directory → workspace default → workspace folder). Global
 * files live in the config folder's `steering/`.
 */
export function registerSteeringHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  async function resolveDirs(workspaceId: string, workingDirectory?: string | null) {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error('Workspace not found')
    const { resolveNexgileProjectRoot } = await import('@nexgile/shared/nexgile-project')
    // A thin client may pass a local path that does not exist on this server
    const effectiveWorkingDir = workingDirectory && existsSync(workingDirectory) ? workingDirectory : undefined
    const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath: workspace.rootPath, workingDirectory: effectiveWorkingDir })
    return { workspace, dirs: { projectRoot } }
  }

  /** The agent ignore files of a project root, as a project-relative path filter. */
  async function projectIgnoreFilter(workspaceRootPath: string, projectRoot: string): Promise<((relativePath: string) => boolean) | undefined> {
    try {
      const { getAgentIgnoreChecker } = await import('@nexgile/shared/ignore')
      const checker = getAgentIgnoreChecker({ workspaceRootPath, projectRoot })
      return (relativePath: string) => checker.isIgnored(relativePath, { cwd: projectRoot })
    } catch {
      return undefined
    }
  }

  function broadcastChanged(workspaceId: string): void {
    pushTyped(server, RPC_CHANNELS.steering.CHANGED, { to: 'workspace', workspaceId }, workspaceId)
  }

  server.handle(RPC_CHANNELS.steering.LIST, async (_ctx, workspaceId: string, workingDirectory?: string | null): Promise<SteeringListResult> => {
    const { dirs } = await resolveDirs(workspaceId, workingDirectory)
    const { listSteeringFiles } = await import('@nexgile/shared/steering')
    return listSteeringFiles(dirs)
  })

  server.handle(RPC_CHANNELS.steering.GET, async (_ctx, workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, name: string): Promise<SteeringFile | null> => {
    assertScope(scope)
    const { workspace, dirs } = await resolveDirs(workspaceId, workingDirectory)
    const { findSteeringFile, findSteeringReferences } = await import('@nexgile/shared/steering')
    const file = findSteeringFile(dirs, scope, name)
    if (!file) return null
    // #[[file:]] / #[[folder:]] references, so the page can show which ones resolve (E6-3)
    const isIgnored = await projectIgnoreFilter(workspace.rootPath, dirs.projectRoot)
    return { ...file, references: findSteeringReferences(file.body, dirs.projectRoot, { isIgnored, anywhere: file.scope !== 'workspace' }) }
  })

  server.handle(RPC_CHANNELS.steering.CREATE, async (_ctx, workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, input: SteeringFileInput): Promise<SteeringFile> => {
    assertWritableScope(scope)
    const { workspace, dirs } = await resolveDirs(workspaceId, workingDirectory)
    const { createSteeringFile } = await import('@nexgile/shared/steering')
    const created = createSteeringFile(dirs, scope, input)
    log?.info(`STEERING_CREATE: ${scope} ${created.name} → ${created.path}`)
    broadcastChanged(workspace.id)
    return created
  })

  server.handle(RPC_CHANNELS.steering.SAVE, async (_ctx, workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, name: string, input: SteeringFileInput, basedOn?: SteeringFileInput): Promise<SteeringFile> => {
    assertWritableScope(scope)
    const { workspace, dirs } = await resolveDirs(workspaceId, workingDirectory)
    const { findSteeringFile, findSteeringReferences, saveSteeringFile } = await import('@nexgile/shared/steering')
    const existing = findSteeringFile(dirs, scope, name)
    if (!existing) throw new Error(`Steering file not found: ${name}`)
    if (basedOn) refuseIfChangedSince(pickSaved(existing, STEERING_FIELDS), pickSaved(basedOn, STEERING_FIELDS))
    if (input.name.toLowerCase() !== existing.name.toLowerCase() && findSteeringFile(dirs, scope, input.name)) {
      throw new Error(`A ${scope} steering file named "${input.name}" already exists.`)
    }
    const saved = saveSteeringFile(existing, input)
    log?.info(`STEERING_SAVE: ${scope} ${saved.name}`)
    broadcastChanged(workspace.id)
    const isIgnored = await projectIgnoreFilter(workspace.rootPath, dirs.projectRoot)
    return { ...saved, references: findSteeringReferences(saved.body, dirs.projectRoot, { isIgnored, anywhere: saved.scope !== 'workspace' }) }
  })

  server.handle(RPC_CHANNELS.steering.DELETE, async (_ctx, workspaceId: string, workingDirectory: string | null | undefined, scope: SteeringScope, name: string): Promise<void> => {
    assertWritableScope(scope)
    const { workspace, dirs } = await resolveDirs(workspaceId, workingDirectory)
    const { findSteeringFile, deleteSteeringFile } = await import('@nexgile/shared/steering')
    const existing = findSteeringFile(dirs, scope, name)
    if (!existing) return
    deleteSteeringFile(dirs, existing)
    log?.info(`STEERING_DELETE: ${scope} ${existing.name}`)
    broadcastChanged(workspace.id)
  })
}
