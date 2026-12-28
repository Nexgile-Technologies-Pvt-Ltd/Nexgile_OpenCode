/** The commands that ask a Runtime: with an access key, through the company's proxy, and with the certificates that this machine trusts. */
import type { ClientRequest, IncomingHttpHeaders, IncomingMessage } from 'node:http'
import type { Call, Option, Surroundings } from './command.ts'
import { CommandError, EXIT, wrongUse } from './exit.ts'
import { addressOf, noAnswer, NoAnswer, sender } from './http.ts'
import { readNamed } from './named-file.ts'
import { VERSION } from './version.ts'

export const RUNTIME_OPTIONS: Record<string, Option> = {
  runtime: { value: '<address>', says: 'The Runtime, such as https://tools.example.com/agents. Without it: the variable NEXGILE_RUNTIME.' },
  'access-key-file': { value: '<file>', says: 'The access key of a program. Without it, its text is in the variable NEXGILE_ACCESS_KEY.' },
}
export const REASON: Option = { value: '<text>', says: 'Why. It stays in the record of the area. Needed.' }
export const RUNTIME_EXITS = {
  3: 'The Runtime does not know the access key, or its role may not do this.',
  4: 'The Runtime cannot be reached, or cannot answer now. The same call may work later.',
} as const

/** A list of the Runtime has at most so many at once. */
export const MOST_LISTED = 200
export function limitFrom({ options: { limit = '20' } }: Call): string {
  if (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > MOST_LISTED) throw wrongUse(`--limit is a number from 1 to ${MOST_LISTED}.`)
  return limit
}

const KEY = /^nxr_[A-Za-z0-9_-]{43}$/
/** Nothing came for so long. */
const QUIET_MS = 30_000
const EXAMPLE = { address: 'https://tools.example.com/agents', key: 'the access key', how: 'give the access key with --access-key-file or NEXGILE_ACCESS_KEY', what: 'a Runtime' }
/** More than any answer of the Runtime has. */
const MOST_BYTES = 64 * 1024 * 1024

export interface Send {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** What stands for `:run` and its like in the route. */
  params?: Record<string, string>
  query?: Record<string, string | undefined>
  /** Bytes go as they are, and everything else as JSON. */
  body?: Uint8Array | object
  /** What the bytes are: an archive when nothing is written. */
  contentType?: string
}

export interface Runtime {
  /** As people see it. */
  address: string
  version: string
  area: { id: string; name: string }
  /** Calls a route as the Runtime names it: `/api/v1/areas/:area/runs/:run`. The area is that of the key. */
  call<T>(route: string, send?: Send): Promise<T>
}

/** One Runtime as a program speaks with it: how it answers, and what each answer means for whoever typed the command. */
export interface Line {
  /** As people see it. */
  address: string
  /** One request as it is, for what is no route of the API. */
  send(path: string, send: Send): Promise<{ status: number; body: Buffer; headers: IncomingHttpHeaders }>
  call<T>(route: string, send?: Send): Promise<T>
  notTheRuntime(why: string): CommandError
}

