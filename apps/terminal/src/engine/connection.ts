/**
 * The program as a client of the engine. The engine can change under it: it was ended, or the desktop app took its place or was quit. The
 * connection then finds the next one by itself; whoever shows a chat reads it again (`onBack`).
 */
import { buildClientApi } from '@nexgile/app-ui/transport/build-api'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { EngineEndpoint } from '@nexgile/server-core/bootstrap/engine-endpoint'
import { CLIENT_OPEN_EXTERNAL, WsRpcClient } from '@nexgile/server-core/transport/client'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { openEngine, type StartOptions } from './start'

export type EngineApi = ElectronAPI

export interface ConnectionOptions extends StartOptions {
  /** The engine asks the person's browser for a page (a sign-in at a source). */
  openPage?(url: string): Promise<void>
}

type Listener = (...args: unknown[]) => void
/** What the engine asks this program for, and waits for the answer */
export type Service = (...args: unknown[]) => unknown

/** The request reached no engine or got no answer; what it asked for may have happened. */
export class EngineGoneError extends Error {
  constructor() {
    super('The engine is gone.')
    this.name = 'EngineGoneError'
  }
}

export class EngineConnection {
  readonly api: EngineApi
  private client: WsRpcClient | null = null
  private at: EngineEndpoint | null = null
  private opening: Promise<void> | null = null
  private isClosed = false
  private workspaceId: string | null = null
  private readonly listeners = new Map<string, Set<Listener>>()
  private readonly services = new Map<string, Service>()
  private readonly lostListeners = new Set<() => void>()
  private readonly backListeners = new Set<() => void>()

  constructor(private readonly options: ConnectionOptions) {
    this.api = buildClientApi({
      invoke: (channel, ...args) => this.invoke(channel, ...args),
      on: (channel, callback) => this.on(channel, callback),
      handleCapability: () => {},
    }, CHANNEL_MAP)
  }

  /** Which engine answers: the terminal's own or the desktop app. */
  get engine(): EngineEndpoint | null {
    return this.at
  }

  /** Resolves when an engine answers; rejects with an `EngineError` when none can. */
  async open(): Promise<void> {
    if (this.client?.isConnected) return
    this.opening ??= this.connect().finally(() => { this.opening = null })
    return this.opening
  }

  private async connect(): Promise<void> {
    const failed = new Map<string, number>()
    for (let attempt = 1; ; attempt++) {
      // One that did not answer twice is no longer waited for, whatever its file says
      const at = await openEngine({ ...this.options, onAsking: () => { this.isAsking = true; this.onAsking() }, isSilent: (one) => (failed.get(one.token) ?? 0) >= 2 })
      const client = new WsRpcClient(at.url, { token: at.token, autoReconnect: false, mode: 'local', clientCapabilities: [CLIENT_OPEN_EXTERNAL, ...this.services.keys()], ...(this.workspaceId ? { workspaceId: this.workspaceId } : {}) })
      client.handleCapability(CLIENT_OPEN_EXTERNAL, (url: string) => this.options.openPage?.(url))
      for (const [channel, service] of this.services) client.handleCapability(channel, service)
      client.connect()
      try {
        await client.invoke(RPC_CHANNELS.workspaces.GET)
      } catch (error) {
        client.destroy()
        failed.set(at.token, (failed.get(at.token) ?? 0) + 1)
        // It ended in the moment between its file and our call; the next one is there soon
        if (attempt >= 5 || this.isClosed) throw error
        await new Promise((done) => { setTimeout(done, 100 * attempt) })
        continue
      }
      if (this.isClosed) { client.destroy(); throw new EngineGoneError() }
      this.isAsking = false
      this.client = client
      this.at = at
      for (const channel of this.listeners.keys()) this.listen(client, channel)
      if (this.workspaceId) await client.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, this.workspaceId)
      client.onConnectionStateChanged((state) => {
        if ((state.status === 'disconnected' || state.status === 'failed') && this.client === client && !this.isClosed) this.lost(client)
      })
      return
    }
  }

  private lost(client: WsRpcClient): void {
    this.client = null
    this.at = null
    client.destroy()
    this.lastProblem = null
    for (const callback of this.lostListeners) callback()
    void this.findAnother()
  }

  /** Until there is one: whoever waits before the screen has nothing else to do about it. */
  private async findAnother(): Promise<void> {
    for (let pause = 1_000; !this.isClosed; pause = Math.min(pause * 2, 30_000)) {
      try {
        await this.open()
        this.lastProblem = null
        for (const callback of this.backListeners) callback()
        return
      } catch (error) {
        if (this.isClosed) return
        this.lastProblem = error
        for (const callback of this.lostListeners) callback()
        await new Promise((done) => { setTimeout(done, pause) })
      }
    }
  }

  /** The system asks the person something before the engine can answer. */
  isAsking = false
  onAsking: () => void = () => {}

  /** Why no engine could be reached again, until one was. */
  lastProblem: unknown = null

  async useWorkspace(id: string): Promise<void> {
    this.workspaceId = id
    for (let attempt = 1; ; attempt++) {
      try {
        await this.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, id)
        return
      } catch (error) {
        // Often the first thing that a command asks. Nothing is done twice by it, so the next engine is asked and nobody hears of it
        if (!(error instanceof EngineGoneError) || this.isClosed || attempt >= 3) throw error
      }
    }
  }

  /** Called when the engine is gone, and again each time that no other one could be reached (`lastProblem` says why). */
  onLost(callback: () => void): () => void { this.lostListeners.add(callback); return () => { this.lostListeners.delete(callback) } }
  onBack(callback: () => void): () => void { this.backListeners.add(callback); return () => { this.backListeners.delete(callback) } }

  /** What this program does for every engine that answers. Said before the first one is opened: each is told when it is met. */
  serve(channel: string, service: Service): void { this.services.set(channel, service) }

  private on(channel: string, callback: Listener): () => void {
    const known = this.listeners.get(channel)
    const callbacks = known ?? new Set<Listener>()
    callbacks.add(callback)
    if (!known) {
      this.listeners.set(channel, callbacks)
      if (this.client) this.listen(this.client, channel)
    }
    return () => { callbacks.delete(callback) }
  }

  private listen(client: WsRpcClient, channel: string): void {
    client.on(channel, (...args) => { for (const callback of [...this.listeners.get(channel) ?? []]) callback(...args) })
  }

  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    await this.open()
    const client = this.client
    if (!client) throw new EngineGoneError()
    try {
      return await client.invoke(channel, ...args)
    } catch (error) {
      if (this.client !== client && !this.isClosed) throw new EngineGoneError()
      throw error
    }
  }

  close(): void {
    this.isClosed = true
    this.client?.destroy()
    this.client = null
  }
}
