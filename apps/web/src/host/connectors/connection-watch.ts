/**
 * The workspace page's watch over its runner connection (WEB-05 step 3): each close is handled by its code
 * (`close-codes.ts`), and the page draws `snapshot.screen` over the shared app. Kept apart from React so every rule is
 * unit-tested with a fake client, platform and clock (`__tests__/connection-watch.test.ts`).
 *
 * Screens:
 * - `none`: nothing over the app (the shared app's own banner shows a drop);
 * - `waking`: "Waking the workspace" (`workspace_starting`, a stopped workspace this tab asked to start, or a runner that
 *   has taken no connection of this page yet: it still gets the repositories);
 *   `wakingSlow` once it has lasted `WAKING_RETRY_AFTER_MS`, with Retry. `wakingAfter` says what stopped it, when that is
 *   known: it fell asleep, or its runner ended by itself;
 * - `limited`: "The connection is limited" with Retry (`rate_limited` or `too_slow` `LIMITED_AFTER_CLOSES` times in a row);
 * - `error`: `ErrorScreen` with Retry (`runner_disconnected` or unknown closes `ERROR_AFTER_CLOSES` times in a row);
 * - `protocolError`: `ErrorScreen` whose Retry loads the page again (`protocol_violation`; reported once);
 * - `stopped`: somebody stopped the workspace, or the platform may not run it (`waitsForAStart`): nothing starts it but a
 *   person, here or elsewhere;
 * - `line`: all workspaces are busy, and this one waits in line for its start (TIM-4): the start-up view with its place. The view
 *   reads the workspace, and connects again once it runs;
 * - `failed`: the workspace failed (WEB-04's failed view, with Try again);
 * - `stopped` with `refusedStart`: its start was refused with 402 `quota_exceeded` (PLT-11: a limit of the plan is reached):
 *   the start-up view says which limit, with Start;
 * - `capacity`: the workspace is stopped and its start was refused with 503 `capacity_full` (OPS-13: the environment
 *   runs as many runners as it may): `cloud.capacity.full` with Retry, which starts it again;
 * - `notFound`: no such workspace for this person (the not-found page), also once the owner took their access away;
 * - `gone`: deleted (the page goes to the Agents home);
 * - `signIn`: the session ended (the page goes to sign-in). A `session_ended` close about the workspace (the owner
 *   changed the person's role, or took the access away) asks the platform instead (`workspace_access`).
 *
 * While a screen needs the person or waits for its turn (`limited`, `error`, `failed`, `stopped`, `line`, `capacity`), and while the platform is asked what a close means,
 * the client is held (`CloudRpcClient.hold`): nothing reconnects behind the screen.
 *
 * Every reconnect after a close reads `workspaces.get` again (step 5) and passes it to `onWorkspace`, so a role the
 * owner changed meanwhile applies after the next connect. That read changes no screen: what a close means is the
 * closes' business.
 */
import { PlatformApiError, type Workspace } from '@nexgile/platform-client'
import type { TransportConnectionState } from '@nexgile/app-ui/transport/client'
import { isInLine, waitsForAStart } from '../../cloud/agents/state-labels'
import type { AgentsClient } from '../../cloud/agents/workspaces-store'
import {
  closeVerdict,
  ERROR_AFTER_CLOSES,
  LIMITED_AFTER_CLOSES,
  MACHINE_AWAY_RETRY_MS,
  STABLE_AFTER_MS,
  START_AT_MOST_EVERY_MS,
  WAKING_RETRY_AFTER_MS,
  type CloseVerdict,
} from './close-codes'
import { isGone, mayConnect, noWorkspaceAccess } from './platform'

export type WatchScreen = 'none' | 'waking' | 'wakingSlow' | 'limited' | 'error' | 'protocolError' | 'failed' | 'stopped' | 'line' | 'capacity' | 'notFound' | 'gone' | 'signIn'

