/** The commands that ask a Runtime: with an access key, through the company's proxy, and with the certificates that this machine trusts. */
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http'
import { Agent, request as httpsRequest } from 'node:https'
import { getCACertificates, type ConnectionOptions } from 'node:tls'
import type { Call, Option, Surroundings } from './command.ts'
import { CommandError, EXIT, wrongUse } from './exit.ts'
import { readNamed } from './named-file.ts'
import { VERSION } from './version.ts'

export const RUNTIME_OPTIONS: Record<string, Option> = {
  runtime: { value: '<address>', says: 'The Runtime, such as https://tools.example.com/agents. Without it: the variable NEXGILE_RUNTIME.' },
  'access-key-file': { value: '<file>', says: 'The access key of a program. Without it, its text is in the variable NEXGILE_ACCESS_KEY.' },
}
export const RUNTIME_EXITS = {
  3: 'The Runtime does not know the access key, or its role may not do this.',
  4: 'The Runtime cannot be reached, or cannot answer now. The same call may work later.',
} as const

const KEY = /^nxr_[A-Za-z0-9_-]{43}$/
/** Nothing came for so long. */
const QUIET_MS = 30_000
/** More than any answer of the Runtime has. */
const MOST_BYTES = 64 * 1024 * 1024

const isThisMachine = (host: string): boolean => host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host)

/** The address as it was given, without its last `/`. No message repeats one that is wrong: it may have a password in it. */
function addressOf(text: string, from: string): URL {
  const url = URL.canParse(text) ? new URL(text) : null
  if (!url || !/^https?:$/.test(url.protocol)) throw wrongUse(`${from} is no address. Write it as https://tools.example.com/agents.`)
  if (url.username || url.password || url.search || url.hash) throw wrongUse(`${from} has more than an address in it. Write it as https://tools.example.com/agents, and give the access key with --access-key-file or NEXGILE_ACCESS_KEY.`)
  if (url.protocol === 'http:' && !isThisMachine(url.hostname)) throw wrongUse(`${from} begins with http://, and others in the network could read the access key. Use https://. Only a Runtime on this machine may do without.`)
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url
}

const CERTIFICATE = /^(?:SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_(?:VERIFY_LEAF_SIGNATURE|GET_ISSUER_CERT(?:_LOCALLY)?))$/

/** Why no answer came, in words. Neither the address of the proxy nor its login is in them. */
function noAnswer(err: unknown, at: string, env: Surroundings['env']): CommandError {
  const { code = 'unknown error', statusCode } = err as NodeJS.ErrnoException & { statusCode?: number }
  const words: Record<string, string> = {
    ECONNREFUSED: 'nothing listens there',
    ENOTFOUND: 'this name is not known in this network',
    EAI_AGAIN: 'the name service does not answer',
    ETIMEDOUT: 'no answer came in time',
    ECONNRESET: 'the connection was closed before the answer',
    EHOSTUNREACH: 'there is no way to it from here',
    ENETUNREACH: 'there is no network',
    CERT_HAS_EXPIRED: 'its certificate has ended',
    CERT_NOT_YET_VALID: 'its certificate does not hold yet. Is the clock of this machine right?',
    ERR_TLS_CERT_ALTNAME_INVALID: 'its certificate is for another name',
    ERR_PROXY_TUNNEL: `the proxy refused the connection${statusCode === undefined ? '' : ` with the status ${statusCode}`}`,
  }
  const why = CERTIFICATE.test(code)
    ? 'its certificate comes from an authority that this machine does not trust. If it is the one of your company, set NODE_EXTRA_CA_CERTS to its PEM file'
    : (words[code] ?? 'the connection failed')
  // Node.js before 22.21 does not know the option, and says nothing about it
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number)
  const isBlind = (env.HTTPS_PROXY || env.https_proxy) && (major < 22 || (major === 22 && minor < 21) || (major === 24 && minor < 5) || major === 23)
  return new CommandError(EXIT.notReachable, 'not_reachable', `Cannot reach the Runtime at ${at}: ${why} (${code}).${isBlind ? ` A proxy is set, and Node.js ${process.versions.node} does not use it. Node.js 22.21 and later does.` : ''}`)
}

function certificates(): ConnectionOptions['ca'] {
  // also those of the system, where a company puts its own. Node.js alone takes only its own list and NODE_EXTRA_CA_CERTS
  return typeof getCACertificates === 'function' ? [...getCACertificates('default'), ...getCACertificates('system')] : undefined
}

export interface Send {
  method?: 'GET' | 'POST' | 'DELETE'
  /** What stands for `:run` and its like in the route. */
  params?: Record<string, string>
  query?: Record<string, string | undefined>
  /** Bytes go as they are, and everything else as JSON. */
  body?: Uint8Array | object
}

export interface Runtime {
  /** As people see it. */
  address: string
  version: string
  area: { id: string; name: string }
  /** Calls a route as the Runtime names it: `/api/v1/areas/:area/runs/:run`. The area is that of the key. */
  call<T>(route: string, send?: Send): Promise<T>
}

