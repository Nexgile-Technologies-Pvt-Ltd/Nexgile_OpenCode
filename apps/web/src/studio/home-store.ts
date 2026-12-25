/**
 * What `studio.home.get` answers, for one organisation (STU-1): loading, the answer, or the error with the last answer
 * kept. A press of Retry while a read runs joins it, and an answer that comes after the page is gone changes nothing.
 */
import type { PlatformClient, StudioHome } from '@nexgile/platform-client'

export type StudioClient = Pick<PlatformClient, 'call'>

export interface StudioHomeSnapshot {
  home: StudioHome | null
  error: unknown
  reading: boolean
}

export class StudioHomeStore {
  private snapshot: StudioHomeSnapshot = { home: null, error: null, reading: true }
  private running: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly client: StudioClient, private readonly orgId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): StudioHomeSnapshot => this.snapshot

  read(): Promise<void> {
    if (this.running) return this.running
    this.set({ ...this.snapshot, reading: true })
    this.running = (async () => {
      try {
        const home = await this.client.call('studio.home.get', { params: { orgId: this.orgId } })
        this.set({ home, error: null, reading: false })
      } catch (error) {
        this.set({ ...this.snapshot, error, reading: false })
      } finally {
        this.running = null
      }
    })()
    return this.running
  }

  private set(next: StudioHomeSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
