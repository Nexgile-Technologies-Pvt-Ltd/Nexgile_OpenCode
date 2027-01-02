/**
 * What changes in the company map while somebody looks at it (CMP-4): `companyMap.events`, one stream for a page, however many parts of it listen. An event
 * says which entry changed and nothing of what it says, so whoever shows it reads it again with the rights of this person. After every gap the listeners hear
 * `map`, because nobody knows what they missed. Each stream has a name (`window`), with which the graph says that its person looks at it (graph/lookers.ts). A page in the background lets go of its stream: a browser keeps six connections to a server, for all its tabs.
 *
 * The network may go away without a word, and something on the way may hold a stream back (notifications/stream-way.ts). So each stream also names its page (`page`), and the service ends the
 * one which that page had before; and a page that has no stream for half a minute has everything read again each half minute, while somebody looks at it (#2563). What the page could not
 * read, because nobody answered, is read once more when somebody does (shell/missed-reads.ts).
 */
import { useEffect, useRef } from 'react'
import { CompanyMapEvent, type COMPANY_MAP_ROUTES, type PlatformClient } from '@nexgile/platform-client'
import { onComesBack } from '@nexgile/spec-editor/collab/comes-back'
import { streamWay, type StreamWay } from '../notifications/stream-way'
import { watchMissedReads } from '../shell/missed-reads'

export type EventsClient = Pick<PlatformClient<typeof COMPANY_MAP_ROUTES>, 'events'>
/** What changed in the map. Who looks at it hears only whoever asks for it (`hearLine`). */
export type MapChange = Exclude<CompanyMapEvent, { type: 'people' }>
type Listener = (event: MapChange) => void
export interface LineListener {
  /** What the stream is called, when it is open. Null: it has ended, and nobody knows who looks. */
  onLine(window: string | null): void
  onPeople(people: Extract<CompanyMapEvent, { type: 'people' }>): void
}

const RETRY_MS = 3_000
const MOST_RETRY_MS = 60_000
/** A tab that somebody left for a moment keeps its stream. */
const HIDDEN_MS = 60_000
/** Without a stream everything is read again so often. */
const BLIND_MS = 30_000
/** These answers stay the same until something else changes: nothing is asked again. */
const statusOf = (error: unknown): unknown => (error as { status?: unknown } | null | undefined)?.status
const isOver = (error: unknown): boolean => { const status = statusOf(error); return status === 401 || status === 403 || status === 404 }

export class MapLive {
  private readonly listeners = new Set<Listener>()
  private readonly onLine = new Set<LineListener>()
  /** The name of the stream that is open. */
  private window: string | null = null
  private stream: AbortController | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private hidden: ReturnType<typeof setTimeout> | null = null
  private lastEventId: string | null = null
  private wait = RETRY_MS
  /** Something may have happened that nobody told us about. */
  private hasGap = false
  private ends: (() => void)[] = []
  /** Runs while there is no stream that says something. */
  private blind: ReturnType<typeof setTimeout> | null = null
  /** Null: the browser makes no such names (no HTTPS). */
  private readonly page: string | null = globalThis.crypto?.randomUUID?.() ?? null

  constructor(
    private readonly open: (of: { lastEventId: string | null; window: string; page: string | null }, signal: AbortSignal) => Promise<Response>,
    private readonly way: StreamWay = streamWay,
  ) {}

  /** The stream is there from the first listener on, until the last one is gone. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.start()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  /** It does not open a stream by itself: whoever wants to know who looks also hears what changes. */
  hearLine(listener: LineListener): () => void {
    this.onLine.add(listener)
    if (this.window !== null) listener.onLine(this.window)
    return () => void this.onLine.delete(listener)
  }
  private named(window: string | null): void {
    if (window === null) this.watch()
    else this.sees()
    if (this.window === window) return
    this.window = window
    for (const listener of [...this.onLine]) listener.onLine(window)
  }

  private watch(): void {
    this.blind ??= setTimeout(() => {
      this.blind = null
      if (document.visibilityState !== 'hidden') this.tell({ type: 'map' })
      this.watch()
    }, BLIND_MS)
  }
  private sees(): void {
    if (this.blind) clearTimeout(this.blind)
    this.blind = null
  }

