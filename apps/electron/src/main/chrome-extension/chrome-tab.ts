/**
 * One agent tab in the user's Chrome (issue #75), driven through the Nexgile Code extension.
 *
 * `ExtensionTabContents` looks enough like Electron's WebContents (debugger, URL, title, input) for
 * the built-in browser's `BrowserCDP` to run on it unchanged, so snapshots, refs, clicks, typing
 * and selects behave the same in Chrome as in the built-in browser. The tab also keeps the console
 * and network logs and the page's load state from the DevTools events the extension forwards.
 */

import { EventEmitter } from 'events'
import type { WebContents } from 'electron'
import { BrowserCDP } from '../browser-cdp'
import type { ChromeExtensionServer } from './server'

const MAX_LOG_ENTRIES = 500

export interface ChromeTabInfo {
  tabId: number
  windowId?: number
  url: string
  title: string
  status?: string
  active?: boolean
}

export interface ConsoleEntry { timestamp: number; level: 'log' | 'info' | 'warn' | 'error'; message: string }

export interface NetworkEntry { timestamp: number; method: string; url: string; status: number; resourceType: string; ok: boolean }

/** The parts of WebContents that BrowserCDP uses, backed by the extension. */
export class ExtensionTabContents extends EventEmitter {
  readonly debugger: {
    attach: (version?: string) => void
    detach: () => void
    on: (event: 'detach', listener: () => void) => void
    sendCommand: (method: string, params?: Record<string, unknown>) => Promise<any>
  }

  constructor(private readonly tab: ChromeTab) {
    super()
    const emitter = new EventEmitter()
    this.debugger = {
      // The extension attaches on the first command and stays attached until the agent releases
      // the tab, so Chrome's "is debugging this browser" bar does not flicker between commands.
      attach: () => {},
      detach: () => {},
      on: (event, listener) => { emitter.on(event, listener) },
      sendCommand: (method, params) => tab.send(method, params),
    }
    tab.onDetached(() => emitter.emit('detach'))
  }

  getURL(): string {
    return this.tab.url
  }

  getTitle(): string {
    return this.tab.title
  }

  /** BrowserCDP's fallback when a CDP input call throws: send it as CDP input anyway. */
  sendInputEvent(event: { type: string; x?: number; y?: number; button?: string; clickCount?: number; keyCode?: string }): void {
    const mouse: Record<string, string> = { mouseMove: 'mouseMoved', mouseDown: 'mousePressed', mouseUp: 'mouseReleased' }
    if (mouse[event.type]) {
      void this.tab.send('Input.dispatchMouseEvent', {
        type: mouse[event.type],
        x: event.x ?? 0,
        y: event.y ?? 0,
        button: event.button ?? 'none',
        clickCount: event.clickCount ?? 0,
      }).catch(() => {})
    } else if (event.type === 'keyDown' || event.type === 'keyUp') {
      void this.tab.send('Input.dispatchKeyEvent', { type: event.type, key: event.keyCode }).catch(() => {})
    }
  }
}

export class ChromeTab {
  url = ''

  title = ''

  loading = false

  consoleLogs: ConsoleEntry[] = []

  networkLogs: NetworkEntry[] = []

  /** Requests in flight and when the network was last busy, for "wait network-idle" */
  inflight = new Map<string, { method: string; url: string; resourceType: string; started: number }>()

  lastNetworkActivity = Date.now()

  readonly cdp: BrowserCDP

  private domainsEnabled: Promise<void> | null = null

  private detachListeners: Array<() => void> = []

  private navigationListeners: Array<() => void> = []

  private closed = false

  constructor(readonly tabId: number, private readonly server: ChromeExtensionServer, info?: Partial<ChromeTabInfo>) {
    this.url = info?.url ?? ''
    this.title = info?.title ?? ''
    this.cdp = new BrowserCDP(new ExtensionTabContents(this) as unknown as WebContents)
  }

  get isClosed(): boolean {
    return this.closed
  }

  onDetached(listener: () => void): void {
    this.detachListeners.push(listener)
  }

