/**
 * WS-mode preload — replaces the full IPC preload (index.ts).
 *
 * Creates one WsRpcClient connected to the app's own embedded server on
 * 127.0.0.1. Nexgile Code is desktop-only (issue #7): there is no thin-client
 * mode and no remote server.
 *
 * HND-05 (#470): a RoutedClient wraps it. While a cloud workspace (opened from
 * Nexgile Cloud) is active, the channels RUN-10's table offers on the runner go
 * to that workspace through the runner gateway, with a gateway token the main
 * process gives on every connect (never kept here or logged); LOCAL_ONLY
 * channels stay on the local server. See packages/app-ui/src/transport/routed-client.ts.
 *
 * On localhost the WS handshake completes in <1ms. The React app takes >100ms
 * to initialise, so by the time any component calls an API method, the
 * connection is established.
 */

import '@sentry/electron/preload'
// This preload runs sandboxed (issue #9): only Electron's sandbox modules are
// available. Shell actions and OAuth callback servers go to the main process
// (main/preload-bridge.ts). Keep Node built-ins out of this bundle; the
// preload-sandbox test checks it.
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { SESSION_POPUP_ARG, SESSION_POPUP_READY } from '@nexgile/app-ui/shared/session-popup'
import { WsRpcClient, type TransportConnectionState } from '@nexgile/app-ui/transport/client'
import { RoutedClient } from '@nexgile/app-ui/transport/routed-client'
import { cloudWorkspaceRpcUrl } from '@nexgile/shared/cloud/config'
import type { CloudGatewayToken } from '@nexgile/shared/cloud/types'
import { isDictationLanguagesEnabled } from '@nexgile/shared/feature-flags'
import type { CloudWorkspaceTarget } from '@nexgile/core/types'
import { RPC_CHANNELS, type ConnectionMember } from '@nexgile/shared/protocol'
import { buildClientApi } from '@nexgile/app-ui/transport/build-api'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import {
  createPastedCodeInbox,
  createSignInRunner,
  raceDeadline,
  waitForJoinedOAuthFlow,
  DEFAULT_OAUTH_FLOW_TTL_MS,
  SIGN_IN_RESTARTED,
  SIGN_IN_TIMED_OUT,
  type OAuthStartResult,
  type SourceOAuthArgs,
  type SourceOAuthResult,
} from '@nexgile/app-ui/transport/source-oauth'
import { CHATGPT_OAUTH_CONFIG } from '@nexgile/shared/auth/chatgpt-oauth-config'
import {
  CLIENT_OPEN_EXTERNAL,
  CLIENT_OPEN_PATH,
  CLIENT_SHOW_IN_FOLDER,
  CLIENT_CONFIRM_DIALOG,
  CLIENT_OPEN_FILE_DIALOG,
  CLIENT_BROWSER_INVOKE,
  LOCAL_CLIENT_CAPABILITIES,
} from '@nexgile/server-core/transport/client'
import type { ConfirmDialogSpec, FileDialogSpec, BrowserCapabilityRequest } from '@nexgile/server-core/transport/client'
import type { RpcClient } from '@nexgile/server-core/transport/client'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { CraftyApi, CraftyTargetState } from '@nexgile/app-ui/shared/crafty'

// ---------------------------------------------------------------------------
// Main-process bridge (sandboxed preload has no `shell` and no Node `http`)
// ---------------------------------------------------------------------------

const shell = {
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('__shell:openExternal', url),
  openPath: (path: string): Promise<string> => ipcRenderer.invoke('__shell:openPath', path),
  showItemInFolder: (path: string): Promise<void> => ipcRenderer.invoke('__shell:showItemInFolder', path),
}

interface CallbackPayload { query: Record<string, string> }

