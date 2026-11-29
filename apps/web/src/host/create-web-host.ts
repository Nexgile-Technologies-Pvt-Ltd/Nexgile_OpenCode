/**
 * The web host's client API on a runner connection (WEB-01): the same `ElectronAPI` the desktop
 * preload builds, made from `CHANNEL_MAP` over a WebSocket to the runner, plus the methods the
 * preload answers itself (`methods/`). WEB-02 adds the other desktop-only methods; WEB-05 passes
 * a platform connection instead of the development one.
 */
import { WsRpcClient, type WsRpcClientOptions } from '@nexgile/app-ui/transport/client'
import { buildClientApi } from '@nexgile/app-ui/transport/build-api'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { confirmDialogMethods } from './methods/confirm-dialog'
import { desktopOnlyMethods } from './methods/desktop-only'
import { focusMethods } from './methods/focus'
import { notYetMethods } from './methods/not-yet'
import { runtimeMethods } from './methods/runtime'
import { systemThemeMethods } from './methods/system-theme'
import { transportMethods } from './methods/transport'
import type { WebHostEnvironment, WebHostMethodContext, WebHostMethods } from './methods/types'
import { windowMethods } from './methods/window'

/** Where the page's runner is: the WebSocket URL, the token for its handshake, a name for logs. */
export interface RunnerConnection {
  url: string
  token?: string
  label: string
}

export interface WebHost {
  api: ElectronAPI
  client: WsRpcClient
  /** The runner workspace the page shows; null until one is chosen (or when the runner has none). */
  readonly runnerWorkspaceId: string | null
  dispose(): void
}

export interface CreateWebHostDeps {
  /** Makes the client (a test passes a fake). */
  createClient?: (url: string, options: WsRpcClientOptions) => WsRpcClient
  env?: WebHostEnvironment
}

function browserEnvironment(): WebHostEnvironment {
  return {
    matchMedia: query => window.matchMedia(query),
    hasFocus: () => document.hasFocus(),
    addEventListener: (type, listener) => window.addEventListener(type, listener),
    removeEventListener: (type, listener) => window.removeEventListener(type, listener),
  }
}

export function createWebHost(conn: RunnerConnection, deps: CreateWebHostDeps = {}): WebHost {
  const options: WsRpcClientOptions = {
    token: conn.token,
    autoReconnect: true,
    mode: 'remote',
    // The web client answers no server-side capability yet (dialogs, opening files): WEB-02
    clientCapabilities: [],
  }
  const client = (deps.createClient ?? ((url, opts) => new WsRpcClient(url, opts)))(conn.url, options)
  const context: WebHostMethodContext = { client, env: deps.env ?? browserEnvironment(), workspace: { id: null } }

  let disposed = false
  // Once the host is disposed (the page is going away), a call the shared app still waits for never
  // settles instead of failing with "Client destroyed": the app would only log that failure as an
  // error on the way out
  const rpc: Parameters<typeof buildClientApi>[0] = {
    invoke: (channel, ...args) =>
      client.invoke(channel, ...args).catch((error: unknown) => (disposed ? new Promise<never>(() => {}) : Promise.reject(error))),
    on: (channel, callback) => client.on(channel, callback),
    handleCapability: (channel, handler) => client.handleCapability(channel, handler),
  }
  const api = buildClientApi(rpc, CHANNEL_MAP, channel => client.isChannelAvailable(channel)) as unknown as Record<string, unknown>
  const groups: WebHostMethods[] = [
    runtimeMethods,
    transportMethods,
    confirmDialogMethods().methods,
    notYetMethods(),
    desktopOnlyMethods,
    windowMethods,
    focusMethods,
    systemThemeMethods,
  ]
  for (const group of groups) Object.assign(api, group(context))

  return {
    api: api as unknown as ElectronAPI,
    client,
    get runnerWorkspaceId() {
      return context.workspace.id
    },
    dispose() {
      if (disposed) return
      disposed = true
      client.destroy()
    },
  }
}