export interface WatchSnapshot {
  screen: WatchScreen
  /** The code of the last close (shown on the error screens, kept as a crash breadcrumb). */
  lastCloseCode: number | null
  /** The workspace as the platform last answered it here (its `stateReason` on `failed`). */
  workspace: Workspace | null
  /** Closes in a row of the current run (reset by a stable connection). */
  closesInRow: number
  /** Why a waking workspace had stopped: nobody used it, or its runner ended by itself; null while not known. */
  wakingAfter: WakingAfter | null
  /** On `stopped`: what the platform answered to the start of this tab, for the words; null when it was not refused. */
  refusedStart: PlatformApiError | null
}

export type WakingAfter = 'sleep' | 'crash'

/** What had stopped a workspace that starts, from its `stateReason`; null for a start that has no such story. */
function stoppedBy(ws: Workspace): WakingAfter | null {
  if (ws.stateReason === 'crash_restart') return 'crash'
  // `connect`: the gateway woke it for a connection, which it does only for one that fell asleep
  return ws.stateReason === 'idle' || ws.stateReason === 'connect' ? 'sleep' : null
}

/** What the watch needs of the runner client (`CloudRpcClient` fits). */
export interface WatchedClient {
  onConnectionStateChanged(listener: (state: TransportConnectionState) => void): () => void
  reconnectNow(): void
  pauseSocket(): void
  destroy(): void
  hold(): void
  release(): void
}

export interface WatchDeps {
  client: WatchedClient
  platform: AgentsClient
  orgId: string
  workspaceId: string
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  crash?: {
    captureException(error: unknown, context?: { tags?: Record<string, string>; extra?: Record<string, unknown> }): void
    addBreadcrumb?(breadcrumb: { category: string; message: string; data?: Record<string, string | number> }): void
  }
  log?: (message: string, detail?: unknown) => void
  /** Each answer of `workspaces.get` or `workspaces.start` (the tab's workspace cache). */
  onWorkspace?: (ws: Workspace) => void
}

const CLOSE_STATES = new Set(['disconnected', 'failed'])

function isClose(state: TransportConnectionState | null): boolean {
  return !!state && CLOSE_STATES.has(state.status) && !!state.lastClose
}

function statusOf(error: unknown): number | null {
  return error instanceof PlatformApiError ? error.status : null
}

/** A limit of the plan is reached: waiting does not change it, so the page says so. */
function overTheLimit(error: unknown): error is PlatformApiError {
  return error instanceof PlatformApiError && error.code === 'quota_exceeded'
}

/** OPS-13: every runner the environment may run is running (503 `capacity_full`, `Retry-After: 60`). */
function capacityFull(error: unknown): boolean {
  return error instanceof PlatformApiError && error.code === 'capacity_full'
}

export class ConnectionWatch {
  private snapshot: WatchSnapshot = { screen: 'none', lastCloseCode: null, workspace: null, closesInRow: 0, wakingAfter: null, refusedStart: null }
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribe: () => void
  private previous: TransportConnectionState | null = null
  /** Whether the client has been connected before: a later connect is a reconnect. */
  private connectedOnce = false
  private run: { kind: 'limited' | 'error' | null; count: number } = { kind: null, count: 0 }
  private wakingSince: number | null = null
  private wakingTimer: unknown = null
  private stableTimer: unknown = null
  private comeBackTimer: unknown = null
  private lastStartAt: number | null = null
  private reported = false
  private asking = false
  /** A screen holds the client until Retry. */
  private held = false
  private disposed = false
  private pausing = false
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  constructor(private readonly deps: WatchDeps) {
    this.now = deps.now ?? Date.now
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.unsubscribe = deps.client.onConnectionStateChanged(state => this.onState(state))
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): WatchSnapshot => this.snapshot

