/**
 * What this person said of answers, and what became of it (DRF-5, docs/cloud/company-map-wrong-answers.md): read once for all answers that a page shows, because a chat can hold many, and read again
 * while the agent looks.
 */
import { useSyncExternalStore } from 'react'
import { MAP_WRONG_LIMITS, type MAP_WRONG_ROUTES, type MapWrongAbout, type MapWrongSaid, type MapWrongSay, type MapWrongState, type PlatformClient } from '@nexgile/platform-client'

export type SayClient = Pick<PlatformClient<typeof MAP_WRONG_ROUTES>, 'call'>

const LOOKING_MS = 3_000
/** The agent has taken its time, or a source is away. */
const LONG_MS = 15_000
const LONG_AFTER_MS = 120_000
const WAITING_MS = 60_000
export const ENDED: ReadonlySet<MapWrongState> = new Set(['better', 'right', 'refused'])

/** When it is worth looking again. Null: nothing that they said moves any more. */
export function nextLook(all: readonly Pick<MapWrongSaid, 'state' | 'at'>[], now: number): number | null {
  const looking = all.filter(({ state }) => state === 'looking')
  if (looking.length > 0) return looking.some(({ at }) => now - Date.parse(at) < LONG_AFTER_MS) ? LOOKING_MS : LONG_MS
  return all.some(({ state }) => !ENDED.has(state)) ? WAITING_MS : null
}

export class SaidStore {
  private all: readonly MapWrongSaid[] = []
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private reading: AbortController | null = null
  constructor(private readonly client: SayClient, private readonly orgId: string) {}

  readonly snapshot = (): readonly MapWrongSaid[] => this.all
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) void this.read()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size > 0) return
      clearTimeout(this.timer)
      this.reading?.abort()
      this.reading = null
    }
  }
  async say(body: MapWrongSay): Promise<void> {
    const said = await this.client.call('companyMap.wrong.say', { params: { orgId: this.orgId }, body })
    this.put([said, ...this.all.filter(({ about }) => about.id !== said.about.id)])
  }
  async takeBack(saidId: string): Promise<void> {
    await this.client.call('companyMap.wrong.takeBack', { params: { orgId: this.orgId, saidId } })
    this.put(this.all.filter(({ id }) => id !== saidId))
  }
  private put(all: readonly MapWrongSaid[]): void {
    // an older answer that is on its way would take it back
    this.reading?.abort()
    this.reading = null
    this.all = all
    for (const listener of this.listeners) listener()
    this.wait()
  }
  private wait(): void {
    clearTimeout(this.timer)
    const ms = nextLook(this.all, Date.now())
    if (ms !== null && this.listeners.size > 0) this.timer = setTimeout(() => { if (document.visibilityState === 'hidden') this.wait(); else void this.read() }, ms)
  }
  private async read(): Promise<void> {
    this.reading?.abort()
    const reading = (this.reading = new AbortController())
    try {
      const { items } = await this.client.call('companyMap.wrong.said', { params: { orgId: this.orgId }, query: { limit: MAP_WRONG_LIMITS.ofPerson } }, { signal: reading.signal })
      if (!reading.signal.aborted) this.put(items)
    } catch {
      // the answers and their buttons are there without it
      if (!reading.signal.aborted) this.wait()
    }
  }
}

const stores = new Map<string, { client: SayClient; store: SaidStore }>()
/** One for each person and organisation, as long as the page is open. */
export function saidStore(client: SayClient, userId: string, orgId: string): SaidStore {
  const key = `${userId} ${orgId}`
  const there = stores.get(key)
  if (there?.client === client) return there.store
  const store = new SaidStore(client, orgId)
  stores.set(key, { client, store })
  return store
}
export const useSaid = (store: SaidStore, { id }: MapWrongAbout): MapWrongSaid | null => useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot).find(({ about }) => about.id === id) ?? null