/** Same shape as shared/auth/callback-server's CallbackServer, with the server running in main. */
async function createCallbackServer(options: { appType?: 'electron'; port?: number; callbackPaths?: string[] } = {}) {
  const { id, url } = await ipcRenderer.invoke('__oauth:callback:start', { port: options.port, callbackPaths: options.callbackPaths }) as { id: string; url: string }
  return {
    url,
    promise: ipcRenderer.invoke('__oauth:callback:wait', id) as Promise<CallbackPayload>,
    close: () => { void ipcRenderer.invoke('__oauth:callback:close', id).catch(() => {}) },
  }
}

// ---------------------------------------------------------------------------
// Connection setup
// ---------------------------------------------------------------------------

const webContentsId: number = ipcRenderer.sendSync('__get-web-contents-id')
const wsPort: number = ipcRenderer.sendSync('__get-ws-port')
const wsToken: string = ipcRenderer.sendSync('__get-ws-token')
const workspaceId: string = ipcRenderer.sendSync('__get-workspace-id')

const localClient = new WsRpcClient(`ws://127.0.0.1:${wsPort}`, {
  token: wsToken,
  workspaceId,
  webContentsId,
  autoReconnect: true,
  mode: 'local',
  clientCapabilities: [...LOCAL_CLIENT_CAPABILITIES],
})

/**
 * HND-05: what a cloud workspace's runner may ask this window for. Links and confirmations only: files the runner
 * names are on the runner, and the runner drives its own browser (step 9), so the rest waits for WEB-09.
 */
const CLOUD_WORKSPACE_CAPABILITIES = [CLIENT_OPEN_EXTERNAL, CLIENT_CONFIRM_DIALOG]

const client = new RoutedClient(localClient, localClient)
client.setClientFactory((cloud: CloudWorkspaceTarget, onToken) => {
  const cloudClient: WsRpcClient = new WsRpcClient(cloudWorkspaceRpcUrl(cloud.apiUrl, cloud.orgId, cloud.workspaceId), {
    // A fresh gateway token for every connect; after the gateway refused one (4106) the main process renews it first
    tokenProvider: async () => {
      const fresh = cloudClient.getConnectionState().lastClose?.code === 4106
      const answer = await localClient.invoke(RPC_CHANNELS.cloudAccount.GET_GATEWAY_TOKEN, cloud.apiUrl, { fresh }) as CloudGatewayToken
      onToken(answer.expiresAt)
      return answer.token
    },
    autoReconnect: true,
    mode: 'remote',
    clientCapabilities: CLOUD_WORKSPACE_CAPABILITIES,
  })
  return cloudClient
})
localClient.connect()
// The window opens on a cloud workspace: connect to it at once (the main process names its target, never a token)
const initialCloud: CloudWorkspaceTarget | null = ipcRenderer.sendSync('__get-workspace-cloud')
if (initialCloud && workspaceId) client.openCloudWorkspace(workspaceId, initialCloud)

// ---------------------------------------------------------------------------
// Register client-side capability handlers (server can invoke these)
// ---------------------------------------------------------------------------

client.handleCapability(CLIENT_OPEN_EXTERNAL, (url: string) => shell.openExternal(url))

client.handleCapability(CLIENT_OPEN_PATH, async (path: string) => {
  const error = await shell.openPath(path)
  return { error: error || undefined }
})

client.handleCapability(CLIENT_SHOW_IN_FOLDER, (path: string) => {
  shell.showItemInFolder(path)
})

// The app's own dialog answers confirmations once the page registered it (ConfirmDialogHost);
// the system's message box only before that, or in a window without it.
let confirmDialogHandler: ((spec: ConfirmDialogSpec) => Promise<{ response: number }>) | null = null

client.handleCapability(CLIENT_CONFIRM_DIALOG, async (spec: ConfirmDialogSpec) => {
  if (confirmDialogHandler) return await confirmDialogHandler(spec)
  return await ipcRenderer.invoke('__dialog:showMessageBox', spec)
})

client.handleCapability(CLIENT_OPEN_FILE_DIALOG, async (spec: FileDialogSpec) => {
  return await ipcRenderer.invoke('__dialog:showOpenDialog', spec)
})

