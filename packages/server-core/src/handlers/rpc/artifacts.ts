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
  ArtifactSaveFromChatRequest,
  ArtifactSaveFromChatResult,
  ArtifactType,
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
import { artifactPaths, readArtifactVersion } from '@nexgile/shared/artifacts/store'
import { isArtifactId } from '@nexgile/shared/artifacts/validation'
import { turnIdForMessage } from '@nexgile/shared/artifacts/save-from-chat'
import { isArtifactType } from '@nexgile/core/types'
import type { ProjectArtifactEntry } from '@nexgile/shared/artifacts/project-artifacts'
import { join } from 'node:path'
import { artifactHasThumbnail, readArtifactThumbnailImages, type ArtifactThumbnailImages } from '@nexgile/shared/artifacts/thumbnails'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.artifacts.LIST,
  RPC_CHANNELS.artifacts.LIST_FOR_PROJECT,
  RPC_CHANNELS.artifacts.THREAD_TITLES,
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
  RPC_CHANNELS.artifacts.SAVE_FROM_CHAT,
  RPC_CHANNELS.artifacts.GET_THUMBNAIL,
  RPC_CHANNELS.artifacts.GET_DATA,
] as const

/** A capture to make: the artifact's current version, in the schemes its type needs (ART-28). */
export interface ArtifactThumbnailRequest {
  workspaceId: string
  workspaceRootPath: string
  id: string
}

let enqueueThumbnail: ((req: ArtifactThumbnailRequest) => void) | null = null
let thumbnailPush: ((workspaceId: string, event: { id: string; version: number }) => void) | null = null

/**
 * Installs the capturer (Electron main only, as for pages). Without one, created and updated
 * artifacts get no thumbnail and gallery cards keep their placeholder.
 */
export function setArtifactThumbnailer(fn: ((req: ArtifactThumbnailRequest) => void) | null): void {
  enqueueThumbnail = fn
}

