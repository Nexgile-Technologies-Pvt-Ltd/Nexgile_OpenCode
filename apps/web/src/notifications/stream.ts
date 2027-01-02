/**
 * The live notification stream of a browser (WEB-15 step 4): PLT-12's
 * `GET /api/v1/me/notifications/stream`, shared by the tabs of one browser.
 *
 * - **One stream a browser.** The tabs elect a leader with `navigator.locks.request('nexgile-notifications')`.
 *   The leader holds the stream and forwards every event to the other tabs on
 *   `BroadcastChannel('nexgile-notifications')`. When the leader's tab closes the browser releases
 *   the lock, the next tab gets it and opens the stream with `Last-Event-ID` (the last notification
 *   any tab saw, or where the first stream started), so PLT-12 sends what was created during the switch;
 *   stores drop an id they hold.
 *   A browser without `navigator.locks` opens one stream per tab (PLT-12 allows 5 a person).
 * - **Reconnects.** A stream that ends or fails to open is opened again after PLT-12's `retry:`
 *   (5000 ms), a 429 after 60 s; nothing is shown to the person. After three failed opens in a row
 *   every tab polls the unread count every 60 s while it is visible, until the stream opens again;
 *   a reopened stream with no event id to resume from sends `resync`, so the stores read again. The same polling for a stream
 *   that opened and says nothing: something on the way, such as the proxy of a company, holds it back (`stream-way.ts`).
 *   When the browser is online again, or the computer slept, the leader opens the stream again at once: the old one may be
 *   dead without a word. The same after a minute without the sign of life that the service gives every 25 seconds.
 * - **Dead streams** count for the service too, as nobody tells it. So a tab names itself (`page`), and the service ends the
 *   stream that this tab had before. Where there is really no place, the tabs poll at once.
 * - **Between tabs.** "Mark all as read" and the other changes a tab makes go to the other tabs on
 *   the same channel, so every tab's count follows. What the person reads on another device comes as PLT-12's `unread` event.
 * - **Sign-out.** `stop()` closes the stream and leaves the election (the shell calls it when the
 *   session ends, in every tab, through WEB-03's `signed-out` broadcast).
 *
 * Breadcrumbs: `notifications_stream_reconnect` with the status only, never ids or titles.
 */
import { NotificationItem as NotificationItemSchema, NotificationStreamEvents, parseAnswer } from '@nexgile/platform-client'
import { readSse } from './sse'
import { streamWay } from './stream-way'
import type { InboxItem } from './inbox-store'

export const NOTIFICATIONS_LOCK = 'nexgile-notifications'
export const NOTIFICATIONS_CHANNEL = 'nexgile-notifications'
/** PLT-12's `retry:`, used until the stream says otherwise. */
export const DEFAULT_RETRY_MS = 5000
/** A sixth stream of a person is refused with 429: wait this long. */
export const RATE_LIMITED_RETRY_MS = 60_000
/** Failed opens in a row before the tabs poll the unread count. */
export const FAILURES_BEFORE_POLLING = 3
export const POLL_INTERVAL_MS = 60_000
/** The longest wait between two opens while the stream keeps failing. */
export const MAX_RETRY_MS = 60_000
/** Notification ids remembered so an item seen once is never new again. */
const SEEN_LIMIT = 1000

export type CenterEvent =
  /** `fresh`: no tab of this browser saw this id before (a catch-up after a switch repeats some). */
  | { kind: 'notification'; item: InboxItem; fresh: boolean }
  /** PLT-12's unread count of every organisation of the person. */
  | { kind: 'unread'; count: number }
  /** Read everything again (PLT-12 lost its listener, or the stream reopened with nothing to resume from). */
  | { kind: 'resync' }
  /** The person is no member of an organisation any more, or it was deleted: every tab reads the session again. */
  | { kind: 'me' }
  /** This or another tab marked items read: these ids, or every item (of one organisation, or of all). */
  | { kind: 'read'; ids: string[] | 'all'; orgId: string | null; at: string }
  /** This or another tab archived an item. */
  | { kind: 'archived'; id: string }
  /** Whether the tabs poll because the stream keeps failing. */
  | { kind: 'degraded'; degraded: boolean }

export type CenterListener = (event: CenterEvent) => void

export interface LockManagerLike {
  request(name: string, options: { signal?: AbortSignal }, callback: () => Promise<void>): Promise<unknown>
}

