/**
 * The lines of computers that let the cloud use a folder (CLI-7, `@nexgile/platform-client/computer-line`). The app on the computer holds one WebSocket open, to one
 * copy of platform-api. A call that arrives at another copy goes there over the internal listener, as lines of JSON, with a token that the platform's own key signed a
 * moment ago for this purpose (as between the copies of the code index, code-index/hosted/search/copies.ts). `computers.line_*` says which copy it is.
 *
 * Who may call is not asked here but in `service.ts`, by the copy that the workspace asked. What passes through is held in memory only while it passes.
 */
import { createLocalJWKSet, jwtVerify } from 'jose'
import { COMPUTER_LINE, type ComputerCaller, type ComputerDo, FromComputer, type ToComputer } from '@nexgile/platform-client/computer-line'
import { COMPUTER_CALL_BYTES, type ComputerCallNo, RunnerComputerLine } from '@nexgile/platform-client/internal'
import { z } from 'zod'
import type { PlatformConfig } from '../../config.ts'
import { bearerToken } from '../../http/middleware/authenticate.ts'
import type { Logger } from '../../observability/logger.ts'
import type { KeyServices } from '../keys/index.ts'
import { peerAddress, tlsOf } from '../own-machines/peers.ts'
import { type ComputerRow, isThere } from './store.ts'

export const COMPUTER_PEER_PATH = '/internal/v1/computers/ask'
const TYP = 'nexgile-computers-copy+jwt'
const AUDIENCE = 'nexgile-computers-copy'
const TOKEN_SECONDS = 60
/** The other copy answers with a first line at once, or it is not there. */
const PEER_MS = 5_000
/** Within this time a computer says that a call arrived, and then every few seconds that it is still at it. */
export const QUIET_MS = 12_000

export interface Asked {
  id: string
  what: ComputerDo
  from: ComputerCaller
  /** base64 */
  content?: string
}

type Said = Exclude<FromComputer, { t: 'hello' | 'pong' }>

/** A line that this copy holds. */
export interface HeldLine {
  orgId: string
  computerId: string
  lineId: string
  /** Waits while the computer reads more slowly than this sends. */
  send(message: ToComputer): Promise<void>
  close(code: number, reason: string): void
  /** What came for each call that is under way; null: the line is gone. */
  readonly under: Map<string, (said: Said | null) => void>
}

const Ask = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('close'), orgId: z.uuid(), computerId: z.uuid(), lineId: z.uuid(), code: z.number().int(), reason: z.string().max(100) }),
  z.strictObject({ do: z.literal('call'), orgId: z.uuid(), computerId: z.uuid(), lineId: z.uuid(), asked: z.custom<Asked>((value) => typeof value === 'object' && value !== null) }),
])
type Ask = z.infer<typeof Ask>

type At = Pick<ComputerRow, 'orgId' | 'id' | 'lineId' | 'lineAddress'>
const notAsked = (why: ComputerCallNo): RunnerComputerLine => ({ line: 'not_asked', why })

export interface HubOptions {
  config: Pick<PlatformConfig, 'internalHost' | 'internalTls' | 'ownMachines' | 'publicUrl'>
  keys: Pick<KeyServices, 'signWithPlatformKey' | 'signing'>
  logger: Logger
  now(): number
  quietMs?: number
}

export class ComputerHub {
  private readonly held = new Map<string, HeldLine>()
  private port: number | null = null

  private readonly quietMs: number

  constructor(private readonly o: HubOptions) {
    this.quietMs = o.quietMs ?? QUIET_MS
  }

  /** The internal listener runs: from now on another copy finds this one. */
  serve(port: number): void {
    this.port = port
  }

  /** Where the other copies find this one; empty: nowhere (a process without an internal listener). */
  get address(): string {
    return this.port === null ? '' : peerAddress(this.o.config, this.port).replace(/^ws/, 'http')
  }

  // ---- the lines of this copy ----

  hold(line: HeldLine): void {
    const before = this.held.get(line.computerId)
    this.held.set(line.computerId, line)
    before?.close(COMPUTER_LINE_NEWER, 'newer')
  }

  letGo(line: Pick<HeldLine, 'computerId' | 'lineId'>): void {
    if (this.held.get(line.computerId)?.lineId === line.lineId) this.held.delete(line.computerId)
  }

  get lines(): readonly HeldLine[] {
    return [...this.held.values()]
  }

  private heldFor({ orgId, id, lineId }: Omit<At, 'lineAddress'>): HeldLine | null {
    const line = this.held.get(id)
    // the organisation is the one of the share: a computer never hears what is another organisation's
    return line && line.orgId === orgId && line.lineId === lineId ? line : null
  }