  /** Resolves on the next main-frame navigation (or same-document navigation). */
  nextNavigation(timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.navigationListeners = this.navigationListeners.filter(l => l !== done)
        reject(new Error(`No navigation within ${timeoutMs}ms`))
      }, timeoutMs)
      const done = () => {
        clearTimeout(timer)
        resolve()
      }
      this.navigationListeners.push(done)
    })
  }

  private enableDomains(): Promise<void> {
    if (!this.domainsEnabled) {
      this.domainsEnabled = (async () => {
        await this.server.request('debugger.attach', { tabId: this.tabId })
        for (const domain of ['Page.enable', 'Runtime.enable', 'Network.enable']) {
          await this.server.request('debugger.send', { tabId: this.tabId, method: domain, params: {} })
        }
      })().catch((error) => {
        this.domainsEnabled = null
        throw error
      })
    }
    return this.domainsEnabled
  }

  /** A DevTools command in this tab. */
  async send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    if (this.closed) throw new Error('The Chrome tab was closed. Use "open" to start a new one.')
    await this.enableDomains()
    return this.server.request('debugger.send', { tabId: this.tabId, method, params })
  }

  /** Stop driving the tab (Chrome's debugging bar goes away); the tab stays open. */
  async release(): Promise<void> {
    this.domainsEnabled = null
    await this.server.request('debugger.detach', { tabId: this.tabId }).catch(() => {})
  }

  markClosed(): void {
    this.closed = true
    this.domainsEnabled = null
  }

  handleTabUpdate(info: ChromeTabInfo): void {
    if (info.url) this.url = info.url
    if (info.title !== undefined) this.title = info.title
    if (info.status) this.loading = info.status === 'loading'
  }

  handleDetached(): void {
    this.domainsEnabled = null
    for (const listener of this.detachListeners) listener()
  }

  handleCdpEvent(method: string, params: any): void {
    switch (method) {
      case 'Page.frameNavigated':
        if (!params?.frame?.parentId) {
          this.url = params.frame.url ?? this.url
          // Logs belong to the page that is showing
          this.consoleLogs = []
          this.notifyNavigation()
        }
        break
      case 'Page.navigatedWithinDocument':
        this.url = params?.url ?? this.url
        this.notifyNavigation()
        break
      case 'Page.loadEventFired':
        this.loading = false
        break
      case 'Page.frameStartedLoading':
        this.loading = true
        break
      case 'Runtime.consoleAPICalled': {
        const type = String(params?.type ?? 'log')
        const level: ConsoleEntry['level'] = type === 'error' || type === 'assert' ? 'error' : type === 'warning' ? 'warn' : type === 'info' ? 'info' : 'log'
        const message = (params?.args ?? []).map((arg: any) => arg?.value ?? arg?.description ?? '').join(' ')
        this.pushConsole({ timestamp: Date.now(), level, message })
        break
      }
      case 'Runtime.exceptionThrown':
        this.pushConsole({ timestamp: Date.now(), level: 'error', message: String(params?.exceptionDetails?.exception?.description ?? params?.exceptionDetails?.text ?? 'Uncaught exception') })
        break
      case 'Network.requestWillBeSent':
        this.inflight.set(params.requestId, { method: params.request?.method ?? 'GET', url: params.request?.url ?? '', resourceType: String(params.type ?? 'Other').toLowerCase(), started: Date.now() })
        this.lastNetworkActivity = Date.now()
        break
      case 'Network.responseReceived': {
        const request = this.inflight.get(params.requestId)
        if (request) {
          const status = Number(params.response?.status ?? 0)
          this.pushNetwork({ timestamp: Date.now(), method: request.method, url: request.url, status, resourceType: request.resourceType, ok: status > 0 && status < 400 })
        }
        this.lastNetworkActivity = Date.now()
        break
      }
      case 'Network.loadingFinished':
        this.inflight.delete(params.requestId)
        this.lastNetworkActivity = Date.now()
        break
      case 'Network.loadingFailed': {
        const request = this.inflight.get(params.requestId)
        if (request) this.pushNetwork({ timestamp: Date.now(), method: request.method, url: request.url, status: 0, resourceType: request.resourceType, ok: false })
        this.inflight.delete(params.requestId)
        this.lastNetworkActivity = Date.now()
        break
      }
    }
  }

  private notifyNavigation(): void {
    const listeners = this.navigationListeners
    this.navigationListeners = []
    for (const listener of listeners) listener()
  }

  private pushConsole(entry: ConsoleEntry): void {
    this.consoleLogs.push(entry)
    if (this.consoleLogs.length > MAX_LOG_ENTRIES) this.consoleLogs.splice(0, this.consoleLogs.length - MAX_LOG_ENTRIES)
  }

  private pushNetwork(entry: NetworkEntry): void {
    this.networkLogs.push(entry)
    if (this.networkLogs.length > MAX_LOG_ENTRIES) this.networkLogs.splice(0, this.networkLogs.length - MAX_LOG_ENTRIES)
  }
}