export interface ChannelLike {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  close(): void
}

export interface NotificationCenterDeps {
  /** Opens the stream (`platform.events('me.notifications.stream', …)`); rejects with the platform error. `page`: the name of this tab. */
  open(lastEventId: string | null, signal: AbortSignal, page: string | undefined): Promise<Response>
  /** `me.notifications.unreadCount` of every organisation, for the polling fallback. */
  pollUnread(): Promise<number>
  /** `navigator.locks`, or null where the browser has none. */
  locks: LockManagerLike | null
  /** A new `BroadcastChannel(NOTIFICATIONS_CHANNEL)`, or null. */
  channel(): ChannelLike | null
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  isVisible(): boolean
  onVisibilityChange(listener: () => void): () => void
  /** The browser is online again, or the computer woke up. */
  onComesBack?(listener: () => void): () => void
  breadcrumb?(message: string, data: Record<string, string | number>): void
}

interface ChannelMessage {
  v: 1
  event: CenterEvent
  /** From the leader: where a stream goes on that takes over. A tab from before a deploy says none. */
  after?: unknown
}

function isChannelMessage(data: unknown): data is ChannelMessage {
  return Boolean(data) && typeof data === 'object' && (data as { v?: unknown }).v === 1 && typeof (data as { event?: { kind?: unknown } }).event?.kind === 'string'
}

function statusOf(error: unknown): number {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : 0
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'unknown'
}

export type CenterRole = 'stopped' | 'leader' | 'follower'

export class NotificationCenter {
  private readonly listeners = new Set<CenterListener>()
  private channel: ChannelLike | null = null
  private role: CenterRole = 'stopped'
  private lastEventId: string | null = null
  private readonly seen = new Set<string>()
  private retryMs = DEFAULT_RETRY_MS
  private failures = 0
  private degraded = false
  /** The last open was one stream too many: only its own wait ends that. */
  private isRefused = false
  private opened = 0
  /** Another tab held the stream before this one took it over. */
  private heardLeader = false
  private stream: AbortController | null = null
  private lockRequest: AbortController | null = null
  private releaseLock: (() => void) | null = null
  private reconnectTimer: unknown = null
  private pollTimer: unknown = null
  private offVisibility: (() => void) | null = null
  private offComesBack: (() => void) | null = null
  private generation = 0
  /** None where the browser makes no such names (no HTTPS). */
  private readonly page = globalThis.crypto?.randomUUID?.()

  constructor(private readonly deps: NotificationCenterDeps) {}

  subscribe(listener: CenterListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Whether this tab holds the stream (only the leader alerts the person). */
  isLeader(): boolean {
    return this.role === 'leader'
  }

  get state(): { role: CenterRole; degraded: boolean; failures: number } {
    return { role: this.role, degraded: this.degraded, failures: this.failures }
  }

  /** Joins the election (or opens the stream at once without `navigator.locks`). Calling it again does nothing. */
  start(): void {
    if (this.role !== 'stopped') return
    const generation = ++this.generation
    this.channel = this.deps.channel()
    this.channel?.addEventListener('message', event => {
      if (generation === this.generation && isChannelMessage(event.data)) this.fromChannel(event.data.event, event.data.after)
    })
    this.offVisibility = this.deps.onVisibilityChange(() => {
      if (this.degraded && this.deps.isVisible()) void this.poll()
    })
    this.offComesBack = this.deps.onComesBack?.(() => this.openAgain()) ?? null
    if (!this.deps.locks) {
      this.lead(generation)
      return
    }
    // Until it leads, a tab is told the leader's events
    this.role = 'follower'
    const request = new AbortController()
    this.lockRequest = request
    this.deps.locks
      .request(NOTIFICATIONS_LOCK, { signal: request.signal }, () => {
        if (generation !== this.generation) return Promise.resolve()
        this.lockRequest = null
        this.lead(generation)
        return new Promise<void>(resolve => {
          this.releaseLock = resolve
        })
      })
      .catch(() => {
        // Aborted by stop(), or a browser that refused the request: this tab follows
      })
  }

  /** Closes the stream, leaves the election and stops polling (sign-out). */
  stop(): void {
    if (this.role === 'stopped') return
    this.generation++
    this.role = 'stopped'
    this.stream?.abort()
    this.stream = null
    this.lockRequest?.abort()
    this.lockRequest = null
    this.releaseLock?.()
    this.releaseLock = null
    this.clearTimers()
    this.offVisibility?.()
    this.offVisibility = null
    this.offComesBack?.()
    this.offComesBack = null
    try {
      this.channel?.close()
    } catch {
      // Closed already
    }
    this.channel = null
    this.failures = 0
    this.degraded = false
    this.isRefused = false
    this.opened = 0
    this.heardLeader = false
    this.lastEventId = null
    this.seen.clear()
  }

  /** A change this tab made (read, archive): to its own stores and to the other tabs. */
  publish(event: Extract<CenterEvent, { kind: 'read' | 'archived' }>): void {
    this.emit(event)
    this.post(event)
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) this.deps.clearTimeout(this.reconnectTimer)
    if (this.pollTimer !== null) this.deps.clearTimeout(this.pollTimer)
    this.reconnectTimer = null
    this.pollTimer = null
  }

