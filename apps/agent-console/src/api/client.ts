/**
 * The only place of the Console that asks the Runtime for something (`src/__tests__/borders.test.ts` holds it). A page names a route and
 * gets its answer with its type. What went wrong is one of two: the Runtime said no (`ApiError`), or nobody knows (`Unreachable`).
 */
import { noteServerDate } from '@nexgile/ui/server-clock'
import { API_ROUTES, type ApiRoutes, type RouteId } from './routes.ts'

export type Answer<Id extends RouteId> = ApiRoutes[Id]['answer']

/** A budget as whoever starts something may know it: without an amount. */
export type BudgetTold = NonNullable<Answer<'runs.get'>['budget']>

type Given<Name extends string, Value> = [Value] extends [undefined] ? { [K in Name]?: undefined } : Record<never, never> extends Value ? { [K in Name]?: Value } : { [K in Name]: Value }
export type CallInput<Id extends RouteId> = Given<'params', ApiRoutes[Id]['params']> & Given<'query', ApiRoutes[Id]['query']> & Given<'body', ApiRoutes[Id]['body']>
type CallArguments<Id extends RouteId> = Record<never, never> extends CallInput<Id> ? [input?: CallInput<Id>, options?: CallOptions] : [input: CallInput<Id>, options?: CallOptions]

export interface CallOptions {
  signal?: AbortSignal
  /** For what takes longer than others, such as a large file. */
  timeoutMs?: number
  /** The page's own name for this request, where the route takes one: the same request with the same name is done once. */
  idempotencyKey?: string
  /** Headers of this request alone, such as the choice of a connection where no field has it. */
  headers?: Readonly<Record<string, string>>
  /** For a page that shows an answer as a program gets it: its status, before the answer itself or the no. */
  onStatus?(status: number): void
  /** For the protocol MCP, where a caller has to take both forms of an answer: one JSON body, or an event of a stream that ends at once. */
  takesEvent?: boolean
}

/** The Runtime said no, or a proxy in front of it to a request that is too large for it, and why. `code` is for the program and `message` is English, so a page says it in its own words when it knows the code. */
export class ApiError extends Error {
  override readonly name = 'ApiError'
  /** Who may do it, when the Runtime says that it is not for the roles of this person. */
  roles: readonly string[] | null = null
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** What is wrong with the request, by the name of its field. */
    readonly fields: ReadonlyArray<{ field: string; message: string; /** For the program, for some routes: `too_small`. */ code?: string }>,
    /** The number under which the log of the Runtime has it. */
    readonly requestId: string | null,
    /** A word that says more than the code, for some routes: `unknown_key`. */
    readonly reason: string | null = null,
    /** What the area says to whoever sent it, in their language. */
    readonly say: string | null = null,
    /** Which budget of the area holds it back, with the reason `budget_over`. */
    readonly budget: BudgetTold | null = null,
  ) {
    super(message)
  }
}

/**
 * What a page shows that asks again by itself: `now`, or still `before` when the Runtime says the same no once more. Each no has a number of its own. If the page changed it
 * each time, nobody could note it down, and a screen reader would read it out every few seconds.
 */
export function newsIn(before: ApiError | null, now: ApiError): ApiError {
  return before !== null && before.status === now.status && before.code === now.code && before.reason === now.reason ? before : now
}

/**
 * No answer of the Runtime, or one of something in between. After a request that changes something (`mayHaveHappened`), nobody knows whether
 * it was done: ask what holds before you ask for it again.
 */
export class Unreachable extends Error {
  override readonly name = 'Unreachable'
  constructor(readonly mayHaveHappened: boolean) {
    super('The Runtime does not answer')
  }
}

export interface ClientOptions {
  /** The address of the Runtime with its path: `https://tools.example.com/agents/`. */
  base: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** For whom the page is drawn. When somebody else has signed in in another window of the browser, the Runtime says that this session is over, and does nothing in the wrong name. */
  person?(): string | null
  /** So many seconds ago somebody did something on the page (`@nexgile/ui/last-use`). */
  idleSeconds?(): number
  /** Longer than that nobody waits. */
  timeoutMs?: number
  /** After each request: whether the Runtime answered, and with which build. A caller who gave up says nothing about it. */
  onAnswer?(answer: Answered): void
}

/** What one request says about the way to the Runtime. */
export interface Answered {
  reached: boolean
  signedOut: boolean
  build: string | null
  /** Not reached, because something in between answered in its place (`isFromBetween`). */
  isBetween?: boolean
}

/**
 * The Runtime answers with JSON and sends nobody on. A page, or the way to another address, is from something in between: the sign-in of a company's
 * network, or a filter of it. With 5xx it is there itself and says that the Runtime is not.
 */
export const isFromBetween = ({ type, status, headers }: Response): boolean => type === 'opaqueredirect' || (status < 500 && /^text\/html\b/i.test(headers.get('content-type') ?? ''))

/** Nobody knows more than that no answer of the Runtime came. */
const notReached = (response?: Response): Answered => ({ reached: false, signedOut: false, build: null, ...(response !== undefined && isFromBetween(response) && { isBetween: true }) })