// Browser pane invocation. The server packages an IBrowserPaneManager
// method call as a BrowserCapabilityRequest; we dispatch it to the local
// `BrowserPaneManager` via the `__browser:invoke` IPC channel registered in
// `apps/electron/src/main/browser-pane-manager.ts:registerCapabilityIpc()`.
client.handleCapability(CLIENT_BROWSER_INVOKE, async (req: BrowserCapabilityRequest) => {
  return await ipcRenderer.invoke('__browser:invoke', req)
})

// ---------------------------------------------------------------------------
// Build ElectronAPI proxy
// ---------------------------------------------------------------------------

const api = buildClientApi(client, CHANNEL_MAP, (ch) => client.isChannelAvailable(ch))

// HND-05: the active cloud workspace (null for a local one), for the host's capabilities and the switcher
;(api as any).getActiveCloudWorkspace = (): CloudWorkspaceTarget | null => client.getCloudTarget()
;(api as any).getActiveCloudMember = (): ConnectionMember | null => client.getCloudMember()
;(api as any).onActiveCloudWorkspaceChanged = (callback: (cloud: CloudWorkspaceTarget | null) => void) => client.onCloudTargetChanged(callback)

;(api as any).getRuntimeEnvironment = (): 'electron' | 'web' => 'electron'

;(api as any).setConfirmDialogHandler = (handler: typeof confirmDialogHandler) => {
  confirmDialogHandler = handler
}

// ---------------------------------------------------------------------------
// Transport state API (exposed to renderer)
// ---------------------------------------------------------------------------

;(api as any).getTransportConnectionState = async () => client.getConnectionState()
;(api as any).onTransportConnectionStateChanged = (callback: (state: TransportConnectionState) => void) => {
  return client.onConnectionStateChanged(callback)
}
;(api as any).reconnectTransport = async () => {
  client.reconnectNow()
}

