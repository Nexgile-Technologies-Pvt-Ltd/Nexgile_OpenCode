/**
 * MCH-9 (#2334): an HTTP request over a stream (./mux.ts), for both directions. The side that has the request sends its body in parts and `end`; the other side
 * answers with one message for the head, the parts of the body, and `end`. A stream that is closed instead is a request, or an answer, that broke off.
 *
 * What the head looks like is the caller's to say: a runner on a machine gets the few headers that it needs (`HTTP_ANSWER_HEADERS`), a visitor of an app that
 * runs there gets what the app said.
 */
import { CLOSED, PART_BYTES, type Message, type MuxStream } from './mux.ts'

/** Parts that wait for whoever reads the body; then the stream waits. */
const QUEUE_PARTS = 8
/** The longest message of a body. Whoever reads one counts its parts, not their bytes. */
export const SENT_AT_ONCE = PART_BYTES * 4
const HAS_NO_BODY = new Set([204, 205, 304])

async function sendBody(stream: MuxStream, body: ReadableStream<Uint8Array> | null): Promise<void> {
  if (body) {
    const reader = body.getReader()
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (stream.closed) return void (await reader.cancel().catch(() => {}))
      for (let at = 0; at < part.value.byteLength; at += SENT_AT_ONCE) stream.send(part.value.slice(at, at + SENT_AT_ONCE))
      await stream.ready()
    }
  }
  stream.end()
}

/** The messages of a stream as a body. `take` gives a message to it, and resolves once there is room for the next one. */
class Body {
  readonly stream: ReadableStream<Uint8Array>
  private controller!: ReadableStreamDefaultController<Uint8Array>
  private isDone = false
  private taken: (() => void) | null = null

  constructor(onCancel: () => void) {
    this.stream = new ReadableStream<Uint8Array>(
      { start: (c) => void (this.controller = c), pull: () => this.go(), cancel: () => ((this.isDone = true), this.go(), onCancel()) },
      { highWaterMark: QUEUE_PARTS },
    )
  }

  private go(): void {
    this.taken?.()
    this.taken = null
  }

  async take(part: Message): Promise<void> {
    if (this.isDone || typeof part === 'string' || part.byteLength === 0) return
    if (part.byteLength > SENT_AT_ONCE) throw new Error('a part of a body that is too long')
    this.controller.enqueue(part)
    if ((this.controller.desiredSize ?? 0) <= 0) await new Promise<void>((resolve) => (this.taken = resolve))
  }

  end(): void {
    if (!this.isDone) this.controller.close()
    this.isDone = true
  }

  /** Nobody reads the rest. */
  leave(): void {
    this.isDone = true
    this.go()
  }

  broken(why: string): void {
    if (!this.isDone) this.controller.error(new Error(why))
    this.isDone = true
    this.go()
  }
}

export interface AskOptions {
  /** The answer's status and headers from its first message; null: this is none. */
  headOf(message: Message): { status: number; headers: Headers } | null
  /** Instead of an answer, when the stream closed before one. */
  gone(): Response
}

/** Sends `request` over a stream whose header, or first message, said what it asks for. */
export function askThrough(stream: MuxStream, request: Request, o: AskOptions): Promise<Response> {
  const isHead = request.method === 'HEAD'
  let answered!: (response: Response) => void
  const answer = new Promise<Response>((resolve) => (answered = resolve))
  let body: Body | null = null
  let isDone = false
  stream.handle({
    onMessage(message) {
      if (body) return body.take(message)
      if (isDone) return
      const head = o.headOf(message)
      if (!head) return stream.close(CLOSED.protocol, 'no answer')
      if (isHead || HAS_NO_BODY.has(head.status)) {
        isDone = true
        if (!isHead) head.headers.delete('content-length')
        answered(new Response(null, head))
        return
      }
      body = new Body(() => stream.close(CLOSED.done, 'not wanted'))
      answered(new Response(body.stream, head))
    },
    onEnd: () => body?.end(),
    onClose() {
      body?.broken('the connection of the machine ended')
      if (!body && !isDone) answered(o.gone())
    },
  })
  request.signal.addEventListener('abort', () => stream.close(CLOSED.done, 'not wanted', { now: true }))
  sendBody(stream, request.body).catch(() => stream.close(CLOSED.gone, 'whoever asked went away', { now: true }))
  return answer
}

export interface AnswerOptions {
  hasBody: boolean
  /** Gets the answer. `signal`: nobody waits for it any more. */
  ask(body: ReadableStream<Uint8Array> | undefined, signal: AbortSignal): Promise<Response>
  /** The first message: the answer's status and headers. */
  headOf(response: Response): string
}

/** Answers the request that comes over a stream. Throws what `ask` throws, and what went wrong while the answer was read; then the stream is still open. */
export async function answerThrough(stream: MuxStream, o: AnswerOptions): Promise<void> {
  const stop = new AbortController()
  const body = o.hasBody ? new Body(() => {}) : null
  stream.handle({
    ...(body && { onMessage: (part) => body.take(part), onEnd: () => body.end() }),
    onClose() {
      body?.broken('whoever asked closed the request')
      stop.abort()
    },
  })
  const response = await o.ask(body?.stream, stop.signal)
  if (stream.closed) return void (await response.body?.cancel().catch(() => {}))
  stream.send(o.headOf(response))
  await sendBody(stream, response.body)
  // an answer may come before all of the question was read: a request that is refused, for one
  body?.leave()
}
