/** The line to the Runtime: one request, tried again as long as that is right. */
import { NexgileError, NotReached, Refused, Stopped, TookTooLong } from './errors.ts'

/** What `fetch` does, as far as it is needed here. */
export type Fetch = (address: string, init: RequestInit) => Promise<Response>
export type Values = Record<string, string | number | boolean | null | undefined>

export interface Waiting {
  /** Ends it at once. */
  signal?: AbortSignal
  /** So many milliseconds at most. */
  limitMs?: number
}
export interface Asked extends Waiting {
  query?: Values
  /** Bytes go as they are, and everything else as JSON. */
  body?: unknown
  headers?: Record<string, string>
  /** A second request could do something twice, so nothing is sent again unless nobody has taken it. */
  once?: boolean
}

export interface LineOptions {
  accessKey?: string | (() => string | Promise<string>)
  headers?: Record<string, string>
  patienceMs?: number
  fetch?: Fetch
}

/** Nobody has done anything with a request that was answered with one of these, or it can be sent again. */
const AGAIN = new Set([429, 502, 503, 504])
/** When nothing came for so long, the line is dead. The Runtime says every 15 seconds that it is there. */
const SILENCE_MS = 60_000
const CERTIFICATE = /CERT|SELF_SIGNED|SIGNATURE|ISSUER/

/** How long the caller wants to wait, and whether they still do. */
export class Time {
  readonly #end: number

  constructor(readonly signal: AbortSignal | undefined, limitMs = Number.POSITIVE_INFINITY) {
    this.#end = Date.now() + limitMs
  }

  left = (): number => this.#end - Date.now()

  check(): void {
    if (this.signal?.aborted) throw new Stopped()
    if (this.left() <= 0) throw new TookTooLong()
  }

  async sleep(ms: number): Promise<void> {
    this.check()
    if (ms >= this.left()) throw new TookTooLong()
    await new Promise<void>((resolve) => {
      const wake = (): void => {
        clearTimeout(timer)
        this.signal?.removeEventListener('abort', wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      this.signal?.addEventListener('abort', wake)
    })
    this.check()
  }
}

/** The milliseconds of `Retry-After`, which can also be a day and a time. */
function retryAfter(headers: Headers): number | null {
  const said = headers.get('retry-after')
  if (said === null) return null
  const ms = /^\d+(\.\d+)?$/.test(said) ? Number(said) * 1000 : Date.parse(said) - Date.now()
  return Number.isNaN(ms) ? null : Math.max(0, ms)
}

export interface LineEvent {
  id: string | null
  name: string
  data: string
}

/** An answer whose body is not read yet. */
export class Answer {
  constructor(readonly response: Response, readonly close: () => void, private readonly alive: () => void) {}

  get status(): number {
    return this.response.status
  }

  get isStream(): boolean {
    return (this.response.headers.get('content-type') ?? '').startsWith('text/event-stream')
  }

  /** As long as something comes, the line is not dead. */
  async *#pieces(): AsyncGenerator<Uint8Array<ArrayBuffer>> {
    const reader = this.response.body?.getReader()
    for (;;) {
      const { done, value } = (await reader?.read()) ?? { done: true }
      if (done) return
      this.alive()
      yield value as Uint8Array<ArrayBuffer>
    }
  }

  async bytes(): Promise<ArrayBuffer> {
    const all: Array<Uint8Array<ArrayBuffer>> = []
    for await (const piece of this.#pieces()) all.push(piece)
    return await new Blob(all).arrayBuffer()
  }

  async *events(): AsyncGenerator<LineEvent> {
    const decoder = new TextDecoder()
    let [rest, id, name, data] = ['', null as string | null, 'message', [] as string[]]
    for await (const value of this.#pieces()) {
      const lines = (rest + decoder.decode(value, { stream: true })).split('\n')
      rest = lines.pop()!
      for (const line of lines.map((one) => (one.endsWith('\r') ? one.slice(0, -1) : one))) {
        if (line === '') {
          if (data.length > 0) yield { id, name, data: data.join('\n') }
          ;[name, data] = ['message', []]
          continue
        }
        const at = line.indexOf(':')
        const [field, said] = at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 1).replace(/^ /, '')]
        if (field === 'id') id = said
        else if (field === 'event') name = said
        else if (field === 'data') data.push(said)
      }
    }
  }
}

export class Line {
  readonly #options: LineOptions
  readonly #patienceMs: number
  readonly address: string

  constructor(address: string, options: LineOptions) {
    const { protocol, username, password } = new URL(address)
    if (!/^https?:$/.test(protocol) || username !== '' || password !== '') throw new TypeError('The address of the Runtime begins with https:// and has no name and password in it.')
    this.address = address.replace(/\/+$/, '')
    this.#options = options
    this.#patienceMs = options.patienceMs ?? 120_000
  }

