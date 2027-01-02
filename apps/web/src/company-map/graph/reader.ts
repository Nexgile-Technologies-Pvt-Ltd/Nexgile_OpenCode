/**
 * Reads the map for the graph, and keeps what it has read up to date (GRF-5): one thing after the other, so that an older answer never comes over a newer one. Nothing of the page is in
 * here, so that it can be tested with a clock.
 */
import { type GraphEntry, graphKey, namersOf, shortOf, withRead } from '@nexgile/agent-ontology/graph'
import { type GraphSource, type MapAnswer, type MapParts, type MapView, type Places, VIEWS } from './source'

export interface ReaderState {
  answer: MapAnswer | null
  /** Why there is none, or why there is no newer one. */
  error: unknown
  isReading: boolean
  /** The entries with everything that is in them, of those that somebody has looked at. Empty for a small map, whose entries have it. */
  details: ReadonlyMap<string, GraphEntry>
}

/** Everything again, as often: for what nobody was told of, such as a box that somebody has moved. A large map less often. */
const EVERY_MS = { small: 60_000, short: 300_000 } as const
const LOOK_MS = 5_000
/** After a read that failed: what changed is not there yet. */
const AFTER_FAILED_MS = 15_000
/** Many changes at once, as of a program that puts in drafts, are one look at the map. */
const TOGETHER_MS = 300
const APART_MS = 3_000
/** More entries than this are read with all others. */
const MOST_CHANGED = 120
/** Entries of one question. */
const AT_ONCE = 40

/** Places that this person has just put somewhere. `until`: an answer that was asked for before then does not know them. */
interface Kept { view: MapView; places: Places; until: number }

export class MapReader {
  private state: ReaderState = { answer: null, error: null, isReading: true, details: new Map() }
  private readonly listeners = new Set<() => void>()
  private isOn = false
  private work: Promise<void> | null = null
  private wantsAll = false
  private readonly changed = new Set<string>()
  private abort: AbortController | null = null
  private kept: Kept[] = []
  /** Counts what happens, to know what was before what. */
  private moment = 0
  private last = 0
  private hasFailed = false
  /** Details that may say something old by now: they are shown until the new ones are there. */
  private old = new Set<string>()
  private readonly asked = new Set<string>()

