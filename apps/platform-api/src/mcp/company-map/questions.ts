/**
 * A question to the company's systems while it runs (USE-8): `data_ask` is answered as a stream, so that its caller hears how far it is, and can stop it.
 *
 * - A client that sends a `progressToken` hears at least every five seconds who has answered and who is being asked. For every other one the stream says that it is still there.
 * - It stops when the client closes the stream, and when it sends `notifications/cancelled`, which comes as a request of its own, and maybe to another instance of this program. The systems are told to
 *   stop too. The ids of requests are the client's own, and two windows of one app count alike: a word to stop counts for the question that came from the same address, or for the
 *   only one that fits, because a way out can have several addresses. Where nobody knows which one is meant, none is stopped.
 * - It stops when the person took the right of the app back while it ran.
 * - Each caller asks four questions at once, and the others wait in line. They take no place of its other calls.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { MAP_MCP_LIMITS } from '@nexgile/platform-client/company-map-mcp-tools'
import type { Db } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { InflightLimiter } from '../inflight.ts'
import type { MapCaller } from './access.ts'

export const CANCEL_CHANNEL = 'mcp_questions'
/** Questions of one caller at once, and how long and how many wait for a place. */
export const QUESTIONS_AT_ONCE = 4
const WAIT_MS = 60_000
const WAITING = 64
/** So often a connection without news says that it is still there: the server closes one that is silent for 40 seconds. */
const ALIVE_MS = 10_000

/** Who asked, as far as a word to stop can name it. */
export interface Asker {
  caller: string
  ip: string | null
  userAgent: string | null
}
const digest = (of: unknown): string => new Bun.CryptoHasher('sha256').update(JSON.stringify(of)).digest('hex')
const keyOf = ({ caller, userAgent }: Asker, requestId: string | number): string => digest([caller, userAgent, typeof requestId, requestId])

export interface Question {
  id: string | number
  progressToken: string | number | null
}
/** The question of a request, when it is one and nothing else. */
export function questionIn(body: unknown, tool: string): Question | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const { id, params } = body as { id?: unknown; params?: { name?: unknown; _meta?: { progressToken?: unknown } } }
  if (params?.name !== tool || (typeof id !== 'string' && typeof id !== 'number')) return null
  const token = params._meta?.progressToken
  return { id, progressToken: typeof token === 'string' || typeof token === 'number' ? token : null }
}
/** The requests that a body says are not wanted any more. */
export const cancelledIn = (messages: readonly unknown[]): Array<string | number> =>
  messages.flatMap((message) => {
    const { method, params } = (typeof message === 'object' && message !== null ? message : {}) as { method?: unknown; params?: { requestId?: unknown } }
    const id = method === 'notifications/cancelled' ? params?.requestId : undefined
    return typeof id === 'string' || typeof id === 'number' ? [id] : []
  })

export interface RunningQuestion {
  asks: NonNullable<MapCaller['asks']>
  /** The stream of the answer, from the moment that the server of this request is there. */
  stream(body: ReadableStream<Uint8Array>, server: McpServer): ReadableStream<Uint8Array>
  /** It is over without a stream. */
  end(): void
}
interface Deps {
  db: Pick<Db, 'listen' | 'notify'>
  log: Pick<Logger, 'warn'>
}

export class McpQuestions {
  private readonly places = new InflightLimiter(QUESTIONS_AT_ONCE, WAIT_MS, WAITING)
  private readonly running = new Map<string, Set<{ from: string; stop: AbortController }>>()
  private listening: Promise<unknown> | null = null

  constructor(private readonly deps: Deps, private readonly tellMs: number = MAP_MCP_LIMITS.tellSeconds * 1000) {}

  /** Questions that run or wait here. */
  get count(): number {
    return [...this.running.values()].reduce((sum, those) => sum + those.size, 0)
  }