// ── performOAuth ─────────────────────────────────────────────────────────
// Multi-step orchestration: callback server (local) → oauth:start (server) →
// open browser → wait for callback → oauth:complete (server).
// Runs client-side because the callback server must receive the redirect.
// When another window or session is already signing in to the source, oauth:start
// joins that flow instead: no browser, just wait for it to end.
// A code pasted in the app (submitOAuthCode) stands in for the redirect, for a provider that shows
// the code instead of redirecting or a redirect that never arrives.
const pastedCodes = createPastedCodeInbox()
async function runSourceOAuth(args: SourceOAuthArgs, signal: AbortSignal): Promise<SourceOAuthResult> {
  let callbackServer: Awaited<ReturnType<typeof createCallbackServer>> | null = null
  let pasted: ReturnType<typeof pastedCodes.wait> | null = null
  let flowId: string | undefined
  let state: string | undefined

  try {
    // 1. Start local callback server to receive OAuth redirect
    callbackServer = await createCallbackServer({ appType: 'electron' })
    const callbackUrl = `${callbackServer.url}/callback`

    // 2. Ask server to prepare the flow (PKCE, auth URL, store in flow store), or join the live one
    const startResult: OAuthStartResult = await client.invoke('oauth:start', {
      sourceSlug: args.sourceSlug,
      callbackUrl,
      sessionId: args.sessionId,
      authRequestId: args.authRequestId,
      joinLive: true,
      restart: args.restart,
    })
    const timeoutMs = startResult.expiresInMs ?? DEFAULT_OAUTH_FLOW_TTL_MS
    if (startResult.joined) {
      callbackServer.close()
      callbackServer = null
      if (signal.aborted) return SIGN_IN_RESTARTED
      return await waitForJoinedOAuthFlow((channel, ...rest) => client.invoke(channel, ...rest), startResult.flowId, { timeoutMs, signal })
    }
    flowId = startResult.flowId
    state = startResult.state
    // Restarted: end this flow (a no-op if the restart already replaced it) so nothing waits on
    // a flow whose callback server is gone
    const abandon = () => {
      client.invoke('oauth:cancel', { flowId, state, error: SIGN_IN_RESTARTED.error }).catch(() => {})
      return SIGN_IN_RESTARTED
    }
    if (signal.aborted) return abandon()

    // 3. Open browser for user consent (local — must open on the user's machine, not remote server)
    pasted = pastedCodes.wait(args.sourceSlug)
    await shell.openExternal(startResult.authUrl)

    // 4. Wait for OAuth provider to redirect to our callback server (or for its code to be
    //    pasted), but not past the flow's lifetime (the server forgets it then) or a restart
    const callback = await raceDeadline(Promise.race([callbackServer.promise, pasted.promise]), timeoutMs, signal)
    if (!callback) {
      if (signal.aborted) return abandon()
      await client.invoke('oauth:cancel', { flowId, state, error: SIGN_IN_TIMED_OUT.error })
      return SIGN_IN_TIMED_OUT
    }

    // 5. Check for errors from the provider (the reason reaches clients that joined the flow)
    if (callback.query.error) {
      const error = callback.query.error_description || callback.query.error
      await client.invoke('oauth:cancel', { flowId, state, error })
      return { success: false, error }
    }

    const code = callback.query.code
    if (!code) {
      const error = 'No authorization code received'
      await client.invoke('oauth:cancel', { flowId, state, error })
      return { success: false, error }
    }
    // A pasted redirect address from another sign-in
    if (callback.query.state && callback.query.state !== state) {
      const error = 'This code is from a different sign-in. Start the sign-in again.'
      await client.invoke('oauth:cancel', { flowId, state, error })
      return { success: false, error }
    }

    // 6. Send code to server for token exchange + credential storage
    const result = await client.invoke('oauth:complete', { flowId, code, state })
    return { success: result.success, error: result.error, email: result.email }
  } catch (err) {
    const error = err instanceof Error ? err.message : 'OAuth flow failed'
    // Clean up server-side flow on error
    if (flowId && state) {
      client.invoke('oauth:cancel', { flowId, state, error }).catch(() => {})
    }
    return { success: false, error }
  } finally {
    callbackServer?.close()
    pasted?.cancel()
  }
}
;(api as any).performOAuth = createSignInRunner(runSourceOAuth)
;(api as any).submitOAuthCode = async (args: { sourceSlug: string; code: string }): Promise<boolean> =>
  pastedCodes.submit(args.sourceSlug, args.code)

// ── startClaudeOAuth ─────────────────────────────────────────────────────
// Override the channel-map stub: the server now returns authUrl without opening
// the browser. We open it locally so it works in remote mode.
// Claude OAuth is two-step: browser opens → user copies code → pastes in UI.
;(api as any).startClaudeOAuth = async (): Promise<{
  success: boolean
  authUrl?: string
  error?: string
}> => {
  try {
    const result = await client.invoke('onboarding:startClaudeOAuth')
    if (result.success && result.authUrl) {
      await shell.openExternal(result.authUrl)
    }
    return result
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Claude OAuth failed',
    }
  }
}