  // ---- a computer, wherever its line is ----

  /** Closes the line, here or at another copy. What is under way there ends with it. */
  async close(at: At, code: number, reason: string): Promise<void> {
    if (!at.lineId) return
    const line = this.heldFor(at)
    if (line) return line.close(code, reason)
    const answer = await this.askOther(at, { do: 'close', orgId: at.orgId, computerId: at.id, lineId: at.lineId, code, reason }, AbortSignal.timeout(PEER_MS))
    await answer?.body?.cancel().catch(() => {})
  }

  /** What comes of a call, line by line. The last one is `said`, `no` or `not_asked`. */
  async *call(row: ComputerRow, asked: Asked, signal: AbortSignal): AsyncGenerator<RunnerComputerLine> {
    const line = this.heldFor(row)
    if (line) return yield* this.callHere(line, asked, signal)
    if (!row.lineId || !isThere(row, this.o.now())) return yield notAsked('away')
    const answer = await this.askOther(row, { do: 'call', orgId: row.orgId, computerId: row.id, lineId: row.lineId, asked }, signal)
    if (!answer?.body) return yield notAsked('away')
    let last: RunnerComputerLine | null = null
    try {
      for await (last of linesOf(answer.body, this.quietMs)) yield last
    } catch {
      signal.throwIfAborted()
      return yield notAsked('lost')
    }
    if (!last || last.line === 'wait' || last.line === 'part') yield notAsked('lost')
  }

  private async *callHere(line: HeldLine, { id, what, from, content }: Asked, signal: AbortSignal): AsyncGenerator<RunnerComputerLine> {
    if (line.under.has(id) || line.under.size >= COMPUTER_LINE.calls) return yield notAsked('too_many')
    const came: Array<Said | null> = []
    let wake = () => {}
    line.under.set(id, (said) => {
      came.push(said)
      wake()
    })
    let isOver = false
    const stop = () => wake()
    signal.addEventListener('abort', stop, { once: true })
    try {
      let hasArrived = false
      // Not waited for: a computer that says no to a large file does not read all of it first
      const sent = (async () => {
        await line.send({ t: 'call', id, what, from })
        for (let at = 0; content !== undefined && at < content.length && !isOver; at += PART_CHARS) await line.send({ t: 'part', id, data: content.slice(at, at + PART_CHARS) })
      })()
      sent.catch(() => line.under.get(id)?.(null))
      while (true) {
        if (came.length === 0 && !signal.aborted) {
          const heard = new Promise<void>((resolve) => { wake = resolve })
          let timer: ReturnType<typeof setTimeout> | undefined
          const quiet = new Promise<'quiet'>((resolve) => { timer = setTimeout(resolve, this.quietMs, 'quiet') })
          const what = await Promise.race([heard, quiet])
          clearTimeout(timer)
          if (what === 'quiet' && came.length === 0 && !signal.aborted) return yield notAsked(hasArrived ? 'lost' : 'away')
        }
        signal.throwIfAborted()
        const said = came.shift()
        if (said === null) return yield notAsked(hasArrived ? 'lost' : 'away')
        if (!said) continue
        hasArrived = true
        if (said.t === 'busy') yield { line: 'wait', asks: said.asks }
        else if (said.t === 'part') yield { line: 'part', data: said.data }
        else {
          isOver = true
          return yield said.t === 'said' ? { line: 'said', said: said.said } : { line: 'no', no: said.no }
        }
      }
    } finally {
      signal.removeEventListener('abort', stop)
      line.under.delete(id)
      // whoever asked went away, or the computer is silent: what it still does for this call ends
      if (!isOver) void line.send({ t: 'cancel', id }).catch(() => {})
      isOver = true
    }
  }

  // ---- between the copies ----

