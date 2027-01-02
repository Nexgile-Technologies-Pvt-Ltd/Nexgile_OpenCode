/**
 * Tells open pages that the company map changed (CMP-1, `companyMap.events`), as Server-Sent Events.
 *
 * - An event names an entry only to somebody who sees it, and says nothing of what it says. Who lost an entry, or what they may ask, hears `map`: read everything again. To everybody
 *   else an entry that they do not see changes silently.
 * - Every write of the map notifies `company_map_changed` with the organisation, in its transaction. Each instance listens once and wakes the streams of that organisation, which read what was
 *   written after the last write that they know (`company_maps.changes`, which is counted under the lock of the map, so nothing comes in late). Every stream also reads every few seconds,
 *   because a notification can be lost.
 * - Each read asks again who the person is, what they may ask, and whether the map is switched on for them. A stream whose person lost it ends, and a new one is refused by the route.
 * - A page whose person looks at the graph hears who else does (GRF-5, graph/looking.ts), and the others hear of it until this stream ends.
 * - A stream ends with the sign-in that it was opened with, and when the same page opens another one. Nobody tells the service that a line is dead: after some changes of the network the dead
 *   ones of one page took every place of its person, and the page stood still (#2563).
 * - A page opens its stream first and reads the map when it is open: what changes from then on it is told. A stream that comes back (`Last-Event-ID`) hears `map` at once, since nobody
 *   knows what its person was allowed to see when it broke off.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { COMPANY_MAP_LIMITS as L, type CompanyMapEvent } from '@nexgile/platform-client'
import { memberNow } from '../authz/own-roles.ts'
import { memberAllows, type Standing } from '../authz/policy.ts'
import { ApiError } from '../http/errors.ts'
import { Turns } from '../http/turns.ts'
import { revokedSession } from '../modules/identity/still-signed-in.ts'
import { SESSION_REVOKED_CHANNEL } from '../modules/identity/store.ts'
import { MEMBERSHIP_CHANGED_CHANNEL, parseMembershipChange } from '../modules/orgs/store.ts'
import type { Logger } from '../observability/logger.ts'
import { EVENTS_HEARTBEAT_MS, EVENTS_POLL_MS, EVENTS_READS_AT_ONCE, retryMs } from '../specs/collab/events.ts'
import { openSources, seesDrafts, type OpenSources, type Viewer } from './access.ts'
import { Looking, lookersFor } from './graph/looking.ts'
import { changedSince, readHead, type ChangedRow } from './store.ts'

export const COMPANY_MAP_CHANNEL = 'company_map_changed'
/** More changes than this in one read are told as `map`. */
export const EVENTS_AT_ONCE = 100

const utf8 = new TextEncoder()
const DECIDED: ReadonlySet<string> = new Set(['approve', 'reject', 'stop', 'outdated', 'again', 'take_out', 'bring_back', 'back'])

export interface CompanyMapStreamsDeps {
  db: Db
  logger: Logger
  /** Whether the map is switched on for this person. */
  isOn: (orgId: string, userId: string) => boolean
  pollMs?: number
  heartbeatMs?: number
  maxPerPerson?: number
  /** How long somebody looks at the graph without saying it again. */
  looksForMs?: number
}

/** 429: this person has the map open in `max` windows here. */
export class TooManyMapStreams extends ApiError {
  constructor(max: number) {
    super('limit_reached', 'The company map is open in too many windows. Close one of them.', { details: { limit: 'company_map_streams', max } })
    ;(this as { status: number }).status = 429
  }
}

interface Stream {
  orgId: string
  userId: string
  /** What the page calls it, which page that is, and the sign-in that it was opened with. */
  window: string | null
  page: string | null
  sessionId: string | null
  /** Who else looks at the graph: what was told last, and which state of it that was. */
  lookers: string
  lookedAt: number | null
  /** The last write that it knows, and what its person could see then. */
  last: number
  /** How many events it got. */
  told: number
  sight: string
  send(text: string): void
  end(): void
  closed: boolean
  reading: Promise<void> | null
  again: boolean
  timers: Array<ReturnType<typeof setInterval>>
}

interface Sight {
  viewer: Viewer
  open: OpenSources
  written: boolean
  /** All of it as one text, to compare. */
  text: string
}

/** What somebody sees of the map now, or null for nobody who may read it. */
async function sightOf(tx: OrgTx, userId: string): Promise<Sight | null> {
  const standing: Standing | null = await memberNow(tx, userId)
  if (!standing || !memberAllows(standing, 'company_map.read')) return null
  const viewer = { userId, standing, isPerson: true }
  const open = await openSources(tx, viewer)
  const rights = ['company_map.write', 'company_map.approve'] as const
  return { viewer, open, written: seesDrafts(viewer), text: JSON.stringify([open.all, [...open.keys].sort(), rights.map((right) => memberAllows(standing, right))]) }
}

