/**
 * The platform as those outside see it in the walk with many at once (LST-4): one address with two programs behind it. A program that does not take a
 * connection is left out, as a load balancer does it. Every answer is written down (how long it took, what it was) and read: a word of another
 * organisation in it is a leak.
 */
import { PAGE, PREVIEWS_HOST } from '../../../apps/platform-api/test/helpers/previews-world.ts'
import { authHeaders } from '../../../apps/platform-api/test/helpers/sign-in.ts'
import type { Person } from '../../../apps/platform-api/test/helpers/two-orgs.ts'
import { Tally } from '../driver/stats.ts'
import { Book } from '../specs/measure.ts'
import type { Program } from '../specs/program.ts'
import { isNotTaken, mayShare } from './way.ts'
import type { Side } from './world.ts'

export interface Asker {
  side: Side
  person?: Person
  token?: string
  /** Which machine of whoever asks without a name: a tool sends its alarms from a few. */
  machine?: number
}
export interface Answer {
  /** 0: there was none. */
  status: number
  text: string
  body: unknown
  /** Seconds after which to come again, when the answer names them. */
  retryAfter: number | null
}
export interface Ask {
  /** What the numbers call it. */
  as?: string
  headers?: Record<string, string>
  body?: unknown
  /** After so long without an answer it is one that hangs. */
  withinMs?: number
  redirect?: 'follow' | 'manual'
}

const HANGS_MS = 30_000

export class Platform {
  readonly book = new Book()
  /** Every answer by its status, `0` for none. */
  readonly statuses = new Tally()
  /** Answers with 4xx and 5xx whose text is no sentence. */
  readonly wordless = new Tally()
  /** Requests that got no answer in time. */
  readonly hung = new Tally()
  readonly leaks: string[] = []
  /** Answers that were read for the words of others. */
  read = 0
  private next = 0
  /** The walk is over: nobody waits for an answer any more. */
  private readonly over = new AbortController()

  constructor(readonly programs: readonly Program[], readonly origin: string) {}

  /** An address in the internet for each person, so that each has its own allowance. */
  private static addressOf(asker: Asker): string {
    let n = 0
    for (const char of asker.person?.userId ?? asker.token ?? `${asker.side.mark}${asker.machine ?? ''}`) n = (n * 31 + char.charCodeAt(0)) >>> 0
    return `10.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`
  }

  /** The answer of the first program that takes the connection. */
  async fetch(path: string, init: BunFetchRequestInit): Promise<Response> {
    const from = this.next++
    let last: unknown
    for (let n = 0; n < this.programs.length; n++) {
      try {
        return await fetch(`${this.programs[(from + n) % this.programs.length]!.address}${path}`, { ...init, keepalive: mayShare(init.method ?? 'GET', path) })
      } catch (error) {
        if (!isNotTaken(error)) throw error
        last = error
      }
    }
    throw last
  }

  headersOf(asker: Asker, method: string): Record<string, string> {
    const { person, token } = asker
    return {
      'x-forwarded-for': Platform.addressOf(asker),
      ...(token ? { authorization: `Bearer ${token}` } : person ? (method === 'GET' ? { cookie: person.cookie } : authHeaders(person, this.origin)) : {}),
    }
  }

  async ask(asker: Asker, method: string, path: string, { as = `${method} ${path}`, headers, body, withinMs = HANGS_MS, redirect }: Ask = {}): Promise<Answer> {
    const from = performance.now()
    let answer: Answer
    try {
      const got = await this.fetch(path, {
        method, redirect, headers: { ...this.headersOf(asker, method), ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.any([AbortSignal.timeout(withinMs), this.over.signal]),
      })
      answer = await answerOf(got)
    } catch (error) {
      answer = { status: 0, text: error instanceof Error ? `${error.name} ${(error as { code?: string }).code ?? ''}` : String(error), body: null, retryAfter: null }
    }
    if (!this.over.signal.aborted) this.note(asker.side, as, from, answer)
    return answer
  }

  /** As `ask`, by a program with patience: where a limit says when to come again, it comes again then. For what is made before the walk begins. */
  async askPatiently(...request: Parameters<Platform['ask']>): Promise<Answer> {
    for (let times = 0; ; times++) {
      const answer = await this.ask(...request)
      if (answer.status !== 429 || !answer.retryAfter || times >= 5) return answer
      await Bun.sleep(answer.retryAfter * 1_000)
    }
  }

  leave = (): void => this.over.abort()

  note(side: Side, as: string, from: number, { status, text, body }: Answer): void {
    this.statuses.add(String(status))
    if (status === 0 && text.startsWith('Timeout')) this.hung.add(as)
    // a limit is no mistake; no answer and 5xx are
    this.book.asked(side.isLarge ? 'product' : 'neighbour', as, from, status === 0 || status >= 500 ? `${status} ${text.slice(0, 160)}` : null)
    if (status >= 400 && !isSentence(body, text)) this.wordless.add(`${as}: ${status}`, text.slice(0, 160))
    this.look(side, as, text)
  }

  /** Reads an answer for the words of others. */
  look(side: Side, as: string, text: string): void {
    this.read++
    for (const [mark] of text.matchAll(/mark\d+x[0-9a-z]+/g)) if (mark !== side.mark && this.leaks.length < 20) this.leaks.push(`${as} of ${side.mark} says ${mark}`)
  }

  /** Opens a shared app as this person, as the web app and a browser do it together. Gives the pass of their browser. */
  async enter(side: Side, person: Person, name: string): Promise<string> {
    const open = await this.ask({ side, person }, 'POST', '/api/v1/me/previews/open', { as: 'open a preview', body: { name, path: '/', seen: true } })
    const { state, url } = (open.body ?? {}) as { state?: string; url?: string }
    if (state !== 'open' || !url) throw new Error(`opening a shared app answered ${open.status} ${open.text}`)
    const { pathname, search } = new URL(url)
    const got = await this.fetch(`${pathname}${search}`, { redirect: 'manual', headers: { ...PAGE, 'sec-fetch-site': 'cross-site', host: `${name}.${PREVIEWS_HOST}` } })
    const pass = got.headers.getSetCookie()[0]?.split(';')[0]
    if (got.status !== 303 || !pass) throw new Error(`entering a shared app answered ${got.status} ${(await got.text()).slice(0, 300)}`)
    return pass
  }

  /** A request of a visitor to a shared app. */
  visit(side: Side, { name, cookie }: { name: string; cookie: string }, path = '/'): Promise<Answer> {
    return this.ask({ side }, 'GET', path, { as: 'a shared app', headers: { ...PAGE, host: `${name}.${PREVIEWS_HOST}`, cookie }, redirect: 'manual' })
  }
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function answerOf(got: Response): Promise<Answer> {
  const text = await got.text()
  return { status: got.status, text, body: parsed(text), retryAfter: Number(got.headers.get('retry-after') ?? Number.NaN) || null }
}

/** `{ error: { message } }` with words in it, or a page for people that says it. */
export function isSentence(body: unknown, text = ''): boolean {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message ?? /<body\b[^>]*>(.*)<\/body>/is.exec(text)?.[1]?.replace(/<(script|style)\b.*?<\/\1>|<[^>]*>/gis, ' ')
  return typeof message === 'string' && /\p{L}+\s+\p{L}+\s+\p{L}+/u.test(message)
}