// ── performChatGptOAuth ──────────────────────────────────────────────────
// Same shape as performOAuth: callback server (port 1455) → chatgpt:startOAuth →
// browser → callback → chatgpt:completeOAuth.
// Overrides the startChatGptOAuth API method so the renderer call is unchanged.
;(api as any).startChatGptOAuth = async (
  connectionSlug: string,
): Promise<{ success: boolean; error?: string }> => {
  let callbackServer: Awaited<ReturnType<typeof createCallbackServer>> | null = null
  let flowId: string | undefined
  let state: string | undefined

  try {
    // 1. Start callback server on ChatGPT's fixed port with /auth/callback path
    callbackServer = await createCallbackServer({
      appType: 'electron',
      port: CHATGPT_OAUTH_CONFIG.CALLBACK_PORT,
      callbackPaths: ['/auth/callback'],
    })

    // 2. Ask server to prepare the flow (PKCE, auth URL, store pending flow)
    const startResult = await client.invoke('chatgpt:startOAuth', connectionSlug)
    flowId = startResult.flowId
    state = startResult.state

    // 3. Open browser for user consent
    await shell.openExternal(startResult.authUrl)

    // 4. Wait for OpenAI to redirect to our callback server
    const callback = await callbackServer.promise

    // 5. Check for errors from the provider
    if (callback.query.error) {
      const error = callback.query.error_description || callback.query.error
      await client.invoke('chatgpt:cancelOAuth', { state })
      return { success: false, error }
    }

    const code = callback.query.code
    if (!code) {
      await client.invoke('chatgpt:cancelOAuth', { state })
      return { success: false, error: 'No authorization code received' }
    }

    // 6. Send code to server for token exchange + credential storage
    const result = await client.invoke('chatgpt:completeOAuth', { flowId, code, state })
    return { success: result.success, error: result.error }
  } catch (err) {
    if (state) {
      client.invoke('chatgpt:cancelOAuth', { state }).catch(() => {})
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : 'ChatGPT OAuth flow failed',
    }
  } finally {
    callbackServer?.close()
  }
}

// Direct IPC (not WS RPC) to the main process
;(api as ElectronAPI).showBrowserPanelMenu = (x, y, hasTab, hasUrl) =>
  ipcRenderer.invoke('browser:panel-menu', x, y, hasTab, hasUrl)
;(api as ElectronAPI).removeWorkspace = (workspaceId: string) => ipcRenderer.invoke('workspace:remove', workspaceId)
;(api as ElectronAPI).getDefaultZoomLevel = () => ipcRenderer.invoke('zoom:getDefault')
;(api as ElectronAPI).setDefaultZoomLevel = (level: number) => ipcRenderer.invoke('zoom:setDefault', level)
// Crafty (macOS): direct IPC to the main-process controller, never to a remote server.
// The window-only calls are refused by main for any window but the Crafty window.
const crafty: CraftyApi = {
  getStatus: () => ipcRenderer.invoke('crafty:getStatus'),
  setEnabled: (enabled) => ipcRenderer.invoke('crafty:setEnabled', enabled),
  openPermissionSettings: (kind) => ipcRenderer.invoke('crafty:openPermissionSettings', kind),
  requestAccessibility: () => ipcRenderer.invoke('crafty:requestAccessibility'),
  nextEvent: () => ipcRenderer.invoke('crafty:nextEvent'),
  cursor: () => ipcRenderer.invoke('crafty:cursor'),
  setInteractive: (interactive) => ipcRenderer.invoke('crafty:setInteractive', interactive),
  focusPanel: (invocationId) => ipcRenderer.invoke('crafty:focusPanel', invocationId),
  hide: (reason) => ipcRenderer.invoke('crafty:hide', reason),
  setFollow: (strategy) => ipcRenderer.invoke('crafty:setFollow', strategy),
  setTarget: (target) => ipcRenderer.invoke('crafty:setTarget', target),
  onTargetChanged: (callback) => {
    const handler = (_event: unknown, state: CraftyTargetState) => callback(state)
    ipcRenderer.on('crafty:targetChanged', handler)
    return () => { ipcRenderer.removeListener('crafty:targetChanged', handler) }
  },
  createSession: (invocationId, model) => ipcRenderer.invoke('crafty:createSession', invocationId, model),
  listSessions: (invocationId) => ipcRenderer.invoke('crafty:listSessions', invocationId),
  insert: (request) => ipcRenderer.invoke('crafty:insert', request),
  captureRegion: (invocationId) => ipcRenderer.invoke('crafty:captureRegion', invocationId),
  useRecentScreenshot: (invocationId) => ipcRenderer.invoke('crafty:useRecentScreenshot', invocationId),
  openInCraft: (workspaceId, sessionId) => ipcRenderer.invoke('crafty:openInCraft', workspaceId, sessionId),
  openCraft: (invocationId) => ipcRenderer.invoke('crafty:openCraft', invocationId),
  metric: (metric) => ipcRenderer.invoke('crafty:metric', metric),
  setDoubleTap: (value) => ipcRenderer.invoke('crafty:setDoubleTap', value),
  setOpenWith: (value) => ipcRenderer.invoke('crafty:setOpenWith', value),
  warp: (invocationId, point) => ipcRenderer.invoke('crafty:warp', invocationId, point),
  resignKey: (invocationId) => ipcRenderer.invoke('crafty:resignKey', invocationId),
  transform: (request) => ipcRenderer.invoke('crafty:transform', request),
}
// Only where main registers the crafty:* IPC (initCrafty runs on macOS): elsewhere every call would reject with
// "No handler registered", which the release-health capture reported as an error at each start (DSK-16
// rehearsal). Without it the renderer's Crafty menus and settings render nothing.
if (process.platform === 'darwin') (api as ElectronAPI).crafty = crafty
;(api as ElectronAPI).transferSessionToWorkspace = (sessionId: string, targetWorkspaceId: string, sessionIndex?: number, sessionCount?: number) =>
  ipcRenderer.invoke('session:transferToWorkspace', sessionId, targetWorkspaceId, sessionIndex, sessionCount)
