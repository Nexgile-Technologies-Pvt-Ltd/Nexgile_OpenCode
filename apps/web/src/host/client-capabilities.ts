/**
 * What the web host answers when a runner handler asks this tab for something (WEB-02 step 3):
 * server-core's client capabilities (`packages/server-core/src/transport/capabilities.ts`).
 * The tab advertises only the five it can answer, never `client:browser:invoke` (the cloud's
 * browser runs in the runner, RUN-06).
 *
 * - `client:confirmDialog`: the app's own dialog, which the page registers with
 *   `setConfirmDialogHandler`; before it does, `window.confirm` with the message.
 * - `client:openExternal`: a new tab with no opener. A request from the runner comes without the
 *   person's click, so the browser may block it: a toast then offers "Open", which opens it from
 *   that click. Dangerous links are refused, as the desktop refuses them.
 * - `client:openPath`, `client:showItemInFolder`: a skill's, spec's or plugin's "open" from the
 *   runner, with no click behind it: a notice names the file with **Copy path** and **Download**
 *   (WEB-09, `files/open-file.ts`), so a file reaches the person's downloads only when they ask.
 * - `client:openFileDialog`: the browser's file chooser; each file is uploaded to the workspace
 *   (`file:uploadToWorkspace`) and the answer is the runner paths, so the screens go on as on the
 *   desktop. Folder picks answer cancelled: in remote mode the screens use the runner-folder
 *   browser. A file over the message limit goes through object storage when the page has the
 *   platform behind it (WEB-14, `files/large-files.ts`, with a progress notice per file), up to
 *   `WORKSPACE_UPLOAD_MAX_BYTES` (`web.files.upload.tooLarge`); without the platform (a development
 *   runner) it is refused before anything is sent (`web.host.fileTooLarge`). A project Library's pick
 *   (`purpose: 'library'`) is first checked against the Library's limits (100 files, 1 GB each,
 *   2 GB in all), and refused whole with the Library's own words. A failed upload says so
 *   (`web.host.uploadFailed`) and the others still go. Failures are reported with the area, the
 *   code and the size rounded to 1 MB, never the file's name. A screen's own "Add files…"
 *   (`openFileDialog`) picks and uploads the same way without asking the runner first, so an
 *   upload that goes on after the connection was lost still ends where the person wanted the file.
 */
import { WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { libraryPickProblem } from '@nexgile/shared/projects/library-limits'
import { DEFAULT_MAX_MESSAGE_BYTES, formatAttachmentBytes, maxAttachmentBytes } from '@nexgile/shared/protocol'
import { classifyExternalUrl, formatBlockedUrlError } from '@nexgile/shared/utils/url-safety'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { binarySize } from '@/lib/binary-size'
import type { LargeFiles } from './files/large-files'
import type { FileOpener } from './files/open-file'
import type { FileBreadcrumb } from './files/read-limits'
import { uploadWithNotice } from './files/transfer-notices'
import type { HostLog, WebPage } from './methods/types'

// The names of server-core's capabilities (the unit test checks they are the same strings)
export const CLIENT_OPEN_EXTERNAL = 'client:openExternal'
export const CLIENT_OPEN_PATH = 'client:openPath'
export const CLIENT_SHOW_IN_FOLDER = 'client:showItemInFolder'
export const CLIENT_CONFIRM_DIALOG = 'client:confirmDialog'
export const CLIENT_OPEN_FILE_DIALOG = 'client:openFileDialog'

/** What the tab advertises in its handshake. */
export const WEB_CLIENT_CAPABILITIES: readonly string[] = [
  CLIENT_OPEN_EXTERNAL,
  CLIENT_OPEN_PATH,
  CLIENT_SHOW_IN_FOLDER,
  CLIENT_CONFIRM_DIALOG,
  CLIENT_OPEN_FILE_DIALOG,
]

/** The upload channel (WEB-02 step 4), remote-eligible, answered by the runner. */
export const UPLOAD_TO_WORKSPACE = 'file:uploadToWorkspace'

/** server-core's `ConfirmDialogSpec` (Electron's MessageBoxOptions). */
export interface ConfirmDialogSpec {
  type?: 'none' | 'info' | 'warning' | 'error' | 'question'
  title: string
  message: string
  detail?: string
  buttons: string[]
  defaultId?: number
  cancelId?: number
}

/** server-core's `FileDialogSpec` (Electron's OpenDialogOptions). */
export interface FileDialogSpec {
  title?: string
  defaultPath?: string
  properties?: string[]
  filters?: Array<{ name: string; extensions: string[] }>
  /** A project Library's pick (WEB-14): its limits are checked before the first byte */
  purpose?: 'library'
}

type ConfirmDialogHandler = Parameters<NonNullable<ElectronAPI['setConfirmDialogHandler']>>[0]

/** A file the person picked: what the upload needs from a browser `File`. */
export interface PickedFile {
  name: string
  size: number
  lastModified?: number
  /** The browser's media type (a large upload declares it) */
  type?: string
  arrayBuffer(): Promise<ArrayBuffer>
  /** A part of the file (a large upload hashes and sends it from here, never all in memory) */
  slice?(start?: number, end?: number): Blob
}

export interface ClientCapabilityDeps {
  page: WebPage
  log: HostLog
  /** Runner files in the browser (WEB-09) */
  files: Pick<FileOpener, 'runnerOpenPath' | 'runnerShowInFolder'>
  /** The page's confirmation dialog, once ConfirmDialogHost registered it */
  confirmHandler(): ConfirmDialogHandler
  /** `window.confirm` (the fallback before the page's dialog exists) */
  windowConfirm(message: string): boolean
  /** Shows the browser's file chooser; null when the person closed it */
  pickFiles(options: { multiple: boolean; accept?: string }): Promise<PickedFile[] | null>
  /** The runner's upload channel */
  upload(workspaceId: string, file: { name: string; base64: string; lastModified?: number }): Promise<{ path: string }>
  /** The workspace this tab shows */
  workspaceId(): string | null
  /** The runner's message limit from its handshake */
  maxMessageBytes(): number | undefined
  /** Reports a failed upload to the crash reporter (no file name) */
  report(error: unknown, context: { tags: Record<string, string>; extra: Record<string, unknown> }): void
  /** WEB-14's uploads through object storage; undefined (or not available) without the platform */
  largeFiles?: () => Pick<LargeFiles, 'available' | 'uploadLarge'> | undefined
  /** Notes a large upload's failure (`file_transfer_failed`, no file name) */
  breadcrumb?: (crumb: FileBreadcrumb) => void
}

export interface CapabilityRegistry {
  handleCapability(channel: string, handler: (...args: any[]) => Promise<any> | any): void
}

/** The answer to a confirmation without the app's dialog: OK is the default button, else cancel. */
export function confirmWithWindow(spec: ConfirmDialogSpec, confirm: (message: string) => boolean): { response: number } {
  const buttons = Array.isArray(spec.buttons) ? spec.buttons : []
  const cancelId = typeof spec.cancelId === 'number' ? spec.cancelId : Math.max(buttons.length - 1, 0)
  const defaultId = typeof spec.defaultId === 'number' ? spec.defaultId : 0
  const message = [spec.message, spec.detail].filter(Boolean).join('\n\n')
  return { response: confirm(message) ? defaultId : cancelId }
}

/** `accept` for the file input from the dialog's filters; none when a filter takes every file. */
export function acceptFromFilters(filters: FileDialogSpec['filters']): string | undefined {
  if (!Array.isArray(filters) || filters.length === 0) return undefined
  const extensions = filters.flatMap(filter => (Array.isArray(filter?.extensions) ? filter.extensions : []))
  if (extensions.length === 0 || extensions.some(extension => extension === '*' || extension === '')) return undefined
  return [...new Set(extensions.map(extension => `.${String(extension).replace(/^\.+/, '')}`))].join(',')
}

/** Base64 of bytes, in chunks (a spread of a large array overflows the call stack). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && code ? code : 'unknown'
}

/** The browser's file chooser, then each file uploaded to the workspace; answers the runner paths. `accept` goes before the spec's filters. */
async function pickAndUpload(deps: ClientCapabilityDeps, spec: FileDialogSpec, accept = acceptFromFilters(spec?.filters)): Promise<PickedPaths> {
  const { page, log } = deps
  const properties = Array.isArray(spec?.properties) ? spec.properties : []
  if (properties.includes('openDirectory')) {
    log('[web-host] A folder pick was asked of the tab: folders on the runner are picked with the folder browser')
    return { canceled: true, filePaths: [] }
  }
  const workspaceId = deps.workspaceId()
  if (!workspaceId) return { canceled: true, filePaths: [] }
  const picked = await deps.pickFiles({ multiple: properties.includes('multiSelections'), accept })
  if (!picked || picked.length === 0) return { canceled: true, filePaths: [] }

  // A Library pick that breaks its limits is refused whole, before any byte goes (WEB-14)
  if (spec?.purpose === 'library') {
    const problem = libraryPickProblem(picked)
    if (problem) {
      page.toast({ kind: 'error', message: problem.message })
      log(`[web-host] A Library pick was refused (${problem.code})`)
      return { canceled: true, filePaths: [] }
    }
  }

  const limit = maxAttachmentBytes(deps.maxMessageBytes() ?? DEFAULT_MAX_MESSAGE_BYTES)
  const paths: string[] = []
  for (const file of picked) {
    if (file.size > limit) {
      const path = await uploadInParts(deps, file)
      if (path) paths.push(path)
      if (path !== undefined) continue
      page.toast({ kind: 'error', message: i18n.t('web.host.fileTooLarge', { name: file.name, limit: formatAttachmentBytes(limit) }) })
      continue
    }
    try {
      const base64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
      const { path } = await deps.upload(workspaceId, { name: file.name, base64, ...(typeof file.lastModified === 'number' ? { lastModified: file.lastModified } : {}) })
      paths.push(path)
    } catch (error) {
      page.toast({ kind: 'error', message: i18n.t('web.host.uploadFailed', { name: file.name }), description: error instanceof Error ? error.message : undefined })
      const code = errorCode(error)
      log(`[web-host] An upload failed (${code})`)
      deps.report(error, { tags: { area: 'files', code }, extra: { sizeMb: Math.round(file.size / 1_000_000) } })
    }
  }
  return { canceled: paths.length === 0, filePaths: paths }
}

/** A file that is too large for one message, in parts (WEB-14). Its path; null when it was not added, which a notice says; undefined where there is no such way. */
async function uploadInParts(deps: Pick<ClientCapabilityDeps, 'page' | 'largeFiles' | 'breadcrumb'>, file: PickedFile): Promise<string | null | undefined> {
  const large = deps.largeFiles?.()
  if (!large?.available() || typeof file.slice !== 'function') return undefined
  if (file.size > WORKSPACE_UPLOAD_MAX_BYTES) {
    deps.page.toast({ kind: 'error', message: i18n.t('web.files.upload.tooLarge', { name: file.name, limit: binarySize(WORKSPACE_UPLOAD_MAX_BYTES) }) })
    return null
  }
  return uploadWithNotice(file as PickedFile & { slice: NonNullable<PickedFile['slice']> }, large, { page: deps.page, breadcrumb: crumb => deps.breadcrumb?.(crumb) })
}

/** For a file that somebody puts into the box of a chat. */
export const uploadLargeFileMethod = (deps: ClientCapabilityDeps): NonNullable<ElectronAPI['uploadLargeFile']> => file => uploadInParts(deps, file)

/** What a pick of files answers: Electron's OpenDialogReturnValue, with the runner's paths. */
export interface PickedPaths {
  canceled: boolean
  filePaths: string[]
}

/**
 * The shared app's `openFileDialog` in the browser: the choice and its uploads happen in this tab, and the screen gets
 * the paths, as from the runner's `file:openDialog` (which asks this tab through `client:openFileDialog`). `refuse` answers
 * true once it told a person whose role adds no files (a viewer): no chooser then.
 */
export function openFileDialogMethod(deps: ClientCapabilityDeps, refuse: () => boolean = () => false): ElectronAPI['openFileDialog'] {
  return async (options) => {
    if (refuse()) return []
    const picked = await pickAndUpload(deps, {
      properties: options?.multiple === false ? ['openFile'] : ['openFile', 'multiSelections'],
      ...(options?.purpose === 'library' ? { purpose: 'library' } : {}),
    }, options?.accept?.join(',') || undefined)
    return picked.filePaths
  }
}

export function registerClientCapabilities(client: CapabilityRegistry, deps: ClientCapabilityDeps): void {
  const { page, log } = deps

  client.handleCapability(CLIENT_CONFIRM_DIALOG, async (spec: ConfirmDialogSpec) => {
    const handler = deps.confirmHandler()
    if (handler) return await handler(spec)
    return confirmWithWindow(spec, deps.windowConfirm)
  })

  client.handleCapability(CLIENT_OPEN_EXTERNAL, async (url: string) => {
    const classification = classifyExternalUrl(url)
    if (classification.kind === 'dangerous') throw new Error(formatBlockedUrlError(classification))
    if (page.tryOpenTab(url)) return
    page.toast({
      message: i18n.t('web.host.openLinkBlocked'),
      description: url,
      action: { label: i18n.t('web.host.openLink'), onClick: () => page.openExternal(url) },
    })
  })

  client.handleCapability(CLIENT_OPEN_PATH, async (path: string) => {
    deps.files.runnerOpenPath(path)
    return {}
  })

  client.handleCapability(CLIENT_SHOW_IN_FOLDER, async (path: string) => {
    deps.files.runnerShowInFolder(path)
  })

  client.handleCapability(CLIENT_OPEN_FILE_DIALOG, (spec: FileDialogSpec = {}) => pickAndUpload(deps, spec))
}
