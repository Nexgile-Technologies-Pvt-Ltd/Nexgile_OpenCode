/**
 * The live stream of a person's new notifications (PLT-12 step 12): `GET /api/v1/me/notifications/stream`,
 * Server-Sent Events.
 *
 * - Each instance holds one listener on the `notifications` channel (PLT-02's `Db.listen`) and fans the ids out to
 *   the streams of that person; each stream re-reads the row under the person's own rights (`Inbox.newer`) before it
 *   sends `event: notification` (`id:` the notification id), then `event: unread` with the count.
 * - `event: me` says that the person is no member of an organisation any more, or that it was deleted (`open-pages.ts`): their pages read again
 *   where they belong.
 * - What the person reads or archives on one device is told to their streams too (`<userId>:read`): each sends the new `event: unread`.
 * - A stream starts with `retry: 5000` and the unread count; with `Last-Event-ID` it first sends up to 100 newer rows. The first count carries
 *   where the stream starts as its `id:`, so a page that was sent nothing yet is told what came while its line was dead, too. Of more than 100 it
 *   sends the first ones and then `event: resync`, so the page reads its lists anew, and goes on from the newest.
 *   A comment line every 25 s keeps proxies from closing it.
 * - The listener is checked every second (a `ping:` NOTIFY of its own). When it is lost (a ping missing for 2 s) or
 *   comes back (PostgreSQL connection replaced), every stream gets `event: resync` and, until the listener works
 *   again, each stream polls for newer rows every second, so nothing created meanwhile is missed.
 * - When all streams have to read, they do it `STREAM_READS_AT_ONCE` at a time, one round after the other. Two thousand reads in the moment in which
 *   the database is back took every connection from the people who waited for a page (LST-4). While the database is away a round ends with the first
 *   read that says so, one line of the log tells of it, and what a stream could not read then is read when the database answers again.
 * - Limits: 5 streams a person (a sixth is 429 `rate_limited`), `PLATFORM_SSE_MAX` an instance (then 503
 *   `unavailable`). Streams close on shutdown. Nobody tells the service that a line is dead, so a page names itself (`page`), and its new stream
 *   ends the one that it had before: after five changes of the network the dead ones took every place of a person.
 * - Rows commit out of id order: a notification's UUIDv7 is taken inside its transaction, and a transaction that
 *   started later may commit first (OPS-08's L9 lost 4 of 144 notifications at 6 runner events a second this way). So
 *   a stream remembers the ids it sent (`STREAM_SENT_MEMORY`) and skips only those, never "every id below the last
 *   one"; and a catch-up of an open stream reads from `STREAM_CATCH_UP_SLACK_MS` before the newest id it sent, never
 *   below where the stream started (its `Last-Event-ID`, or the newest row when it opened).
 */
import { DbUnavailableError, type Db } from '@nexgile/db'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { itemJson, type Inbox, type NotificationItem } from './inbox.ts'
import type { NotificationMetrics } from './metrics.ts'
import { NOTIFICATIONS_CHANNEL, NOTIFICATIONS_READ } from './notify.ts'
import { ME_CHANGED } from './open-pages.ts'

export const STREAMS_PER_USER = 5
export const STREAM_COMMENT_MS = 25_000
export const STREAM_RETRY_MS = 5000
export const STREAM_CATCH_UP = 100
/** How far before the newest id a stream sent its catch-up reads, for rows that committed after newer ones. */
export const STREAM_CATCH_UP_SLACK_MS = 60_000
/** The ids a stream remembers having sent (the newest; a row is never sent twice whatever order rows arrive in). */
export const STREAM_SENT_MEMORY = 1_000
/** So many streams of an instance read at the same time when all of them have to. */
export const STREAM_READS_AT_ONCE = 8
/** Pages a catch-up reads at the most (each `STREAM_CATCH_UP` rows). */
const CATCH_UP_PAGES = 10
/** The `id:` of a stream whose person has no notification yet: every one that comes is newer. */
const BEFORE_ALL = '00000000-0000-7000-8000-000000000000'
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ENCODER = new TextEncoder()

export interface NotificationStreamsOptions {
  db: Db
  inbox: Inbox
  log: Logger
  metrics?: NotificationMetrics
  /** PLATFORM_SSE_MAX. */
  max: number
  /** Listener check interval (1 s); it is lost after twice this without its ping. */
  heartbeatMs?: number
  /** Polling interval while the listener is lost (1 s). */
  pollMs?: number
  commentMs?: number
}

/**
 * The smallest UUIDv7 of `backMs` before `id`'s moment (its first 48 bits are Unix milliseconds): ids above it were
 * taken at most `backMs` before `id`.
 */