/** Tells every window of the workspace that an artifact has a new thumbnail. */
export function notifyArtifactThumbnail(workspaceId: string, id: string, version: number): void {
  thumbnailPush?.(workspaceId, { id, version })
}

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
    // A new version of a visual type gets a thumbnail; an unchanged one is skipped by the capturer
    if ((event.change === 'created' || event.change === 'updated') && event.artifact && artifactHasThumbnail(event.artifact.type) && enqueueThumbnail) {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (workspace) enqueueThumbnail({ workspaceId: workspace.id, workspaceRootPath: workspace.rootPath, id: event.id })
    }
  })
  // A page's files the service changed (ART-10): poke the watcher so pages:changed goes out too.
  service.onPageChanged((workspace, slug) => {
    deps.sessionManager.notifyConfigFileChange(workspace.rootPath, pageConfigRelativePath(slug))
  })
  thumbnailPush = (workspaceId, event) => {
    pushTyped(server, RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED, { to: 'workspace', workspaceId }, workspaceId, event)
  }

  /** The person writing, from a chat when `sessionId` names one (its provenance is looked up, never taken from input). */
  function userWriter(sessionId: string | undefined): ArtifactWriter {
    const facts = sessionId ? deps.sessionManager.getArtifactSessionFacts(sessionId) : null
    return facts ? { kind: 'user', facts } : { kind: 'user' }
  }

  server.handle(RPC_CHANNELS.artifacts.LIST, async (_ctx, workspaceId: string, filters?: ArtifactListFilters): Promise<ArtifactConfig[]> => {
    return service.list(workspaceOf(workspaceId), filters ?? {})
  })

  server.handle(RPC_CHANNELS.artifacts.LIST_FOR_PROJECT, async (_ctx, workspaceId: string, project: string): Promise<ProjectArtifactEntry[]> => {
    return service.listForProject(workspaceOf(workspaceId), project)
  })

  server.handle(RPC_CHANNELS.artifacts.THREAD_TITLES, async (_ctx, workspaceId: string, projectIds: string[]): Promise<Record<string, Record<string, string>>> => {
    return service.threadTitles(workspaceOf(workspaceId), Array.isArray(projectIds) ? projectIds.filter(id => typeof id === 'string') : [])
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

  // Save as artifact (ART-31). The answer's text and the turn come from the session, never from input.
  server.handle(
    RPC_CHANNELS.artifacts.SAVE_FROM_CHAT,
    async (_ctx, workspaceId: string, input: ArtifactSaveFromChatRequest): Promise<ArtifactSaveFromChatResult> => {
      const session = await deps.sessionManager.getSession(input.sessionId)
      if (!session) throw new Error('That chat is not available.')
      const message = session.messages.find(m => m.id === input.messageId)
      if (!message || message.role !== 'assistant') throw new Error('That message is not an answer in this chat.')
      let type: ArtifactType
      let content: string
      if (input.block) {
        if (!input.type || !isArtifactType(input.type) || typeof input.content !== 'string') throw new Error('A block needs its type and content.')
        type = input.type
        content = input.content
      } else {
        type = 'doc'
        content = message.content
      }
      if (!content.trim()) throw new Error('There is nothing to save in that message.')
      const turnId = turnIdForMessage(session.messages, input.messageId)
      const facts = deps.sessionManager.getArtifactSessionFacts(input.sessionId) ?? { sessionId: input.sessionId }
      const writer: ArtifactWriter = { kind: 'user', facts: { ...facts, ...(turnId ? { turnId } : {}) } }
      const savedFrom = { sessionId: input.sessionId, messageId: input.messageId, ...(input.block ? { block: input.block } : {}) }
      return service.saveFromChat(workspaceOf(workspaceId), { savedFrom, type, name: input.name, content }, writer)
    },
  )

  // The current version's thumbnail, when one is captured for it; null otherwise (the card shows its placeholder)
  server.handle(RPC_CHANNELS.artifacts.GET_THUMBNAIL, async (_ctx, workspaceId: string, id: string): Promise<ArtifactThumbnailImages | null> => {
    const workspace = workspaceOf(workspaceId)
    let current: { n: number; digest: string }
    try {
      current = (await readArtifactVersion(workspace.rootPath, id)).version
    } catch {
      return null
    }
    const digest = current.digest
    // A page (ART-10) keeps the poster the page thumbnailer draws with its data: that is its thumbnail
    const { loadPageConfig, getPageThumbnailPath, isThumbnailFresh } = await import('@nexgile/shared/pages')
    const page = loadPageConfig(workspace.rootPath, id)
    if (page) {
      if (!isThumbnailFresh(page)) {
        deps.sessionManager.enqueuePageThumbnail(workspace.id, workspace.rootPath, id)
        return null
      }
      try {
        const { readFileSync } = await import('node:fs')
        return { version: current.n, digest, light: `data:image/jpeg;base64,${readFileSync(getPageThumbnailPath(workspace.rootPath, id)).toString('base64')}` }
      } catch {
        return null
      }
    }
    const images = readArtifactThumbnailImages(workspace.rootPath, id, digest)
    // A thumbnail made by an older version: ask for one of this version
    if (!images && enqueueThumbnail) {
      const config = await service.get(workspace, id)
      if (config && artifactHasThumbnail(config.type)) enqueueThumbnail({ workspaceId: workspace.id, workspaceRootPath: workspace.rootPath, id })
    }
    return images
  })

  // A data artifact's data store, as write_artifact_data left it (ART-34): the open dashboard lays its series over the content's
  server.handle(RPC_CHANNELS.artifacts.GET_DATA, async (_ctx, workspaceId: string, id: string): Promise<Record<string, unknown> | null> => {
    const workspace = workspaceOf(workspaceId)
    if (!isArtifactId(id)) return null
    const { readFile } = await import('node:fs/promises')
    try {
      const snapshot = JSON.parse(await readFile(join(artifactPaths(workspace.rootPath, id).data, 'snapshot.json'), 'utf8')) as unknown
      return snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? (snapshot as Record<string, unknown>) : null
    } catch {
      return null
    }
  })
}