export type Client = <Id extends RouteId>(id: Id, ...rest: CallArguments<Id>) => Promise<Answer<Id>>

/** The address of a route, below the address of the Runtime. */
export function addressOf(id: RouteId, params: Record<string, unknown> = {}, query: Record<string, unknown> = {}): string {
  const path = API_ROUTES[id].path.slice(1).replace(/\{(\w+)\}/g, (_, name: string) => {
    const given = params[name]
    const value = Number.isSafeInteger(given) ? String(given) : given
    if (typeof value !== 'string' || value === '') throw new TypeError(`${id} needs ${name}`)
    // A browser takes `.` and `..` for a way through the folders, also when they are written as %2E
    if (/^\.{1,2}$/.test(value)) throw new TypeError(`${name} is no name`)
    return encodeURIComponent(value)
  })
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
  return given.length === 0 ? path : `${path}?${new URLSearchParams(given.map(([name, value]) => [name, String(value)])).toString()}`
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The reason of an error: the disk of the database or of the object store is full. */
export const DISK_FULL = 'disk_full'
/** The same while the database takes no change: its provider keeps it so because the disk is nearly full, or another server is taking its place. It passes. */
export const NO_CHANGES = 'no_changes'
/** The same for the storage that a whole Runtime may take, where it has a limit: what is at work goes on, and nothing new begins. */
export const RUNTIME_FULL = 'runtime_full'
/** The same where a text has to be looked at first and nobody can do that now: a check of the company or of its cloud, or the one for the data of people. Nothing was done. */
const NOT_LOOKED_AT = ['check_away', 'names_not_possible', 'not_looked_at'] as const
/** A part of what was asked for is gone from the object store of the Runtime, or was changed there. No second try helps. */
export const VALUE_LOST = 'value_lost'
/** This whole Runtime is a copy to look at (`restore.look.*`), so everything can be read and nothing changed. */
export const ONLY_LOOK = 'only_look'

/** The error in an answer of the Runtime, or null when the answer is of something else, such as a proxy. */
function errorIn(status: number, body: unknown): ApiError | null {
  const error = isObject(body) ? body.error : null
  if (!isObject(error) || typeof error.code !== 'string' || typeof error.message !== 'string') return null
  const fields = Array.isArray(error.fields) ? error.fields.filter(isObject).map((one) => ({ field: String(one.field), message: String(one.message), ...(typeof one.code === 'string' && { code: one.code }) })) : []
  return new ApiError(status, error.code, error.message, fields, typeof error.requestId === 'string' ? error.requestId : null, typeof error.reason === 'string' ? error.reason : null, typeof error.say === 'string' ? error.say : null, isObject(error.budget) ? (error.budget as BudgetTold) : null)
}

/** A route whose answer stays open, and tells what happens in pieces (`text/event-stream`). */
type StreamId = 'conversations.events'
/** Gives the pieces as they come, as soon as the Runtime has said yes. `lastEvent`: the number of the last one that the page has seen. */
export type OpenStream = <Id extends StreamId>(id: Id, input: CallInput<Id>, options: { signal: AbortSignal; lastEvent?: number }) => Promise<ReadableStream<Uint8Array>>

/** The ids that the Runtime makes at a sign-in have plain letters. With any other letter in a header the browser would send no request at all. */
const ofPage = ({ person, idleSeconds }: Pick<ClientOptions, 'person' | 'idleSeconds'>): Record<string, string> => {
  const drawnFor = person?.()
  return { ...(drawnFor && { 'x-runtime-person': encodeURIComponent(drawnFor) }), ...(idleSeconds && { 'x-runtime-idle': String(idleSeconds()) }) }
}

/** The same rules as for `createClient`: a stream from something in between is none, and a no of the Runtime is an `ApiError`. */
export function createOpenStream({ base, onAnswer = () => {}, ...options }: Omit<ClientOptions, 'timeoutMs'>): OpenStream {
  const send = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
  return async (id, input, { signal, lastEvent }) => {
    const { params, query } = input as { params?: Record<string, unknown>; query?: Record<string, unknown> }
    const lost = (response?: Response) => {
      signal.throwIfAborted()
      onAnswer(notReached(response))
      return new Unreachable(false)
    }
    const response = await send(new URL(addressOf(id, params, query), base).href, {
      method: 'GET', headers: { accept: 'text/event-stream', ...ofPage(options), ...(lastEvent !== undefined && { 'last-event-id': String(lastEvent) }) }, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal,
    }).catch(() => {
      throw lost()
    })
    noteServerDate(response.headers.get('date'))
    const build = response.headers.get('x-runtime-build')
    if (response.ok && response.body && response.headers.get('content-type')?.startsWith('text/event-stream')) {
      onAnswer({ reached: true, signedOut: false, build })
      return response.body
    }
    const error = errorIn(response.status, await response.json().catch(() => null))
    if (response.ok || error === null || error.code === 'unavailable') throw lost(response)
    onAnswer({ reached: true, signedOut: response.status === 401, build })
    throw error
  }
}

/** A route whose answer is a file that the Runtime makes, and that can also say why it makes none. */
type FileId = 'conversations.sheet_file'
export type FetchFile = <Id extends FileId>(id: Id, input: CallInput<Id>) => Promise<Blob>

/** The same rules once more. A page that only links to a file needs none of this: here the page says what is wrong. */
export function createFetchFile({ base, onAnswer = () => {}, timeoutMs = 90_000, ...options }: ClientOptions): FetchFile {
  const send = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
  return async (id, input) => {
    const { params, query } = input as { params?: Record<string, unknown>; query?: Record<string, unknown> }
    const lost = (response?: Response) => {
      onAnswer(notReached(response))
      return new Unreachable(false)
    }
    const response = await send(new URL(addressOf(id, params, query), base).href, { method: 'GET', headers: ofPage(options), credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) }).catch(() => {
      throw lost()
    })
    noteServerDate(response.headers.get('date'))
    const build = response.headers.get('x-runtime-build')
    // what something in between has sent is no file of the Runtime
    if (response.ok && response.headers.get('content-disposition')?.startsWith('attachment')) {
      const file = await response.blob().catch(() => {
        throw lost()
      })
      onAnswer({ reached: true, signedOut: false, build })
      return file
    }
    const error = errorIn(response.status, await response.json().catch(() => null))
    if (response.ok || error === null || error.code === 'unavailable') throw lost(response)
    onAnswer({ reached: true, signedOut: response.status === 401, build })
    throw error
  }
}