export function uuidV7Floor(id: string, backMs: number): string {
  const ms = Math.max(0, Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16) - backMs)
  const hex = ms.toString(16).padStart(12, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000000000`
}

interface Sub {
  userId: string
  /** What the page calls itself, and which of its requests came later. */
  page: string | undefined
  nth: number
  /** The newest id the stream sent (or where it started). */
  lastId: string | null
  /** Where the stream started: a catch-up never reads below it. */
  floor: string | null
  /** Ids sent, oldest first (at most `STREAM_SENT_MEMORY`). */
  sent: Set<string>
  /** Organisations of which it says nothing now: they cannot be reached from where the stream leads (CTL-4). */
  hidden(): readonly string[]
  send(text: string): void
  /** Serialises the reads and writes of one stream. */
  chain: Promise<void>
  closed: boolean
  close(): void
}

export class NotificationStreams {
  private readonly byUser = new Map<string, Set<Sub>>()
  private open = 0
  private asked = 0
  private listening: Promise<void> | null = null
  private unlisten: (() => Promise<void>) | null = null
  private subscriptions = 0
  private lastPing = 0
  private pingSeq = 0
  private mode: 'listen' | 'poll' = 'listen'
  /** All streams read now, a few at a time. */
  private round: Promise<void> | null = null
  /** A stream could not read what it was told of, or all have to read once more when this round is over. */
  private owed = false
  /** The log knows that the database is away. */
  private isAway = false
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private poller: ReturnType<typeof setInterval> | null = null
  private readonly hubId = Bun.randomUUIDv7().slice(-12)
  private readonly heartbeatMs: number
  private readonly pollMs: number
  private readonly commentMs: number
  private closing = false

  constructor(private readonly o: NotificationStreamsOptions) {
    this.heartbeatMs = o.heartbeatMs ?? 1000
    this.pollMs = o.pollMs ?? 1000
    this.commentMs = o.commentMs ?? STREAM_COMMENT_MS
  }

  /** Open streams of this instance. */
  get size(): number {
    return this.open
  }

  /** True while the streams poll because the listener is lost. */
  get polling(): boolean {
    return this.mode === 'poll'
  }

  /** A new stream for `userId`; refuses past the limits. The stream ends when `signal` aborts, when the same `page` opens another one, or on `close()`. */
  async stream(userId: string, lastEventId: string | null, signal: AbortSignal, hidden: () => readonly string[] = () => [], page?: string): Promise<ReadableStream<Uint8Array>> {
    if (this.closing) throw new ApiError('unavailable', 'The service is shutting down.')
    const nth = ++this.asked
    for (const one of this.ofPage(userId, page)) one.close()
    if ((this.byUser.get(userId)?.size ?? 0) >= STREAMS_PER_USER) throw new ApiError('rate_limited', `At most ${STREAMS_PER_USER} notification streams a person.`, { headers: { 'Retry-After': '30' } })
    if (this.open >= this.o.max) throw new ApiError('unavailable', 'Too many open notification streams on this instance.')
    await this.ensureListening()
    const resumeFrom = lastEventId && ID.test(lastEventId) ? lastEventId : null
    const start = resumeFrom ?? (await this.o.inbox.latestId(userId))

    let controller!: ReadableStreamDefaultController<Uint8Array>
    let comment: ReturnType<typeof setInterval> | null = null
    const sub: Sub = {
      userId,
      page,
      nth,
      lastId: start,
      floor: start,
      sent: new Set(),
      hidden,
      chain: Promise.resolve(),
      closed: false,
      send: (text) => {
        if (sub.closed) return
        try {
          controller.enqueue(ENCODER.encode(text))
        } catch {
          sub.close()
        }
      },
      close: () => {
        if (sub.closed) return
        sub.closed = true
        if (comment) clearInterval(comment)
        this.remove(sub)
        try {
          controller.close()
        } catch {
          // already closed by the client
        }
      },
    }
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c
      },
      cancel: () => sub.close(),
    })
    // the same page may have asked again while this one began: the last one counts
    const others = this.ofPage(userId, page)
    this.add(sub)
    for (const one of others) (one.nth < nth ? one : sub).close()
    signal.addEventListener('abort', () => sub.close(), { once: true })
    // who left while it began would keep their place for ever
    if (signal.aborted) sub.close()
    if (sub.closed) return body
    sub.send(`retry: ${STREAM_RETRY_MS}\n\n`)
    comment = setInterval(() => sub.send(': keep-alive\n\n'), this.commentMs)
    if (resumeFrom) this.enqueue(sub, () => this.goOn(sub))
    else this.enqueue(sub, () => this.sendUnread(sub, start ?? BEFORE_ALL))
    return body
  }

  /** Ends every stream and the listener (shutdown). */
  async close(): Promise<void> {
    this.closing = true
    for (const set of [...this.byUser.values()]) for (const sub of [...set]) sub.close()
    this.stopTimers()
    if (this.unlisten) await this.unlisten().catch(() => {})
    this.unlisten = null
    this.listening = null
  }

  private ofPage(userId: string, page: string | undefined): Sub[] {
    return page === undefined ? [] : [...(this.byUser.get(userId) ?? [])].filter((one) => one.page === page)
  }

  private add(sub: Sub): void {
    let set = this.byUser.get(sub.userId)
    if (!set) this.byUser.set(sub.userId, (set = new Set()))
    set.add(sub)
    this.open += 1
    this.o.metrics?.streamsOpen.set(this.open)
    if (!this.heartbeat) {
      // No ping was sent while no stream was open: the listener gets two beats from now, not from the last ping, or
      // the first stream after a quiet spell would be told to resync at its first beat
      this.lastPing = Date.now()
      this.heartbeat = setInterval(() => void this.beat(), this.heartbeatMs)
    }
  }

  private remove(sub: Sub): void {
    const set = this.byUser.get(sub.userId)
    if (!set?.delete(sub)) return
    if (set.size === 0) this.byUser.delete(sub.userId)
    this.open -= 1
    this.o.metrics?.streamsOpen.set(this.open)
    if (this.open === 0) this.stopTimers()
  }

  private stopTimers(): void {
    if (this.heartbeat) clearInterval(this.heartbeat)
    if (this.poller) clearInterval(this.poller)
    this.heartbeat = null
    this.poller = null
    this.mode = 'listen'
    this.owed = false
  }

  private ensureListening(): Promise<void> {
    this.listening ??= this.o.db
      .listen(NOTIFICATIONS_CHANNEL, (payload) => this.onPayload(payload), {
        onListen: () => {
          this.subscriptions += 1
          this.lastPing = Date.now()
          // A second subscription is a new connection: anything sent meanwhile was not heard.
          if (this.subscriptions > 1) this.recover('reconnected')
        },
      })
      .then((sub) => {
        this.unlisten = () => sub.unlisten()
        this.lastPing = Date.now()
      })
      .catch((err) => {
        this.listening = null
        throw err
      })
    return this.listening
  }

  private onPayload(payload: string): void {
    if (payload.startsWith('ping:')) {
      if (payload.startsWith(`ping:${this.hubId}:`)) {
        this.lastPing = Date.now()
        if (this.mode === 'poll') this.recover('listener_back')
      }
      return
    }
    const sep = payload.indexOf(':')
    const userId = payload.slice(0, sep)
    const id = payload.slice(sep + 1)
    const isMe = id === ME_CHANGED
    const isRead = id === NOTIFICATIONS_READ
    if (!ID.test(userId) || !(isMe || isRead || ID.test(id))) return
    const subs = this.byUser.get(userId)
    if (!subs) return
    if (isMe) {
      for (const sub of subs) sub.send('event: me\ndata: {}\n\n')
      return
    }
    if (isRead) {
      for (const sub of subs) this.enqueue(sub, () => this.sendUnread(sub))
      return
    }
    for (const sub of subs) this.enqueue(sub, () => this.deliver(sub, [id]))
  }

  /** The listener's own ping; two missing in a row: the listener is lost. */
  private async beat(): Promise<void> {
    if (this.owed && this.mode === 'listen') this.everyone(true)
    if (this.mode === 'listen' && this.lastPing > 0 && Date.now() - this.lastPing > 2 * this.heartbeatMs) this.lose()
    this.pingSeq += 1
    await this.o.db.notify(NOTIFICATIONS_CHANNEL, `ping:${this.hubId}:${this.pingSeq}`).catch(() => {})
  }

  private lose(): void {
    if (this.mode === 'poll') return
    this.mode = 'poll'
    this.o.log.warn('Notification listener lost: streams poll every second', { event: 'notification_stream_resync', reason: 'listener_lost', streams: this.open })
    this.broadcastResync()
    this.poller ??= setInterval(() => this.everyone(false), this.pollMs)
  }

  /** The listener works again (or was replaced): resync, then one catch-up read per stream. */
  private recover(reason: 'reconnected' | 'listener_back'): void {
    const wasPolling = this.mode === 'poll'
    this.mode = 'listen'
    if (this.poller) clearInterval(this.poller)
    this.poller = null
    if (this.open === 0) return
    this.o.log.info('Notification listener back: streams resync', { event: 'notification_stream_resync', reason, streams: this.open })
    if (!wasPolling) this.broadcastResync()
    this.everyone(true)
  }

  /** Every stream reads what it may have missed. `alwaysCount`: and tells how many are unread, which a poll does only after something new. */
  private everyone(alwaysCount: boolean): void {
    if (this.round) {
      // the next poll comes by itself
      this.owed ||= alwaysCount
      return
    }
    this.owed = false
    let isAway = false
    const waiting = [...this.byUser.values()].flatMap((set) => [...set])
    const reader = async () => {
      for (let sub = waiting.pop(); sub && !isAway; sub = waiting.pop()) {
        const one = sub
        await this.inTurn(one, async () => void (await this.catchUp(one, alwaysCount))).catch((err) => {
          isAway = this.failed(err) || isAway
        })
      }
    }
    this.round = Promise.all(Array.from({ length: STREAM_READS_AT_ONCE }, reader)).then(() => {
      this.round = null
      if (isAway) return
      this.isAway = false
      if (this.owed) this.everyone(true)
    })
  }

  private broadcastResync(): void {
    for (const set of this.byUser.values()) for (const sub of set) sub.send('event: resync\ndata: {}\n\n')
  }

  private inTurn(sub: Sub, fn: () => Promise<void>): Promise<void> {
    const done = sub.chain.then(() => (sub.closed ? undefined : fn()))
    sub.chain = done.catch(() => {})
    return done
  }

  private enqueue(sub: Sub, fn: () => Promise<void>): void {
    this.inTurn(sub, fn).catch((err) => this.failed(err))
  }

  /** True when the database is away: whoever reads next would hear the same, and every stream reads again when it is back. */
  private failed(err: unknown): boolean {
    const isAway = err instanceof DbUnavailableError
    if (!isAway || !this.isAway) this.o.log.warn('Notification stream read failed', { event: 'notification_stream_failed', streams: isAway ? this.open : 1, err })
    if (isAway) this.owed = this.isAway = true
    return isAway
  }

  private async deliver(sub: Sub, ids: string[]): Promise<void> {
    const items = await this.o.inbox.newer(sub.userId, { ids, limit: ids.length, hidden: sub.hidden() })
    await this.write(sub, items)
  }

  /**
   * Rows the stream has not sent, from `STREAM_CATCH_UP_SLACK_MS` before the newest one it sent (never below where it
   * started), at most `STREAM_CATCH_UP` new ones; the unread count after them (always, unless `alwaysCount` is false).
   */
  /** A stream that begins where the one before ended. What is more than it can bring, the page reads itself: its list would end with the newest that was sent. */
  private async goOn(sub: Sub): Promise<void> {
    if (await this.catchUp(sub)) return
    const latest = await this.o.inbox.latestId(sub.userId)
    sub.lastId = sub.floor = latest ?? sub.floor
    sub.send('event: resync\ndata: {}\n\n')
    await this.sendUnread(sub, sub.floor ?? undefined)
  }

  /** Sends what it has not sent yet, and answers whether that is all there is. */
  private async catchUp(sub: Sub, alwaysCount = true): Promise<boolean> {
    const slack = sub.lastId && sub.lastId !== sub.floor ? uuidV7Floor(sub.lastId, STREAM_CATCH_UP_SLACK_MS) : null
    let afterId = sub.floor && (!slack || sub.floor > slack) ? sub.floor : slack
    const fresh: NotificationItem[] = []
    let isAll = false
    for (let page = 0; page < CATCH_UP_PAGES && fresh.length < STREAM_CATCH_UP; page += 1) {
      const items = await this.o.inbox.newer(sub.userId, { afterId, limit: STREAM_CATCH_UP, hidden: sub.hidden() })
      fresh.push(...items.filter((i) => !sub.sent.has(i.id)))
      isAll = items.length < STREAM_CATCH_UP
      if (isAll) break
      afterId = items.at(-1)!.id
    }
    await this.write(sub, fresh.slice(0, STREAM_CATCH_UP), alwaysCount)
    return isAll && fresh.length <= STREAM_CATCH_UP
  }

  private async write(sub: Sub, items: NotificationItem[], alwaysCount = false): Promise<void> {
    let sent = 0
    for (const i of items) {
      // a row the stream sent already (a NOTIFY and a catch-up of the same row)
      if (sub.sent.has(i.id)) continue
      sub.send(`id: ${i.id}\nevent: notification\ndata: ${JSON.stringify(itemJson(i))}\n\n`)
      sub.sent.add(i.id)
      if (sub.sent.size > STREAM_SENT_MEMORY) sub.sent.delete(sub.sent.values().next().value!)
      if (!sub.lastId || i.id > sub.lastId) sub.lastId = i.id
      sent += 1
    }
    if (sent > 0 || alwaysCount) await this.sendUnread(sub)
  }

  private async sendUnread(sub: Sub, id?: string): Promise<void> {
    const count = await this.o.inbox.unreadCount(sub.userId, undefined, sub.hidden())
    sub.send(`${id === undefined ? '' : `id: ${id}\n`}event: unread\ndata: ${JSON.stringify({ count })}\n\n`)
  }
}
