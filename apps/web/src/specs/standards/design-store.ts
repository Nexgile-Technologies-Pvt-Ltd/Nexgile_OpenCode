/**
 * What a design does with the standards, for the open document (DSI-2): read when the document opens (the side panel asks
 * for it to know whether to show the Standards tab), again when somebody comes back to it, every few seconds while a
 * check runs, and after an event of the project about the document. The Approve dialog reads the same store.
 */
import type { DesignStandards, PlatformClient } from '@nexgile/platform-client'
import { specsProblem } from '../specs-errors'
import { checkProblem, type StandardsProblem } from './model'

export const RUNNING_POLL_MS = 3_000
/** Whoever opens the tab or the Approve dialog reads again what was read longer ago: the page keeps the store while other pages are looked at. */
export const REREAD_AFTER_MS = 5_000

export interface DesignStandardsState {
  /** null until the first read answered. */
  value: DesignStandards | null
  error: unknown
  /** Check now is on its way. */
  starting: boolean
  problem: StandardsProblem | null
}

type Client = Pick<PlatformClient, 'call'>

export class DesignStandardsStore {
  private state: DesignStandardsState = { value: null, error: null, starting: false, problem: null }
  private listeners = new Set<() => void>()
  private watchers = new Set<() => void>()
  private round = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private read = false
  private readAt = 0

  constructor(
    private readonly client: Client,
    private readonly params: { orgId: string; documentId: string },
    private readonly pollMs = RUNNING_POLL_MS,
    private readonly rereadMs = REREAD_AFTER_MS,
  ) {}

  snapshot = (): DesignStandardsState => this.state

  subscribe = (listener: () => void): (() => void) => {
    const first = this.listeners.size === 0
    this.listeners.add(listener)
    if (first && this.readAt > 0 && Date.now() - this.readAt >= this.rereadMs) void this.load()
    this.start()
    this.schedule()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  /** Hears every change without keeping a running check's reads going (nobody looks at it): the panel's registration. */
  watch(listener: () => void): () => void {
    this.watchers.add(listener)
    this.start()
    return () => this.watchers.delete(listener)
  }

  /** The first read; asking again does nothing. */
  start(): void {
    if (this.read) return
    this.read = true
    void this.load()
  }

  async load(): Promise<void> {
    this.read = true
    const mine = ++this.round
    try {
      const value = await this.client.call('specs.standards.design', { params: this.params })
      if (mine === this.round) this.set({ value, error: null })
    } catch (error) {
      // what is shown stays while a quiet read fails; a document the person lost shows the refusal
      if (mine === this.round && (this.state.value === null || !specsProblem(error).retryable)) this.set({ value: null, error })
    }
    this.readAt = Date.now()
    if (mine === this.round) this.schedule()
  }

  async check(): Promise<void> {
    if (this.state.starting) return
    this.round++
    this.set({ starting: true, problem: null })
    try {
      const value = await this.client.call('specs.standards.check', { params: this.params })
      this.round++
      this.set({ value, error: null, starting: false })
      this.schedule()
    } catch (error) {
      this.set({ starting: false, problem: checkProblem(error) })
      void this.load()
    }
  }

  /** While a check runs and somebody looks, the design is read again. */
  private schedule(): void {
    this.stop()
    if (this.state.value?.state === 'running' && this.listeners.size > 0) this.timer = setTimeout(() => void this.load(), this.pollMs)
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private set(next: Partial<DesignStandardsState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of [...this.watchers, ...this.listeners]) listener()
  }
}

const stores = new Map<string, DesignStandardsStore>()

export function designStandardsStore(client: Client, orgId: string, documentId: string): DesignStandardsStore {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) {
    store = new DesignStandardsStore(client, { orgId, documentId })
    stores.set(key, store)
  }
  return store
}

/** Tests: forget every design. */
export function resetDesignStandards(): void {
  stores.clear()
}