/** Finds the Runtime and the access key, and asks who that key is. */
export async function connect({ options }: Call, around: Surroundings): Promise<Runtime> {
  const { env } = around
  const given = options.runtime ?? env.NEXGILE_RUNTIME
  if (!given) throw wrongUse('Say which Runtime: --runtime https://tools.example.com/agents, or the variable NEXGILE_RUNTIME.')
  const base = addressOf(given, options.runtime === undefined ? 'NEXGILE_RUNTIME' : '--runtime')
  const file = options['access-key-file']
  if (file === undefined && !env.NEXGILE_ACCESS_KEY) throw wrongUse('Give the access key: --access-key-file <file>, or its text in the variable NEXGILE_ACCESS_KEY. An administrator of the area makes one.')
  const key = (file === undefined ? env.NEXGILE_ACCESS_KEY! : new TextDecoder().decode(readNamed(file, around, 'the file of an access key', 10_000).bytes)).trim()
  if (!KEY.test(key)) throw new CommandError(EXIT.problem, 'wrong_key', `${file === undefined ? 'NEXGILE_ACCESS_KEY' : file} has no access key in it. One begins with nxr_ and has 47 characters.`)

  const address = base.href.replace(/\/$/, '')
  const isSecure = base.protocol === 'https:'
  // a key for this machine never goes to a proxy
  const secure = isSecure ? { agent: new Agent({ keepAlive: true, ca: certificates(), ...(isThisMachine(base.hostname) ? {} : { proxyEnv: env }) } as ConstructorParameters<typeof Agent>[0]) } : {}

  const send = (path: string, { method = 'GET', body }: Send): Promise<{ status: number; body: Buffer; to: string | undefined }> =>
    new Promise((resolve, reject) => {
      const isBytes = body instanceof Uint8Array
      const bytes = body === undefined ? undefined : isBytes ? body : Buffer.from(JSON.stringify(body))
      const headers = {
        authorization: `Bearer ${key}`,
        accept: 'application/json',
        'user-agent': `nexgile-agents/${VERSION}`,
        ...(bytes ? { 'content-type': isBytes ? 'application/gzip' : 'application/json', 'content-length': String(bytes.length) } : {}),
      }
      const answered = (response: IncomingMessage): void => {
        const parts: Buffer[] = []
        let size = 0
        response.on('data', (part: Buffer) => {
          parts.push(part)
          if ((size += part.length) > MOST_BYTES) request.destroy(Object.assign(new Error('too much'), { code: 'too much for an answer' }))
        })
        response.on('error', reject)
        response.on('end', () => resolve({ status: response.statusCode!, body: Buffer.concat(parts), to: response.headers.location }))
      }
      const request: ClientRequest = (isSecure ? httpsRequest : httpRequest)(`${address}${path}`, { method, headers, timeout: QUIET_MS, ...secure }, answered)
      request.on('timeout', () => request.destroy(Object.assign(new Error('no answer'), { code: 'ETIMEDOUT' })))
      request.on('error', reject)
      request.end(bytes)
    })

  const notTheRuntime = (why: string) => new CommandError(EXIT.notReachable, 'no_runtime', `What answers at ${address} is no Runtime: ${why}. Is the address right, with its path?`)
  /** The answer as JSON, or null when it is none. */
  const ask = async (path: string, what: Send): Promise<{ status: number; json: any }> => {
    const { status, body, to } = await send(path, what).catch((err: unknown) => Promise.reject(noAnswer(err, address, env)))
    if (status >= 300 && status < 400) throw notTheRuntime(`it sends us to another address${to && URL.canParse(to) ? ` (${new URL(to).origin})` : ''}`)
    if (status === 204) return { status, json: null }
    try {
      return { status, json: JSON.parse(body.toString('utf8')) as unknown }
    } catch {
      if (status >= 500) return { status, json: null }
      throw notTheRuntime(`the answer with the status ${status} is no JSON`)
    }
  }

  let version = ''
  let area = { id: '', name: '' }
  const call = async <T>(route: string, what: Send = {}): Promise<T> => {
    const path = route.replaceAll(/:(\w+)/g, (_, name: string) => encodeURIComponent(name === 'area' ? area.id : what.params![name]!))
    const query = new URLSearchParams(Object.entries(what.query ?? {}).filter((entry): entry is [string, string] => entry[1] !== undefined)).toString()
    const { status, json } = await ask(query === '' ? path : `${path}?${query}`, what)
    if (status < 400) return json as T
    const { code, message, requestId, ...more } = (json?.error ?? {}) as { code?: string; message?: string; requestId?: string }
    const says = typeof message === 'string' ? message : `The Runtime answered with the status ${status}.`
    if (status === 401 || status === 403) throw new CommandError(EXIT.notAllowed, code ?? 'forbidden', says)
    if (status === 429 || status >= 500) throw new CommandError(EXIT.notReachable, code ?? 'unavailable', `${says}${requestId ? ` (request ${requestId})` : ''}`)
    if ((status === 404 || status === 405) && version !== '') {
      const { json: description } = await ask('/api/v1/openapi.json', {})
      const isKnown = Object.hasOwn(description?.paths?.[route.replaceAll(/:(\w+)/g, '{$1}')] ?? {}, (what.method ?? 'GET').toLowerCase())
      if (!isKnown) throw new CommandError(EXIT.problem, 'other_version', `The Runtime at ${address} has version ${version} and does not know what this command asks for. This command line has version ${VERSION}. Bring the older one of the two up to date.`)
    }
    throw new CommandError(EXIT.problem, code ?? 'refused', says, more)
  }

  const me = await call<{ kind?: unknown; version?: unknown; areas?: Array<{ id: string; name: string }> } | null>('/api/v1/me')
  if (me?.kind !== 'access_key' || typeof me.version !== 'string' || !Array.isArray(me.areas)) throw notTheRuntime('it does not say whose key this is')
  const [first] = me.areas
  if (!first) throw new CommandError(EXIT.notAllowed, 'no_area', 'The area of this access key is not open any more.')
  version = me.version
  area = { id: first.id, name: first.name }
  return { address, version, area, call }
}