  private async askOther(at: At, ask: Ask, signal: AbortSignal): Promise<Response | null> {
    const { config, keys, logger, now } = this.o
    if (!at.lineAddress) return null
    const begins = new AbortController()
    const timer = setTimeout(() => begins.abort(), PEER_MS)
    try {
      const iat = Math.floor(now() / 1000)
      const token = await keys.signWithPlatformKey({ iss: config.publicUrl, aud: AUDIENCE, iat, exp: iat + TOKEN_SECONDS }, { typ: TYP, maxLifetimeSeconds: TOKEN_SECONDS })
      const answer = await fetch(`${at.lineAddress}${COMPUTER_PEER_PATH}`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(ask), redirect: 'manual', keepalive: false, signal: AbortSignal.any([signal, begins.signal]),
        ...(config.internalTls && at.lineAddress.startsWith('https:') ? { tls: tlsOf(config.internalTls.certFile) } : {}),
      })
      if (answer.ok) return answer
      await answer.body?.cancel().catch(() => {})
      return null
    } catch (err) {
      signal.throwIfAborted()
      logger.debug('Another copy of platform-api could not be reached', { event: 'computers.peer_failed', computer_id: at.id, error_message: err instanceof Error ? err.message.slice(0, 300) : String(err) })
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /** Another copy asks for a line that is here. */
  async answer(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response(null, { status: 405 })
    if (!(await this.mayEnter(request))) return new Response(null, { status: 401 })
    const text = await request.text()
    const read = text.length <= COMPUTER_CALL_BYTES + 64 * 1024 ? Ask.safeParse(jsonOf(text)) : null
    if (!read?.success) return new Response(null, { status: 400 })
    const ask = read.data
    const line = this.heldFor({ orgId: ask.orgId, id: ask.computerId, lineId: ask.lineId })
    if (!line) return new Response(null, { status: 404 })
    if (ask.do === 'close') {
      line.close(ask.code, ask.reason)
      return new Response(null, { status: 204 })
    }
    return new Response(asLines((signal) => this.callHere(line, ask.asked, signal), request.signal, () => {}, this.quietMs / 2.4), { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } })
  }

  private async mayEnter(request: Request): Promise<boolean> {
    const token = bearerToken(request.headers.get('authorization'))
    if (!token || token.length > 2_048) return false
    try {
      await jwtVerify(token, createLocalJWKSet(await this.o.keys.signing.jwks()), {
        issuer: this.o.config.publicUrl, audience: AUDIENCE, typ: TYP, algorithms: ['EdDSA'], currentDate: new Date(this.o.now()), clockTolerance: 5,
      })
      return true
    } catch {
      return false
    }
  }
}

const COMPUTER_LINE_NEWER = 4004
/** A whole number of base64's groups of four. */
const PART_CHARS = Math.floor((COMPUTER_LINE.partBytes * 4) / 3 / 4) * 4

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * A body of lines of JSON. The first one goes out at once, and one every few seconds, so that whoever reads knows that somebody is there. When the reader goes away, `run`
 * is told.
 */
export function asLines(run: (signal: AbortSignal) => AsyncGenerator<RunnerComputerLine>, signal: AbortSignal, ended: (last: RunnerComputerLine | null, error: unknown) => void, everyMs = 5_000): ReadableStream<Uint8Array> {
  const gone = new AbortController()
  const either = AbortSignal.any([signal, gone.signal])
  const encoder = new TextEncoder()
  let pulled = () => {}
  return new ReadableStream<Uint8Array>({
    start(to) {
      const write = (line: RunnerComputerLine) => { if (!either.aborted) to.enqueue(encoder.encode(`${JSON.stringify(line)}\n`)) }
      let asks = false
      write({ line: 'wait', asks })
      const waits = setInterval(() => write({ line: 'wait', asks }), everyMs)
      void (async () => {
        let last: RunnerComputerLine | null = null
        let error: unknown = null
        try {
          for await (const line of run(either)) {
            last = line
            if (line.line === 'wait') {
              // the lines of before say the same every few seconds
              if (line.asks !== asks) write({ line: 'wait', asks: (asks = line.asks) })
              continue
            }
            write(line)
            // a large file waits for whoever reads it
            if ((to.desiredSize ?? 1) <= 0 && !either.aborted) await new Promise<void>((resolve) => { pulled = resolve })
          }
        } catch (err) {
          error = err
          if (!either.aborted) write((last = { line: 'not_asked', why: 'failed' }))
        } finally {
          clearInterval(waits)
          ended(last, error)
          if (!gone.signal.aborted) {
            try {
              to.close()
            } catch {
              // the reader went away in this moment
            }
          }
        }
      })()
    },
    pull: () => pulled(),
    cancel() {
      gone.abort()
      pulled()
    },
  }, { highWaterMark: 4 })
}

/** The other end of `asLines`. Throws when nothing comes for `quietMs`: the copy at the other end is gone, also when nobody closed the connection. */
export async function* linesOf(body: ReadableStream<Uint8Array>, quietMs: number): AsyncGenerator<RunnerComputerLine> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest: string[] = []
  try {
    while (true) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const quiet = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('nothing came')), quietMs) })
      const { done, value } = await Promise.race([reader.read(), quiet]).finally(() => clearTimeout(timer))
      if (done) return
      const text = decoder.decode(value, { stream: true })
      if (!text.includes('\n')) {
        rest.push(text)
        continue
      }
      const lines = (rest.join('') + text).split('\n')
      rest = [lines.pop()!]
      for (const line of lines) yield RunnerComputerLine.parse(JSON.parse(line))
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
}