  /** `stands`: whether the sign-in still holds. */
  begin(asker: Asker, { id, progressToken }: Question, stands: () => Promise<boolean>): RunningQuestion {
    void this.listen()
    const key = keyOf(asker, id)
    const stop = new AbortController()
    const one = { from: digest(asker.ip), stop }
    this.running.set(key, (this.running.get(key) ?? new Set()).add(one))
    const began = performance.now()
    let [words, told, last, isOver] = ['The question is being looked at.', '', 0, false]
    let server: McpServer | null = null

    const send = (): void => {
      if (progressToken === null || server === null || isOver) return
      // it may never be the same twice
      const progress = Math.max(Math.round((performance.now() - began) / 100) / 10, last + 0.1)
      last = Math.round(progress * 10) / 10
      told = words
      void server.server.notification({ method: 'notifications/progress', params: { progressToken, progress: last, message: words } }, { relatedRequestId: id }).catch(() => undefined)
    }
    const look = setInterval(() => {
      send()
      void stands().then((isSo) => { if (!isSo) stop.abort(new Error('the sign-in does not hold any more')) })
        // the database is away for a moment: the question looks itself whether its answer may be given
        .catch(() => undefined)
    }, this.tellMs)
    const end = (): void => {
      if (isOver) return
      isOver = true
      clearInterval(look)
      const those = this.running.get(key)
      those?.delete(one)
      if (those?.size === 0) this.running.delete(key)
      void server?.close().catch(() => undefined)
    }

    return {
      asks: {
        signal: stop.signal,
        place: (waits) => {
          if (this.places.running(asker.caller) >= QUESTIONS_AT_ONCE) waits()
          return this.places.acquire(asker.caller, stop.signal)
        },
        tell: (message) => { words = message; if (words !== told) send() },
      },
      stream: (body, of) => {
        server = of
        send()
        return aliveStream(body, { done: end, gone: () => { stop.abort(new Error('the caller went away')); end() } })
      },
      end,
    }
  }

  /** The client does not want this answer any more. Another instance can have the question. */
  async cancel(asker: Asker, ids: readonly (string | number)[]): Promise<void> {
    for (const id of ids) {
      const [key, from] = [keyOf(asker, id), digest(asker.ip)]
      if (this.stop(key, from, 'same address')) continue
      await this.deps.db.notify(CANCEL_CHANNEL, `${key} ${from}`).catch((err: unknown) => this.deps.log.warn('A word to stop a question could not be passed on', { event: 'mcp.question_cancel_failed', err }))
    }
  }

  /** Whether one was stopped. */
  private stop(key: string, from: string, which: 'same address' | 'or the only one'): boolean {
    const those = [...(this.running.get(key) ?? [])]
    const same = those.filter((one) => one.from === from)
    const meant = same.length === 0 && which === 'or the only one' ? those : same
    if (meant.length !== 1) return false
    meant[0]!.stop.abort(new Error('the caller gave up'))
    return true
  }

  private async listen(): Promise<void> {
    this.listening ??= this.deps.db.listen(CANCEL_CHANNEL, (word) => { const [key = '', from = ''] = word.split(' '); this.stop(key, from, 'or the only one') })
    await this.listening.catch((err: unknown) => {
      // a client that closes its stream is heard all the same, and the next question tries again
      this.listening = null
      this.deps.log.warn('Words to stop a question are not heard from other instances', { event: 'mcp.question_cancel_not_heard', err })
    })
  }
}

const ALIVE = new TextEncoder().encode(': still working\n\n')
/** The stream with a word now and then, and somebody who hears that it ended or that nobody reads it any more. */
export function aliveStream(body: ReadableStream<Uint8Array>, { done, gone }: { done: () => void; gone: () => void }, everyMs: number = ALIVE_MS): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let alive: ReturnType<typeof setInterval> | undefined
  return new ReadableStream<Uint8Array>({
    start(to) {
      const close = (how: () => void): void => { clearInterval(alive); done(); try { how() } catch { /* whoever read it is gone */ } }
      alive = setInterval(() => { try { to.enqueue(ALIVE) } catch { clearInterval(alive) } }, everyMs)
      // not awaited: the stream is given at once
      void (async () => {
        for (;;) {
          const { done: isDone, value } = await reader.read()
          if (isDone) return close(() => to.close())
          to.enqueue(value)
        }
      })().catch((error: unknown) => close(() => to.error(error)))
    },
    cancel(reason) {
      clearInterval(alive)
      gone()
      return reader.cancel(reason)
    },
  })
}
