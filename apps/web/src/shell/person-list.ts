/**
 * A list of the signed-in person that the session does not name, because most people have an empty one: the organisations
 * they are a guest of (`guest/orgs.ts`), the steps of a setup handed to them (`setup-step/handovers.ts`). The tab asks
 * only where the answer matters, once for each person, and again on `refresh`. A sign-out forgets it.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { SessionStore } from './session'

export type PersonListState<T> =
  | { status: 'unknown'; items: readonly T[] }
  | { status: 'ready'; items: readonly T[] }
  | { status: 'error'; items: readonly T[]; error: unknown }

const UNKNOWN: PersonListState<never> = { status: 'unknown', items: [] }

export class PersonList<T> {
  private state: PersonListState<T> = UNKNOWN
  private userId: string | null = null
  private running: Promise<PersonListState<T>> | null = null
  private next: Promise<PersonListState<T>> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly read: () => Promise<readonly T[]>,
    private readonly session: Pick<SessionStore, 'snapshot' | 'subscribe'>,
  ) {
    session.subscribe(() => this.follow())
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): PersonListState<T> => this.state

  /** The answer the tab has, or the first one. A read that failed is tried again. */
  load(): Promise<PersonListState<T>> {
    this.follow()
    return this.state.status === 'ready' ? Promise.resolve(this.state) : this.share()
  }

  /**
   * Reads it now (one request at a time); a failed read keeps what the tab knew. Who asks for it just changed something, such as an
   * invitation that they accepted: a request that is on its way can be from before that, so it is asked once more after it.
   */
  refresh(): Promise<PersonListState<T>> {
    this.follow()
    if (!this.running) return this.share()
    this.next ??= this.running.then(() => {
      this.next = null
      return this.share()
    })
    return this.next
  }

  private share(): Promise<PersonListState<T>> {
    this.follow()
    if (this.running) return this.running
    const userId = this.userId
    if (userId === null) return Promise.resolve(UNKNOWN)
    let run: Promise<PersonListState<T>> | null = null
    run = (async () => {
      let next: PersonListState<T>
      try {
        next = { status: 'ready', items: await this.read() }
      } catch (error) {
        next = { status: 'error', items: this.state.items, error }
      }
      if (this.running === run) this.running = null
      // somebody else signed in meanwhile: the answer is not theirs
      if (this.userId !== userId) return this.state
      this.set(next)
      return next
    })()
    this.running = run
    return run
  }

  private follow(): void {
    const userId = this.session.snapshot().session?.user.id ?? null
    if (userId === this.userId) return
    this.userId = userId
    this.running = null
    this.next = null
    if (this.state !== UNKNOWN) this.set(UNKNOWN)
  }

  private set(next: PersonListState<T>): void {
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }
}

/** What the tab knows; `ask` reads it when it knows nothing yet. */
export function usePersonList<T>(ask: boolean, store: PersonList<T>): PersonListState<T> {
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => {
    if (ask && state.status === 'unknown') void store.load()
  }, [ask, state.status, store])
  return state
}
