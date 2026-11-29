/**
 * The web host's client API (WEB-01, host/create-web-host.ts) on a stand-in client: the channel
 * map goes to the runner, the preload-only methods have their browser values, and the methods the
 * web does not offer yet say so with `web.host.notYet`.
 */
import { describe, expect, test } from 'bun:test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { TransportConnectionState, WsRpcClient, WsRpcClientOptions } from '@nexgile/app-ui/transport/client'
import { createWebHost } from '../create-web-host'
import { NOT_YET_KEY, NOT_YET_METHODS, NotYetInWebError } from '../methods/not-yet'
import type { WebHostEnvironment } from '../methods/types'

class FakeClient {
  invoked: Array<[string, unknown[]]> = []
  answers = new Map<string, unknown>()
  destroyed = 0
  reconnects = 0
  stateListeners = new Set<(state: TransportConnectionState) => void>()
  state: TransportConnectionState = { mode: 'remote', status: 'connected', url: 'ws://test/__dev/runner', attempt: 0, updatedAt: 1 }
  constructor(readonly url: string, readonly options: WsRpcClientOptions) {}
  async invoke(channel: string, ...args: unknown[]) {
    this.invoked.push([channel, args])
    return this.answers.get(channel)
  }
  on() { return () => {} }
  handleCapability() {}
  isChannelAvailable(channel: string) { return channel !== 'missing:channel' }
  getConnectionState() { return this.state }
  onConnectionStateChanged(callback: (state: TransportConnectionState) => void) {
    this.stateListeners.add(callback)
    return () => this.stateListeners.delete(callback)
  }
  reconnectNow() { this.reconnects += 1 }
  connect() {}
  destroy() { this.destroyed += 1 }
}

class FakeEnv implements WebHostEnvironment {
  focused = true
  dark = false
  listeners = new Map<string, Set<() => void>>()
  themeListeners = new Set<(event: MediaQueryListEvent) => void>()
  queries: string[] = []
  hasFocus() { return this.focused }
  addEventListener(type: 'focus' | 'blur', listener: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(listener)
  }
  removeEventListener(type: 'focus' | 'blur', listener: () => void) { this.listeners.get(type)?.delete(listener) }
  emit(type: 'focus' | 'blur') { for (const listener of this.listeners.get(type) ?? []) listener() }
  matchMedia(query: string) {
    this.queries.push(query)
    return {
      matches: this.dark,
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => { this.themeListeners.add(listener) },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => { this.themeListeners.delete(listener) },
    } as unknown as MediaQueryList
  }
}

function setup() {
  let client!: FakeClient
  const env = new FakeEnv()
  const host = createWebHost(
    { url: 'ws://localhost:5180/__dev/runner', token: 'secret-token', label: 'test runner' },
    { createClient: (url, options) => (client = new FakeClient(url, options)) as unknown as WsRpcClient, env },
  )
  return { host, api: host.api, client, env }
}

