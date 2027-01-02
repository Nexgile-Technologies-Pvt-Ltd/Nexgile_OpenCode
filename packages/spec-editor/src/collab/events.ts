/**
 * The browser side of SPC-02's project event stream (`GET /api/v1/orgs/:orgId/spec-projects/:projectId/events`,
 * Server-Sent Events): `subscribeProjectEvents` tells an open page that comments, suggestions, approvals, work items
 * or documents of the project changed, so it reloads what it shows.
 *
 * - On `EventSource` with `withCredentials` (the session cookie). The browser reconnects by itself after a dropped
 *   connection and sends `Last-Event-ID`, so nothing is missed.
 * - When the server answered an error (the stream is then closed for good: signed out, rate limited, a restart), a
 *   new `EventSource` is made with backoff from 1 s to 30 s and `?lastEventId=` of the last event seen.
 * - Events are `{ id, type, verb, objectType, objectId, documentId?, specId?, at }`; pages listen for `document.changed`,
 *   `comment.changed`, `suggestion.changed`, `approval.changed`, `work_item.changed`, … An event that does not read as
 *   one is ignored.
 * - SHL-4: what agents do in the project changes far more often than its documents, and only a page that shows it wants to
 *   know. That is an event with a name (`agents-at-work`), which `onmessage` never gets: `onAgentsAtWork` hears it.
 * - The subscribers of one project on a page share one `EventSource` (SAG-09 follow-up). A spec page subscribed four
 *   times (the page, approvals, comments, versions), and with the notifications stream and an agent chat's answer that
 *   made six open requests to one host: Chrome's limit over HTTP/1.1, so the chat's Cancel was queued and never sent.
 *   A subscriber that resumes from its own `lastEventId` keeps a stream of its own.
 * - Only a page that somebody sees holds a stream. The limit of six open requests counts for all tabs of a browser
 *   together: with six tabs of the Specs area open, every further page and click waited for good. So a tab that stays
 *   hidden for `HIDDEN_CLOSE_MS` closes its stream, one that was opened in the background makes none, and when the tab is
 *   shown the stream resumes from the last event seen. Its subscribers hear `reconnecting` and then `open`, as after any
 *   other drop, and read again what they show.
 * - What the person may do in the project may change between the page's reading of it and the opening of the stream. So the
 *   stream names the role that the page knows (`noteOwnRole`), and the server tells a page that knows another one at once.
 * - A page reads what it shows while its stream is still being opened. What somebody changed between the two would be in neither, and the page
 *   would show it wrongly until the next change. So a new stream names how long ago the page began to read (`readMs`), and the
 *   server sends what changed since. Where the request itself waited long for a free connection, the subscribers read once more.
 * - In a crowd a page tells its subscribers of a change a little later, and of several at once (`crowd.ts`): the server says with the
 *   event how many pages hear it. What is not about the page (`notePageIsAbout`, `isAbout`) waits longer than what is.
 * - A page that is online again, or whose computer slept, opens the stream again too (`comes-back.ts`): the old one may be dead
 *   without a word, and what its last event asked for may not have been read any more.
 * - The server does not hear either that a connection is dead, and counts it for a quarter of an hour. So every stream of a page says
 *   which page it belongs to (`window`), and the server ends the one that this page had before.
 * - A stream gives a sign of life at once and every 25 seconds (`STREAM_ALIVE_EVENT`). One that gave none for `SILENT_MS` is dead, and is
 *   opened again. Where none comes at all (something on the way holds the answer back until it is complete, or the server refuses the
 *   stream because too many are open), the page asks every `ASK_EVERY_MS` what changed (`once`), until a stream comes through.
 * - A server that is a release older than the page (one that was taken back, or machines that change one after the other) refuses
 *   `window` and `once`. Where both the stream and the question were refused, the page leaves the words out.
 */
import { backoffDelay } from './backoff.ts'
import { onComesBack } from './comes-back.ts'
import { crowdPace, type CrowdClock } from './crowd.ts'

/** One event of the project event stream (`SpecsProjectEvent` of `@nexgile/platform-client`). */
export interface ProjectEvent {
  id: string
  type: string
  verb: string
  objectType: string
  objectId: string
  documentId?: string
  specId?: string
  at: string
  /** How many open pages of the project hear it, when they are many (`crowd.ts`). */
  pages?: number
}

export type ProjectEventsStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