  private start(): void {
    const onVisible = () => {
      if (this.hidden) clearTimeout(this.hidden)
      this.hidden = null
      if (document.visibilityState === 'hidden') this.hidden = setTimeout(() => this.letGo(), HIDDEN_MS)
      else if (!this.stream) {
        // what happened while nobody looked: no stream will tell it
        if (this.way.isHeld()) this.tell({ type: 'map' })
        this.follow()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    this.ends = [() => document.removeEventListener('visibilitychange', onVisible), onComesBack(() => {
      this.letGo()
      // a computer that wakes up, or is online again, with this tab in the background: nobody looks yet
      if (document.visibilityState !== 'hidden') this.follow()
    }), watchMissedReads(() => {
      // the questions found no way either, so it was not about streams
      if (this.way.isHeld() && !this.stream && document.visibilityState !== 'hidden') {
        this.way.free()
        this.follow()
      }
      this.tell({ type: 'map' })
    })]
    this.watch()
    this.follow()
  }

  private stop(): void {
    this.letGo()
    this.sees()
    if (this.hidden) clearTimeout(this.hidden)
    this.hidden = null
    for (const end of this.ends) end()
    this.ends = []
    this.lastEventId = null
    this.hasGap = false
    this.wait = RETRY_MS
  }

  private letGo(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.stream?.abort()
    this.stream = null
    this.hasGap = true
    this.named(null)
  }

  private follow(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const mine = new AbortController()
    this.stream = mine
    void this.read(mine).then((isLost) => {
      if (this.stream !== mine) return
      this.stream = null
      this.hasGap = true
      this.named(null)
      if (isLost) return this.sees()
      this.timer = setTimeout(() => this.follow(), this.wait)
      this.wait = Math.min(this.wait * 2, MOST_RETRY_MS)
    })
  }

  /** True: there is no use in asking again. */
  private async read(mine: AbortController, page = this.page): Promise<boolean> {
    // the next try finds out whether streams come through by then
    if (this.way.isHeld()) return false
    try {
      // a new name for each: what the service still hears of an old one says nothing about this one
      const window = crypto.randomUUID()
      await this.way.read((signal) => this.open({ lastEventId: this.lastEventId, window, page }, signal), {
        // the service greets each stream at once: from then on it is there
        onData: () => {
          if (this.stream !== mine || this.window === window) return
          this.named(window)
          this.wait = RETRY_MS
          if (this.hasGap && this.lastEventId === null) this.tell({ type: 'map' })
          this.hasGap = false
        },
        onEvent: ({ data, id }) => {
          if (this.stream !== mine) return
          if (id) this.lastEventId = id
          const event = eventIn(data)
          if (event?.type === 'people') for (const listener of [...this.onLine]) listener.onPeople(event)
          else if (event) this.tell(event)
        },
      }, mine.signal)
      return false
    } catch (error) {
      // an older platform. The next stream asks with the name again: by then it may be the newer one, which counts dead lines without it (#2563)
      if (statusOf(error) === 400 && page !== null && this.stream === mine) return this.read(mine, null)
      return isOver(error)
    }
  }

  private tell(event: MapChange): void {
    for (const listener of [...this.listeners]) listener(event)
  }
}

/** Null: a sign of life, or an event that only a newer page knows. */
function eventIn(data: string): CompanyMapEvent | null {
  try {
    return CompanyMapEvent.safeParse(JSON.parse(data)).data ?? null
  } catch {
    return null
  }
}

const streams = new WeakMap<object, Map<string, MapLive>>()
function liveOf(client: EventsClient, orgId: string): MapLive {
  const ofClient = streams.get(client) ?? new Map<string, MapLive>()
  streams.set(client, ofClient)
  const live = ofClient.get(orgId) ?? new MapLive(({ lastEventId, window, page }, signal) => client.events('companyMap.events', { params: { orgId }, query: { window, ...(page !== null && { page }), ...(lastEventId !== null && { lastEventId }) } }, { signal }))
  ofClient.set(orgId, live)
  return live
}

/** The same for what is no component. Gives back the way to stop. */
export const hearMap = (client: EventsClient, orgId: string, listener: Listener): (() => void) => liveOf(client, orgId).subscribe(listener)
export const hearLine = (client: EventsClient, orgId: string, listener: LineListener): (() => void) => liveOf(client, orgId).hearLine(listener)
/** Calls `onEvent` for what changes in the map of this organisation, for as long as the page is there. */
export function useMapEvents(client: EventsClient, orgId: string, onEvent: (event: MapChange) => void): void {
  const hear = useRef(onEvent)
  useEffect(() => { hear.current = onEvent })
  useEffect(() => hearMap(client, orgId, (event) => hear.current(event)), [client, orgId])
}