/** `known`: the area for `:area`, and the version once it is known. */
export function openLine(base: URL, env: Surroundings['env'], identity: () => Record<string, string>, known: { area: string; version: string }): Line {
  const address = base.href.replace(/\/$/, '')
  const open = sender(base, env)

  const send: Line['send'] = (path, { method = 'GET', body, contentType }) =>
    new Promise((resolve, reject) => {
      const isBytes = body instanceof Uint8Array
      const bytes = body === undefined ? undefined : isBytes ? body : Buffer.from(JSON.stringify(body))
      const headers = {
        ...identity(),
        accept: 'application/json',
        'user-agent': `nexgile-agents/${VERSION}`,
        ...(bytes ? { 'content-type': contentType ?? (isBytes ? 'application/gzip' : 'application/json'), 'content-length': String(bytes.length) } : {}),
      }
      const answered = (response: IncomingMessage): void => {
        const parts: Buffer[] = []
        let size = 0
        response.on('data', (part: Buffer) => {
          parts.push(part)
          if ((size += part.length) > MOST_BYTES) request.destroy(Object.assign(new Error('too much'), { code: 'too much for an answer' }))
        })
        response.on('error', reject)
        response.on('end', () => resolve({ status: response.statusCode!, body: Buffer.concat(parts), headers: response.headers }))
      }
      const request: ClientRequest = open(path, { method, headers, timeout: QUIET_MS }, answered)
      request.on('timeout', () => request.destroy(new NoAnswer()))
      request.on('error', reject)
      request.end(bytes)
    })

  const notTheRuntime = (why: string) => new CommandError(EXIT.notReachable, 'no_runtime', `What answers at ${address} is no Runtime: ${why}. Is the address right, with its path?`)
  /**
   * An answer from 500 on that is no JSON. The Runtime words its own errors in JSON, so this is the page of a proxy or a load balancer in
   * front of it: nginx answers 502 when the Runtime is away, HAProxy 503, and both 504 when they did not wait for it.
   */
  const inFront = (status: number): string => {
    const who = `Something in front of the Runtime at ${address} answered in its place, with the status ${status}`
    if (status === 502 || status === 503) return `${who}: it does not reach the Runtime now. See whether the Runtime runs, then send the command again.`
    if (status === 504) return `${who}: it did not wait for the answer. What the command asked for may be done all the same, so look before you send it again. An answer of the Runtime can take up to 100 seconds: let what stands in front wait that long, such as proxy_read_timeout of nginx.`
    return `${who}. The Runtime did not say this, so look at what stands in front of it.`
  }
  /** The answer as JSON, or null when it is none. */
  const ask = async (path: string, what: Send): Promise<{ status: number; json: any }> => {
    const { status, body, headers: { location: to } } = await send(path, what).catch((err: unknown) => Promise.reject(noAnswer(err, `the Runtime at ${address}`, env)))
    if (status >= 300 && status < 400) throw notTheRuntime(`it sends us to another address${to && URL.canParse(to) ? ` (${new URL(to).origin})` : ''}`)
    if (status === 204) return { status, json: null }
    try {
      return { status, json: JSON.parse(body.toString('utf8')) as unknown }
    } catch {
      if (status >= 500) return { status, json: null }
      // the Runtime itself answers in JSON, and takes the largest release
      if (status === 413) throw new CommandError(EXIT.problem, 'too_large', `Something in front of the Runtime at ${address} takes no request as large as this. Raise its limit, such as client_max_body_size of nginx.`)
      throw notTheRuntime(`the answer with the status ${status} is no JSON`)
    }
  }

  const call = async <T>(route: string, what: Send = {}): Promise<T> => {
    const path = route.replaceAll(/:(\w+)/g, (_, name: string) => encodeURIComponent(name === 'area' ? known.area : what.params![name]!))
    const query = new URLSearchParams(Object.entries(what.query ?? {}).filter((entry): entry is [string, string] => entry[1] !== undefined)).toString()
    const { status, json } = await ask(query === '' ? path : `${path}?${query}`, what)
    if (status < 400) return json as T
    const { code, message, requestId, ...more } = (json?.error ?? {}) as { code?: string; message?: string; requestId?: string }
    const says = typeof message === 'string' ? message : json === null && status >= 500 ? inFront(status) : `The Runtime answered with the status ${status}.`
    if (status === 401 || status === 403) throw new CommandError(EXIT.notAllowed, code ?? 'forbidden', says)
    if (status === 429 || status >= 500) throw new CommandError(EXIT.notReachable, code ?? 'unavailable', `${says}${requestId ? ` (request ${requestId})` : ''}`)
    if ((status === 404 || status === 405) && known.version !== '') {
      const { json: description } = await ask('/api/v1/openapi.json', {})
      const isKnown = Object.hasOwn(description?.paths?.[route.replaceAll(/:(\w+)/g, '{$1}')] ?? {}, (what.method ?? 'GET').toLowerCase())
      if (!isKnown) throw new CommandError(EXIT.problem, 'other_version', `The Runtime at ${address} has version ${known.version} and does not know what this command asks for. This command line has version ${VERSION}. Bring the older one of the two up to date.`)
    }
    throw new CommandError(EXIT.problem, code ?? 'refused', says, more)
  }
  return { address, send, call, notTheRuntime }
}

/** Finds the Runtime and the access key, and asks who that key is. */
export async function connect({ options }: Call, around: Surroundings): Promise<Runtime> {
  const { env } = around
  const given = options.runtime ?? env.NEXGILE_RUNTIME
  if (!given) throw wrongUse('Say which Runtime: --runtime https://tools.example.com/agents, or the variable NEXGILE_RUNTIME.')
  const base = addressOf(given, options.runtime === undefined ? 'NEXGILE_RUNTIME' : '--runtime', EXAMPLE)
  const file = options['access-key-file']
  if (file === undefined && !env.NEXGILE_ACCESS_KEY) throw wrongUse('Give the access key: --access-key-file <file>, or its text in the variable NEXGILE_ACCESS_KEY. An administrator of the area makes one.')
  const key = (file === undefined ? env.NEXGILE_ACCESS_KEY! : new TextDecoder().decode(readNamed(file, around, 'the file of an access key', 10_000).bytes)).trim()
  if (!KEY.test(key)) throw new CommandError(EXIT.problem, 'wrong_key', `${file === undefined ? 'NEXGILE_ACCESS_KEY' : file} has no access key in it. One begins with nxr_ and has 47 characters.`)

  const known = { area: '', version: '' }
  const { address, call, notTheRuntime } = openLine(base, env, () => ({ authorization: `Bearer ${key}` }), known)
  const me = await call<{ kind?: unknown; version?: unknown; areas?: Array<{ id: string; name: string }> } | null>('/api/v1/me')
  if (me?.kind !== 'access_key' || typeof me.version !== 'string' || !Array.isArray(me.areas)) throw notTheRuntime('it does not say whose key this is')
  const [first] = me.areas
  if (!first) throw new CommandError(EXIT.notAllowed, 'no_area', 'The area of this access key is not open any more.')
  Object.assign(known, { area: first.id, version: me.version })
  return { address, version: me.version, area: { id: first.id, name: first.name }, call }
}
