/**
 * The web host's client API on a runner connection (WEB-01, WEB-02): the same `ElectronAPI` the
 * desktop preload builds, made from `CHANNEL_MAP` over a WebSocket to the runner, with every
 * method given its web behaviour by `method-dispositions.ts`:
 *
 * - `browser` methods come from the groups in `methods/` (the page, the tab, this browser's
 *   preferences);
 * - `runner` methods stay as `buildClientApi` builds them;
 * - `hidden` methods reject with `HostFeatureUnavailableError` (`hidden-methods.ts`) unless their
 *   channel came back (`availability.ts`).
 *
 * Every read of a runner file is checked against what one answer carries first, and opening a
 * file downloads it (`files/`, WEB-09); those reads stay `runner` methods with a size check in front.
 *
 * The tab also answers the runner's client capabilities (`client-capabilities.ts`). WEB-05
 * passes a platform connection (`kind: 'cloud-runner'`) instead of the development one, with the
 * workspace's platform ids (`platform`): files over one message's limit then go through object
 * storage (WEB-14, `files/large-files.ts`): uploads from the file chooser, downloads, and PDF
 * previews up to 200 MiB.
 *
 * A call the gateway or the runner refuses for the person's workspace role (`FORBIDDEN_ROLE`, a viewer's change,
 * WEB-05 step 5) shows the `cloud.workspace.viewOnlyRefused` toast and still rejects, so the screen that made it
 * keeps its own handling; it is never an error screen. An editor's refusal says what only the owner may change, and the
 * browser's own refusals (somebody else has it) have none (`role-refusal.ts`). What a chat's screens send by themselves has no toast
 * (`screen-commands.ts`). On an AI connection or sign-in channel the toast says
 * `cloud.ai.ownerManages` instead (WEB-06, D11), or the organisation's rule for its shared connections (WEB-17), and
 * the runner's AI connection refusals reach the screens worded by key (`ai-error-keys.ts`). The provider sign-ins are the web's own flows (`sign-ins.ts`, WEB-06 step 5).
 */
