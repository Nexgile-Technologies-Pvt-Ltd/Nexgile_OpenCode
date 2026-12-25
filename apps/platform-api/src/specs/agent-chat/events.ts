/**
 * The answer stream of a chat (SAG-09 step 2): `GET /api/v1/orgs/:orgId/agent-chats/:chatId/events`, Server-Sent
 * Events for the chat's owner (anyone else gets 404, as for every chat route).
 *
 * - `event: delta` `{ messageId, seq, offset, text }`: the text of a streaming answer from `offset` (0 when the stream
 *   does not know what the page has: a new stream, a reconnect, a new answer), then `event: done` `{ message }` once
 *   the answer ended (its citations, proposals, cost and status, and AGT-2.4's `changes`). The SSE `id` is
 *   `<messageId>:<seq>`.
 * - RPO-5.1: a delta also carries `codeRead` when what the answer read of the code changed (a repository is opened);
 *   its text may then be empty.
 * - Delivery: the instance that holds a turn writes its text with `seq` + 1 and notifies `agent_chat` with
 *   `<chatId>:<messageId>:<seq>` in the same transaction (turns.ts; finishing does the same, service.ts). Each instance
 *   listens once and wakes the chat's streams, which read the row; every stream also reads every 5 s (notifications
 *   are hints, PLT-02), so a lost notification only delays text.
 * - Resume: `Last-Event-ID` (or `?lastEventId=`) `<messageId>:<seq>`: an answer at a later `seq` is sent again whole
 *   (offset 0), then `done` when it ended; an answer at that `seq` already is not sent again. A new stream sends the
 *   text of an answer that streams now (offset 0) and nothing of finished ones (the page read them with the chat). The web
 *   app names the answer it follows from its first stream on, so one that ended before the stream was open is not missed.
 * - A heartbeat comment every 25 s; at most 5 open streams per person on an instance (the 6th answers 429
 *   `rate_limited`). Each read checks the chat again: a chat deleted, or no longer the person's project, ends the stream.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Gauge } from '../../observability/metrics.ts'
import type { AgentChatTurnChange } from '@nexgile/platform-client'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { turnChanges } from './changes.ts'
import { AGENT_CHAT_CHANNEL, messageJson, ownChat, readChat, readMessage, type AgentChatMessageRow } from './store.ts'

export const CHAT_EVENTS_POLL_MS = 5_000
export const CHAT_EVENTS_HEARTBEAT_MS = 25_000
/** Open streams of one person on one instance (step 11). */
export const CHAT_STREAMS_PER_PERSON = 5
/** `Last-Event-ID` of this stream. */
export const CHAT_EVENT_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([0-9]{1,9})$/i
const utf8 = new TextEncoder()

interface Position {
  messageId: string
  seq: number
  /** The text the page has; null when not known (sent whole again). */
  text: string | null
  /** RPO-5.1: what the answer had read of the code when it was last sent (JSON; null: nothing sent). */
  codeRead?: string | null
  /** `done` was sent (or the page had the answer final). */
  done: boolean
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

export interface AgentChatStreamsDeps {
  db: Db
  logger: Logger
  /** `specs_agent_chat_sse_connections`. */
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

const eventMessage = (event: 'delta' | 'done', id: string, data: unknown) => `event: ${event}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`

/** The open answer streams of this instance, and the one listener that wakes them. */
export class AgentChatStreams {
  private readonly byChat = new Map<string, Set<Stream>>()
  private readonly perPerson = new Map<string, number>()
  private listening: Promise<void> | null = null
  private unlisten: (() => Promise<void>) | null = null
  private closed = false

