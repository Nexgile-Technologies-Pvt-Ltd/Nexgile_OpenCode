/**
 * What the platform says about one scheduled task (AUT-1, AUT-2): its triggers, its address, what waits and what came in, in one answer (`tasks.read`). The
 * parts of the task's page share it, so it is asked once for all, again every few seconds while the page is shown, and at once after a
 * change made here.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { PlatformClient, TaskAddress, TaskCheck, TaskOverview } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { statusOf } from '../../shell/errors'

/** While something waits or runs, its state changes from one moment to the next. */
const BUSY_MS = 4_000
const QUIET_MS = 15_000
/** So long after the address or a trigger was made or a message came, somebody may be trying it out, and looks here for the next one. */
const TRIED_MS = 10 * 60_000
/** The workspace tells the platform of a new task about a second after it was made. */
const UNKNOWN_MS = 3_000

export interface TaskPage {
  /** `unknown`: the workspace has not told the platform of this task yet, or has it no more. */
  state: 'loading' | 'ready' | 'unknown' | 'failed'
  overview: TaskOverview | null
  /** Why the last question had no answer; what was there before stays. */
  error: unknown
}

export interface TaskPlace {
  orgId: string
  workspaceId: string
  taskId: string
}

export type TasksClient = Pick<PlatformClient, 'call'>

const OPEN = new Set(['checking', 'waiting', 'queued', 'working'])
const isBusy = ({ address, triggers, waiting, messages }: TaskOverview): boolean =>
  waiting !== null || messages.some((m) => OPEN.has(m.state)) || Math.max(...[address?.madeAt, ...triggers.map((one) => one.madeAt), messages[0]?.receivedAt].map((at) => (at ? Date.parse(at) : 0))) > serverNow() - TRIED_MS

export class TaskPageStore {
  private now: TaskPage = { state: 'loading', overview: null, error: null }
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private asked = 0

  constructor(
    private readonly client: TasksClient,
    private readonly place: TaskPlace,
  ) {}

  readonly get = (): TaskPage => this.now

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) {
      document.addEventListener('visibilitychange', this.onShown)
      void this.refresh()
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size > 0) return
      clearTimeout(this.timer)
      document.removeEventListener('visibilitychange', this.onShown)
    }
  }

  private readonly onShown = (): void => {
    if (document.visibilityState === 'visible') void this.refresh()
  }

  private set(next: TaskPage): void {
    this.now = next
    for (const listener of this.listeners) listener()
  }

  /** Asks now. Of two questions under way only the later one counts, so an older answer never undoes a change made here. */
  async refresh(): Promise<void> {
    clearTimeout(this.timer)
    const mine = ++this.asked
    let next: TaskPage
    try {
      next = { state: 'ready', overview: await this.client.call('tasks.read', { params: this.place }), error: null }
    } catch (error) {
      if (statusOf(error) === 404) next = { state: 'unknown', overview: null, error: null }
      else next = this.now.overview ? { ...this.now, error } : { state: 'failed', overview: null, error }
    }
    if (mine !== this.asked) return
    this.set(next)
    if (this.listeners.size === 0) return
    const wait = next.state === 'unknown' ? UNKNOWN_MS : next.overview && isBusy(next.overview) ? BUSY_MS : QUIET_MS
    this.timer = setTimeout(() => {
      if (document.visibilityState !== 'hidden') void this.refresh()
    }, wait)
  }

  /** What a change of the address was answered with, shown at once; the next answer brings the rest. */
  setAddress(address: TaskAddress | null): void {
    if (this.now.overview) this.set({ ...this.now, overview: { ...this.now.overview, address, task: { ...this.now.overview.task, hasAddress: address !== null } } })
    void this.refresh()
  }

  /** The same for its check (AUT-4). */
  setCheck(check: TaskCheck | null): void {
    if (this.now.overview) this.set({ ...this.now, overview: { ...this.now.overview, check } })
    void this.refresh()
  }
}

const stores = new Map<string, TaskPageStore>()

/** One store for each task: the parts of a page, and the page opened again, share it. */
export function taskPageStore(client: TasksClient, place: TaskPlace): TaskPageStore {
  const key = `${place.orgId}/${place.workspaceId}/${place.taskId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = new TaskPageStore(client, place)))
  return store
}

export function useTaskPage(store: TaskPageStore): TaskPage {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}

/** Only for tests: the next one begins with nothing read. */
export function forgetTaskPages(): void {
  stores.clear()
}

/** Runs `work` when it is mounted and never again: a dialog asks for its content once. */
export function useOnce(work: () => void): void {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  useEffect(work, [])
}