  private set(patch: Partial<WatchSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  private log(message: string, detail?: unknown): void {
    this.deps.log?.(`[cloud-connect] ${message}`, detail)
  }

  private onState(state: TransportConnectionState): void {
    if (this.disposed) return
    const previous = this.previous
    this.previous = state
    if (state.status === 'connecting' || state.status === 'connected') this.cancelComeBack()
    if (state.status === 'connected') {
      if (previous?.status !== 'connected') {
        const reconnect = this.connectedOnce
        this.connectedOnce = true
        this.onConnected()
        if (reconnect) void this.readWorkspace()
      }
      return
    }
    this.cancelStable()
    if (isClose(state) && !isClose(previous)) this.onClose(closeVerdict(state.lastClose, state.status === 'disconnected'))
  }

  private onConnected(): void {
    this.pausing = false
    this.log('connected')
    this.stopWaking()
    const screen = this.snapshot.screen
    if (screen === 'waking' || screen === 'wakingSlow') this.set({ screen: 'none' })
    // A run of closes ends only once the connection stayed up (a gateway that accepts and closes at once is a run)
    this.cancelStable()
    this.stableTimer = this.setTimer(() => {
      this.stableTimer = null
      this.run = { kind: null, count: 0 }
      this.set({ closesInRow: 0 })
    }, STABLE_AFTER_MS)
  }

  private cancelStable(): void {
    if (this.stableTimer !== null) this.clearTimer(this.stableTimer)
    this.stableTimer = null
  }

  private cancelComeBack(): void {
    if (this.comeBackTimer !== null) this.clearTimer(this.comeBackTimer)
    this.comeBackTimer = null
  }

  private comeBackSoon(): void {
    this.cancelComeBack()
    this.comeBackTimer = this.setTimer(() => {
      this.comeBackTimer = null
      if (!this.disposed && !this.held) this.deps.client.reconnectNow()
    }, MACHINE_AWAY_RETRY_MS)
  }

  private count(kind: 'limited' | 'error'): number {
    this.run = this.run.kind === kind ? { kind, count: this.run.count + 1 } : { kind, count: 1 }
    this.set({ closesInRow: this.run.count })
    return this.run.count
  }

  // An open socket counts as workspace activity. Hold connection attempts
  // while away (in another product, or nobody has touched the page for a while),
  // allowing pending writes and brief switches to finish first.
  // pauseSocket saves the replay position and closes the socket. The held
  // client opens its replacement only when somebody is back.
  letRest(): () => void {
    const { client } = this.deps
    client.hold()
    const timer = this.setTimer(() => {
      if (this.disposed || this.previous?.status !== 'connected') return
      this.pausing = true
      client.pauseSocket()
    }, 5000)
    return () => {
      this.clearTimer(timer)
      if (!this.disposed) client.release()
    }
  }

  private onClose(verdict: CloseVerdict): void {
    const { handling, code, key } = verdict
    // Repeated intentional pauses must not trip the failed-reconnect limit.
    // Always process explicit gateway responses such as access revocation.
    if (this.pausing) {
      this.pausing = false
      if (handling === 'reconnect') return
    }
    this.log(`closed ${code ?? 'without a code'}${key ? ` (${key})` : ''}: ${handling}`)
    this.deps.crash?.addBreadcrumb?.({ category: 'cloud-connect', message: `closed ${code ?? 'none'}`, data: { handling, ...(key ? { key } : {}) } })
    this.set({ lastCloseCode: code })
    switch (handling) {
      case 'waking':
        // A crashed runner's workspace says so only once the platform saw it, and one that found no free machine is in line again: asked with each close
        void this.readWorkspace()
        this.startWaking()
        return
      case 'workspace_state':
        void this.askPlatform('unavailable')
        return
      case 'workspace_access':
        void this.askPlatform('access')
        return
      case 'ask_platform':
        void this.askPlatform('refused')
        return
      case 'sign_in':
        this.deps.client.destroy()
        this.set({ screen: 'signIn' })
        return
      case 'protocol_error':
        this.deps.client.destroy()
        if (!this.reported) {
          this.reported = true
          this.deps.crash?.captureException(new Error('The gateway closed the workspace connection: protocol_violation (4104)'), {
            tags: { area: 'workspace' },
            extra: { closeCode: code },
          })
        }
        this.set({ screen: 'protocolError' })
        return
      case 'limited':
        if (this.count('limited') >= LIMITED_AFTER_CLOSES) this.holdOn('limited')
        return
      case 'reconnect_now':
        // A runner takes its first connection once it has the workspace's repositories: a large one takes a while
        if (!this.connectedOnce) this.startWaking()
        else if (this.count('error') >= ERROR_AFTER_CLOSES) this.holdOn('error')
        else this.deps.client.reconnectNow()
        return
      case 'reconnect':
        if (this.count('error') >= ERROR_AFTER_CLOSES) this.holdOn('error')
        return
      case 'reconnect_quietly':
        return
    }
  }

  /** A screen that needs the person: nothing reconnects until Retry. */
  private holdOn(screen: 'limited' | 'error' | 'failed' | 'stopped' | 'line' | 'capacity'): void {
    if (!this.held) {
      this.deps.client.hold()
      this.held = true
    }
    this.stopWaking()
    this.set({ screen })
  }

  private releaseHold(): void {
    if (!this.held) return
    this.held = false
    this.deps.client.release()
  }

  private startWaking(): void {
    if (this.wakingSince === null) {
      this.wakingSince = this.now()
      this.wakingTimer = this.setTimer(() => {
        this.wakingTimer = null
        if (this.snapshot.screen === 'waking') this.set({ screen: 'wakingSlow' })
      }, WAKING_RETRY_AFTER_MS)
    }
    if (this.snapshot.screen !== 'wakingSlow') this.set({ screen: 'waking' })
  }

  /** The first reason known stays for the whole waking: a start of ours gives the workspace a new one. */
  private learnWhy(ws: Workspace): void {
    if (this.snapshot.wakingAfter === null) this.set({ wakingAfter: stoppedBy(ws) })
  }

  private stopWaking(): void {
    if (this.wakingTimer !== null) this.clearTimer(this.wakingTimer)
    this.wakingTimer = null
    this.wakingSince = null
    if (this.snapshot.wakingAfter !== null) this.set({ wakingAfter: null })
  }

  /**
   * `unavailable` (4102), `refused` (an upgrade refused before the socket opened) or `access` (4106 because the owner
   * changed this person's access, step 5): the platform says what it means. With access left, the client reconnects
   * and the page follows the role `workspaces.get` gives. Once per close: the client holds meanwhile, so no second
   * attempt (and no second question) starts.
   */
  private async askPlatform(why: 'unavailable' | 'refused' | 'access'): Promise<void> {
    if (this.asking) return
    this.asking = true
    this.deps.client.hold()
    let next: 'reconnect' | 'stop' = 'reconnect'
    try {
      if (why === 'refused') {
        try {
          await this.deps.platform.call('me.get', {})
        } catch (error) {
          if (statusOf(error) === 401) {
            this.deps.client.destroy()
            this.set({ screen: 'signIn' })
            next = 'stop'
            return
          }
        }
      }
      let ws: Workspace
      try {
        ws = (await this.deps.platform.call('workspaces.get', { params: { orgId: this.deps.orgId, workspaceId: this.deps.workspaceId } })).workspace
      } catch (error) {
        const gone = statusOf(error) === 404
        if (gone || noWorkspaceAccess(error)) {
          this.deps.client.destroy()
          // 4102's workspace went away; a refused upgrade, or access taken away (404, or 403 for a member of the
          // organisation), is not found for this person
          this.set({ screen: gone && why === 'unavailable' ? 'gone' : 'notFound' })
          next = 'stop'
          return
        }
        // The platform did not answer: the client's own backoff
        if (why === 'refused' && this.count('error') >= ERROR_AFTER_CLOSES) {
          this.holdOn('error')
          next = 'stop'
        }
        return
      }
      if (this.disposed) return
      this.deps.onWorkspace?.(ws)
      this.set({ workspace: ws })
      if (!mayConnect(ws.myAccess)) {
        this.deps.client.destroy()
        this.set({ screen: 'notFound' })
        next = 'stop'
        return
      }
      if (isGone(ws)) {
        this.deps.client.destroy()
        this.set({ screen: 'gone' })
        next = 'stop'
        return
      }
      if (isInLine(ws)) {
        this.holdOn('line')
        next = 'stop'
        return
      }
      if (ws.state === 'failed') {
        this.holdOn('failed')
        next = 'stop'
        return
      }
      if (waitsForAStart(ws)) {
        // A reconnect alone would start it again (the gateway wakes a stopped workspace)
        this.holdOn('stopped')
        next = 'stop'
        return
      }
      if (ws.state === 'stopped' || ws.state === 'stopping') {
        this.learnWhy(ws)
        const refusal = await this.startOnce(ws)
        if (refusal) {
          // Nothing will wake it: say so, and Retry or Start starts it again
          if (refusal === 'capacity') this.holdOn('capacity')
          else {
            this.set({ refusedStart: refusal })
            this.holdOn('stopped')
          }
          next = 'stop'
          return
        }
        if (this.snapshot.workspace && isInLine(this.snapshot.workspace)) {
          this.holdOn('line')
          next = 'stop'
          return
        }
        this.startWaking()
        return
      }
      if (ws.state !== 'running') {
        this.learnWhy(ws)
        this.startWaking()
        return
      }
      // Running: an ordinary drop, counted with the closes the page knows nothing about
      if (why === 'refused' && this.count('error') >= ERROR_AFTER_CLOSES) {
        this.holdOn('error')
        next = 'stop'
      } else if (why === 'unavailable' && ws.runsOn) this.comeBackSoon()
    } finally {
      this.asking = false
      // The question's own hold ends; a screen's hold (`holdOn`) stays until Retry
      if (!this.disposed) this.deps.client.release()
      if (next === 'stop') this.log(`stopped reconnecting: ${this.snapshot.screen}`)
    }
  }

  /** After a reconnect: the workspace as the platform has it now (its role), for the page. */
  private async readWorkspace(): Promise<void> {
    try {
      const { workspace } = await this.deps.platform.call('workspaces.get', { params: { orgId: this.deps.orgId, workspaceId: this.deps.workspaceId } })
      if (this.disposed) return
      this.deps.onWorkspace?.(workspace)
      this.set({ workspace })
      if (this.wakingSince === null) return
      this.learnWhy(workspace)
      // The gateway asked for it, and all are busy: a connection every few seconds would not bring it sooner
      if (isInLine(workspace)) this.holdOn('line')
    } catch (error) {
      this.log('reading the workspace after a reconnect failed', error instanceof Error ? error.message : error)
    }
  }

  /**
   * `workspaces.start`, at most once per `START_AT_MOST_EVERY_MS` from this tab. `capacity` when the platform refused it
   * with 503 `capacity_full`, the answer itself when a limit of the plan is reached; that start does not count, so Retry can start it again.
   */
  private async startOnce(ws: Workspace): Promise<'capacity' | PlatformApiError | void> {
    if (ws.state !== 'stopped') return
    const now = this.now()
    if (this.lastStartAt !== null && now - this.lastStartAt < START_AT_MOST_EVERY_MS) return
    this.lastStartAt = now
    try {
      const answer = await this.deps.platform.call('workspaces.start', { params: { orgId: this.deps.orgId, workspaceId: this.deps.workspaceId } })
      this.deps.onWorkspace?.(answer.workspace)
      this.set({ workspace: answer.workspace })
    } catch (error) {
      this.log('workspaces.start failed', error instanceof Error ? error.message : error)
      if (capacityFull(error)) {
        this.lastStartAt = null
        return 'capacity'
      }
      if (overTheLimit(error)) {
        this.lastStartAt = null
        return error
      }
    }
  }

  /** Retry on `wakingSlow`, `limited`, `error`, `failed`, `stopped`, `line` and `capacity`: reconnect now and start a new run. */
  retry(): void {
    if (this.disposed) return
    this.run = { kind: null, count: 0 }
    const screen = this.snapshot.screen
    this.set({ screen: screen === 'wakingSlow' ? 'waking' : 'none', closesInRow: 0, refusedStart: null })
    if (screen === 'wakingSlow') {
      this.stopWaking()
      this.startWaking()
    }
    this.releaseHold()
    this.deps.client.reconnectNow()
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    this.stopWaking()
    this.cancelStable()
    this.cancelComeBack()
    this.listeners.clear()
  }
}
