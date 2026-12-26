/**
 * Share (ART-41, #274), the renderer's side:
 * - **Send a copy…** (the viewer's, the card's and the gallery's Export menus) asks what to put in
 *   the file (`SendCopyDialogHost`), then the server builds it (its checks decide) and the person
 *   picks where to save `<name>.nexgile-artifact`;
 * - **opening** one (File → Open Shared Artifact…, the file opened with the app from the system,
 *   or dropped on the gallery or a project's Artifacts tab) adds it under Shared with you, or a
 *   newer copy as a version, and opens it;
 * - **Publish to Claude** for every type that draws as a page.
 */

import i18n from 'i18next'
import { toast } from 'sonner'
import type { ProviderHostKind } from '@config/provider-availability'
import type { ArtifactConfig, ArtifactImportResult } from '@nexgile/core/types'
import { ARTIFACT_BUNDLE_EXTENSION, isClaudePublishableType } from '@nexgile/shared/artifacts/bundle'
import type { ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'
import { openArtifactPage } from './artifact-open'

/** What a Send a copy request names: the artifact and the version the surface shows. */
export interface SendCopyRequest {
  workspaceId: string
  artifact: Pick<ArtifactConfig, 'id' | 'name' | 'comments'>
  version: number
}

export const SEND_COPY_REQUEST_EVENT = 'nexgile:artifact-send-copy'

/** Opens the Send a copy dialog (one host in the app answers). */
export function requestSendCopy(request: SendCopyRequest): void {
  window.dispatchEvent(new CustomEvent<SendCopyRequest>(SEND_COPY_REQUEST_EVENT, { detail: request }))
}

const message = (err: unknown) => (err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))

/** Builds the file (the server's checks decide) and saves it where the person picks. Returns the path, or null. */
export async function sendArtifactCopy(input: SendCopyRequest & { includeName: boolean; includeComments: boolean }): Promise<string | null> {
  const api = window.electronAPI
  try {
    const file = await api.shareArtifact(input.workspaceId, {
      id: input.artifact.id,
      version: input.version,
      includeName: input.includeName,
      includeComments: input.includeComments,
    })
    const saved = await api.saveTextFile({
      defaultFileName: file.fileName,
      content: file.base64,
      encoding: 'base64',
      title: i18n.t('artifacts.share.sendCopy'),
      filters: [{ name: i18n.t('artifacts.share.fileType'), extensions: [ARTIFACT_BUNDLE_EXTENSION] }],
    })
    if (!saved) return null
    toast.success(i18n.t('artifacts.share.saved', { name: input.artifact.name }), { description: saved.filePath })
    return saved.filePath
  } catch (err) {
    toast.error(i18n.t('artifacts.share.sendFailed'), { description: message(err) })
    return null
  }
}

/** Tells the person what opening a shared file did, and opens the artifact. */
export function announceImport(result: ArtifactImportResult, options: { open?: boolean } = {}): void {
  const { config, status } = result
  const from = config.shared?.from ?? config.shared?.file ?? config.importedFrom ?? ''
  if (status === 'created') toast.success(i18n.t('artifacts.share.opened', { name: config.name }), { description: i18n.t('artifacts.share.openedFrom', { from }) })
  else if (status === 'updated') toast.success(i18n.t('artifacts.share.updated', { name: config.name, version: result.version }), { description: i18n.t('artifacts.share.openedFrom', { from }) })
  else toast.info(i18n.t('artifacts.share.unchanged', { name: config.name }))
  if (options.open !== false) openArtifactPage({ id: config.id })
}

function openFailed(file: string, err: unknown): void {
  toast.error(i18n.t('artifacts.share.openFailed', { file: file.split(/[\\/]/).pop() || file }), { description: message(err) })
}

/** A shared artifact file on disk (the system opened the app with it). */
export async function openSharedArtifactPath(workspaceId: string, path: string, projectId?: string): Promise<ArtifactImportResult | null> {
  try {
    const result = await window.electronAPI.importSharedArtifact(workspaceId, { path }, projectId ? { projectId } : undefined)
    announceImport(result, { open: !projectId })
    return result
  } catch (err) {
    openFailed(path, err)
    return null
  }
}

/** Whether a dropped file is a shared artifact file. */
export function isSharedArtifactFile(file: Pick<File, 'name'>): boolean {
  return file.name.toLowerCase().endsWith(`.${ARTIFACT_BUNDLE_EXTENSION}`)
}