  constructor(private readonly source: GraphSource) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly now = (): ReaderState => this.state
  private set(change: Partial<ReaderState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of [...this.listeners]) listener()
  }

  /** As long as somebody looks. Gives back the way to stop. */
  start(): () => void {
    this.isOn = true
    void this.again()
    const look = (): void => {
      const every = this.hasFailed ? AFTER_FAILED_MS : this.state.answer?.isShort ? EVERY_MS.short : EVERY_MS.small
      if (document.visibilityState === 'visible' && Date.now() - this.last >= every) void this.again()
    }
    const timer = setInterval(look, LOOK_MS)
    document.addEventListener('visibilitychange', look)
    let soon: { timer: ReturnType<typeof setTimeout>; isAll: boolean } | null = null
    const deaf = this.source.hear?.((key) => {
      const isAll = key === null || !this.source.parts
      if (!isAll) this.changed.add(key)
      if (soon?.isAll || (soon && !isAll)) return
      clearTimeout(soon?.timer)
      const wait = isAll ? Math.max(TOGETHER_MS, this.last + APART_MS - Date.now()) : TOGETHER_MS
      soon = { isAll, timer: setTimeout(() => { soon = null; this.wantsAll ||= isAll; void this.run() }, wait) }
    })
    return () => {
      this.isOn = false
      deaf?.()
      clearTimeout(soon?.timer)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
      this.abort?.abort()
    }
  }

  readonly again = (keys?: readonly string[]): Promise<void> => {
    if (keys?.length && this.source.parts && this.state.answer) for (const key of keys) this.changed.add(key)
    else {
      this.wantsAll = true
      // whatever is on its way may be older than what somebody has just done
      this.abort?.abort()
    }
    return this.run()
  }

  private run(): Promise<void> {
    if (!this.isOn || (!this.wantsAll && this.changed.size === 0)) return this.work ?? Promise.resolve()
    return (this.work ??= this.loop())
  }
  private async loop(): Promise<void> {
    try {
      while (this.isOn && (this.wantsAll || this.changed.size > 0)) {
        const { answer } = this.state
        const keys = [...this.changed]
        const isAll = this.wantsAll || answer === null || !this.source.parts || keys.length > MOST_CHANGED
        this.wantsAll = false
        this.changed.clear()
        const { signal } = (this.abort = new AbortController())
        const began = ++this.moment
        this.set({ isReading: true })
        try {
          if (isAll) this.last = Date.now()
          const next = isAll ? await this.source.read(signal) : await this.withChanged(answer, keys, signal)
          if (signal.aborted) throw signal.reason
          this.hasFailed = false
          if (next === null) this.wantsAll = true
          else this.take(next, began, isAll)
        } catch (error) {
          if (!this.isOn) return
          for (const key of keys) this.changed.add(key)
          if (signal.aborted) continue
          // what has changed is not forgotten: the next read has everything
          this.changed.clear()
          this.hasFailed = true
          if (this.wantsAll) continue
          this.last = Date.now()
          this.set({ error })
          return
        }
      }
    } finally {
      this.work = null
      if (this.isOn) this.set({ isReading: false })
    }
  }

  private take(next: MapAnswer, began: number, isAll: boolean): void {
    const { answer } = this.state
    // what was kept while this answer was on its way is newer than it
    const newer = this.kept.filter(({ until }) => until > began)
    if (isAll) this.kept = newer
    const kept = newer.reduce((all, { view, places }) => withPlaces(all, view, places), next)
    if (!isAll) return this.set({ answer: kept, error: null })
    const isSame = answer !== null && textOf(answer) === textOf(kept)
    if (isSame) return this.set({ error: null })
    // an entry that says the same stays the same object, so that nothing is worked out again for it
    const before = new Map(answer?.entries.map((entry) => [graphKey(entry), entry]))
    const entries = before.size === 0 ? kept.entries : kept.entries.map((entry) => { const was = before.get(graphKey(entry)); return was && JSON.stringify(was) === JSON.stringify(entry) ? was : entry })
    const there = new Set(entries.map(graphKey))
    const details = new Map([...this.state.details].filter(([key]) => there.has(key)))
    this.old = new Set(details.keys())
    this.set({ answer: { ...kept, entries }, error: null, details })
  }

  // --- Only what has changed ---------------------------------------------------------------------------------------------------------------------

  private async parts(keys: readonly string[], isNear: boolean, signal: AbortSignal): Promise<MapParts[]> {
    const parts: Promise<MapParts>[] = []
    for (let from = 0; from < keys.length; from += AT_ONCE) parts.push(this.source.parts!(keys.slice(from, from + AT_ONCE), isNear, signal))
    return Promise.all(parts)
  }
  /** The same answer with these entries as they are now. Null: so much hangs on them that everything has to be read. */
  private async withChanged(answer: MapAnswer, keys: readonly string[], signal: AbortSignal): Promise<MapAnswer | null> {
    const there = new Set(answer.entries.map(graphKey))
    const [known, fresh] = [keys.filter((key) => there.has(key)), keys.filter((key) => !there.has(key))]
    // what names an entry that is new here named it before already, and nobody has said so
    const first = (await Promise.all([this.parts(known, false, signal), this.parts(fresh, true, signal)])).flat()
    if (first.some(({ isMore }) => isMore)) return null
    const { answer: next, moved } = this.merged(answer, keys, first)
    const on = new Set([...keys, ...first.flatMap(({ entries }) => entries.map(graphKey))])
    const names = moved.length === 0 ? [] : namersOf(answer.entries, moved).filter((key) => !on.has(key))
    if (names.length > MOST_CHANGED) return null
    return names.length === 0 ? next : this.merged(next, names, await this.parts(names, false, signal)).answer
  }
  private merged(answer: MapAnswer, asked: readonly string[], parts: readonly MapParts[]): { answer: MapAnswer; moved: string[] } {
    const read = parts.flatMap(({ entries }) => entries)
    const { entries, moved } = withRead(answer.entries, asked, answer.isShort ? read.map(shortOf) : read)
    if (answer.isShort) this.detail(asked, read)
    const keys = [...asked, ...read.map(graphKey)]
    const places = Object.fromEntries(VIEWS.map((view) => {
      const now = parts.flatMap((part) => [...part.places[view]])
      const isSame = now.every(([key, { x, y }]) => { const was = answer.places[view].get(key); return was?.x === x && was.y === y }) && keys.every((key) => !answer.places[view].has(key) || now.some(([one]) => one === key))
      if (isSame) return [view, answer.places[view]]
      const all = new Map(answer.places[view])
      for (const key of keys) all.delete(key)
      for (const [key, place] of now) all.set(key, place)
      return [view, all]
    })) as Record<MapView, Places>
    const names = { ...answer.names, ...Object.assign({}, ...parts.map((part) => part.names)) as MapAnswer['names'] }
    return { moved, answer: { ...answer, entries, places: VIEWS.every((view) => places[view] === answer.places[view]) ? answer.places : places, names: JSON.stringify(names) === JSON.stringify(answer.names ?? {}) ? answer.names : names } }
  }

  // --- What is in the boxes ----------------------------------------------------------------------------------------------------------------------

  /** `asked` without an entry: it is not there any more. */
  private detail(asked: readonly string[], read: readonly GraphEntry[]): void {
    const details = new Map(this.state.details)
    for (const key of asked) {
      details.delete(key)
      this.old.delete(key)
    }
    for (const entry of read) {
      details.set(graphKey(entry), entry)
      this.old.delete(graphKey(entry))
    }
    this.set({ details })
  }
  readonly look = (keys: readonly string[]): void => {
    const { answer, details } = this.state
    if (!answer?.isShort || !this.source.parts) return
    const wanted = keys.filter((key) => !this.asked.has(key) && (!details.has(key) || this.old.has(key)))
    for (let from = 0; from < wanted.length; from += AT_ONCE) {
      const some = wanted.slice(from, from + AT_ONCE)
      for (const key of some) this.asked.add(key)
      this.source.parts(some, false, new AbortController().signal)
        // one that could not be read is asked for with the next look
        .then(({ entries }) => { if (this.isOn) this.detail(some, entries) }, () => undefined)
        .finally(() => { for (const key of some) this.asked.delete(key) })
    }
  }

  // --- Places ------------------------------------------------------------------------------------------------------------------------------------

  readonly keep = async (view: MapView, places: Places): Promise<boolean> => {
    const own: Kept = { view, places, until: Infinity }
    this.kept.push(own)
    if (this.state.answer) this.set({ answer: withPlaces(this.state.answer, view, places) })
    try {
      await this.source.keep(view, places)
      own.until = ++this.moment
      return true
    } catch {
      this.kept = this.kept.filter((one) => one !== own)
      return false
    }
  }
}

const withPlaces = (answer: MapAnswer, view: MapView, places: Places): MapAnswer => ({ ...answer, places: { ...answer.places, [view]: new Map([...answer.places[view], ...places]) } })
const textOf = ({ entries, places, names, mayWrite, mayApprove, isShort }: MapAnswer): string => JSON.stringify([entries, names, VIEWS.map((view) => [...places[view]].sort(([a], [b]) => (a < b ? -1 : 1))), mayWrite, mayApprove, isShort])