/**
 * Not the Runtime is away but a system of the company, and the page has a sentence for that: the index of a knowledge base (KBS-7), or a document
 * system that it reads (KBS-8). A check that every text has to pass is away (`NOT_LOOKED_AT`). Or its disk is full (`DISK_FULL`), or its database takes no change (`NO_CHANGES`): then everything can be read, and each change is refused until that is over.
 */
const SAYS_WHAT_IS_AWAY: ReadonlySet<string> = new Set(['index_away', 'system_away', ...NOT_LOOKED_AT, DISK_FULL, NO_CHANGES, RUNTIME_FULL, 'link_away'])

export function createClient({ base, timeoutMs = 20_000, onAnswer = () => {}, ...options }: ClientOptions): Client {
  const send = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
  return async (id, ...[input, { signal, timeoutMs: longest = timeoutMs, idempotencyKey, headers, onStatus, takesEvent = false } = {}]) => {
    const { method, file } = API_ROUTES[id]
    const { params, query, body } = (input ?? {}) as { params?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown }
    const url = new URL(addressOf(id, params, query), base).href
    const lost = (response?: Response) => {
      signal?.throwIfAborted()
      onAnswer(notReached(response))
      return new Unreachable(method !== 'GET')
    }
    let response: Response
    let text: string
    try {
      const time = AbortSignal.timeout(longest)
      response = await send(url, {
        method,
        headers: { ...headers, accept: takesEvent ? 'application/json, text/event-stream' : 'application/json', ...ofPage(options), ...(body !== undefined && { 'content-type': file ?? 'application/json' }), ...(idempotencyKey !== undefined && { 'idempotency-key': idempotencyKey }) },
        body: body === undefined ? undefined : file ? (body as Blob) : JSON.stringify(body),
        credentials: 'same-origin',
        // A sign-in page of a proxy in front would answer 200 with a document: nobody goes there, and `isFromBetween` sees it
        redirect: 'manual',
        cache: 'no-store',
        signal: signal ? AbortSignal.any([signal, time]) : time,
      })
      noteServerDate(response.headers.get('date'))
      text = response.status === 204 ? '' : await response.text()
    } catch {
      throw lost()
    }
    onStatus?.(response.status)
    let answer: unknown = null
    try {
      if (takesEvent && response.headers.get('content-type')?.startsWith('text/event-stream')) text = /^data: (.*)$/m.exec(text)?.[1] ?? ''
      if (text !== '') answer = JSON.parse(text)
    } catch {
      if (response.status !== 413) throw lost(response)
    }
    if (!response.ok) {
      const error = errorIn(response.status, answer)
      // A proxy in front takes no request as large as this. It passed nothing on, and says nothing about the Runtime behind it
      if (error === null && response.status === 413) throw new ApiError(413, 'too_large_on_the_way', 'Something in front of the Runtime takes no request as large as this.', [], null)
      // The Runtime is there and cannot do its work now: its database is away
      if (error === null || (error.code === 'unavailable' && !SAYS_WHAT_IS_AWAY.has(error.reason ?? ''))) throw lost(response)
      onAnswer({ reached: true, signedOut: response.status === 401, build: response.headers.get('x-runtime-build') })
      if (error.code === 'forbidden') error.roles = API_ROUTES[id].roles
      throw error
    }
    if (text === '' && response.status !== 204) throw lost(response)
    onAnswer({ reached: true, signedOut: false, build: response.headers.get('x-runtime-build') })
    return answer as Answer<typeof id>
  }
}
