/**
 * What the first page shows, read from the platform and read again while the page is looked at: when the tab comes back and
 * every half minute, because an agent may stop to ask at any time. A read that fails leaves what is there.
 */
import type { OrgHome, OrgSetup, PlatformClient } from '@nexgile/platform-client'
import { isHandledBySession } from '../shell/errors'

export const HOME_REFRESH_MS = 30_000

export type HomeClient = Pick<PlatformClient, 'call'>

export interface HomeSnapshot {
  home: OrgHome | null
  /** Only for whoever may change the organisation; null for everybody else, and until it is read. */
  setup: OrgSetup | null
  /** The last read failed. The page says so only while it has nothing to show. */
  error: unknown
}

export class HomeStore {
  private snapshot: HomeSnapshot = { home: null, setup: null, error: null }
  private readonly listeners = new Set<() => void>()
  private asked = 0

  constructor(private readonly client: HomeClient, private readonly orgId: string, private readonly mayManage: boolean) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): HomeSnapshot => this.snapshot

  private set(next: Partial<HomeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  async read(): Promise<void> {
    const asked = ++this.asked
    const params = { orgId: this.orgId }
    // the list of what is to set up is no reason to keep the page empty
    const setup = this.mayManage ? this.client.call('orgs.setup.get', { params }).catch(() => null) : Promise.resolve(null)
    try {
      const home = await this.client.call('orgs.home.get', { params })
      if (asked !== this.asked) return
      this.set({ home, error: null })
    } catch (error) {
      if (asked !== this.asked || isHandledBySession(error)) return
      this.set({ error })
    }
    const answered = await setup
    if (asked === this.asked && answered) this.set({ setup: answered })
  }
}
