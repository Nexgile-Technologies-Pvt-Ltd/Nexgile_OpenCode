/**
 * What `studio.home.get` answers for one organisation (STU-1), and its projects: loading, the answer, or the error with the last answer
 * kept. A press of Retry while a read runs joins it, and an answer that comes after the page is gone changes nothing.
 */
import type { PlatformClient, StudioHome, StudioProject } from '@nexgile/platform-client'
import { isPassing } from './studio-errors'

export type StudioClient = Pick<PlatformClient, 'call'>

export interface StudioHomeSnapshot {
  home: StudioHome | null
  /** The one changed last first. */
  projects: readonly StudioProject[]
  error: unknown
  reading: boolean
}

export class StudioHomeStore {
  private snapshot: StudioHomeSnapshot = { home: null, projects: [], error: null, reading: true }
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
        const params = { orgId: this.orgId }
        const [home, { projects }] = await Promise.all([this.client.call('studio.home.get', { params }), this.client.call('studio.projects.list', { params })])
        this.set({ home, projects, error: null, reading: false })
      } catch (error) {
        this.set({ ...this.snapshot, error, reading: false })
      } finally {
        this.running = null
      }
    })()
    return this.running
  }

  /** Asks without a word whether something is new. Nothing is drawn again when nothing is, and a network that is away for a moment is nothing to tell. */
  async look(): Promise<void> {
    if (this.running || !this.snapshot.home) return
    const before = this.snapshot
    try {
      const { projects } = await this.client.call('studio.projects.list', { params: { orgId: this.orgId } })
      // a press meanwhile has the newer answer
      if (this.snapshot === before && JSON.stringify(projects) !== JSON.stringify(before.projects)) this.set({ ...before, projects })
    } catch (error) {
      if (this.snapshot === before && !isPassing(error)) this.set({ ...before, error })
    }
  }

  private set(next: StudioHomeSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
