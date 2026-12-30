/**
 * The answers of a chat while they are written, as Server-Sent Events: the open streams of this instance, whatever chat they are of.
 * events.ts says how such a stream behaves, and has the chats of Specs; studio/assistant/events.ts has those of Studio's assistant.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Gauge } from '../../observability/metrics.ts'

export const CHAT_EVENTS_POLL_MS = 5_000
export const CHAT_EVENTS_HEARTBEAT_MS = 25_000
/** Open streams of one person on one instance (step 11). */
export const CHAT_STREAMS_PER_PERSON = 5
/** `Last-Event-ID` of a stream: `<messageId>:<seq>`. */
export const CHAT_EVENT_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([0-9]{1,9})$/i
const utf8 = new TextEncoder()

interface Position {
  messageId: string
  seq: number
  /** The text the page has; null when not known (sent whole again). */
  text: string | null
  /** What went with the text when it was last sent (`extra` of the source, each part as JSON). */
  extra?: Readonly<Record<string, string>>
  /** `done` was sent (or the page had the answer final). */
  done: boolean
}

/** An answer as a stream sends it. */
export interface StreamedAnswer {
  id: string
  seq: number
  status: string
  text: string
}

/** Something else that happened in an answer (LIV-1: a step, the agent's list), at a `seq` of its own. */
export interface StreamedEvent {
  event: string
  seq: number
  data: unknown
}

/** What a stream reads of a chat: see `AnswerSource.read`. */
export interface ReadAnswers<A extends StreamedAnswer> {
  answers: A[]
  done: (answer: A) => unknown
  events?: ReadonlyMap<string, readonly StreamedEvent[]>
  extra?: (answer: A) => Record<string, unknown> | null
}

/** Where the answers of a chat stand: the chats of Specs (events.ts), and those of Studio's assistant (STU-3). */
export interface AnswerSource<A extends StreamedAnswer> {
  /** What the log calls the streams, such as `specs.agent_chat`. */
  name: string
  /** `<chatId>:<messageId>:<seq>` is notified here when an answer grew or ended. */
  channel: string
  /** 404 for a chat that is not the person's own, or that is deleted. */
  own(tx: OrgTx, chatId: string, userId: string): Promise<{ id: string }>
  latest(tx: OrgTx, chatId: string): Promise<A | null>
  /**
   * The answer that the page follows, while it has not ended for the page yet, and the newest one. `done`: what the event `done` of an
   * answer carries. `events`: what else happened in each answer after `at` (from its beginning, for one the page does not follow yet) and
   * up to the `seq` it is read at, in order. Null: the chat is gone, or the person may not read it any more.
   */
  read(tx: OrgTx, chat: { id: string; userId: string }, at: { messageId: string; seq: number; done: boolean } | null): Promise<ReadAnswers<A> | null>
  /**
   * What a `delta` carries besides the text: each part of it is sent when it changed, also without new text. Null: nothing. An `extra` that `read`
   * answers takes its place: one that depends on who reads.
   */
  extra(answer: A): Record<string, unknown> | null
}

interface Stream {
  orgId: string
  chatId: string
  userId: string
  /** SGN-7: whether it was opened as one that a role on a part of the project is enough for. */
  areas: boolean
  at: Position | null
  send(text: string): void
  end(): void
  closed: boolean
  reading: Promise<void> | null
  again: boolean
  timers: Array<ReturnType<typeof setInterval>>
}

export interface AnswerStreamsDeps {
  db: Db
  logger: Logger
  /** Counts the open streams. */
  connections?: Pick<Gauge, 'inc' | 'dec'>
  pollMs?: number
  heartbeatMs?: number
  maxPerPerson?: number
}

/** 429 `rate_limited`: the person has CHAT_STREAMS_PER_PERSON chat streams open on this instance. */
export class TooManyChatStreams extends ApiError {
  constructor(max: number) {
    super('rate_limited', 'Too many open answer streams.', { details: { limit: 'agent_chat_streams', max } })
  }
}

const eventMessage = (event: string, id: string, data: unknown) => `event: ${event}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`

/**
 * The place of the text among the events after `from` and up to `to`: the last `seq` that none of them has. Text that grew took one;
 * null when every one is an event's, and then the page has the text as it is.
 */
export function seqOfText(from: number, to: number, events: ReadonlyArray<{ seq: number }>): number | null {
  const taken = new Set(events.map((e) => e.seq))
  for (let seq = to; seq > from; seq--) if (!taken.has(seq)) return seq
  return null
}