;(api as ElectronAPI).onTransferProgress = (cb: (progress: { sessionIndex: number; sessionCount: number; chunkSent: number; chunkTotal: number }) => void) => {
  const handler = (_e: any, progress: { sessionIndex: number; sessionCount: number; chunkSent: number; chunkTotal: number }) => cb(progress)
  ipcRenderer.on('transfer:progress', handler)
  return () => { ipcRenderer.removeListener('transfer:progress', handler) }
}

// System warnings — expose env-based flags set during main process startup
// (preload-only: reads env var directly, no IPC round-trip needed)
;(api as ElectronAPI).getSystemWarnings = async () => ({
  vcredistMissing: process.env.NEXGILE_VCREDIST_MISSING === '1',
  downloadUrl: process.env.NEXGILE_VCREDIST_URL,
})

// EVR-3: a switch of this computer, off by itself
;(api as ElectronAPI).isDictationOn = isDictationLanguagesEnabled()

// Native window material, passed by the main process as a launch argument (window-manager.ts).
// Read synchronously so the first paint already knows whether the canvas may be translucent.
const WINDOW_VIBRANCY_ARG = '--craft-window-vibrancy='
;(api as ElectronAPI).sessionPopupName = process.argv.find(arg => arg.startsWith(SESSION_POPUP_ARG))?.slice(SESSION_POPUP_ARG.length)
;(api as ElectronAPI).revealSessionPopup = name => ipcRenderer.send(SESSION_POPUP_READY, name)
;(api as ElectronAPI).getWindowVibrancy = () => {
  const value = process.argv.find(arg => arg.startsWith(WINDOW_VIBRANCY_ARG))?.slice(WINDOW_VIBRANCY_ARG.length)
  return value === 'under-window' || value === 'mica' ? value : null
}

// i18n: sync language changes to main process (for native menus/dialogs)
;(api as ElectronAPI).changeLanguage = (lang: string) => ipcRenderer.invoke('i18n:changeLanguage', lang)

// webUtils.getPathForFile: returns the absolute OS path of a File object obtained
// from <input type="file"> or OS drag-drop. Returns null for Files fabricated from
// Blobs (clipboard paste, web-drag) — those are content-only, no filesystem path.
;(api as ElectronAPI).getFilePath = (file: File) => {
  try {
    return webUtils.getPathForFile(file) || null
  } catch {
    return null
  }
}

contextBridge.exposeInMainWorld('electronAPI', api)
