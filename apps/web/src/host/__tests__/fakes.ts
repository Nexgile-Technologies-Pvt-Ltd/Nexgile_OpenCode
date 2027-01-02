/**
 * Stand-ins for the web host's tests: a runner client, the window environment and the page
 * (`../methods/types.ts`), with what each was asked recorded.
 */
import type { TransportConnectionState, WsRpcClient, WsRpcClientOptions } from '@nexgile/app-ui/transport/client'
import { createWebHost, type CreateWebHostDeps, type RunnerConnection } from '../create-web-host'
import type { RunnerKind } from '../availability'
import type { BroadcastChannelLike, HostToast, NotificationApi, WebHostEnvironment, WebPage } from '../methods/types'

export class FakeClient {
  invoked: Array<[string, unknown[]]> = []
  answers = new Map<string, unknown>()
  /** Channels the runner registered; null means every channel */
  registered: Set<string> | null = null
  capabilities = new Map<string, (...args: any[]) => unknown>()
  pushListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  destroyed = 0
  reconnects = 0
  stateListeners = new Set<(state: TransportConnectionState) => void>()
  state: TransportConnectionState = { mode: 'remote', status: 'connected', url: 'ws://test/__dev/runner', attempt: 0, updatedAt: 1 }
  constructor(readonly url: string, readonly options: WsRpcClientOptions) {}
  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    this.invoked.push([channel, args])
    const answer = this.answers.get(channel)
    return typeof answer === 'function' ? (answer as (...a: unknown[]) => unknown)(...args) : answer
  }
  on(channel: string, callback: (...args: unknown[]) => void) {
    if (!this.pushListeners.has(channel)) this.pushListeners.set(channel, new Set())
    this.pushListeners.get(channel)!.add(callback)
    return () => this.pushListeners.get(channel)?.delete(callback)
  }
  push(channel: string, ...args: unknown[]) {
    for (const listener of this.pushListeners.get(channel) ?? []) listener(...args)
  }
  handleCapability(channel: string, handler: (...args: any[]) => unknown) {
    this.capabilities.set(channel, handler)
  }
  isChannelAvailable(channel: string) {
    return this.registered ? this.registered.has(channel) : true
  }
  getConnectionState() { return this.state }
  onConnectionStateChanged(callback: (state: TransportConnectionState) => void) {
    this.stateListeners.add(callback)
    return () => this.stateListeners.delete(callback)
  }
  reconnectNow() { this.reconnects += 1 }
  connect() {}
  destroy() { this.destroyed += 1 }
}