/** Whether a drag carries files (the drop may hold a shared artifact). */
export function dragHasFiles(event: Pick<DragEvent, 'dataTransfer'>): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/** Files dropped on the gallery or a project's Artifacts tab: each shared artifact file is opened. */
export async function openDroppedSharedArtifacts(workspaceId: string, files: readonly File[], projectId?: string): Promise<ArtifactImportResult[]> {
  const shared = files.filter(isSharedArtifactFile)
  if (shared.length === 0) {
    if (files.length > 0) toast.error(i18n.t('artifacts.share.notShared'))
    return []
  }
  const results: ArtifactImportResult[] = []
  for (const file of shared) {
    try {
      const path = window.electronAPI.getFilePath?.(file) ?? null
      const source = path
        ? { path }
        : { base64: await fileBase64(file), fileName: file.name }
      const result = await window.electronAPI.importSharedArtifact(workspaceId, source, projectId ? { projectId } : undefined)
      results.push(result)
      announceImport(result, { open: shared.length === 1 && !projectId })
    } catch (err) {
      openFailed(file.name, err)
    }
  }
  return results
}

async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** File → Open Shared Artifact…: the open dialog, then each chosen file. */
export async function openSharedArtifactsFromDialog(workspaceId: string): Promise<void> {
  try {
    const opened = await window.electronAPI.openSharedArtifactFiles(workspaceId)
    const ok = opened.filter(entry => entry.result)
    for (const entry of opened) {
      if (entry.result) announceImport(entry.result, { open: ok.length === 1 })
      else openFailed(entry.file, new Error(entry.error ?? ''))
    }
  } catch (err) {
    openFailed('', err)
  }
}

// ─── The file the system opened the app with ─────────────────────────────────

export const OPEN_SHARED_ARTIFACT_ACTION = 'open-shared-artifact'
export const OPEN_SHARED_ARTIFACT_EVENT = 'nexgile:open-shared-artifact'

let pendingPaths: string[] = []

/** The deep-link listener hands the path over; the host that opens files takes it (it may not be mounted yet). */
export function requestOpenSharedArtifact(path: string): void {
  pendingPaths.push(path)
  window.dispatchEvent(new CustomEvent<string>(OPEN_SHARED_ARTIFACT_EVENT, { detail: path }))
}

/** The paths that arrived and are not yet opened, cleared as they are taken. */
export function takePendingSharedArtifactPaths(): string[] {
  const paths = pendingPaths
  pendingPaths = []
  return paths
}

// ─── Publish to Claude ───────────────────────────────────────────────────────

/**
 * Whether Publish to Claude is offered for this artifact, and why it cannot run when it is not. The reason names who
 * set the policy, so it is worded by the caller's `t` (the hook's): in a workspace of a personal space that is the
 * personal wording (ADR 0014), which `i18n.t` here would not have.
 */
export function claudePublishState(
  artifact: Pick<ArtifactConfig, 'type'>,
  policy: Pick<ArtifactsPolicyState, 'enabled' | 'publishToClaude'>,
  hasClaudeAccount: boolean,
  t: (key: string) => string,
  /** Where the agent runs. A cloud workspace takes no sign-in with a Claude account, so without one nobody is asked for it. */
  host: ProviderHostKind = 'desktop',
): { offered: boolean; reason?: string } {
  if (!isClaudePublishableType(artifact.type)) return { offered: false }
  if (!hasClaudeAccount && host === 'cloud') return { offered: false }
  if (!policy.enabled || !policy.publishToClaude) return { offered: true, reason: t('artifacts.share.publishNotAllowed') }
  if (!hasClaudeAccount) return { offered: true, reason: t('artifacts.share.publishNeedsAccount') }
  return { offered: true }
}

/** Publishes (or updates) it on claude.ai; the toast offers to open it there. */
export async function publishToClaude(workspaceId: string, artifact: Pick<ArtifactConfig, 'id' | 'name' | 'claudeArtifact'>, version: number): Promise<void> {
  const id = toast.loading(i18n.t('artifacts.share.publishing', { name: artifact.name }))
  try {
    const config = await window.electronAPI.publishArtifactToClaude(workspaceId, artifact.id, version)
    const url = config.claudeArtifact?.url
    toast.success(i18n.t(artifact.claudeArtifact ? 'artifacts.share.republished' : 'artifacts.share.published', { name: artifact.name }), {
      id,
      ...(url ? { description: url, action: { label: i18n.t('artifacts.share.openOnClaude'), onClick: () => void window.electronAPI.openUrl(url) } } : {}),
    })
  } catch (err) {
    toast.error(i18n.t('artifacts.share.publishFailed'), { id, description: message(err).replace(/^ARTIFACT_[A-Z_]+: /, '') })
  }
}