  private emit(event: CenterEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch {
        // One listener's failure never stops the others
      }
    }
  }

  private post(event: CenterEvent, after: string | null = null): void {
    try {
      this.channel?.postMessage({ v: 1, event, ...(after !== null && { after }) } satisfies ChannelMessage)
    } catch {
      // A closed channel: the other tabs read again when they become visible or at the next event
    }
  }

  /** Whether a tab of this browser got this notification. */
  hasSeen(id: string): boolean {
    return this.seen.has(id)
  }

  private remember(id: string): boolean {
    if (this.seen.has(id)) return false
    this.seen.add(id)
    if (this.seen.size > SEEN_LIMIT) {
      const oldest = this.seen.values().next().value
      if (oldest !== undefined) this.seen.delete(oldest)
    }
    return true
  }

  private fromChannel(event: CenterEvent, after: unknown): void {
    if (this.role === 'stopped') return
    if (typeof after === 'string') this.lastEventId = after
    if (event.kind === 'unread' || event.kind === 'notification' || event.kind === 'resync') this.heardLeader = true
    if (event.kind === 'notification') {
      const parsed = NotificationItemSchema.safeParse(event.item)
      if (!parsed.success) return
      if (typeof after !== 'string') this.lastEventId = parsed.data.id
      this.emit({ kind: 'notification', item: parsed.data, fresh: this.remember(parsed.data.id) && event.fresh })
      return
    }
    if (event.kind === 'degraded') {
      if (this.role !== 'leader') this.setDegraded(event.degraded, false)
      return
    }
    this.emit(event)
  }

  private lead(generation: number): void {
    if (generation !== this.generation) return
    this.role = 'leader'
    void this.connect(generation)
  }

  private schedule(generation: number, ms: number): void {
    if (generation !== this.generation) return
    if (this.reconnectTimer !== null) this.deps.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = this.deps.setTimeout(() => {
      this.reconnectTimer = null
      void this.connect(generation)
    }, ms)
  }

  /** A stream in place of the one that may be dead, or without the wait for the next try; a 429 keeps its wait. */
  private openAgain(): void {
    if (this.role !== 'leader' || this.isRefused) return
    this.stream?.abort()
    this.stream = null
    this.schedule(this.generation, 0)
  }

  private async connect(generation: number): Promise<void> {
    if (generation !== this.generation || this.role !== 'leader') return
    const controller = new AbortController()
    this.stream = controller
    this.isRefused = false
    let response: Response
    try {
      response = await this.deps.open(this.lastEventId, controller.signal, this.page).catch((error: unknown) => {
        // a service that is a release older, as when one is taken back, does not know the name
        if (statusOf(error) !== 400 || this.page === undefined || controller.signal.aborted) throw error
        return this.deps.open(this.lastEventId, controller.signal, undefined)
      })
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted) return
      this.stream = null
      const status = statusOf(error)
      this.isRefused = status === 429
      // A 401 signs the tab out (the session handles it); the shell stops this center then
      if (status === 401) return
      this.failures++
      this.deps.breadcrumb?.('notifications_stream_reconnect', { status, code: codeOf(error), failures: this.failures })
      if (this.isRefused || this.failures >= FAILURES_BEFORE_POLLING) this.setDegraded(true, true)
      const backoff = status === 429 ? RATE_LIMITED_RETRY_MS : this.failures > FAILURES_BEFORE_POLLING ? Math.min(MAX_RETRY_MS, this.retryMs * 2 ** (this.failures - FAILURES_BEFORE_POLLING)) : this.retryMs
      this.schedule(generation, backoff)
      return
    }
    if (generation !== this.generation || controller.signal.aborted) {
      void response.body?.cancel().catch(() => undefined)
      return
    }
    const reopened = this.opened > 0 || this.failures > 0 || this.heardLeader
    this.opened++
    const before = this.failures
    let isHeld = false
    let isDead = false
    let hasCome = false
    let watch = this.deps.setTimeout(() => {
      isHeld = true
      controller.abort()
    }, streamWay.times.greetedMs)
    controller.signal.addEventListener('abort', () => this.deps.clearTimeout(watch))
    const onData = () => {
      this.deps.clearTimeout(watch)
      watch = this.deps.setTimeout(() => {
        isDead = true
        controller.abort()
      }, streamWay.times.silentMs)
      if (hasCome) return
      hasCome = true
      this.failures = 0
      this.setDegraded(false, true)
    }
    // Nothing to resume from: whatever happened while the stream was away is read again
    if (reopened && this.lastEventId === null) this.relay({ kind: 'resync' })
    try {
      if (response.body) {
        await readSse(
          response.body,
          {
            onData,
            onRetry: ms => {
              this.retryMs = Math.min(MAX_RETRY_MS, Math.max(1000, ms))
            },
            onEvent: event => {
              if (generation !== this.generation) return
              this.fromServer(event.event, event.data, event.id)
            },
          },
          controller.signal,
        )
      }
    } catch {
      // The connection dropped: opened again below
    }
    this.deps.clearTimeout(watch)
    if (generation !== this.generation || (controller.signal.aborted && !isHeld && !isDead) || this.stream !== controller) return
    this.stream = null
    if (isHeld) {
      this.failures = Math.max(before + 1, FAILURES_BEFORE_POLLING)
      this.setDegraded(true, true)
      this.schedule(generation, MAX_RETRY_MS)
      return
    }
    this.deps.breadcrumb?.('notifications_stream_reconnect', { status: 0, code: 'closed', failures: this.failures })
    this.schedule(generation, isDead ? 0 : this.retryMs)
  }

  /** An event of the server: to this tab's stores and to the other tabs. */
  private relay(event: CenterEvent): void {
    this.emit(event)
    this.post(event, this.lastEventId)
  }

  private fromServer(name: string, data: string, id: string | null): void {
    let json: unknown
    try {
      json = JSON.parse(data)
    } catch {
      return
    }
    if (name === 'notification') {
      const parsed = parseAnswer(NotificationStreamEvents.notification, json)
      if (!parsed.success) return
      this.lastEventId = id ?? parsed.data.id
      this.relay({ kind: 'notification', item: parsed.data, fresh: this.remember(parsed.data.id) })
    } else if (name === 'unread') {
      const parsed = parseAnswer(NotificationStreamEvents.unread, json)
      if (!parsed.success) return
      this.lastEventId = id ?? this.lastEventId
      this.relay({ kind: 'unread', count: parsed.data.count })
    } else if (name === 'resync') {
      this.relay({ kind: 'resync' })
    } else if (name === 'me') {
      this.relay({ kind: 'me' })
    }
  }

  private setDegraded(degraded: boolean, tellOthers: boolean): void {
    if (this.degraded === degraded) return
    this.degraded = degraded
    if (tellOthers) this.post({ kind: 'degraded', degraded })
    this.emit({ kind: 'degraded', degraded })
    if (degraded) {
      if (this.deps.isVisible()) void this.poll()
      else this.schedulePoll()
    } else if (this.pollTimer !== null) {
      this.deps.clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
  }

  private schedulePoll(): void {
    if (this.pollTimer !== null) this.deps.clearTimeout(this.pollTimer)
    this.pollTimer = this.deps.setTimeout(() => {
      this.pollTimer = null
      if (this.deps.isVisible()) void this.poll()
      else if (this.degraded) this.schedulePoll()
    }, POLL_INTERVAL_MS)
  }

  private async poll(): Promise<void> {
    if (!this.degraded || this.role === 'stopped') return
    const generation = this.generation
    try {
      const count = await this.deps.pollUnread()
      if (generation === this.generation && this.degraded) this.emit({ kind: 'unread', count })
    } catch {
      // Still down: the next poll tries again
    }
    if (generation === this.generation && this.degraded) this.schedulePoll()
  }
}