  constructor(private readonly deps: AgentChatStreamsDeps) {}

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
    const chat = await ownChat(tx, input.chatId, input.userId)
    // an open stream hears every notification from now on (a failed listen leaves the 5 s reads)
    await this.listen()
    const m = input.after ? CHAT_EVENT_ID.exec(input.after) : null
    let at: Position | null = null
    let first = Boolean(m)
    if (m) at = { messageId: (m[1] as string).toLowerCase(), seq: Number(m[2]), text: null, done: false }
    else {
      // a new stream: a streaming answer is sent at once; finished ones are the page's already
      const latest = await latestAnswer(tx, chat.id)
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
      .listen(AGENT_CHAT_CHANNEL, (payload) => this.notified(payload))
      .then((sub) => {
        this.unlisten = () => sub.unlisten()
      })
      .catch((err: unknown) => {
        this.deps.logger.warn('Answer streams cannot listen; they read every 5 s', {
          event: 'specs.agent_chat.listen_failed',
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
        this.deps.logger.warn('Answer stream read failed (read again in 5 s)', { event: 'specs.agent_chat.stream_read_failed', chat_id: stream.chatId, error: err instanceof Error ? err.name : 'error' })
      } finally {
        stream.reading = null
      }
    })()
    return stream.reading
  }

  private async readOnce(stream: Stream): Promise<void> {
    const out = await this.deps.db.withOrg(
      stream.orgId,
      async (tx) => {
        const chat = await readChat(tx, stream.chatId)
        if (!chat || chat.deletedAt || chat.userId !== stream.userId) return null
        const project = await findLiveProject(tx, chat.projectId)
        const allowed = project ? (await allowedSpecsActions(tx, { userId: stream.userId }, project)).allowed : []
        if (!allowed.includes('project.view')) return null
        // the answer the page follows (when it did not end for the page yet), then the newest
        const answers: AgentChatMessageRow[] = []
        if (stream.at && !stream.at.done) {
          const followed = await readMessage(tx, stream.at.messageId)
          if (followed && followed.chatId === chat.id && followed.role === 'agent') answers.push(followed)
        }
        const latest = await latestAnswer(tx, chat.id)
        if (latest && !answers.some((a) => a.id === latest.id)) answers.push(latest)
        // AGT-2.4: what an answer that ended changed goes with its `done`, read only while `done` is still to be sent
        const ending = answers.filter((a) => a.status !== 'streaming' && !(stream.at?.messageId === a.id && stream.at.done))
        const changes = ending.length > 0 ? await turnChanges(tx, chat.id, ending.map((a) => a.id)) : new Map<string, AgentChatTurnChange[]>()
        return { answers, changes }
      },
      { userId: stream.userId, areas: stream.areas, name: 'specs.agent_chat.stream_read' },
    )
    if (stream.closed) return
    if (!out) {
      // the chat was deleted or the person lost the project: the stream ends, a reconnect answers 404
      stream.end()
      return
    }
    for (const a of out.answers) this.sendAnswer(stream, a, out.changes.get(a.id))
  }

  private sendAnswer(stream: Stream, a: AgentChatMessageRow, changes?: readonly AgentChatTurnChange[]): void {
    const at = stream.at && stream.at.messageId === a.id ? stream.at : null
    if (at?.done) return
    // an answer older than the one the page follows is not sent (a new stream after it ended)
    if (!at && stream.at && stream.at.messageId > a.id) return
    const id = `${a.id}:${a.seq}`
    if (a.status === 'streaming') {
      if (at && at.seq >= a.seq) return
      // a text that does not begin with what the page has began again (a request to the model that was cut off): sent whole
      const goesOn = a.text.startsWith(at?.text ?? '')
      const offset = goesOn ? (at?.text?.length ?? 0) : 0
      const codeRead = a.codeRead ? JSON.stringify(a.codeRead) : null
      const codeMoved = codeRead !== null && codeRead !== (at?.codeRead ?? null)
      if (a.text.length > offset || !goesOn || !at || codeMoved) {
        stream.send(eventMessage('delta', id, { messageId: a.id, seq: a.seq, offset, text: a.text.slice(offset), ...(codeMoved ? { codeRead: a.codeRead } : {}) }))
      }
      stream.at = { messageId: a.id, seq: a.seq, text: a.text, codeRead, done: false }
      return
    }
    if (at && at.seq >= a.seq) {
      stream.at = { ...at, done: true }
      return
    }
    stream.send(eventMessage('done', id, { message: messageJson(a, changes) }))
    stream.at = { messageId: a.id, seq: a.seq, text: a.text, done: true }
  }

  /** Ends every stream (shutdown). */
  async close(): Promise<void> {
    this.closed = true
    for (const set of [...this.byChat.values()]) for (const s of [...set]) s.end()
    await this.unlisten?.().catch(() => undefined)
  }
}

/** The chat's newest answer, or null. */
async function latestAnswer(tx: OrgTx, chatId: string): Promise<AgentChatMessageRow | null> {
  const rows = await tx.named('specs.agent_chat.latest_answer')<{ id: string }>`
    select id from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${chatId} and role = 'agent' order by created_at desc, id desc limit 1`
  return rows[0] ? readMessage(tx, rows[0].id) : null
}