describe('createWebHost', () => {
  test('makes a remote client with the token, reconnecting, and no client capabilities', () => {
    const { client } = setup()
    expect(client.url).toBe('ws://localhost:5180/__dev/runner')
    expect(client.options).toEqual({ token: 'secret-token', autoReconnect: true, mode: 'remote', clientCapabilities: [] })
  })

  test('the channel map goes to the runner', async () => {
    const { api, client } = setup()
    client.answers.set('workspaces:get', [{ id: 'w1', slug: 'demo', name: 'Demo' }])
    expect(await api.getWorkspaces()).toEqual([{ id: 'w1', slug: 'demo', name: 'Demo' }] as never)
    expect(client.invoked.map(([channel]) => channel)).toEqual(['workspaces:get'])
    expect(api.isChannelAvailable('missing:channel')).toBe(false)
  })

  test('getRuntimeEnvironment is web, and the preload-only values are the browser ones', async () => {
    const { api } = setup()
    expect(api.getRuntimeEnvironment()).toBe('web')
    expect(await api.getSystemWarnings()).toEqual({ vcredistMissing: false })
    expect(api.getWindowVibrancy()).toBeNull()
    await expect(api.changeLanguage('de')).resolves.toBeUndefined()
    expect(api.getFilePath({ name: 'a.png' } as File)).toBeNull()
    expect(await api.getDefaultZoomLevel!()).toBe(0)
    expect(await api.setDefaultZoomLevel!(2)).toBe(0)
    expect(api.sessionPopupName).toBeUndefined()
    expect('sessionPopupName' in api).toBe(true)
    expect(() => api.setConfirmDialogHandler!(async () => ({ response: 0 }))).not.toThrow()
  })

  test('switchWorkspace tells the runner (window:switchWorkspace), then the window shows it', async () => {
    const { host, api, client } = setup()
    expect(await api.getWindowWorkspace()).toBeNull()
    await api.switchWorkspace('w2')
    expect(client.invoked).toEqual([['window:switchWorkspace', ['w2']]])
    expect(await api.getWindowWorkspace()).toBe('w2')
    expect(host.runnerWorkspaceId).toBe('w2')
    expect(await api.getWindowMode()).toBe('main')
  })

  test('a refused switch leaves the workspace as it was', async () => {
    const { api, client } = setup()
    await api.switchWorkspace('w1')
    client.invoke = async () => { throw new Error('refused') }
    await expect(api.switchWorkspace('w9')).rejects.toThrow('refused')
    expect(await api.getWindowWorkspace()).toBe('w1')
  })

  test('the transport state comes from the client', async () => {
    const { api, client } = setup()
    expect((await api.getTransportConnectionState()).status).toBe('connected')
    const seen: string[] = []
    const off = api.onTransportConnectionStateChanged(state => seen.push(state.status))
    for (const listener of client.stateListeners) listener({ ...client.state, status: 'reconnecting' })
    off()
    expect(seen).toEqual(['reconnecting'])
    expect(client.stateListeners.size).toBe(0)
    await api.reconnectTransport()
    expect(client.reconnects).toBe(1)
  })

  test('focus follows the document and its focus and blur events', async () => {
    const { api, env } = setup()
    env.focused = false
    expect(await api.getWindowFocusState()).toBe(false)
    const seen: boolean[] = []
    const off = api.onWindowFocusChange(focused => seen.push(focused))
    env.emit('focus')
    env.emit('blur')
    off()
    env.emit('focus')
    expect(seen).toEqual([true, false])
  })

  test('the system theme is the browser preference', async () => {
    const { api, env } = setup()
    env.dark = true
    expect(await api.getSystemTheme()).toBe(true)
    expect(env.queries).toEqual(['(prefers-color-scheme: dark)'])
    const seen: boolean[] = []
    const off = api.onSystemThemeChange(dark => seen.push(dark))
    for (const listener of env.themeListeners) listener({ matches: false } as MediaQueryListEvent)
    off()
    expect(seen).toEqual([false])
    expect(env.themeListeners.size).toBe(0)
  })

  test('every method the preload adds by hand is there (the parity test list)', () => {
    const { api } = setup()
    const preloadOnly: Array<keyof ElectronAPI> = [
      'performOAuth', 'submitOAuthCode', 'getTransportConnectionState', 'getRuntimeEnvironment', 'revealSessionPopup',
      'showBrowserPanelMenu', 'setConfirmDialogHandler', 'onTransportConnectionStateChanged', 'reconnectTransport',
      'isChannelAvailable', 'getSystemWarnings', 'getWindowVibrancy', 'removeWorkspace', 'getDefaultZoomLevel',
      'setDefaultZoomLevel', 'transferSessionToWorkspace', 'onTransferProgress', 'changeLanguage', 'getFilePath',
    ]
    expect(preloadOnly).toHaveLength(19)
    for (const name of preloadOnly) expect(typeof api[name]).toBe('function')
  })

  test('the sign-ins that open the system browser stay as the channel map builds them (WEB-06)', async () => {
    const { api, client } = setup()
    await api.startClaudeOAuth()
    expect(client.invoked[0]![0]).toBe('onboarding:startClaudeOAuth')
  })

  test('dispose closes the connection once', () => {
    const { host, client } = setup()
    host.dispose()
    host.dispose()
    expect(client.destroyed).toBe(1)
  })
})