/** What `subscribeProjectEvents` needs of `EventSource` (the browser's; tests pass a fake). */
export interface EventSourceLike {
  readonly readyState: number
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: string; lastEventId?: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
  /** For the events with a name; a fake of a test may have none. */
  addEventListener?(type: string, listener: (ev?: { data?: string }) => void): void
  close(): void
}

/** `AGENTS_AT_WORK_EVENT` of `@nexgile/platform-client`: something that agents do in the project changed. It says no more than how many pages hear it. */
export const AGENTS_AT_WORK_EVENT = 'agents-at-work'

/** `SPECS_STREAM_ALIVE_EVENT` of `@nexgile/platform-client`: the sign of life of a stream, and the end of an answer that is none (`once`). */
export const STREAM_ALIVE_EVENT = 'alive'
/** Without a stream the page asks this often what changed. */
export const ASK_EVERY_MS = 30_000
/** A stream that gave no sign of life for so long is dead: the server gives one every 25 seconds. */
export const SILENT_MS = 60_000
/** One that never gave any is tried again after this time: the way may be another one by then. */
export const AGAIN_MS = 5 * 60_000

export type EventSourceFactory = new (url: string, init: { withCredentials: boolean }) => EventSourceLike

/** Whether somebody sees the page, and when that changes (the browser's `document`; tests pass a fake). */
export interface PageVisibility {
  hidden(): boolean
  onChange(listener: () => void): () => void
}

/** How long a tab may be hidden before its stream is closed: a look at another tab and back changes nothing. */
export const HIDDEN_CLOSE_MS = 5_000

/** When the page may have begun a download, which it stays open for (the browser's window; tests pass a fake). */
export interface PageDownloads {
  onStart(listener: () => void): () => void
}

/**
 * A download by a link is a navigation until its answer says that it is a file. For it Firefox and Safari end every
 * connection of the page, and an `EventSource` hears nothing of that: no error, and Safari goes on calling it open. So
 * the stream is opened again this long after the start: once for an answer that comes at once, once for a slow one.
 */
export const AFTER_DOWNLOAD_MS: readonly number[] = [1_000, 8_000]

export interface SubscribeProjectEventsOptions {
  /** The API's origin (default: the page's own, a relative URL). */
  baseUrl?: string
  /** Resume after this event id (a page that kept the last one it saw). */
  lastEventId?: string
  onStatus?: (s: ProjectEventsStatus) => void
  /**
   * Called each time the server answered an error in place of the stream. A browser does not tell which one: the
   * person's access to the project may be over, so a page that must not stay open then asks the server again.
   */
  onRefused?: () => void
  /** SHL-4: something that agents do in the project changed. */
  onAgentsAtWork?: () => void
  /**
   * In a crowd (`crowd.ts`): whether this subscriber hears of the event at once all the same. For one that shows the very thing
   * that changed and asks the server one or two questions about it, such as the comments of the open document.
   */
  atOnce?: (e: ProjectEvent) => boolean
  /**
   * In a crowd: whether the event is about what this subscriber shows. What is not is told all the same, only later. Default: what the
   * page said that it is about (`notePageIsAbout`), and everything for a page that said nothing, such as a list.
   */
  isAbout?: (e: ProjectEvent) => boolean
  /**
   * When the server was asked for what this subscriber shows (`now`), where that was before it could listen. A stream that does not
   * tell all that came since then says 'reconnecting' before 'open', as after a drop, and the page reads once more.
   */
  readAt?: number
  /** The EventSource class (default: `globalThis.EventSource`). */
  EventSource?: EventSourceFactory
  /** Backoff between new connections after an error (default 1 s to 30 s, with jitter). */
  backoff?: { minMs: number; maxMs: number }
  random?: () => number
  /** Default: `globalThis.document`; without one the page counts as seen. */
  visibility?: PageVisibility
  /** Default `HIDDEN_CLOSE_MS`. */
  hiddenCloseMs?: number
  /** Default: the links of `globalThis.document` that lead to a file, and a page that is left. */
  downloads?: PageDownloads
  /** Default `AFTER_DOWNLOAD_MS`. */
  afterDownloadMs?: readonly number[]
  /** Calls its listener when the page is online again or the computer woke up (default `onComesBack`; tests pass a fake). */
  comesBack?: (listener: () => void) => () => void
  /** Default `ASK_EVERY_MS`, `SILENT_MS` and `AGAIN_MS` (tests). */
  lifeTimes?: { askEveryMs: number; silentMs: number; againMs: number }
  /** The time of `crowd.ts` (tests). */
  crowdClock?: CrowdClock
  /** This computer's clock, for the time between two moments (tests). */
  now?: () => number
}

