/**
 * What the Runtime answered last, by route and input. A page shows it at once when somebody comes back to it, and goes on to show it while
 * the Runtime does not answer, with its age.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { steadyNow } from '@nexgile/ui/steady-clock'
import { ApiError, newsIn, type Answer, type CallInput, type CallOptions, type Client } from '../api/client.ts'
import type { RouteId } from '../api/routes.ts'

export interface Known<T> {
  data: T | undefined
  /** When `data` came, by the clock of the Runtime. */
  at: number | null
  /** When the Runtime last answered this question, also with a no. */
  heardAt: number | null
  /** The Runtime said no to the last question. `data` is gone then: perhaps the person may not see it any more. Only a session that is over leaves it. It stays the first one as long as the no is the same. */
  error: ApiError | null
  isLoading: boolean
  /** No answer came to the last question that is over, although the Runtime may answer others. It stays so while the page asks again. */
  isLost: boolean
}

interface Entry extends Known<unknown> {
  listeners: Set<() => void>
  question: number
  /** Questions that have no answer yet. */
  open: number
  /** When the last one was asked, in the time of the browser, as long as it has no answer. */
  askedAt: number
  /** When the last one was asked, also after its answer, by a clock that nobody sets. */
  lastAt: number
  /** How long the last one waits for its answer, for one that takes longer than others. */
  timeoutMs: number | undefined
  /** Ends when the last question has its answer, or none comes. */
  last: Promise<void>
  /** Asks the same once more. */
  again(): Promise<void>
  shown: Known<unknown>
}

/** Pages that nobody looks at any more are forgotten, the oldest first. */
const KEPT = 100
/** What a page asks so soon after something was changed here is what became of that. */
const AFTER_MS = 1000
const NOTHING: Known<unknown> = { data: undefined, at: null, heardAt: null, error: null, isLoading: true, isLost: false }

export class Answers {
  private readonly entries = new Map<string, Entry>()
  /** How many sentences about it stand on the page. */
  private readonly said = new Map<unknown, number>()
  private readonly saidForAll = new Map<unknown, number>()
  private readonly watchers = new Set<() => void>()
  private changedAt = -Infinity
  /** The same by the clock of `ticks`. */
  private changedTick = -Infinity
  /** How often somebody has pressed "Try again". */
  private presses = 0

  constructor(
    private readonly client: Client,
    private readonly now: () => number = serverNow,
    /** Nobody asks to sign in again here, so a page hears that its session is over, and keeps its data for the time after the next one. */
    private readonly saysItIsOver = false,
    /** Answers with what says that the page shows it now (`Voice.hold`). */
    private readonly comes: () => () => void = () => () => {},
    /** Only goes on, whatever becomes of the clock of the computer. */
    private readonly ticks: () => number = steadyNow,
  ) {}

  static key(id: RouteId, input: unknown): string {
    return `${id} ${JSON.stringify(input ?? {})}`
  }

  get(key: string): Known<unknown> {
    return this.entries.get(key)?.shown ?? NOTHING
  }

  subscribe(key: string, listener: () => void): () => void {
    const entry = this.entry(key)
    entry.listeners.add(listener)
    return () => entry.listeners.delete(listener)
  }

  /** Somebody has changed something with this Console: what came before may not be so any more. */
  changed(): void {
    this.changedAt = this.now()
    this.changedTick = this.ticks()
  }

  /** The answer is not older than that, and nothing was changed here since. */
  isFresh(key: string, ms: number): boolean {
    const { at } = this.get(key)
    return at !== null && at > this.changedAt && this.now() - at <= ms
  }

  /** Somebody waits for an answer already. */
  isAsked(key: string): boolean {
    return (this.entries.get(key)?.open ?? 0) > 0
  }

  /** Somebody has asked no longer ago than that, and nothing was changed here since. For parts of a page that ask again and again: one of them does it for all that show the same. */
  wasAsked(key: string, withinMs: number): boolean {
    const { lastAt = -Infinity } = this.entries.get(key) ?? {}
    return lastAt > this.changedTick && this.ticks() - lastAt < withinMs
  }

  /**
   * The answer is on its way, and nothing was changed here since somebody asked: another part of the same page waits for that one and does not ask again. `withinMs`: asked no longer
   * ago than that. `timeoutMs`: of an answer that takes longer than others. One that gives up sooner does not do for it.
   */
  isComing(key: string, withinMs = Infinity, timeoutMs = 0): boolean {
    const { askedAt = -Infinity, timeoutMs: waits = 0 } = this.entries.get(key) ?? {}
    return askedAt > this.changedAt && this.now() - askedAt <= withinMs && waits >= timeoutMs
  }

  /**
   * Asks the Runtime. Of two answers, that to the later question counts, and whoever asked the earlier one waits for it too: otherwise a page would go on with what it
   * showed before, such as a button that was pressed already. `timeoutMs`: for an answer that takes longer than others.
   */
  ask<Id extends RouteId>(id: Id, input: CallInput<Id> | undefined, timeoutMs?: number): Promise<void> {
    const entry = this.entry(Answers.key(id, input))
    // The page asks what holds after a press, and draws it anew: the keyboard may go to another place then, and what is read out before that is cut off
    const isThere = timeoutMs === undefined && this.now() - this.changedAt <= AFTER_MS ? this.comes() : null
    entry.again = () => this.ask(id, input, timeoutMs)
    entry.last = this.askOnce(entry, id, input, timeoutMs).finally(() => isThere?.())
    return entry.last
  }