/** What a page is told of these rows. Two rows of one entry are one event. */
export function eventsOf(rows: readonly ChangedRow[]): CompanyMapEvent[] {
  const events = new Map<string, CompanyMapEvent>()
  for (const { kind, id, revision, isVisible, wasVisible, isOver, decision, by } of rows) {
    if (isVisible) events.set(`${kind}/${id}`, { type: 'entry', kind, id, change: isOver ? 'hidden' : decision !== null && DECIDED.has(decision) ? 'decided' : 'written', revision: isOver ? null : revision, by })
    // it is gone for them, and naming it would tell that it is there
    else if (wasVisible) return [{ type: 'map' }]
  }
  return [...events.values()]
}

export class CompanyMapStreams {
  private readonly turns = new Turns(EVENTS_READS_AT_ONCE)
  private readonly byOrg = new Map<string, Set<Stream>>()
  private listening: Promise<void> | null = null
  private unlisten: (() => Promise<void>) | null = null
  private closed = false
  private readonly looking: Looking

  constructor(private readonly deps: CompanyMapStreamsDeps) {
    this.looking = new Looking({
      db: deps.db, ...(deps.looksForMs !== undefined && { looksForMs: deps.looksForMs }),
      onChange: (orgId) => { for (const stream of this.byOrg.get(orgId) ?? []) if (this.looks(stream)) void this.read(stream) },
      onError: (err) => deps.logger.warn('That somebody does not look at the company map any more was not told; the others see it in a minute', { event: 'company_map.looking_failed', err }),
    })
  }

  /** Open streams of an organisation. */
  openStreams(orgId: string): number {
    return this.byOrg.get(orgId)?.size ?? 0
  }