export class FakeEnv implements WebHostEnvironment {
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

export class MemoryStorage {
  data = new Map<string, string>()
  refuse = false
  getItem(key: string) {
    if (this.refuse) throw new Error('SecurityError: storage is off')
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    if (this.refuse) throw new Error('QuotaExceededError')
    this.data.set(key, value)
  }
  removeItem(key: string) { this.data.delete(key) }
}

/** A shared BroadcastChannel bus: every channel of one name hears the others (not itself). */
export class FakeBroadcastBus {
  channels = new Set<{ name: string; listeners: Set<(event: MessageEvent) => void>; closed: boolean }>()
  open(name: string): BroadcastChannelLike {
    const self = { name, listeners: new Set<(event: MessageEvent) => void>(), closed: false }
    this.channels.add(self)
    return {
      postMessage: message => {
        for (const other of this.channels) {
          if (other === self || other.closed || other.name !== name) continue
          for (const listener of other.listeners) listener({ data: message } as MessageEvent)
        }
      },
      addEventListener: (_type, listener) => { self.listeners.add(listener) },
      removeEventListener: (_type, listener) => { self.listeners.delete(listener) },
      close: () => {
        self.closed = true
        this.channels.delete(self)
      },
    }
  }
}

export interface ShownNotification {
  title: string
  options?: NotificationOptions
  closed: boolean
  onclick: ((event: Event) => void) | null
}

/** A stand-in `Notification` constructor; `throws` makes it fail as Chrome on Android's does. */
export function fakeNotificationApi(permission: NotificationPermission = 'granted', behaviour: { throws?: boolean; askAnswer?: NotificationPermission } = {}) {
  const shown: ShownNotification[] = []
  const asked: number[] = []
  class FakeNotification {
    static permission: NotificationPermission = permission
    static async requestPermission() {
      asked.push(Date.now())
      FakeNotification.permission = behaviour.askAnswer ?? 'granted'
      return FakeNotification.permission
    }
    onclick: ((event: Event) => void) | null = null
    private readonly record: ShownNotification
    constructor(title: string, options?: NotificationOptions) {
      if (behaviour.throws) throw new TypeError('Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.')
      this.record = { title, options, closed: false, onclick: null }
      shown.push(this.record)
      const record = this.record
      Object.defineProperty(this, 'onclick', {
        get: () => record.onclick,
        set: (value: ((event: Event) => void) | null) => { record.onclick = value },
      })
    }
    close() { this.record.closed = true }
  }
  return { api: FakeNotification as unknown as NotificationApi & { permission: NotificationPermission }, shown, asked }
}

export class FakePage implements WebPage {
  address = 'http://localhost:5180/__dev/runner?ws=demo'
  assigned: string[] = []
  tabs: string[] = []
  external: string[] = []
  tried: string[] = []
  popupsBlocked = false
  focused = 0
  fullscreen = false
  hidden = false
  title = 'Nexgile'
  commands: Array<[string, string | undefined]> = []
  refusedCommands = new Set<string>()
  clipboard = ''
  clipboardRefused = false
  written: string[] = []
  storageArea: MemoryStorage | null = new MemoryStorage()
  notification: NotificationApi | undefined = undefined
  bus = new FakeBroadcastBus()
  toasts: HostToast[] = []
  href() { return this.address }
  assign(url: string) { this.assigned.push(url) }
  openTab(url: string) { this.tabs.push(url) }
  openExternal(url: string) { this.external.push(url) }
  tryOpenTab(url: string) {
    this.tried.push(url)
    return !this.popupsBlocked
  }
  focus() { this.focused += 1 }
  closed = 0
  closeTab() { this.closed += 1 }
  isFullscreen() { return this.fullscreen }
  isHidden() { return this.hidden }
  getTitle() { return this.title }
  setTitle(title: string) { this.title = title }
  execCommand(command: 'undo' | 'redo' | 'cut' | 'copy' | 'selectAll' | 'insertText', value?: string) {
    this.commands.push([command, value])
    return !this.refusedCommands.has(command)
  }
  async readClipboardText() {
    if (this.clipboardRefused) throw new DOMException('Read permission denied.', 'NotAllowedError')
    return this.clipboard
  }
  async writeClipboardText(text: string) { this.written.push(text) }
  storage() { return this.storageArea }
  notificationApi() { return this.notification }
  broadcastChannel(name: string) { return this.bus.open(name) }
  /** Notices shown and closed by id, in order */
  toastEvents: Array<{ shown?: HostToast; dismissed?: string }> = []
  toast(toast: HostToast) {
    this.toasts.push(toast)
    this.toastEvents.push({ shown: toast })
  }
  dismissed: string[] = []
  dismissToast(id: string) {
    this.dismissed.push(id)
    this.toastEvents.push({ dismissed: id })
  }
  downloads: string[] = []
  downloadUrl(url: string) { this.downloads.push(url) }
  /** The notice on screen with this id: the last one shown with it, unless it was closed since */
  current(id: string): HostToast | undefined {
    for (let i = this.toastEvents.length - 1; i >= 0; i--) {
      const event = this.toastEvents[i]!
      if (event.dismissed === id) return undefined
      if (event.shown?.id === id) return event.shown
    }
    return undefined
  }
}

export interface HostSetup {
  kind?: RunnerKind
  /** More of the connection (WEB-14: `platform`) */
  conn?: Partial<RunnerConnection>
  page?: FakePage
  registered?: Iterable<string> | null
  deps?: Partial<CreateWebHostDeps>
}

/** A web host on the stand-ins, with its log lines. */
export function setupHost(options: HostSetup = {}) {
  let client!: FakeClient
  const env = new FakeEnv()
  const page = options.page ?? new FakePage()
  const logged: Array<[string, unknown]> = []
  const crash = { enabled: false, consentChanged: () => {}, captureException: () => {} }
  const conn: RunnerConnection = { url: 'ws://localhost:5180/__dev/runner', token: 'secret-token', label: 'test runner', kind: options.kind ?? 'dev-runner', ...options.conn }
  const host = createWebHost(conn, {
    createClient: (url, clientOptions) => {
      client = new FakeClient(url, clientOptions)
      if (options.registered !== undefined && options.registered !== null) client.registered = new Set(options.registered)
      return client as unknown as WsRpcClient
    },
    env,
    page,
    log: (message, detail) => { logged.push([message, detail]) },
    crash,
    windowConfirm: () => true,
    pickFiles: async () => null,
    // Without waiting for the connection to come back (reads-again.test.ts has that)
    readPatienceMs: 0,
    ...options.deps,
  })
  return { host, api: host.api, client, env, page, logged }
}