/** The open answer streams of this instance, and the one listener that wakes them. */
export class AnswerStreams<A extends StreamedAnswer> {
  private readonly byChat = new Map<string, Set<Stream>>()
  private readonly perPerson = new Map<string, number>()
  private listening: Promise<void> | null = null
  private unlisten: (() => Promise<void>) | null = null
  private closed = false

  constructor(
    private readonly deps: AnswerStreamsDeps,
    private readonly source: AnswerSource<A>,
  ) {}

  /** Open streams of a chat, or of the instance (tests). */
  openStreams(chatId?: string): number {
    if (chatId) return this.byChat.get(chatId)?.size ?? 0
    let n = 0
    for (const set of this.byChat.values()) n += set.size
    return n
  }

  /** A new stream of `userId`'s chat (404 for another person's or a deleted one). Throws `TooManyChatStreams`. */
  async open(tx: OrgTx, input: { chatId: string; userId: string; after: string | null }): Promise<ReadableStream<Uint8Array>> {
    if (this.closed) throw new ApiError('unavailable', 'The server is shutting down.')
    const max = this.deps.maxPerPerson ?? CHAT_STREAMS_PER_PERSON
    if ((this.perPerson.get(input.userId) ?? 0) >= max) throw new TooManyChatStreams(max)
    const chat = await this.source.own(tx, input.chatId, input.userId)
    // an open stream hears every notification from now on (a failed listen leaves the 5 s reads)
    await this.listen()
    const m = input.after ? CHAT_EVENT_ID.exec(input.after) : null
    let at: Position | null = null
    let first = Boolean(m)
    if (m) at = { messageId: (m[1] as string).toLowerCase(), seq: Number(m[2]), text: null, done: false }
    else {
      // a new stream: a streaming answer is sent at once; finished ones are the page's already
      const latest = await this.source.latest(tx, chat.id)
      if (latest && latest.status === 'streaming') first = true
      else if (latest) at = { messageId: latest.id, seq: latest.seq, text: null, done: true }
    }
    if ((this.perPerson.get(input.userId) ?? 0) >= max) throw new TooManyChatStreams(max)
    this.perPerson.set(input.userId, (this.perPerson.get(input.userId) ?? 0) + 1)
    this.deps.connections?.inc()
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null
    const stream: Stream = {
      orgId: tx.orgId,
      chatId: chat.id,
      userId: input.userId,
      areas: tx.areasOf === input.userId,
      at,
      closed: false,
      reading: null,
      again: false,
      timers: [],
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
          // already closed by the client
        }
        this.drop(stream)
      },
    }
    const set = this.byChat.get(chat.id) ?? new Set<Stream>()
    set.add(stream)
    this.byChat.set(chat.id, set)
    stream.timers.push(setInterval(() => void this.read(stream), this.deps.pollMs ?? CHAT_EVENTS_POLL_MS))
    stream.timers.push(setInterval(() => stream.send(': heartbeat\n\n'), this.deps.heartbeatMs ?? CHAT_EVENTS_HEARTBEAT_MS))
    return new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c
        c.enqueue(utf8.encode('retry: 3000\n: connected\n\n'))
        if (first) void this.read(stream)
      },
      cancel: () => this.drop(stream),
    })
  }

  private drop(stream: Stream): void {
    if (stream.closed) return
    stream.closed = true
    for (const t of stream.timers) clearInterval(t)
    const set = this.byChat.get(stream.chatId)
    set?.delete(stream)
    if (set && set.size === 0) this.byChat.delete(stream.chatId)
    const n = (this.perPerson.get(stream.userId) ?? 1) - 1
    if (n <= 0) this.perPerson.delete(stream.userId)
    else this.perPerson.set(stream.userId, n)
    this.deps.connections?.dec()
  }

  private listen(): Promise<void> {
    this.listening ??= this.deps.db
      .listen(this.source.channel, (payload) => this.notified(payload))
      .then((sub) => {
        this.unlisten = () => sub.unlisten()
      })
      .catch((err: unknown) => {
        this.deps.logger.warn('Answer streams cannot listen; they read every 5 s', {
          event: `${this.source.name}.listen_failed`,
          error_message: err instanceof Error ? err.message.slice(0, 300) : 'error',
        })
        this.listening = null
      })
    return this.listening
  }

  private notified(payload: string): void {
    const m = /^([0-9a-f-]{36}):([0-9a-f-]{36}):([0-9]{1,9})$/i.exec(payload)
    if (!m) return
    const messageId = (m[2] as string).toLowerCase()
    const seq = Number(m[3])
    for (const stream of this.byChat.get((m[1] as string).toLowerCase()) ?? []) {
      if (stream.at && stream.at.messageId === messageId && stream.at.seq >= seq) continue
      void this.read(stream)
    }
  }

  /** Reads and sends what changed (one read at a time; a call during a read reads once more). */
  private read(stream: Stream): Promise<void> {
    if (stream.closed) return Promise.resolve()
    if (stream.reading) {
      stream.again = true
      return stream.reading
    }
    stream.reading = (async () => {
      try {
        do {
          stream.again = false
          await this.readOnce(stream)
        } while (stream.again && !stream.closed)
      } catch (err) {
        this.deps.logger.warn('Answer stream read failed (read again in 5 s)', { event: `${this.source.name}.stream_read_failed`, chat_id: stream.chatId, error: err instanceof Error ? err.name : 'error' })
      } finally {
        stream.reading = null
      }
    })()
    return stream.reading
  }

  private async readOnce(stream: Stream): Promise<void> {
    const out = await this.deps.db.withOrg(
      stream.orgId,
      (tx) => this.source.read(tx, { id: stream.chatId, userId: stream.userId }, stream.at),
      { userId: stream.userId, areas: stream.areas, name: `${this.source.name}.stream_read` },
    )
    if (stream.closed) return
    if (!out) {
      // the chat was deleted or the person lost the project: the stream ends, a reconnect answers 404
      stream.end()
      return
    }
    for (const a of out.answers) this.sendAnswer(stream, a, out, out.events?.get(a.id) ?? [])
  }

  private sendAnswer(stream: Stream, a: A, out: Pick<ReadAnswers<A>, 'done' | 'extra'>, events: readonly StreamedEvent[]): void {
    const at = stream.at && stream.at.messageId === a.id ? stream.at : null
    if (at?.done) return
    // an answer older than the one the page follows is not sent (a new stream after it ended)
    if (!at && stream.at && stream.at.messageId > a.id) return
    const send = (event: string, seq: number, data: unknown) => stream.send(eventMessage(event, `${a.id}:${seq}`, data))
    // what is sent goes up in `seq`: a page that comes back names the last one it got, and has all before it
    const others = events.filter((e) => e.seq > (at?.seq ?? 0) && e.seq <= a.seq)
    if (a.status === 'streaming') {
      if (at && at.seq >= a.seq) return
      // a text that does not begin with what the page has began again (a request to the model that was cut off): sent whole
      const goesOn = a.text.startsWith(at?.text ?? '')
      const offset = goesOn ? (at?.text?.length ?? 0) : 0
      const all = Object.entries((out.extra ?? this.source.extra)(a) ?? {}).map(([name, value]) => ({ name, value, json: JSON.stringify(value) }))
      const more = Object.fromEntries(all.filter((x) => x.json !== at?.extra?.[x.name]).map((x) => [x.name, x.value]))
      const extra = { ...at?.extra, ...Object.fromEntries(all.map((x) => [x.name, x.json])) }
      const hasMoved = Object.keys(more).length > 0
      const seq = a.text.length > offset || !goesOn || !at || hasMoved ? seqOfText(at?.seq ?? -1, a.seq, others) : null
      const delta = () => seq !== null && send('delta', seq, { messageId: a.id, seq, offset, text: a.text.slice(offset), ...more })
      const after = seq === null ? others.length : others.findIndex((e) => e.seq > seq)
      for (const e of after < 0 ? others : others.slice(0, after)) send(e.event, e.seq, e.data)
      delta()
      for (const e of after < 0 ? [] : others.slice(after)) send(e.event, e.seq, e.data)
      stream.at = { messageId: a.id, seq: a.seq, text: a.text, extra, done: false }
      return
    }
    if (at && at.seq >= a.seq) {
      stream.at = { ...at, done: true }
      return
    }
    for (const e of others) send(e.event, e.seq, e.data)
    send('done', a.seq, out.done(a))
    stream.at = { messageId: a.id, seq: a.seq, text: a.text, done: true }
  }

  /** Ends every stream (shutdown). */
  async close(): Promise<void> {
    this.closed = true
    for (const set of [...this.byChat.values()]) for (const s of [...set]) s.end()
    await this.unlisten?.().catch(() => undefined)
  }
}
