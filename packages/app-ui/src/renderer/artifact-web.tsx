/**
 * Open in browser: the page a creation opens in, in the person's default browser (Chrome, Edge…),
 * served by the app from 127.0.0.1 (`main/artifact-web-server.ts`). It is the app's own browser
 * view of the creation (`ArtifactBrowserWindow`), the toolbar the Coding Agent shows in its
 * browser tab, talking to the app over the server's WebSocket.
 *
 * There is no preload in a browser: this builds `window.electronAPI` itself, as the preload does
 * (`preload/bootstrap.ts`), on a WebSocket that answers only the creation's channels. What only
 * the app window can do is done the browser's way here (a download instead of a save dialog, a
 * new tab for a link) or said plainly.
 */

import { WsRpcClient } from '../transport/client'
import { buildClientApi } from '../transport/build-api'
import { CHANNEL_MAP } from '../transport/channel-map'
import { ARTIFACT_WEB_SOCKET_PATH } from '../shared/artifact-web'
import { setArtifactFrameKitOrigin } from '@nexgile/shared/artifacts/frame-policy'
import type { ElectronAPI, SaveTextFileOptions } from '../shared/types'
import { installAppHost } from './host'
import { createBrowserPageHost } from './host/browser-page'

const params = new URLSearchParams(window.location.search)
const workspaceId = params.get('workspaceId') ?? undefined

const client = new WsRpcClient(`ws://${window.location.host}${ARTIFACT_WEB_SOCKET_PATH}`, {
  workspaceId,
  autoReconnect: true,
  mode: 'local',
})
client.connect()

const api = buildClientApi(client, CHANNEL_MAP, (channel) => client.isChannelAvailable(channel)) as ElectronAPI & Record<string, unknown>

/** Said where the app window would open a dialog the browser has no way to open */
async function onlyInTheApp(): Promise<never> {
  const { default: i18n } = await import('i18next')
  throw new Error(i18n.t('artifacts.browser.onlyInApp'))
}

/** Save as… in a browser: the file is downloaded where the browser puts downloads */
async function download(options: SaveTextFileOptions): Promise<{ filePath: string }> {
  const bytes = options.encoding === 'base64'
    ? Uint8Array.from(atob(options.content), ch => ch.charCodeAt(0))
    : new TextEncoder().encode(options.content)
  const url = URL.createObjectURL(new Blob([bytes]))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = options.defaultFileName
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  return { filePath: options.defaultFileName }
}

Object.assign(api, {
  getRuntimeEnvironment: () => 'web' as const,
  getWindowWorkspace: async () => workspaceId ?? null,
  setConfirmDialogHandler: () => {},
  getTransportConnectionState: async () => client.getConnectionState(),
  onTransportConnectionStateChanged: (callback: Parameters<WsRpcClient['onConnectionStateChanged']>[0]) => client.onConnectionStateChanged(callback),
  reconnectTransport: async () => { client.reconnectNow() },
  // The tab: closing it is the browser's (a tab the app opened may close itself)
  closeWindow: async () => { window.close() },
  // A link in the creation opens in a new tab, never in this one
  openUrl: async (url: string) => {
    if (/^(https?:|mailto:)/i.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
  },
  saveTextFile: download,
  savePdfFile: onlyInTheApp,
  openFolderDialog: onlyInTheApp,
  // The app window sets a frame's light or dark through its DevTools protocol; a browser tab
  // cannot, so the creation's frame follows the computer's setting
  setArtifactFrameTheme: async () => false,
  collectArtifactFrameFormState: async () => null,
  restoreArtifactFrameFormState: async () => null,
  changeLanguage: async () => {},
  deepLinkListenerReady: async () => [],
})

;(window as unknown as { electronAPI: ElectronAPI }).electronAPI = api
// The shared screens read their host (logger, crash reporter, capabilities) from here (FND-03)
installAppHost(createBrowserPageHost(api))

// The creation's frames load the bundled kit from this server (`/kit/`), not the app's `kit:` protocol
setArtifactFrameKitOrigin(window.location.origin)

void import('./artifact-web-app')