  /** Ends when the page knows what holds since the last change: when all that it has asked since then has its answer, or none comes. After `mostMs` in any case. */
  async whatHolds(mostMs: number): Promise<void> {
    await Promise.race([Promise.all(this.askedSince().map(({ last }) => last)), new Promise((done) => setTimeout(done, mostMs))])
  }

  /** The page has asked what became of a change, and has no answer yet: what opens now would show what was there before, and send it. An answer that takes longer than others is about something else. */
  isCatchingUp(): boolean {
    return this.askedSince().some(({ lastAt, timeoutMs }) => timeoutMs === undefined && lastAt <= this.changedTick + AFTER_MS)
  }

  /** What the page has asked since the last change, and waits for. */
  private askedSince(): Entry[] {
    return [...this.entries.values()].filter(({ listeners, open, lastAt }) => open > 0 && listeners.size > 0 && lastAt >= this.changedTick)
  }

  /** What is on the page and ended with a mistake of the Runtime. */
  private failed(): Entry[] {
    return [...this.entries.values()].filter(({ listeners, error }) => listeners.size > 0 && (error?.status ?? 0) >= 500)
  }

  /** So "Try again" beside one part brings back the others too, also those whose mistake comes only after the press: they are asked once more then. */
  async askFailed(own?: () => Promise<unknown>): Promise<void> {
    // first, so that what the press itself asks counts as asked after it, and is not asked twice
    this.presses++
    await Promise.all([own?.(), ...this.failed().map((one) => one.open === 0 && one.again())])
  }

  /** A sentence about this mistake stands on the page. `isPage`: where the whole page would be. Gives what takes it back. */
  says(error: unknown, isPage = false): () => void {
    const count = (by: number): void => {
      for (const said of isPage ? [this.said, this.saidForAll] : [this.said]) {
        said.set(error, (said.get(error) ?? 0) + by)
        if (said.get(error) === 0) said.delete(error)
      }
      for (const watcher of this.watchers) watcher()
    }
    count(1)
    return () => count(-1)
  }

  /** The first mistake that the page does not speak about: a part of it is away without a word. None while the page says it of itself as a whole. */
  unsaid = (): ApiError | null => {
    const failed = this.failed()
    return failed.some(({ error }) => this.saidForAll.has(error)) ? null : (failed.find(({ error }) => !this.said.has(error))?.error ?? null)
  }

  watch = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher)
    return () => this.watchers.delete(watcher)
  }

  private async askOnce<Id extends RouteId>(entry: Entry, id: Id, input: CallInput<Id> | undefined, timeoutMs?: number): Promise<void> {
    const question = ++entry.question
    const { presses } = this
    entry.open++
    entry.askedAt = this.now()
    entry.lastAt = this.ticks()
    entry.timeoutMs = timeoutMs
    if (!entry.isLoading) this.show(entry, { isLoading: true })
    try {
      const data = await (this.client as (id: RouteId, input: unknown, options: CallOptions) => Promise<Answer<Id>>)(id, input, timeoutMs === undefined ? {} : { timeoutMs })
      if (question !== entry.question) return entry.last
      this.heard(entry, data, null)
    } catch (err) {
      if (question !== entry.question) return entry.last
      // It was asked before the person pressed "Try again", and they pressed for the whole page
      if (presses < this.presses && err instanceof ApiError && err.status >= 500 && entry.listeners.size > 0) return entry.again()
      // A session that ended says nothing about the data: the page stays behind the question to sign in again
      if (err instanceof ApiError && err.status !== 401) this.heard(entry, undefined, newsIn(entry.error, err))
      else this.show(entry, { isLoading: false, isLost: !(err instanceof ApiError), ...(err instanceof ApiError && this.saysItIsOver && { error: newsIn(entry.error, err) }) })
    } finally {
      entry.open--
      if (question === entry.question) entry.askedAt = -Infinity
    }
  }

  private entry(key: string): Entry {
    let entry = this.entries.get(key)
    if (entry) return entry
    for (const [old, { listeners }] of this.entries) {
      if (this.entries.size < KEPT) break
      if (listeners.size === 0) this.entries.delete(old)
    }
    entry = { ...NOTHING, listeners: new Set(), question: 0, open: 0, askedAt: -Infinity, lastAt: -Infinity, timeoutMs: undefined, last: Promise.resolve(), again: () => Promise.resolve(), shown: NOTHING }
    this.entries.set(key, entry)
    return entry
  }

  /** The Runtime has answered: what was asked for, or no. */
  private heard(entry: Entry, data: unknown, error: ApiError | null): void {
    const heardAt = this.now()
    this.show(entry, { data, at: error ? null : heardAt, heardAt, error, isLoading: false, isLost: false })
  }

  private show(entry: Entry, change: Partial<Known<unknown>>): void {
    Object.assign(entry, change)
    entry.shown = { data: entry.data, at: entry.at, heardAt: entry.heardAt, error: entry.error, isLoading: entry.isLoading, isLost: entry.isLost }
    for (const listener of entry.listeners) listener()
    if ('error' in change) for (const watcher of this.watchers) watcher()
  }
}