function documentVisibility(): PageVisibility {
  const doc = (globalThis as { document?: { visibilityState?: string; addEventListener(type: string, listener: () => void): void; removeEventListener(type: string, listener: () => void): void } }).document
  return {
    hidden: () => doc?.visibilityState === 'hidden',
    onChange(listener) {
      doc?.addEventListener('visibilitychange', listener)
      return () => doc?.removeEventListener('visibilitychange', listener)
    },
  }
}

interface EventsOf {
  addEventListener(type: string, listener: (e: { target?: unknown }) => void): void
  removeEventListener(type: string, listener: (e: { target?: unknown }) => void): void
}

function documentDownloads(): PageDownloads {
  const { document: doc, window: win } = globalThis as { document?: EventsOf; window?: Partial<EventsOf> }
  return {
    onStart(listener) {
      const onClick = ({ target }: { target?: unknown }) => {
        const link = (target as { closest?(selector: string): unknown } | null)?.closest?.('a[download], a[href*="/api/"]')
        if (link) listener()
      }
      doc?.addEventListener('click', onClick)
      win?.addEventListener?.('beforeunload', listener)
      return () => {
        doc?.removeEventListener('click', onClick)
        win?.removeEventListener?.('beforeunload', listener)
      }
    },
  }
}

/**
 * What a new stream adds to the time since the page subscribed: for a change that was still being written when the page read (its
 * row names the moment when it began), and for the way to the server. A request that takes longer than this may have missed something.
 */
export const READ_BEFORE_MS = 2_000
/** `SPECS_EVENTS_READ_MS_MAX` of `@nexgile/platform-client`. */
const READ_MS_MAX = 60_000

const OPEN = 1
const CLOSED = 2
const EVENT_ID = /^[1-9][0-9]{0,18}$/

const pagesOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined)

/** How many pages hear that something which agents do changed, or undefined when it does not say. */
function pagesOfAgentsAtWork(data: string | undefined): number | undefined {
  try {
    return pagesOf((JSON.parse(data ?? '{}') as { pages?: unknown } | null)?.pages)
  } catch {
    return undefined
  }
}

