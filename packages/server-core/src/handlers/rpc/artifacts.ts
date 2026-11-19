/**
 * Artifacts RPC (ART-08, #241): one service behind every surface (chat card,
 * side panel, gallery, project, thread). Every write pushes
 * `artifacts:changed { id, version, change }` to all windows of the workspace,
 * so open views update in place without a reload.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { pageConfigRelativePath } from '@nexgile/shared/pages'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type {
  ArtifactConfig,
  ArtifactCreateRequest,
  ArtifactListFilters,
  ArtifactUpdateRequest,
  ArtifactVersion,
  ArtifactVersionResult,
} from '@nexgile/core/types'
import type { ArtifactDraft, ArtifactDraftMerge, ArtifactDraftState } from '@nexgile/core/types'
import { artifactDraftState, discardArtifactDraft, mergeArtifactDraft, readArtifactDraft, saveArtifactDraft } from '@nexgile/shared/artifacts/drafts'
import { exportSheetXlsx } from '../../artifacts/sheet-xlsx'
import { officeFileToArtifactInput } from '../../artifacts/office-import'
import { validateFilePath } from '@nexgile/server-core/handlers'
import { getWorkbenchAllowedDirs } from './workbench'
import type { HandlerDeps } from '../handler-deps'
import { getArtifactService, type ArtifactWorkspace, type ArtifactWriter } from '../../artifacts/service'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.artifacts.LIST,
  RPC_CHANNELS.artifacts.GET,
  RPC_CHANNELS.artifacts.GET_VERSION,
  RPC_CHANNELS.artifacts.LIST_VERSIONS,
  RPC_CHANNELS.artifacts.CREATE,
  RPC_CHANNELS.artifacts.UPDATE,
  RPC_CHANNELS.artifacts.RESTORE_VERSION,
  RPC_CHANNELS.artifacts.RENAME,
  RPC_CHANNELS.artifacts.PIN,
  RPC_CHANNELS.artifacts.DUPLICATE,
  RPC_CHANNELS.artifacts.DELETE,
  RPC_CHANNELS.artifacts.GET_DRAFT,
  RPC_CHANNELS.artifacts.SAVE_DRAFT,
  RPC_CHANNELS.artifacts.DISCARD_DRAFT,
  RPC_CHANNELS.artifacts.MERGE_DRAFT,
  RPC_CHANNELS.artifacts.EXPORT_XLSX,
  RPC_CHANNELS.artifacts.IMPORT_OFFICE_FILE,
] as const

function workspaceOf(workspaceId: string): ArtifactWorkspace {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
  return { id: workspace.id, rootPath: workspace.rootPath }
}

export function registerArtifactsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const service = getArtifactService()

  // One push per change, to every window of the workspace (the tools' writes go through here too).
  service.onChanged((workspaceId, event) => {
    pushTyped(server, RPC_CHANNELS.artifacts.CHANGED, { to: 'workspace', workspaceId }, workspaceId, event)
  })
  // A page's files the service changed (ART-10): poke the watcher so pages:changed goes out too.
  service.onPageChanged((workspace, slug) => {
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, pageConfigRelativePath(slug))
  })

  /** The person writing, from a chat when `sessionId` names one (its provenance is looked up, never taken from input). */
  function userWriter(sessionId: string | undefined): ArtifactWriter {
    const facts = sessionId ? deps.sessionManager.getArtifactSessionFacts(sessionId) : null
    return facts ? { kind: 'user', facts } : { kind: 'user' }
  }

  server.handle(RPC_CHANNELS.artifacts.LIST, async (_ctx, workspaceId: string, filters?: ArtifactListFilters): Promise<ArtifactConfig[]> => {
    return service.list(workspaceOf(workspaceId), filters ?? {})
  })

  server.handle(RPC_CHANNELS.artifacts.GET, async (_ctx, workspaceId: string, id: string): Promise<ArtifactConfig | null> => {
    return service.get(workspaceOf(workspaceId), id)
  })

  server.handle(RPC_CHANNELS.artifacts.GET_VERSION, async (_ctx, workspaceId: string, id: string, n?: number): Promise<ArtifactVersionResult> => {
    return service.getVersion(workspaceOf(workspaceId), id, n ?? undefined)
  })

  server.handle(RPC_CHANNELS.artifacts.LIST_VERSIONS, async (_ctx, workspaceId: string, id: string): Promise<ArtifactVersion[]> => {
    return service.listVersions(workspaceOf(workspaceId), id)
  })

  server.handle(RPC_CHANNELS.artifacts.CREATE, async (_ctx, workspaceId: string, input: ArtifactCreateRequest): Promise<ArtifactConfig> => {
    const { sessionId, ...rest } = input
    const written = await service.create(workspaceOf(workspaceId), rest, userWriter(sessionId))
    return written.config
  })

  server.handle(
    RPC_CHANNELS.artifacts.UPDATE,
    async (_ctx, workspaceId: string, id: string, input: ArtifactUpdateRequest): Promise<{ config: ArtifactConfig; version: ArtifactVersion }> => {
      return service.update(workspaceOf(workspaceId), id, input, { kind: 'user' })
    },
  )

  server.handle(
    RPC_CHANNELS.artifacts.RESTORE_VERSION,
    async (_ctx, workspaceId: string, id: string, n: number, base?: number): Promise<ArtifactConfig> => {
      return service.restoreVersion(workspaceOf(workspaceId), id, n, { kind: 'user' }, base ?? undefined)
    },
  )

  server.handle(RPC_CHANNELS.artifacts.RENAME, async (_ctx, workspaceId: string, id: string, name: string): Promise<ArtifactConfig> => {
    return service.rename(workspaceOf(workspaceId), id, name)
  })

  server.handle(RPC_CHANNELS.artifacts.PIN, async (_ctx, workspaceId: string, id: string, pinned: boolean): Promise<ArtifactConfig> => {
    return service.pin(workspaceOf(workspaceId), id, pinned)
  })

  server.handle(RPC_CHANNELS.artifacts.DUPLICATE, async (_ctx, workspaceId: string, id: string): Promise<ArtifactConfig> => {
    return service.duplicate(workspaceOf(workspaceId), id)
  })

  server.handle(RPC_CHANNELS.artifacts.DELETE, async (_ctx, workspaceId: string, id: string): Promise<void> => {
    await service.delete(workspaceOf(workspaceId), id)
  })

  server.handle(
    RPC_CHANNELS.artifacts.EXPORT_XLSX,
    async (_ctx, workspaceId: string, id: string, n?: number, content?: string): Promise<{ base64: string; fileName: string }> => {
      const version = await service.getVersion(workspaceOf(workspaceId), id, n ?? undefined)
      if ('error' in version) throw new Error(`Version ${version.version} of "${version.config.name}" cannot be read.`)
      if (version.config.type !== 'sheet') throw new Error(`"${version.config.name}" is not a sheet.`)
      // The grid's own content when it has edits not saved yet, else the version's
      const bytes = await exportSheetXlsx(typeof content === 'string' ? content : version.content)
      const fileName = `${version.config.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'sheet'}.xlsx`
      return { base64: Buffer.from(bytes).toString('base64'), fileName }
    },
  )

  server.handle(
    RPC_CHANNELS.artifacts.IMPORT_OFFICE_FILE,
    async (_ctx, workspaceId: string, path: string, sessionId?: string): Promise<{ config: ArtifactConfig; dropped: string[] }> => {
      // Only a file the app may open (the folders the file preview reads), never any path the caller names.
      const safePath = await validateFilePath(path, getWorkbenchAllowedDirs(deps, workspaceId))
      const { dropped, ...input } = await officeFileToArtifactInput(safePath)
      const written = await service.create(workspaceOf(workspaceId), { ...input, origin: 'imported' }, userWriter(sessionId ?? undefined))
      return { config: written.config, dropped }
    },
  )

  // Drafts (ART-39): the person's unsaved edits, written by the editor every few seconds.
  server.handle(RPC_CHANNELS.artifacts.GET_DRAFT, async (_ctx, workspaceId: string, id: string): Promise<ArtifactDraftState | null> => {
    return artifactDraftState(workspaceOf(workspaceId).rootPath, id)
  })

  server.handle(
    RPC_CHANNELS.artifacts.SAVE_DRAFT,
    async (_ctx, workspaceId: string, id: string, base: number, content: string): Promise<ArtifactDraft> => {
      return saveArtifactDraft(workspaceOf(workspaceId).rootPath, id, { base, content })
    },
  )

  server.handle(RPC_CHANNELS.artifacts.DISCARD_DRAFT, async (_ctx, workspaceId: string, id: string): Promise<void> => {
    await discardArtifactDraft(workspaceOf(workspaceId).rootPath, id)
  })

  server.handle(
    RPC_CHANNELS.artifacts.MERGE_DRAFT,
    async (_ctx, workspaceId: string, id: string, labels?: { mine: string; theirs: string }): Promise<ArtifactDraftMerge> => {
      const root = workspaceOf(workspaceId).rootPath
      const draft = await readArtifactDraft(root, id)
      if (!draft) throw new Error(`Artifact "${id}" has no draft.`)
      const merged = await mergeArtifactDraft(root, id, draft, labels)
      // The merged text is the draft now, on top of the version it was merged with.
      await saveArtifactDraft(root, id, { base: merged.current, content: merged.text })
      return merged
    },
  )
}