  async #signedIn(): Promise<Record<string, string>> {
    const { accessKey } = this.#options
    const given = (typeof accessKey === 'function' ? await accessKey() : accessKey)?.trim()
    if (given === undefined) return {}
    // `fetch` would put the whole header into its error
    if (!/^[\x21-\x7e]+$/.test(given)) throw new TypeError('The access key is empty, or holds a sign that no key has.')
    return { authorization: `Bearer ${given}` }
  }

  async #once(method: string, path: string, body: BodyInit | undefined, headers: Record<string, string>, time: Time): Promise<Answer> {
    const cut = new AbortController()
    const stop = (): void => cut.abort()
    let timer: ReturnType<typeof setTimeout>
    const alive = (): void => {
      clearTimeout(timer)
      timer = setTimeout(stop, Math.max(1, Math.min(SILENCE_MS, time.left())))
    }
    const close = (): void => {
      clearTimeout(timer)
      time.signal?.removeEventListener('abort', stop)
      cut.abort()
    }
    time.signal?.addEventListener('abort', stop)
    alive()
    try {
      // on a line that it has kept, Bun sends a DELETE a second time by itself, and nobody would hear that there was a first one
      const init: RequestInit = { method, headers, signal: cut.signal, redirect: 'manual', ...(body !== undefined && { body }), ...(method === 'DELETE' && { keepalive: false }) }
      const response = await (this.#options.fetch ?? fetch)(`${this.address}${path}`, init)
      if (response.status === 407) throw new Error('The proxy has answered 407')
      return new Answer(response, close, alive)
    } catch (error) {
      close()
      throw error
    }
  }

  /** What `work` makes of the answer to a request, when that is a yes. A line that breaks, also in `work`, is tried again. Whoever wants the answer itself closes it. */
  async open<T>(method: string, path: string, { query = {}, body, headers = {} }: Asked, time: Time, work: (answer: Answer) => Promise<T>): Promise<T> {
    const asked = Object.entries(query).flatMap(([name, value]) => (value === undefined || value === null ? [] : [`${encodeURIComponent(name)}=${encodeURIComponent(value === true ? 'yes' : value)}`]))
    const address = asked.length === 0 ? path : `${path}?${asked.join('&')}`
    const isBytes = body instanceof Uint8Array || body instanceof Blob
    const given = { accept: 'application/json', ...(body !== undefined && !isBytes && { 'content-type': 'application/json' }), ...headers }
    const sent = body === undefined || isBytes ? (body as BodyInit | undefined) : JSON.stringify(body)
    let [patience, begun] = [Date.now() + this.#patienceMs, 0]
    // a second one could do something twice: it goes again only when nobody has taken the first
    const isOnce = method === 'POST' && !new Headers(headers).has('idempotency-key')
    // the Runtime may have done it, and nobody has heard
    let mayBeDone = false
    for (let tries = 0; ; tries += 1) {
      const pause = Math.min(16_000, 500 * 2 ** tries) * (0.75 + Math.random() / 2)
      time.check()
      // outside of the lines that try again: what goes wrong here is no broken line
      const all = { ...this.#options.headers, ...given, ...(await this.#signedIn()) }
      let refused: Refused
      try {
        const answer = await this.#once(method, address, sent, all, time)
        let made: T | undefined
        try {
          if (answer.response.ok) return (made = await work(answer))
          refused = await refusal(answer.response)
        } finally {
          if (made !== answer) answer.close()
          // a long answer that breaks may be asked for again, but not for ever
          if (answer.response.ok && ++begun < 8) patience = Date.now() + this.#patienceMs
        }
      } catch (error) {
        // what the program that asks has done wrong, or what `work` has found, is not the line
        if (error instanceof NexgileError) throw error
        time.check()
        if (error instanceof SyntaxError) throw new NexgileError(`What stands at ${this.address} is no Runtime: its answer is no JSON.`)
        const { code, message } = whyOf(error)
        if (CERTIFICATE.test(code)) throw new NotReached(`The certificate of ${this.address} is not one that is trusted here: ${code}. The guide says how to name the authority of your company.`)
        const isTaken = code !== 'ECONNREFUSED' && code !== 'ConnectionRefused'
        if ((isOnce && isTaken) || Date.now() + pause >= patience || message.includes('407')) throw new NotReached(`${this.address} did not answer: ${code === '' ? message : code}`)
        mayBeDone ||= isTaken
        await time.sleep(pause)
        continue
      }
      // what is not there any more after such a try is what this one wanted
      if (method === 'DELETE' && mayBeDone && refused.status === 404) return null as T
      mayBeDone ||= refused.status === 502 || refused.status === 504
      // a budget that is used up says when it is there again, and that can be next month
      const wait = refused.retryAfterMs === null ? pause : Math.max(refused.retryAfterMs, 50)
      if (!AGAIN.has(refused.status) || (isOnce && refused.status !== 429) || Date.now() + wait >= patience || wait >= time.left()) throw refused
      await time.sleep(wait)
    }
  }

  async ask<T>(method: string, path: string, asked: Asked = {}): Promise<T> {
    return await this.open(method, path, asked, new Time(asked.signal, asked.limitMs), async ({ response, status }) => (status === 204 ? null : JSON.parse(await response.text())) as T)
  }
}

async function refusal(response: Response): Promise<Refused> {
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    return new Refused(response.status, { code: 'moved', message: `This is not the address of the Runtime: it leads on to ${response.headers.get('location') ?? 'another one'}. Nobody follows that with a key.` })
  }
  const said = (await response.json().catch(() => null)) as { error?: Record<string, unknown> } | null
  return new Refused(response.status, said !== null && typeof said.error === 'object' && said.error !== null ? said.error : {}, retryAfter(response.headers))
}

/** Node hides why a line broke in the cause of the cause. */
function whyOf(error: unknown): { code: string; message: string } {
  let one = error as { code?: unknown; message?: string; cause?: unknown; errors?: unknown[] } | undefined
  while (typeof one?.code !== 'string' && (one?.cause ?? one?.errors?.[0]) !== undefined) one = (one!.cause ?? one!.errors![0]) as typeof one
  return { code: typeof one?.code === 'string' ? one.code : '', message: one?.message ?? 'the line broke' }
}