describe('methods the web does not offer yet', () => {
  test.each(NOT_YET_METHODS.filter(name => name !== 'revealSessionPopup' && name !== 'onTransferProgress'))('%s rejects with web.host.notYet', async name => {
    const { api, client } = setup()
    const call = (api[name] as (...args: unknown[]) => Promise<unknown>)({ sourceSlug: 's', code: 'c' }, 'b', 'c', 'd')
    const error = await call.then(() => null, (failure: unknown) => failure)
    expect(error).toBeInstanceOf(NotYetInWebError)
    expect((error as NotYetInWebError).code).toBe(NOT_YET_KEY)
    expect((error as NotYetInWebError).method).toBe(name)
    expect(client.invoked).toEqual([])
  })

  test('revealSessionPopup and onTransferProgress do nothing and say so once (throwing there would break their screens)', () => {
    const { api } = setup()
    const warn = console.warn
    const logged: unknown[][] = []
    console.warn = (...args: unknown[]) => { logged.push(args) }
    try {
      expect(api.revealSessionPopup('popup')).toBeUndefined()
      api.revealSessionPopup('popup')
      const off = api.onTransferProgress(() => {})
      expect(typeof off).toBe('function')
      off()
    } finally {
      console.warn = warn
    }
    expect(logged.map(args => args[0])).toEqual([
      '[web-host] revealSessionPopup is not available in the browser yet',
      '[web-host] onTransferProgress is not available in the browser yet',
    ])
    expect((logged[0]![1] as NotYetInWebError).code).toBe(NOT_YET_KEY)
  })
})

describe('desktop features the shared app calls without catching (methods/desktop-only.ts)', () => {
  test('getUpdateInfo answers no update, with the web release, without asking the runner', async () => {
    const { api, client } = setup()
    const info = await api.getUpdateInfo()
    expect(info).toMatchObject({ available: false, latestVersion: null, downloadState: 'idle', downloadProgress: 0 })
    expect(typeof info.currentVersion).toBe('string')
    expect(info.currentVersion.length).toBeGreaterThan(0)
    expect(client.invoked).toEqual([])
  })

  test('setExtensionWorkspaceFolders and setTrafficLightsVisible resolve and ask the runner nothing', async () => {
    const { api, client } = setup()
    await expect(api.setExtensionWorkspaceFolders(['/work'])).resolves.toBeUndefined()
    await expect(api.setExtensionWorkspaceFolders([])).resolves.toBeUndefined()
    await expect(api.setTrafficLightsVisible(false)).resolves.toBeUndefined()
    expect(client.invoked).toEqual([])
  })

  test('the update question never shows an update: the update toast and banner stay hidden', async () => {
    const { api } = setup()
    const info = await api.getUpdateInfo()
    // useUpdateChecker shows its toast only for an available update that is ready
    expect(info.available || info.downloadState === 'ready').toBe(false)
  })
})

describe('dispose while the shared app waits for an answer', () => {
  test('a pending call never settles once the host is disposed (no "Client destroyed" error on the way out)', async () => {
    const { api, client, host } = setup()
    let rejectPending: (error: Error) => void = () => {}
    client.invoke = ((channel: string, ...args: unknown[]) => {
      client.invoked.push([channel, args])
      return new Promise((_resolve, reject) => { rejectPending = reject })
    }) as typeof client.invoke
    let settled = false
    api.getWorkspaces().then(() => { settled = true }, () => { settled = true })
    host.dispose()
    rejectPending(new Error('Client destroyed'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(settled).toBe(false)
  })

  test('before dispose, a failure reaches the caller as it is', async () => {
    const { api, client } = setup()
    client.invoke = (() => Promise.reject(new Error('No handler for: x'))) as typeof client.invoke
    await expect(api.getWorkspaces()).rejects.toThrow('No handler for: x')
  })
})