import { WsRpcClient, type WsRpcClientOptions } from '@nexgile/app-ui/transport/client'
import { buildClientApi } from '@nexgile/app-ui/transport/build-api'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { holdPageFor } from '@nexgile/app-ui/shared/page-leave'
import { setWorkspaceBreadcrumbSink } from '@nexgile/app-ui/shared/workspace-breadcrumbs'
import type { HostCapabilities } from '@/host/types'
import { i18n } from '@nexgile/shared/i18n'
import { createAvailability, type RunnerKind, type WebHostAvailability } from './availability'
import { installCallCounter } from './call-counter'
import { openFileDialogMethod, registerClientCapabilities, uploadLargeFileMethod, UPLOAD_TO_WORKSPACE, WEB_CLIENT_CAPABILITIES, type ClientCapabilityDeps, type PickedFile } from './client-capabilities'
import type { WebCrashReporter } from './crash'
import { hiddenMethod } from './hidden-methods'
import { createProviderSignIns, type ProviderSignInDeps, type ProviderSignIns } from './sign-ins'
import { createWebHostCapabilities } from './host-capabilities'
import { isListenerMethod, METHOD_DISPOSITIONS, type Disposition } from './method-dispositions'
import { badgeMethods } from './methods/badge'
import { colorThemeMethods } from './methods/color-theme'
import { confirmDialogMethods } from './methods/confirm-dialog'
import { crashConsentMethods } from './methods/crash-consent'
import { dialogMethods } from './methods/dialogs'
import { editCommandMethods } from './methods/edit-commands'
import { editorSettingsMethods } from './methods/editor-settings'
import { inputSettingsMethods } from './methods/input-settings'
import { focusMethods } from './methods/focus'
import { frameThemeMethods } from './methods/frame-theme'
import { keybindingMethods } from './methods/keybindings'
import { createWebNotifications } from './methods/notifications'
import { openUrlMethods } from './methods/open-url'
import { runtimeMethods } from './methods/runtime'
import { createSkillPublish } from './methods/skill-publish'
import { systemThemeMethods } from './methods/system-theme'
import { transportMethods } from './methods/transport'
import { updateInfoMethods } from './methods/update-info'
import type { HostLog, WebHostEnvironment, WebHostMethodContext, WebHostMethods, WebPage } from './methods/types'
import { windowMethods } from './methods/window'
import { browserPage, browserPickFiles } from './page'
import { webCrashReporter } from './shell-host'
import { DEFAULT_MAX_MESSAGE_BYTES, maxAttachmentBytes, RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { FileStat } from '@nexgile/shared/protocol'
import { hostRoleAllows, peekAppHost, type WorkspaceAccess } from '@/host'
import { downloadBytes } from '@/lib/browser-download'
import { getPathBasename } from '@/lib/platform'
import { isForbiddenRole } from '@/lib/feature-disabled'
import { isConnectionLoss, wordConnectionLoss, wordFullDisk } from '@/lib/file-error'
import { callNeeds } from '@nexgile/shared/protocol/cloud-rights'
import { askOverBreaks, mayAskAgain } from './reads-again'
import { refusedForRole, roleRefusalKey } from './role-refusal'
import { isScreenCommand } from './screen-commands'
import { createIdempotencyKey, type PlatformClient } from '@nexgile/platform-client'
import { bytesToBase64 } from './client-capabilities'
import { hashInWorker } from './files/hash'
import { memoryKeeper, uploadKeeper, type UploadKeeper } from './files/kept-uploads'
import { createLargeFiles, FILES_AT_ONCE, type LargeFiles, type LargeFilesDeps, type PlatformWorkspace } from './files/large-files'
import { flagsStore } from '../shell/flags'
import { createFileOpener, type LargeFileDownload } from './files/open-file'
import { onBackAgain } from './files/patient'
import { createLimitedReads, sizeMb, type FileBreadcrumb } from './files/read-limits'
import { createPlaces } from './files/send-file'
import { downloadFolderWithNotice, downloadWithNotice } from './files/transfer-notices'
import { createUploadLine, UPLOADS_CHANNEL, type ChannelLike, type UploadLine } from './files/upload-line'
import { uploadProblemText } from './files/upload-problem-text'
import { platform as tabPlatform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { wordingOfSpace } from '../shell/space-wording'
import { tabsChannel } from '../shell/tabs-channel'
import { exportMethods, exportTooLargeOf } from './methods/exports'
import { fileMethods } from './methods/files'
import { browserSignInPopup, createWebSourceOAuth, type SignInPopup } from './source-oauth'
import { AI_RESULT_METHODS, aiErrorCode, aiFailureCode, aiRoleRefusalKey, isAiConnectionChannel, wordAiError, wordAiResult } from './ai-error-keys'
import { withTraceparentParam } from '../shell/traceparent'

/** Where the page's runner is: the WebSocket URL, the token for its handshake, a name for logs. */
export interface RunnerConnection {
  url: string
  token?: string
  label: string
  /** The development server (no channel guard) or a cloud runner */
  kind: RunnerKind
  /**
   * The organisation and the platform's id of the workspace (WEB-05's cloud connection): files over
   * one message's limit go through object storage (WEB-14). A development runner has none.
   */
  platform?: PlatformWorkspace
  /**
   * The person's role in a cloud workspace. A call it does not reach is refused here with the gateway's own words and
   * never sent: the gateway counts refused calls and ends the connection of a page that makes 20 in a minute
   * (`too_many_refusals`), which a viewer's screens did by opening a few chats and typing. The page loads again when the
   * role changes, so it is right for as long as the host is.
   */
  role?: WorkspaceAccess
  /** With `role`: what the organisation's own roles let them do there (CTL-3); unset: all that the role allows. */
  rights?: readonly string[]
}

export interface WebHost {
  api: ElectronAPI
  client: WsRpcClient
  availability: WebHostAvailability
  /** FND-03's host capabilities, from the dispositions and the runner's channels */
  capabilities: HostCapabilities
  /** The runner workspace the page shows; null until one is chosen (or when the runner has none). */
  readonly runnerWorkspaceId: string | null
  /** The methods the web host answers itself (the coverage test checks every `browser` method is one). */
  readonly browserMethods: ReadonlySet<string>
  /** SHW-8: the files that go from the person's computer into folders; none without the platform. */
  uploads?: UploadLine
  /**
   * The page may be going away (`beforeunload`): for a short while a call that fails because the
   * connection is lost waits forever instead, as after `dispose`. Firefox closes the runner's
   * WebSocket (1001, going away) between `beforeunload` and `pagehide`, so without this every call
   * in flight during a reload is logged as an error by the shared app.
   */
  pageLeaving(): void
  dispose(): void
}

/** The id of the view-only toast: a second refusal replaces it instead of stacking another. */
export const VIEW_ONLY_TOAST_ID = 'cloud-view-only-refused'

/**
 * The calls this page sends the gateway: under its limit for one connection (50 messages a second, 200 at once; over it
 * the gateway closes the connection), so that a page that opens much at once waits a moment instead of losing it.
 */
export const GATEWAY_PACE = { perSecond: 40, burst: 150 }

/** How long after `beforeunload` a lost connection counts as the page going away. */
export const LEAVING_GRACE_MS = 3_000

export interface CreateWebHostDeps {
  /** Makes the client (a test passes a fake). */
  createClient?: (url: string, options: WsRpcClientOptions) => WsRpcClient
  env?: WebHostEnvironment
  page?: WebPage
  log?: HostLog
  crash?: Pick<WebCrashReporter, 'enabled' | 'consentChanged' | 'captureException'> & Partial<Pick<WebCrashReporter, 'addBreadcrumb'>>
  pickFiles?: (options: { multiple: boolean; accept?: string }) => Promise<PickedFile[] | null>
  windowConfirm?: (message: string) => boolean
  /** The clock `pageLeaving` is measured with (a test passes its own). */
  now?: () => number
  /** For how long a read waits for a connection that broke (reads-again.ts) */
  readPatienceMs?: number
  /** Saves downloaded bytes (a test passes its own; `downloadBytes` in the page) */
  download?: (bytes: Uint8Array, fileName: string) => void
  /** WEB-14's download of a file over the read limit (default: through storage when `conn.platform` is set) */
  largeFileDownload?: () => LargeFileDownload | undefined
  /** A folder as one .zip file (default: through storage, while `cloud.folder_download` is on) */
  folderDownload?: () => ((path: string) => Promise<void>) | undefined
  /** The platform's client for WEB-14's transfers and Publish to organisation (default: the tab's, `shell/platform.ts`) */
  platform?: Pick<PlatformClient, 'call'>
  /** WEB-14's transfers, made from the connection (a test passes its own) */
  largeFiles?: LargeFiles
  /** Opens the source sign-in's popup (WEB-16) and the provider sign-ins' (WEB-06); a test passes its own */
  openSignInPopup?: () => SignInPopup | null
  /** The provider sign-ins' waits (WEB-06's Copilot status checks; a test passes a fake clock) */
  providerSignInTiming?: Pick<ProviderSignInDeps, 'sleep' | 'now' | 'copilotTimeoutMs' | 'copilotStatusIntervalMs'>
  /** The tab's origin, for the hosted callback (default `location.origin`) */
  origin?: () => string
  /** Overrides of the transfers' parts (a test passes its PUT, hash and clock) */
  largeFileDeps?: Partial<LargeFilesDeps>
  /** An organisation's name for Publish to organisation's answer (default: the session's memberships; SAG-03) */
  orgName?: (orgId: string) => string
}

function browserEnvironment(): WebHostEnvironment {
  return {
    matchMedia: query => window.matchMedia(query),
    hasFocus: () => document.hasFocus(),
    addEventListener: (type, listener) => window.addEventListener(type, listener),
    removeEventListener: (type, listener) => window.removeEventListener(type, listener),
  }
}

/** The client's own event after a reconnect, with whether the runner had forgotten this client (`isStale`). */
const TRANSPORT_RECONNECTED = '__transport:reconnected'

const defaultLog: HostLog = (message, detail) => (detail === undefined ? console.warn(message) : console.warn(message, detail))

/** Sets `api.browserPane.list` for `browserPane.list`, `api.getUpdateInfo` for `getUpdateInfo`. */
function setMethod(api: Record<string, unknown>, method: string, fn: unknown): void {
  const dot = method.indexOf('.')
  if (dot === -1) {
    api[method] = fn
    return
  }
  const namespace = method.slice(0, dot)
  const holder = (api[namespace] ??= {}) as Record<string, unknown>
  holder[method.slice(dot + 1)] = fn
}

function getMethod(api: Record<string, unknown>, method: string): unknown {
  const dot = method.indexOf('.')
  if (dot === -1) return api[method]
  return (api[method.slice(0, dot)] as Record<string, unknown> | undefined)?.[method.slice(dot + 1)]
}

/** The runner methods the web host answers with its own sign-in flows (`sign-ins.ts`, WEB-06). */
const PROVIDER_SIGN_IN_METHODS: ReadonlyArray<keyof ProviderSignIns> = ['startClaudeOAuth', 'exchangeClaudeCode', 'startChatGptOAuth', 'completeChatGptOAuthFromUrl', 'startCopilotOAuth']

export function createWebHost(conn: RunnerConnection, deps: CreateWebHostDeps = {}): WebHost {
  // ADR 0014: this code is outside React, so outside `SpaceWording`; a sentence that names the space reads as the
  // workspace's own space
  const hostWording = () => wordingOfSpace(sessionStore.snapshot().session?.memberships, conn.platform?.orgId)
  const options: WsRpcClientOptions = {
    token: conn.token,
    autoReconnect: true,
    mode: 'remote',
    clientCapabilities: [...WEB_CLIENT_CAPABILITIES],
    // OPS-04: each connect to a cloud workspace starts a trace the gateway and the runner continue (traceparent.ts)
    ...(conn.kind === 'cloud-runner' ? { urlForAttempt: (url: string) => withTraceparentParam(url), requestPace: GATEWAY_PACE } : {}),
  }
  const client = (deps.createClient ?? ((url, opts) => new WsRpcClient(url, opts)))(conn.url, options)
  const page = deps.page ?? browserPage()
  const log = deps.log ?? defaultLog
  const crash = deps.crash ?? webCrashReporter
  const availability = createAvailability(client, conn.kind)
  const context: WebHostMethodContext = {
    client,
    invoke: (channel, ...args) => settled.invoke(channel, ...args),
    env: deps.env ?? browserEnvironment(),
    page,
    availability,
    log,
    workspace: { id: null },
  }

  let disposed = false
  const now = deps.now ?? Date.now
  let leavingAt: number | null = null
  const goingAway = (error: unknown) => disposed || (leavingAt !== null && now() - leavingAt < LEAVING_GRACE_MS && isConnectionLoss(error))
  // Once the host is disposed (the page is going away), a call the shared app still waits for never
  // settles instead of failing with "Client destroyed": the app would only log that failure as an
  // error on the way out. The same for a lost connection just after `beforeunload` (`pageLeaving`).
  // In development and test builds the calls are counted (call-counter.ts). The condition is written
  // out here so a production build folds it and leaves the counter out of the workspace page's chunk
  // (`build/guards.ts` fails a build that has it).
  const send = (channel: string, args: unknown[]): Promise<unknown> => {
    const refused = refusedForRole(channel, conn, args)
    if (refused) return Promise.reject(refused)
    const ask = () => client.invoke(channel, ...args)
    return mayAskAgain(channel) ? askOverBreaks(ask, client, deps.readPatienceMs) : ask()
  }
  // The page is not loaded again in the middle of a call that does something (leavePageKeeping)
  const held = (channel: string, args: unknown[], call: Promise<unknown>) => (callNeeds(channel, args).length > 0 ? holdPageFor(call) : call)
  const settled: Parameters<typeof buildClientApi>[0] = {
    invoke: (channel, ...args) =>
      held(channel, args, send(channel, args)).catch((error: unknown) => {
        if (goingAway(error)) return new Promise<never>(() => {})
        wordConnectionLoss(error, i18n.t('workbench.fileError.connection'))
        wordFullDisk(error, i18n.t('cloud.errors.diskFull'))
        if (isForbiddenRole(error) && !isScreenCommand(channel, args)) {
          const ai = isAiConnectionChannel(channel)
          const words = ai ? aiRoleRefusalKey(error) : roleRefusalKey(channel, error)
          if (words) {
            const message = i18n.t(words, hostWording())
            page.toast({ id: VIEW_ONLY_TOAST_ID, kind: 'error', message, unlessSaid: true })
            // A screen that shows the error as well says the same, not the gateway's words about a channel
            if (!ai && error instanceof Error) error.message = message
          }
        }
        return Promise.reject(error)
      }),
    on: (channel, callback) => client.on(channel, callback),
    handleCapability: (channel, handler) => client.handleCapability(channel, handler),
  }
  const rpc = import.meta.env.DEV || import.meta.env.MODE === 'test' ? installCallCounter(settled) : settled
  const api = buildClientApi(rpc, CHANNEL_MAP, channel => availability.isChannelAvailable(channel), () => context.workspace.id) as unknown as Record<string, unknown>

  // Hidden methods: fail closed, or go to the runner once their channel came back
  const logged = new Set<string>()
  for (const [method, disposition] of Object.entries(METHOD_DISPOSITIONS) as Array<[string, Disposition]>) {
    if (disposition.kind !== 'hidden') continue
    const forward = getMethod(api, method) as ((...args: unknown[]) => unknown) | undefined
    setMethod(api, method, hiddenMethod({
      method,
      disposition,
      listener: isListenerMethod(method),
      forward,
      isShown: () => availability.isHiddenShown(method, disposition),
      log,
      logged,
    }))
  }

  // Runner files (WEB-09): every read is checked against what one answer carries first, and
  // opening a file downloads it (`files/`)
  const breadcrumb = (crumb: FileBreadcrumb) => crash.addBreadcrumb?.({ category: 'files', message: crumb.message, data: crumb.data })
  // What this browser keeps of files on their way, and the places that all of them share (SHW-8)
  const places = createPlaces(FILES_AT_ONCE)
  let kept: UploadKeeper | null = null
  const keeper = (): UploadKeeper => {
    if (kept) return kept
    const userId = sessionStore.snapshot().session?.user.id
    const place = { userId: userId ?? '', orgId: conn.platform?.orgId ?? '', workspaceId: conn.platform?.workspaceId ?? '' }
    return kept = userId && typeof indexedDB !== 'undefined' ? uploadKeeper(place) : memoryKeeper(place)
  }
  // Files over one message's limit, through object storage (WEB-14): only with the platform behind the page
  const largeFiles: LargeFiles | undefined = deps.largeFiles ?? (conn.platform
    ? createLargeFiles({
      platform: deps.platform ?? tabPlatform,
      target: () => conn.platform ?? null,
      runnerWorkspaceId: () => context.workspace.id,
      invoke: (channel, ...args) => rpc.invoke(channel, ...args),
      downloadUrl: url => page.downloadUrl(url),
      keeper,
      places,
      ...deps.largeFileDeps,
    })
    : undefined)
  const large = () => (largeFiles?.available() ? largeFiles : undefined)
  // Files that are added to a folder from the Explorer (SHW-8)
  const uploads = conn.platform ? createUploadLine({
    platform: deps.platform ?? tabPlatform,
    target: () => conn.platform ?? null,
    runnerWorkspaceId: () => context.workspace.id,
    invoke: (channel, ...args) => rpc.invoke(channel, ...args),
    hash: deps.largeFileDeps?.hash ?? hashInWorker,
    places,
    onBackAgain,
    newKey: createIdempotencyKey,
    newId: createIdempotencyKey,
    uploadSmall: (workspaceId, file) => rpc.invoke(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE, workspaceId, file) as Promise<{ path: string }>,
    base64: bytesToBase64,
    smallBytes: () => maxAttachmentBytes(client.getConnectionState().maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES),
    keeper: keeper(),
    locks: typeof navigator === 'undefined' ? null : navigator.locks ?? null,
    channel: tabsChannel(UPLOADS_CHANNEL) as unknown as ChannelLike | null,
    words: (problem, upload) => uploadProblemText(problem, upload, sessionStore.snapshot().session?.memberships.find((m) => m.orgId === conn.platform?.orgId)),
    note: (failure, size) => breadcrumb({ message: 'file_transfer_failed', data: { area: 'files', direction: 'upload', phase: failure.detail.phase ?? 'unknown', code: failure.code, sizeMb: sizeMb(size) } }),
    tell: (kind, upload) => (kind === 'added'
      ? page.toast({ message: i18n.t('web.files.upload.addedElsewhere', { name: upload.name, folder: getPathBasename(upload.folder) || upload.folder }) })
      : page.toast({ kind: 'error', message: upload.problem?.words ?? i18n.t('web.files.upload.failed', { name: upload.name }) })),
  }) : undefined
  const runnerRead = <T>(method: string) => getMethod(api, method) as (path: string) => Promise<T>
  const readBinary = runnerRead<Uint8Array>('readFileBinary')
  const reads = createLimitedReads({
    stat: path => rpc.invoke(RPC_CHANNELS.file.STAT, path) as Promise<FileStat>,
    canStat: () => availability.isChannelAvailable(RPC_CHANNELS.file.STAT),
    readBinary,
    readDataUrl: runnerRead<string>('readFileDataUrl'),
    readText: runnerRead<string>('readFile'),
    maxMessageBytes: () => client.getConnectionState().maxMessageBytes,
    breadcrumb,
    large,
  })
  setMethod(api, 'readFileBinary', reads.readFileBinary)
  setMethod(api, 'readFileDataUrl', reads.readFileDataUrl)
  setMethod(api, 'readFile', reads.readFile)
  const download = deps.download ?? ((bytes: Uint8Array, fileName: string) => { downloadBytes(bytes, fileName) })
  const folderDownload = deps.folderDownload ?? (() => {
    const files = large()
    return files && flagsStore.isSetOn(conn.platform!.orgId, 'cloud.folder_download') ? (path: string) => downloadFolderWithNotice(path, files, { page, breadcrumb }) : undefined
  })
  const files = createFileOpener({
    page,
    log,
    reads,
    readBinary,
    download,
    breadcrumb,
    largeFileDownload: deps.largeFileDownload ?? (() => {
      const files = large()
      return files ? (path: string, stat: FileStat) => downloadWithNotice(path, stat.size, files, { page, breadcrumb }) : undefined
    }),
    folderDownload,
  })
  // A creation's export too large for one answer: the runner's refusal in the person's words (WEB-09)
  const runnerExport = getMethod(api, 'exportArtifact') as ElectronAPI['exportArtifact']
  setMethod(api, 'exportArtifact', (workspaceId: string, request: Parameters<ElectronAPI['exportArtifact']>[1]) =>
    runnerExport(workspaceId, request).catch((error: unknown) => { throw exportTooLargeOf(error, breadcrumb) ?? error }))

  // AI connections (WEB-06): the runner's refusals in the person's words, each failure a breadcrumb for the next crash
  // report with its code only (never a field's value or the runner's text)
  const word = (key: string) => i18n.t(key, hostWording())
  const aiBreadcrumb = (method: string, code: string) => crash.addBreadcrumb?.({ category: 'settings', message: `${method}: ${code}`, data: { area: 'settings', code } })
  for (const method of AI_RESULT_METHODS) {
    const runnerMethod = getMethod(api, method) as ((...args: unknown[]) => Promise<unknown>) | undefined
    if (typeof runnerMethod !== 'function') continue
    setMethod(api, method, (...args: unknown[]) => runnerMethod(...args).then(
      (result) => {
        const code = aiFailureCode(result)
        if (code) aiBreadcrumb(method, code)
        return wordAiResult(result, word)
      },
      (error: unknown) => {
        aiBreadcrumb(method, aiErrorCode(error))
        throw wordAiError(error, word)
      },
    ))
  }

  // Provider sign-ins (WEB-06 step 5): a popup from the person's click, ChatGPT's pasted address, Copilot's device
  // code with the status asked until it is signed in; each offered only while RUN-11's policy lists it
  const signIns = createProviderSignIns({
    invoke: (channel, ...args) => rpc.invoke(channel, ...args),
    openPopup: deps.openSignInPopup ?? browserSignInPopup,
    toast: toast => page.toast(toast),
    openTab: url => page.openTab(url),
    log,
    ...deps.providerSignInTiming,
  })
  for (const method of PROVIDER_SIGN_IN_METHODS) setMethod(api, method, signIns[method])

  // Browser methods
  const confirmDialog = confirmDialogMethods()
  const notifications = createWebNotifications(page, log)
  // Source sign-ins (WEB-16): a popup on the provider, back to platform-api's hosted callback
  const sourceOAuth = createWebSourceOAuth({
    invoke: (channel, ...args) => rpc.invoke(channel, ...args),
    openPopup: deps.openSignInPopup ?? browserSignInPopup,
    origin: deps.origin ?? (() => window.location.origin),
    broadcastChannel: name => page.broadcastChannel(name),
    toast: toast => page.toast(toast),
    dismissToast: id => page.dismissToast(id),
    openTab: url => page.openTab(url),
    log,
  })
  const capabilityDeps: ClientCapabilityDeps = {
    page,
    log,
    files,
    confirmHandler: confirmDialog.current,
    windowConfirm: deps.windowConfirm ?? (message => window.confirm(message)),
    pickFiles: deps.pickFiles ?? browserPickFiles(page, { offer: i18n.t('web.host.chooseFilesOffer'), choose: i18n.t('web.host.chooseFiles') }),
    upload: (workspaceId, file) => rpc.invoke(UPLOAD_TO_WORKSPACE, workspaceId, file) as Promise<{ path: string }>,
    workspaceId: () => context.workspace.id,
    maxMessageBytes: () => client.getConnectionState().maxMessageBytes,
    report: (error, report) => crash.captureException(error, report),
    largeFiles: large,
    breadcrumb,
  }
  // A viewer adds no files: the words a refused call has (above), before the person chose anything
  const refuseViewerPick = () => {
    if (hostRoleAllows(peekAppHost(), RPC_CHANNELS.file.OPEN_DIALOG)) return false
    page.toast({ id: VIEW_ONLY_TOAST_ID, kind: 'error', message: i18n.t('cloud.workspace.viewOnlyRefused', hostWording()) })
    return true
  }
  const groups: WebHostMethods[] = [
    runtimeMethods,
    transportMethods,
    confirmDialog.methods,
    windowMethods,
    focusMethods,
    systemThemeMethods,
    colorThemeMethods(),
    inputSettingsMethods(),
    frameThemeMethods,
    dialogMethods(),
    () => ({ openFileDialog: openFileDialogMethod(capabilityDeps, refuseViewerPick), uploadLargeFile: uploadLargeFileMethod(capabilityDeps), downloadFolder: async (path: string) => folderDownload()?.(path) }),
    openUrlMethods,
    notifications.methods,
    badgeMethods(),
    editCommandMethods,
    keybindingMethods,
    editorSettingsMethods,
    crashConsentMethods(crash),
    updateInfoMethods,
    fileMethods(files),
    exportMethods({ download, breadcrumb }),
    () => ({ performOAuth: sourceOAuth.performOAuth, submitOAuthCode: sourceOAuth.submitOAuthCode }),
    // Publish to organisation (SAG-03 step 4): the platform's route for the page's own workspace and organisation
    () => createSkillPublish({
      platform: deps.platform ?? tabPlatform,
      target: () => conn.platform ?? null,
      orgName: deps.orgName ?? (orgId => sessionStore.snapshot().session?.memberships.find(m => m.orgId === orgId)?.name ?? ''),
      t: (key, values) => i18n.t(key, { ...values, ...hostWording() }),
    }),
  ]
  const browserMethods = new Set<string>()
  for (const group of groups) {
    for (const [method, fn] of Object.entries(group(context))) {
      setMethod(api, method, fn)
      // `sessionPopupName` is a value, not a method
      if (typeof fn === 'function') browserMethods.add(method)
    }
  }

  registerClientCapabilities(client, capabilityDeps)

  // The terminal's and the Browser panel's steps for the next crash report (WEB-08): codes and reasons only
  const removeWorkspaceBreadcrumbs = setWorkspaceBreadcrumbSink(crumb =>
    crash.addBreadcrumb?.({ category: 'workspace', message: crumb.message, data: { ...crumb.data, area: 'workspace' } }))

  // A stale reconnect (the runner no longer knew this tab: its replay window passed, or the gateway reached a new
  // runner) starts a client with no workspace, so the runner pushes it nothing (threads, sessions): tell it the
  // workspace again first, before the shared app's own refresh (WEB-05)
  client.on(TRANSPORT_RECONNECTED, (isStale: boolean) => {
    const workspaceId = context.workspace.id
    if (!isStale || !workspaceId || disposed) return
    client.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, workspaceId).catch((error: unknown) => {
      if (!goingAway(error)) log('[web-host] could not tell the runner the workspace again after a stale reconnect', error instanceof Error ? error.message : error)
    })
  })

  return {
    api: api as unknown as ElectronAPI,
    client,
    availability,
    capabilities: createWebHostCapabilities(availability, { notificationState: notifications.state }),
    ...(uploads && { uploads }),
    get runnerWorkspaceId() {
      return context.workspace.id
    },
    browserMethods,
    pageLeaving() {
      leavingAt = now()
    },
    dispose() {
      if (disposed) return
      disposed = true
      removeWorkspaceBreadcrumbs()
      uploads?.stop()
      client.destroy()
    },
  }
}