  /** A new stream for somebody whom the route let in. */
  async open(tx: OrgTx, { userId, isBack, window = null, page = null, sessionId = null }: { userId: string; isBack: boolean; window?: string | null; page?: string | null; sessionId?: string | null }): Promise<ReadableStream<Uint8Array>> {
    if (this.closed) throw new ApiError('unavailable', 'The server is shutting down.')
    const max = this.deps.maxPerPerson ?? L.streams
    // counted before anything is waited for, so many requests at the same moment are counted too
    const set = this.byOrg.get(tx.orgId) ?? new Set<Stream>()
    const own = [...set].filter((one) => one.userId === userId)
    const before = page === null ? [] : own.filter((one) => one.page === page)
    if (own.length - before.length >= max) throw new TooManyMapStreams(max)
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null
    const stream: Stream = {
      orgId: tx.orgId, userId, window, page, sessionId, lookers: '', lookedAt: null, last: 0, told: 0, sight: '', closed: false, reading: null, again: false, timers: [],
      send: (text) => {
        if (stream.closed || !controller) return
        try {
          controller.enqueue(utf8.encode(text))
        } catch {
          this.drop(stream)
        }
      },
      end: () => {
        if (stream.closed) return
        try {
          controller?.close()
        } catch {
          // the page has closed it
        }
        this.drop(stream)
      },
    }
    set.add(stream)
    this.byOrg.set(tx.orgId, set)
    for (const one of before) one.end()
    try {
      await this.listen()
      const sight = await sightOf(tx, userId)
      if (!sight) throw new ApiError('not_found')
      stream.last = (await readHead(tx)).changes
      stream.sight = sight.text
    } catch (error) {
      this.drop(stream)
      throw error
    }
    stream.timers.push(setInterval(() => void this.read(stream), this.deps.pollMs ?? EVENTS_POLL_MS), setInterval(() => stream.send(': heartbeat\n\n'), this.deps.heartbeatMs ?? EVENTS_HEARTBEAT_MS))
    return new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c
        c.enqueue(utf8.encode(`retry: ${retryMs([...this.byOrg.values()].reduce((n, of) => n + of.size, 0))}\n: connected\n\n`))
        if (isBack) stream.send(message({ type: 'map' }, ++stream.told))
        // what was written while this one was opened
        void this.read(stream)
      },
      cancel: () => this.drop(stream),
    })
  }

  private drop(stream: Stream): void {
    if (stream.closed) return
    stream.closed = true
    for (const timer of stream.timers) clearInterval(timer)
    const set = this.byOrg.get(stream.orgId)
    set?.delete(stream)
    if (set?.size === 0) this.byOrg.delete(stream.orgId)
    if (stream.window !== null) this.looking.gone({ orgId: stream.orgId, userId: stream.userId, window: stream.window })
    if (!this.byOrg.has(stream.orgId)) this.looking.forget(stream.orgId)
  }
  private looks({ orgId, userId, window }: Stream): boolean {
    return window !== null && this.looking.isLooking({ orgId, userId, window })
  }

  private listen(): Promise<void> {
    this.listening ??= Promise.all([
      this.deps.db.listen(COMPANY_MAP_CHANNEL, (orgId) => this.wake(orgId, null)),
      this.deps.db.listen(MEMBERSHIP_CHANGED_CHANNEL, (payload) => {
        const of = parseMembershipChange(payload)
        if (of) this.wake(of.orgId, of.userId)
      }),
      this.deps.db.listen(SESSION_REVOKED_CHANNEL, (payload) => this.endOf(payload)),
      this.looking.listen(),
    ])
      .then((subscriptions) => {
        this.unlisten = async () => {
          for (const one of subscriptions) await one.unlisten()
        }
      })
      .catch((err: unknown) => {
        this.deps.logger.warn('The streams of the company map cannot listen; they read every few seconds', { event: 'company_map.events.listen_failed', err })
        // the next stream tries again
        this.listening = null
      })
    return this.listening
  }

  /** Whoever is signed out hears nothing more, and is not seen any more. */
  private endOf(payload: string): void {
    const id = revokedSession(payload)
    if (id !== null) for (const set of [...this.byOrg.values()]) for (const stream of [...set]) if (stream.sessionId === id) stream.end()
  }

  private wake(orgId: string, userId: string | null): void {
    for (const stream of this.byOrg.get(orgId) ?? []) if (userId === null || stream.userId === userId) void this.read(stream)
  }

  /** One read at a time for each stream. What comes while it reads is read right after it. */
  private read(stream: Stream): Promise<void> {
    if (stream.closed) return Promise.resolve()
    if (stream.reading) {
      stream.again = true
      return stream.reading
    }
    stream.reading = (async () => {
      try {
        do {
          await this.turns.run(async () => {
            stream.again = false
            if (!stream.closed) await this.readOnce(stream)
          })
        } while (stream.again && !stream.closed)
      } catch (err) {
        this.deps.logger.warn('A stream of the company map could not read; it reads again in a few seconds', { event: 'company_map.events.read_failed', err })
      } finally {
        stream.reading = null
      }
    })()
    return stream.reading
  }

  private async readOnce(stream: Stream): Promise<void> {
    const { orgId, userId, last } = stream
    const looks = this.looks(stream)
    const state = this.looking.state(orgId)
    const now = !this.deps.isOn(orgId, userId) ? null : await this.deps.db.withOrg(orgId, async (tx) => {
      const sight = await sightOf(tx, userId)
      if (!sight) return null
      // before the rows: what is written in between is read once more, and never left out
      const { changes } = await readHead(tx)
      // fewer writes than it knows: the database came back from a backup, and nobody knows what the page has of the time after it
      const isSame = sight.text === stream.sight && changes >= last
      const rows = isSame && changes > last ? await changedSince(tx, sight.open, { after: last, written: sight.written, limit: EVENTS_AT_ONCE + 1 }) : []
      // somebody who writes sees the text that counts of an entry whose draft is not for them
      const others = isSame && changes > last && sight.written && !sight.open.all ? await changedSince(tx, sight.open, { after: last, written: false, limit: EVENTS_AT_ONCE + 1 }) : []
      // also when the map changed: what they have open may be there for this person only now, or not any more
      const lookers = looks && (!isSame || changes > last || stream.lookedAt !== state) ? await lookersFor(tx, sight.viewer, this.looking.others(orgId, userId)) : null
      return { sight: sight.text, changes, isSame, rows, others, lookers }
    }, { userId, name: 'company_map.events.read' })
    if (stream.closed) return
    if (!now) return stream.end()
    stream.sight = now.sight
    stream.last = now.changes
    const shown = new Set(now.rows.filter(({ isVisible }) => isVisible).map(({ kind, id }) => `${kind}/${id}`))
    const all = [...now.rows, ...now.others.filter(({ kind, id }) => !shown.has(`${kind}/${id}`))]
    const events: CompanyMapEvent[] = !now.isSame || all.length > EVENTS_AT_ONCE ? [{ type: 'map' }] : eventsOf(all)
    for (const event of events) stream.send(message(event, ++stream.told))
    if (now.lookers) {
      stream.lookedAt = state
      const text = JSON.stringify(now.lookers)
      if (text !== stream.lookers) stream.send(message({ type: 'people', ...now.lookers }, ++stream.told))
      stream.lookers = text
    }
  }

  /** Ends every stream, when the server stops. */
  async close(): Promise<void> {
    this.closed = true
    this.looking.close()
    for (const set of [...this.byOrg.values()]) for (const stream of [...set]) stream.end()
    await this.unlisten?.().catch(() => undefined)
  }
}

/** `id` counts the events of this stream. The number of the write would tell how often something was written that is not for this person. */
const message = (event: CompanyMapEvent, id: number): string => `id: ${id}\ndata: ${JSON.stringify(event)}\n\n`