/** The event of one SSE `data`, or null when it is not one. */
export function parseProjectEvent(data: string): ProjectEvent | null {
  let v: unknown
  try {
    v = JSON.parse(data)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object') return null
  const e = v as Record<string, unknown>
  const str = (k: string) => typeof e[k] === 'string'
  if (!str('id') || !EVENT_ID.test(e.id as string) || !str('type') || !str('verb') || !str('objectType') || !str('objectId') || !str('at')) return null
  if (e.documentId !== undefined && typeof e.documentId !== 'string') return null
  const pages = pagesOf(e.pages)
  return {
    id: e.id as string,
    type: e.type as string,
    verb: e.verb as string,
    objectType: e.objectType as string,
    objectId: e.objectId as string,
    ...(typeof e.documentId === 'string' ? { documentId: e.documentId } : {}),
    ...(typeof e.specId === 'string' ? { specId: e.specId } : {}),
    at: e.at as string,
    ...(pages !== undefined ? { pages } : {}),
  }
}

/** The person's role in a project as the page last read it, by the project's id. */
const rolesRead = new Map<string, string>()

/** Called by whoever reads a project for a page: the next opening of its stream names this role. */
export function noteOwnRole(projectId: string, role: string): void {
  rolesRead.set(projectId, role)
}

/** When the server was asked for what the page shows, by the project's id, where that was before the page was there. */
const pagesRead = new Map<string, number>()

/**
 * A page says so before anything on it opens the project's stream, which tells what came since then. It holds for that stream only: the
 * subscriber with the same `readAt` takes it away.
 */
export function notePageRead(projectId: string, at: number): void {
  pagesRead.set(projectId, at)
}

/** What the open page shows, by the project's id: the ids of its document, feature or work item. */
const pagesAbout = new Map<string, Set<readonly string[]>>()

/** A page of one thing says so while it is open: in a crowd it then follows the changes of this thing sooner than all others. Answers how to end it. */
export function notePageIsAbout(projectId: string, ids: readonly string[]): () => void {
  const all = pagesAbout.get(projectId) ?? new Set()
  pagesAbout.set(projectId, all.add(ids))
  return () => {
    all.delete(ids)
    if (all.size === 0 && pagesAbout.get(projectId) === all) pagesAbout.delete(projectId)
  }
}

/** Whether the event is about one of these things, or about what somebody may do here, which no page shows wrongly for long. */
export const isEventAbout = (e: ProjectEvent, ids: readonly string[]): boolean =>
  e.objectType === 'member' || e.objectType === 'project' || ids.includes(e.objectId) || (e.documentId !== undefined && ids.includes(e.documentId)) || (e.specId !== undefined && ids.includes(e.specId))

function isAboutPage(projectId: string, e: ProjectEvent): boolean {
  const all = pagesAbout.get(projectId)
  return !all || [...all].some((ids) => isEventAbout(e, ids))
}

/** The open page, for the server: all its streams of one project are one, and the last one counts. Nothing where the browser makes no such names (no HTTPS). */
const pageWindow = globalThis.crypto?.randomUUID?.()

export function projectEventsUrl(baseUrl: string, orgId: string, projectId: string, lastEventId: string | null, role?: string, readMs?: number, which: { window?: string | undefined; once?: boolean } = {}): string {
  const path = `${baseUrl.replace(/\/$/, '')}/api/v1/orgs/${encodeURIComponent(orgId)}/spec-projects/${encodeURIComponent(projectId)}/events`
  const query = [...(lastEventId && EVENT_ID.test(lastEventId) ? [`lastEventId=${lastEventId}`] : []), ...(role ? [`role=${encodeURIComponent(role)}`] : []), ...(readMs !== undefined ? [`readMs=${readMs}`] : []), ...(which.window ? [`window=${which.window}`] : []), ...(which.once ? ['once=true'] : [])]
  return query.length > 0 ? `${path}?${query.join('&')}` : path
}

/** The servers, by `baseUrl`, that know neither `window` nor `once` and give no sign of life, so that a stream which is open counts as alive. */
const olderServers = new Set<string>()

/** One open stream and what it tells: the events and its status. */
interface StreamListener {
  onEvent(e: ProjectEvent): void
  onStatus(s: ProjectEventsStatus): void
  onRefused(): void
  onAgentsAtWork(): void
  atOnce?(e: ProjectEvent): boolean
  isAbout?(e: ProjectEvent): boolean
}

/** Opens a stream for these listeners, who hear of its events in the pace of a crowd. */
function openStreamFor(ES: EventSourceFactory, orgId: string, projectId: string, opts: SubscribeProjectEventsOptions, listeners: ReadonlySet<StreamListener>, onStatus: (s: ProjectEventsStatus) => void): { close(): void } {
  /** Who has heard an event, while it waits for the others. */
  const heard = new WeakMap<ProjectEvent, Set<StreamListener>>()
  /** For whom it waits longer, because it is not about what they show. */
  const later = new WeakMap<ProjectEvent, Set<StreamListener>>()
  const tell = (e: ProjectEvent, to: Iterable<StreamListener>) => {
    const told = heard.get(e) ?? new Set()
    heard.set(e, told)
    tellEach([...to].filter((l) => !told.has(l)), (l) => {
      told.add(l)
      l.onEvent(e)
    })
  }
  const pace = crowdPace((what) => {
    if (what === null) return tellEach(listeners, (l) => l.onAgentsAtWork())
    tell(what, [...listeners].filter((l) => !later.get(what)?.has(l)))
  }, opts.crowdClock)
  const elsewhere = crowdPace((what) => {
    if (what !== null) tell(what, [...listeners].filter((l) => later.get(what)?.has(l)))
  }, opts.crowdClock, true)
  const stream = openStream(ES, orgId, projectId, opts, {
    onEvent(e) {
      if (e.pages === undefined) {
        // at once, with all that waits
        elsewhere.hear(e, undefined)
        return pace.hear(e, undefined)
      }
      tell(e, [...listeners].filter((l) => l.atOnce?.(e)))
      const others = [...listeners].filter((l) => !heard.get(e)!.has(l) && !(l.isAbout?.(e) ?? isAboutPage(projectId, e)))
      later.set(e, new Set(others))
      if (others.length > 0) elsewhere.hear(e, e.pages)
      if (others.length < listeners.size) pace.hear(e, e.pages)
    },
    onAgentsAtWork: (pages) => pace.hear(null, pages),
    onStatus,
    onRefused: () => tellEach(listeners, (l) => l.onRefused()),
  })
  return {
    close() {
      stream.close()
      pace.close()
      elsewhere.close()
    },
  }
}

interface StreamTold extends Omit<StreamListener, 'onAgentsAtWork' | 'atOnce' | 'isAbout'> {
  onAgentsAtWork(pages: number | undefined): void
}

function openStream(ES: EventSourceFactory, orgId: string, projectId: string, opts: SubscribeProjectEventsOptions, to: StreamTold): { close(): void } {
  const min = opts.backoff?.minMs ?? 1000
  const max = opts.backoff?.maxMs ?? 30_000
  let lastId: string | null = opts.lastEventId ?? null
  let source: EventSourceLike | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let attempt = 0
  let stopped = false
  const visibility = opts.visibility ?? documentVisibility()
  let hiding: ReturnType<typeof setTimeout> | null = null
  /** No stream, because nobody sees the page. */
  let asleep = visibility.hidden()
  /** Events may have been missed since the page read what it shows. */
  let missed = asleep
  const now = opts.now ?? Date.now
  const began = Math.min(now(), opts.readAt ?? Infinity)
  let reopening: ReturnType<typeof setTimeout>[] = []
  const life = opts.lifeTimes ?? { askEveryMs: ASK_EVERY_MS, silentMs: SILENT_MS, againMs: AGAIN_MS }
  const server = opts.baseUrl ?? ''
  // a stream of its own, beside the one that the page shares, has a name of its own
  const window = opts.lastEventId === undefined ? pageWindow : globalThis.crypto?.randomUUID?.()
  let silence: ReturnType<typeof setTimeout> | null = null
  let asking: ReturnType<typeof setTimeout> | null = null
  let answer: EventSourceLike | null = null
  /** The page asks, and is answered: it knows what changed until this moment. Null: it is not, or a stream tells it. */
  let knownAt: number | null = null

  const hear = (m: { data: string }) => {
    const e = parseProjectEvent(m.data)
    if (!e) return
    // of two changes made at the same moment the one with the lower number may come second
    if (lastId === null || !EVENT_ID.test(lastId) || BigInt(e.id) > BigInt(lastId)) lastId = e.id
    to.onEvent(e)
  }
  const hearAgents = (ev?: { data?: string }) => to.onAgentsAtWork(pagesOfAgentsAtWork(ev?.data))

  const endAnswer = () => {
    answer?.close()
    answer = null
  }
  const stopAsking = () => {
    if (asking) clearTimeout(asking)
    asking = null
    endAnswer()
  }
  const waitToAsk = () => {
    asking ??= setTimeout(ask, life.askEveryMs)
  }
  /** What changed since the page knew, where no stream tells it. */
  const ask = () => {
    asking = null
    if (stopped || asleep) return
    waitToAsk()
    // one that has no end after all this time never comes
    if (answer) noAnswer()
    const asked = now()
    const es = new ES(projectEventsUrl(server, orgId, projectId, lastId, rolesRead.get(projectId), Math.min(READ_MS_MAX, Math.max(0, Math.round(asked - (knownAt ?? began))) + READ_BEFORE_MS), { once: true }), { withCredentials: true })
    answer = es
    es.onmessage = hear
    es.addEventListener?.(AGENTS_AT_WORK_EVENT, hearAgents)
    es.addEventListener?.(STREAM_ALIVE_EVENT, () => {
      if (answer !== es) return
      endAnswer()
      const wasKnown = knownAt !== null
      knownAt = asked
      // whoever heard of a drop reads again what it shows, once
      if (!wasKnown) to.onStatus('open')
    })
    es.onerror = () => {
      if (answer !== es) return
      const isRefused = es.readyState === CLOSED
      noAnswer()
      if (!isRefused || attempt === 0 || olderServers.has(server)) return
      // the stream was refused too: the next one goes without the words that an older server does not know
      olderServers.add(server)
      if (timer) clearTimeout(timer)
      source?.close()
      connect()
    }
  }
  const noAnswer = () => {
    endAnswer()
    knownAt = null
    missed = true
    if (source?.readyState !== OPEN) to.onStatus('reconnecting')
  }

  const isHeard = () => {
    stopAsking()
    if (silence) clearTimeout(silence)
    silence = null
  }
  const isAlive = () => {
    isHeard()
    silence = setTimeout(reopen, life.silentMs)
  }

  const connect = () => {
    timer = null
    if (stopped) return
    waitToAsk()
    if (silence) clearTimeout(silence)
    silence = setTimeout(reopen, life.againMs)
    if (knownAt === null) to.onStatus(attempt === 0 && !missed ? 'connecting' : 'reconnecting')
    const asked = now()
    const readMs = lastId === null ? Math.min(READ_MS_MAX, Math.max(0, Math.round(asked - began)) + READ_BEFORE_MS) : undefined
    const isOlder = olderServers.has(server)
    const es = new ES(projectEventsUrl(server, orgId, projectId, lastId, rolesRead.get(projectId), readMs, isOlder ? {} : { window }), { withCredentials: true })
    source = es
    /** Its first request has no answer yet, and nobody was told that something may be missing. */
    let isAsking = readMs !== undefined && attempt === 0 && !missed
    es.onopen = () => {
      // the server does not know how long the request waited in the browser, and nobody what came since the page asked last
      if (knownAt !== null || (isAsking && now() - asked > READ_BEFORE_MS)) to.onStatus('reconnecting')
      knownAt = null
      isAsking = false
      attempt = 0
      missed = false
      if (isOlder) isHeard()
      to.onStatus('open')
    }
    es.onmessage = hear
    es.addEventListener?.(AGENTS_AT_WORK_EVENT, hearAgents)
    es.addEventListener?.(STREAM_ALIVE_EVENT, () => {
      if (source !== es) return
      olderServers.delete(server)
      isAlive()
    })
    es.onerror = () => {
      if (stopped || source !== es) return
      isAsking = false
      waitToAsk()
      if (isOlder && !olderServers.has(server) && es.readyState !== CLOSED) {
        // a newer server answered meanwhile, and the browser would open this one again as it was, without the page's name
        es.close()
        missed = true
        return connect()
      }
      if (es.readyState === CLOSED) {
        // the browser gave up on this one (an error answer): a new one, later, from the last event seen
        es.close()
        source = null
        // refused without the words as well: they were not the reason
        if (isOlder) olderServers.delete(server)
        timer = setTimeout(connect, backoffDelay(attempt++, min, max, opts.random))
        to.onRefused()
      }
      if (knownAt === null) to.onStatus('reconnecting')
    }
  }

  const sleep = () => {
    hiding = null
    if (stopped || !visibility.hidden()) return
    asleep = true
    missed = true
    letGo()
  }
  const letGo = () => {
    for (const one of [timer, silence]) if (one) clearTimeout(one)
    timer = null
    silence = null
    stopAsking()
    knownAt = null
    source?.close()
    source = null
  }

  /** A new stream in place of one that the browser may have ended without a word. */
  const reopen = () => {
    if (stopped || !source) return
    source.close()
    missed = true
    connect()
  }
  const offDownloads = (opts.downloads ?? documentDownloads()).onStart(() => {
    for (const one of reopening) clearTimeout(one)
    reopening = (opts.afterDownloadMs ?? AFTER_DOWNLOAD_MS).map((ms) => setTimeout(reopen, ms))
  })
  const offComesBack = (opts.comesBack ?? onComesBack)(() => {
    if (stopped || asleep) return
    // one that waits after an error answer need not wait any longer
    if (source) return reopen()
    if (timer) clearTimeout(timer)
    attempt = 0
    missed = true
    connect()
  })
  const offVisibility = visibility.onChange(() => {
    if (visibility.hidden()) {
      if (!asleep && !hiding) hiding = setTimeout(sleep, opts.hiddenCloseMs ?? HIDDEN_CLOSE_MS)
      return
    }
    if (hiding) clearTimeout(hiding)
    hiding = null
    if (!asleep) return
    asleep = false
    connect()
  })

  if (asleep) to.onStatus('connecting')
  else connect()
  return {
    close() {
      if (stopped) return
      stopped = true
      offVisibility()
      offDownloads()
      offComesBack()
      for (const one of reopening) clearTimeout(one)
      if (hiding) clearTimeout(hiding)
      letGo()
    },
  }
}

interface SharedStream {
  listeners: Set<StreamListener>
  /** Its first answer tells all that came since then. */
  began: number
  status: ProjectEventsStatus
  stream: { close(): void } | null
}

/** The shared streams, by EventSource class, then by URL (without what it asks for). */
const shared = new WeakMap<EventSourceFactory, Map<string, SharedStream>>()

/** Passes a call on to every listener, even when one of them throws (that error is thrown afterwards, on its own). */
function tellEach(listeners: Iterable<StreamListener>, call: (l: StreamListener) => void): void {
  for (const l of [...listeners]) {
    try {
      call(l)
    } catch (err) {
      queueMicrotask(() => {
        throw err
      })
    }
  }
}

/** How many open `EventSource`s the page's subscribers share (tests). */
export function sharedProjectStreams(ES: EventSourceFactory): number {
  return shared.get(ES)?.size ?? 0
}

/**
 * Tells the page's subscribers of the project an event that its stream did not bring: a page whose stream is refused (too many are
 * open) finds out by itself that its person may do something else now, and whatever it shows follows as after an event.
 */
export function tellProjectEvent(event: ProjectEvent, orgId: string, projectId: string, ES: EventSourceFactory | undefined = (globalThis as { EventSource?: EventSourceFactory }).EventSource): void {
  const entry = ES && shared.get(ES)?.get(projectEventsUrl('', orgId, projectId, null))
  if (entry) tellEach(entry.listeners, (l) => l.onEvent(event))
}

/**
 * What a page asked for after an event or a drop found no server, and now there is one again: whoever follows a project on this page hears
 * what they hear after a drop, and reads again. A stream that is not open says so itself when it is.
 */
export function tellMissed(ES: EventSourceFactory | undefined = (globalThis as { EventSource?: EventSourceFactory }).EventSource): void {
  for (const entry of [...((ES && shared.get(ES)?.values()) ?? [])]) {
    if (entry.status !== 'open') continue
    for (const status of ['reconnecting', 'open'] as const) tellEach(entry.listeners, (l) => l.onStatus(status))
  }
}

/**
 * Calls `onEvent` for every event of the project until `close()`. Subscribers of the same project share one
 * `EventSource`, opened with the first one's options and closed with the last; a later one starts from the events that
 * arrive after it subscribed, and hears the stream's status at once. One with `lastEventId` gets a stream of its own.
 */
export function subscribeProjectEvents(orgId: string, projectId: string, onEvent: (e: ProjectEvent) => void, opts: SubscribeProjectEventsOptions = {}): { close(): void } {
  const ES = opts.EventSource ?? (globalThis as { EventSource?: EventSourceFactory }).EventSource
  if (!ES) throw new Error('subscribeProjectEvents: no EventSource in this environment')
  const status = (s: ProjectEventsStatus) => opts.onStatus?.(s)
  const refused = () => opts.onRefused?.()
  const me: StreamListener = { onEvent, onStatus: status, onRefused: refused, onAgentsAtWork: () => opts.onAgentsAtWork?.(), atOnce: (e) => opts.atOnce?.(e) ?? false, ...(opts.isAbout ? { isAbout: opts.isAbout } : {}) }

  if (opts.lastEventId !== undefined) {
    const own = openStreamFor(ES, orgId, projectId, opts, new Set([me]), status)
    let closed = false
    return {
      close() {
        if (closed) return
        closed = true
        own.close()
        status('closed')
      },
    }
  }

  const key = projectEventsUrl(opts.baseUrl ?? '', orgId, projectId, null)
  let byUrl = shared.get(ES)
  if (!byUrl) shared.set(ES, (byUrl = new Map()))
  let entry = byUrl.get(key)
  const began = Math.min((opts.now ?? Date.now)(), opts.readAt ?? Infinity, pagesRead.get(projectId) ?? Infinity)
  if (!entry || opts.readAt !== undefined) pagesRead.delete(projectId)
  if (entry) {
    entry.listeners.add(me)
    // the others have heard what this one missed
    if (opts.readAt !== undefined && (entry.status === 'open' || opts.readAt < entry.began)) status('reconnecting')
    status(entry.status)
  } else {
    const made: SharedStream = { listeners: new Set([me]), began, status: 'connecting', stream: null }
    entry = made
    byUrl.set(key, made)
    made.stream = openStreamFor(ES, orgId, projectId, { ...opts, readAt: began }, made.listeners, (s) => {
      made.status = s
      tellEach(made.listeners, (l) => l.onStatus(s))
    })
  }
  const mine = entry
  let closed = false
  return {
    close() {
      if (closed) return
      closed = true
      mine.listeners.delete(me)
      if (mine.listeners.size === 0) {
        mine.stream?.close()
        if (byUrl.get(key) === mine) byUrl.delete(key)
      }
      status('closed')
    },
  }
}
