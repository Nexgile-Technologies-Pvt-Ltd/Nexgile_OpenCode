/** Follows the events of one run: all that are there, page after page, and then what comes new. It asks for new ones only, never for all again. */
import { ApiError, newsIn, type Answer } from '../api/client.ts'
import type { RunEventView } from './types.ts'

type Page = Answer<'runs.events'>
export type RunStateName = Page['state']

/** From these a run does not go on by itself. A failed one can go on when a person lets its step try again. */
export const OVER: ReadonlySet<RunStateName> = new Set(['done', 'failed', 'canceled', 'overdue'])
/** It is over, and it did not come to its end. */
export const endedInTheMiddle = ({ state }: { state: RunStateName }): boolean => state !== 'done' && OVER.has(state)

export interface Followed {
  events: readonly RunEventView[]
  people: Record<string, string>
  keys: Record<string, string>
  state: RunStateName | null
  /** Everything that there was at the last question is here. */
  isComplete: boolean
  /** The Runtime says no: the run is not there any more, or not for this person. */
  error: ApiError | null
}

export interface FollowOptions {
  ask(after: number): Promise<Page>
  /** Whether somebody looks at the page and the Runtime answers. */
  isAwake(): boolean
  /** Nobody has touched the page for a while (`@nexgile/ui/last-use`): it asks as seldom as for a run that is over. */
  isLeft?(): boolean
  /** How soon a new step shows: within two seconds. */
  everyMs?: number
  /** When the run is over. */
  restMs?: number
}

const EMPTY: Followed = { events: [], people: {}, keys: {}, state: null, isComplete: false, error: null }

export class RunFollower {
  private known: Followed = EMPTY
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private isAsking = false
  /** Somebody asked while an answer was on its way, which may be too old for them. */
  private isWanted = false
  private isStopped = true
  private mayBeOlder = false

  constructor(private readonly options: FollowOptions) {}

  readonly get = (): Followed => this.known

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.isStopped) {
      this.isStopped = false
      void this.askNow()
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size > 0) return
      this.isStopped = true
      clearTimeout(this.timer)
    }
  }

  /**
   * The Runtime was away, or this person had to sign in again. Its database may have come back from a backup (docs/agents/restore.md), and then
   * something else stands behind the numbers that are here: the next question looks whether it still has the last event of them.
   */
  back(): Promise<void> {
    this.mayBeOlder = true
    return this.askNow()
  }

  /** Asks at once, for example when the Runtime is back or somebody comes back to the page. */
  async askNow(): Promise<void> {
    if (this.isAsking) this.isWanted = true
    if (this.isAsking || this.isStopped) return
    clearTimeout(this.timer)
    this.isAsking = true
    this.isWanted = false
    try {
      for (let more = this.options.isAwake(); more && !this.isStopped; ) {
        const page = await this.next()
        this.take(page)
        more = page.more
      }
    } catch (err) {
      // a session that ended, or no answer: what is here stays, and it goes on by itself
      if (err instanceof ApiError && err.status !== 401) this.show({ ...EMPTY, error: newsIn(this.known.error, err) })
    }
    this.isAsking = false
    if (this.isStopped) return
    const { everyMs = 1500, restMs = 30_000, isLeft } = this.options
    const { state, isComplete, error } = this.known
    this.timer = setTimeout(() => void this.askNow(), error || (isLeft?.() && !this.isWanted) || (isComplete && state !== null && OVER.has(state) && !this.isWanted) ? restMs : everyMs)
  }

  /** The page behind what is here. When the Runtime does not have that any more, nothing is here, and it is the first one. */
  private async next(): Promise<Page> {
    const { ask } = this.options
    const last = this.known.events.at(-1)
    if (!last || !this.mayBeOlder) return ask(last?.number ?? 0)
    const { events: [same, ...events], ...page } = await ask(last.number - 1)
    const isThere = same?.number === last.number && same.at === last.at
    const next = isThere ? { ...page, events } : await ask(0)
    if (!isThere) this.known = EMPTY
    this.mayBeOlder = false
    return next
  }

  private take({ events, people, keys, state, more }: Page): void {
    const { known } = this
    if (events.length === 0 && state === known.state && known.isComplete === !more && !known.error) return
    this.show({
      // the types of the events are those of the contracts: the Runtime checked them when it wrote them
      events: events.length === 0 ? known.events : [...known.events, ...(events as unknown as RunEventView[])],
      people: { ...known.people, ...people },
      keys: { ...known.keys, ...keys },
      state,
      isComplete: !more,
      error: null,
    })
  }

  private show(next: Followed): void {
    this.known = next
    for (const listener of this.listeners) listener()
  }
}
