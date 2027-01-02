/**
 * RUN-20: the runner's key proxy. An agent process (the Pi subprocess, the Claude Code CLI) holds a per-session token,
 * never the provider key: its provider requests go to this proxy on 127.0.0.1, which checks the token, the process,
 * the destination and the path, puts the real key in place of the token and passes the request on, streaming the
 * answer back unbuffered.
 *
 * A request: `<method> http://127.0.0.1:<port>/k/<route>/<host>/<path>?<query>`, the token where the provider's client
 * puts its key (`Authorization: Bearer`, `x-api-key`, `api-key`, `x-goog-api-key` or the `key` query parameter). A
 * bearer may also be a stand-in that carries the token (RUN-23: Pi's ChatGPT client reads its account from its key, a
 * JWT, `keyProxyChatGptKey`; its Copilot client the API host, `keyProxyCopilotToken`).
 * - `route` names one grant (a session's connection); unknown: 404 `unknown_route`.
 * - `host` must be one of the grant's (the connection's provider, `broker.ts`), and the path under one of that host's
 *   prefixes (the provider's base path); else 403 `host_not_allowed` or `path_not_allowed`.
 * - The token must be the grant's (compared in constant time); another grant's token is `stolen_token`, a wrong one
 *   `bad_token`: 401. A request with no credential at all is passed on without one (`forwarded_anonymous`).
 * - The connection must come from the grant's agent process: the process holding the client end of the TCP connection
 *   (`/proc/net/tcp`, then the `fd` folders of the runner's own process tree) started with the grant's address in its
 *   environment (`NEXGILE_KEY_PROXY_URL` for Pi, `ANTHROPIC_BASE_URL` for Claude). A token taken from one session and
 *   used from another process, with or without that session's route, is `wrong_process`, 401. Sandboxed commands have
 *   their own network namespace and never reach the proxy at all.
 * - The key is read from the runner's credential store for each request (`loadKey`), so a changed key is used at once. When the
 *   provider refuses it, the runner looks whether there is a newer one (`refused`: the organisation's settings come with the
 *   heartbeat, up to 30 seconds after somebody replaced a shared key) and sends the request once more with that.
 *
 * RUN-23: a grant's `credential` says what goes in place of the token.
 * - `key` (RUN-20's, the default): the key, where the token was.
 * - `bearer`: an access token the runner mints or refreshes (a service account's, a sign-in's), as `Authorization:
 *   Bearer`; the token's own header or query parameter is removed.
 * - `sigv4`: AWS access keys. The agent signs with placeholder credentials whose access key id is the token
 *   (`sigv4.ts`); the proxy drops that signature and signs the request again for the real host.
 * A credential the provider refused (`CredentialRefused` from `load`: a revoked key, an expired secret) is answered 403
 * `credential_refused` with the reason as `error.message`, which the agent shows: no retry would change it (the Claude
 * CLI asks again ten times over minutes after a 401, and not after a 403). When the
 * provider answers 401 to a minted access token, the proxy drops it and mints once more: a refusal then answers that
 * request with its reason in place of the provider's 401 (a key revoked mid-session); a new token is sent with the same
 * request once more (the request was buffered), so a token revoked or run out early costs the agent nothing; a second
 * 401 goes back as it came. The grant keeps the last refusal's reason (`refusal()`) until
 * a credential loads again: the Claude CLI wraps the reason in its own advice and Pi's ChatGPT client keeps only the
 * message, so their backends read it there.
 *
 * CTL-1: with `spending`, a request that asks a model waits until a budget has room for it, and what the answer says that
 * it used is read as it passes. At the end of a budget it is answered 403 `budget_ended`. A connection without a key has
 * a grant for this too (`none`): the token is taken away and nothing put in its place.
 *
 * CTL-13: with `look`, every text of a request is looked at first (`message-rules/gate.ts`): it goes on as it came, with other words in it, or not at all
 * (403 `message_rules`, with the sentence that the agent shows).
 *
 * Nothing of a request is logged but its outcome (`onOutcome`): never the token, the key, a header, the path or a body.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import type { LookPass } from '../message-rules/gate.ts'
import { LEFT_OUT } from '../message-rules/says.ts'
import { readUsage, type UsedTokens } from '../spending/measure.ts'
import type { SentTokens } from '../spending/sent.ts'
import { awsRegionOfHost, sigV4AccessKeyId, signAwsRequest, SIGV4_REQUEST_HEADERS, type AwsCredentials } from './sigv4.ts'
import { CredentialRefused } from './token-sources.ts'

export type { AwsCredentials } from './sigv4.ts'

/** Where a client puts its key: the header (or query parameter) the token was found in is where the key goes. */
const KEY_HEADERS = ['authorization', 'x-api-key', 'api-key', 'x-goog-api-key'] as const
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length'])
/** The largest request body passed on (a turn with images stays well under it). */
export const MAX_REQUEST_BYTES = 64 * 1024 * 1024
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])

export type KeyProxyResult =
  | 'forwarded'
  | 'forwarded_anonymous'
  | 'unknown_route'
  | 'host_not_allowed'
  | 'path_not_allowed'
  | 'bad_token'
  | 'stolen_token'
  | 'wrong_process'
  | 'no_key'
  | 'credential_refused'
  | 'upstream_error'
  | 'budget_ended'
  | 'message_rules'
  | 'bad_request'

export interface KeyProxyOutcome {
  result: KeyProxyResult
  /** The grant's session, when the route was known. */
  sessionId?: string
  /** For `forwarded`: the upstream's status, and the time the proxy added before the request left (ms). */
  status?: number
  addedMs?: number
  /** For `forwarded`: how long its texts were looked at (ms). */
  lookedMs?: number
}

/** Where a grant's host is reached: its origin (`https://api.deepseek.com`) and the path prefixes a request may use. */
export interface KeyGrantTarget {
  origin: string
  /** `/v1`, …; `/` allows every path. */
  paths: readonly string[]
}

/**
 * What the proxy puts in place of a grant's token (RUN-23). Each `load` runs per request: null (or a throw) is
 * `no_key`, a `CredentialRefused` throw is `credential_refused`.
 */
export type GrantCredential =
  /**
   * A key, put where the token was (the same header or query parameter). `refused` is asked when the provider refuses one: whoever
   * replaced it may have done so a moment ago. When `load` has another one after it, the request goes out once more with that.
   */
  | { kind: 'key'; load: () => Promise<string | null>; refused?: () => Promise<void> }
  /**
   * An access token the runner mints or refreshes, sent as `Authorization: Bearer`. `rejected` is told when the
   * provider answers 401 to one (revoked, expired early), so the next `load` mints again.
   */
  | { kind: 'bearer'; load: () => Promise<string | null>; rejected?: (token: string) => void }
  /** AWS access keys: the request is signed again for `service`, in the target host's region or else `region`. */
  | { kind: 'sigv4'; load: () => Promise<AwsCredentials | null>; service: string; region: string }
  /** The connection has no key (CTL-1): its requests come this way only to be counted. */
  | { kind: 'none' }

/** What a request may cost, asked before it leaves (CTL-1, `spending/spending.ts`). */
export interface AskedRequest {
  sessionId: string
  connectionSlug: string | undefined
  method: string
  path: string
  body: ArrayBuffer | undefined
  /** How the body is packed (`Content-Encoding`). */
  encoding: string | null
}
/** Null: the request asks no model, or nobody counts. */
export type SpendPass =
  | null
  /** `sent`: what it sends, as far as anybody can say before its provider counts. `isRough`: the provider never said what it used. */
  | { state: 'go'; sent: SentTokens; done: (used: UsedTokens | null, isRough?: boolean) => void }
  | { state: 'refused'; status: 403 | 503; message: string }

export interface KeyGrantInput {
  sessionId: string
  /** The connection whose requests these are, for what its models cost (CTL-1). */
  connectionSlug?: string
  /** Hosts (`name` or `name:port`, lower case) this grant may reach. */
  targets: ReadonlyMap<string, KeyGrantTarget>
  /** The real key, read when a request comes (null: the connection has none now). Shorthand for a `key` credential. */
  loadKey?: () => Promise<string | null>
  /** What goes in place of the token (RUN-23); `loadKey` when not given. */
  credential?: GrantCredential
  /** The agent process, once known: looked at first when finding which process a connection comes from. */
  pid?: () => number | undefined
}

export interface KeyGrant {
  /** The token the agent process holds instead of the key. */
  readonly token: string
  /** `http://127.0.0.1:<port>/k/<route>`: a request goes to `<baseUrl>/<host>/<path>`. */
  readonly baseUrl: string
  /** The hosts of `targets`. */
  readonly hosts: readonly string[]
  /** The reason of the last `credential_refused` answer for this grant, or null (none yet, or a credential loaded since). */
  refusal(): string | null
  /** What the last request of this grant was told when the rules for messages held it back (CTL-13), or null when it went. */
  heldBack(): string | null
  revoke(): void
}

interface Grant {
  route: string
  digest: Buffer
  input: KeyGrantInput
  credential: GrantCredential
  refusal: string | null
  heldBack: string | null
}

/** Which process a loopback connection from `peerPort` comes from: its environment, or null when none is found. */
export type PeerEnviron = (peerPort: number, serverPort: number, hint: number | undefined) => string | null

export interface KeyProxyOptions {
  onOutcome?: (outcome: KeyProxyOutcome) => void
  /** Budgets in money (CTL-1). */
  spending?: (request: AskedRequest, signal: AbortSignal) => Promise<SpendPass>
  /** The rules for messages (CTL-13). */
  look?: (request: AskedRequest, signal: AbortSignal) => Promise<LookPass>
  /** For tests: the fetch that reaches the upstream. */
  fetch?: typeof fetch
  /**
   * How a connection's process is found (default: `procPeerEnviron()` on Linux). `false` turns the process check off:
   * only for a runner that is not on Linux (development), never in the cloud.
   */
  peerEnviron?: PeerEnviron | false
}

export interface KeyProxy {
  readonly port: number
  grant(input: KeyGrantInput): KeyGrant
  /** Revokes every grant of a session (its end, or its connection changed). */
  revokeSession(sessionId: string): void
  /** Grants alive (for tests and the health line). */
  size(): number
  stop(): Promise<void>
}

const digestOf = (token: string): Buffer => createHash('sha256').update(token).digest()

/**
 * A bearer that carries the token after what the provider's client reads from its key: a stand-in JWT (two base64
 * parts, then the token: ChatGPT) or a stand-in Copilot token (`proxy-ep=<host>;` then the token).
 */
const STAND_INS = [
  /^[A-Za-z0-9+/_-]+\.[A-Za-z0-9+/_-]+\.(nxkp_[A-Za-z0-9_-]{43})$/,
  /^proxy-ep=[a-z0-9.-]+;(nxkp_[A-Za-z0-9_-]{43})$/,
]

/**
 * Where the token is in a request: the header's name (or `query:key`, or `sigv4` for an AWS signature whose access
 * key id it is) and the token. `also`: the other headers that hold the same one (Pi asks a server of one's own that speaks as
 * Anthropic does with `Authorization` and `x-api-key`). The provider may read either.
 */
function findToken(req: Request, url: URL): { carrier: string; token: string; also: readonly string[] } | null {
  for (const name of KEY_HEADERS) {
    const value = req.headers.get(name)
    if (!value) continue
    if (name === 'authorization' && /^AWS4-HMAC-SHA256\s/i.test(value)) {
      const keyId = sigV4AccessKeyId(value)
      if (keyId) return { carrier: 'sigv4', token: keyId, also: [] }
      continue
    }
    let token = (name === 'authorization' ? value.replace(/^Bearer\s+/i, '') : value).trim()
    // RUN-23: Pi's ChatGPT and Copilot clients send the token inside a stand-in (`keyProxyChatGptKey`, `keyProxyCopilotToken`)
    if (name === 'authorization') token = STAND_INS.map(pattern => pattern.exec(token)?.[1]).find(Boolean) ?? token
    if (token) return { carrier: name, token, also: KEY_HEADERS.filter(other => other !== name && req.headers.get(other)?.trim() === token) }
  }
  const key = url.searchParams.get('key')
  return key ? { carrier: 'query:key', token: key, also: [] } : null
}

/** The inode of the client end of a loopback TCP connection from `peerPort` to `serverPort` (Linux), or null. */
export function clientSocketInode(peerPort: number, serverPort: number, read: (path: string) => string = p => readFileSync(p, 'utf8')): string | null {
  const hex = (port: number) => port.toString(16).toUpperCase().padStart(4, '0')
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text: string
    try {
      text = read(file)
    } catch {
      continue
    }
    for (const line of text.split('\n').slice(1)) {
      const fields = line.trim().split(/\s+/)
      if (fields.length < 10) continue
      const [local, remote, inode] = [fields[1]!, fields[2]!, fields[9]!]
      if (local.endsWith(`:${hex(peerPort)}`) && remote.endsWith(`:${hex(serverPort)}`) && inode !== '0') return inode
    }
  }
  return null
}

/** `root` and every process under it (from `/proc/<pid>/task/<tid>/children`), breadth first. */
export function processTree(root: number, limit = 4096): number[] {
  const out: number[] = []
  const queue = [root]
  const seen = new Set<number>()
  while (queue.length && out.length < limit) {
    const pid = queue.shift()!
    if (seen.has(pid)) continue
    seen.add(pid)
    out.push(pid)
    let tasks: string[]
    try {
      tasks = readdirSync(`/proc/${pid}/task`)
    } catch {
      continue
    }
    for (const task of tasks) {
      try {
        const children = readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8').trim()
        if (children) for (const child of children.split(/\s+/)) queue.push(Number(child))
      } catch { /* gone */ }
    }
  }
  return out
}

/** Whether `pid` holds the socket `inode`. */
export function processHoldsSocket(pid: number, inode: string): boolean {
  const want = `socket:[${inode}]`
  let fds: string[]
  try {
    fds = readdirSync(`/proc/${pid}/fd`)
  } catch {
    return false
  }
  for (const fd of fds) {
    try {
      if (readlinkSync(`/proc/${pid}/fd/${fd}`) === want) return true
    } catch { /* closed meanwhile */ }
  }
  return false
}

/**
 * The default `PeerEnviron` (Linux): the client socket's inode from `/proc/net/tcp`, the process of `root`'s tree
 * holding it (the grant's own process first), and that process's environment as it started. Remembered per socket
 * inode (a keep-alive connection is looked up once; inodes are not reused while the socket lives).
 */
export function procPeerEnviron(root: number = process.pid, cacheSize = 512): PeerEnviron {
  const cache = new Map<string, string | null>()
  return (peerPort, serverPort, hint) => {
    const inode = clientSocketInode(peerPort, serverPort)
    if (!inode) return null
    if (cache.has(inode)) return cache.get(inode)!
    let environ: string | null = null
    const candidates = hint !== undefined ? [hint, ...processTree(root).filter(p => p !== hint)] : processTree(root)
    for (const pid of candidates) {
      if (pid === process.pid || !processHoldsSocket(pid, inode)) continue
      try {
        environ = readFileSync(`/proc/${pid}/environ`, 'utf8')
      } catch {
        environ = null
      }
      break
    }
    cache.set(inode, environ)
    if (cache.size > cacheSize) cache.delete(cache.keys().next().value!)
    return environ
  }
}

/**
 * Whether a request path (after the host) is under one of `prefixes`: no encoded dot or slash, which a server may
 * decode, unless `/` (every path) is allowed and there is no prefix to leave (a Bedrock model id that is an ARN is
 * one path segment with encoded slashes).
 */
export function pathAllowed(path: string, prefixes: readonly string[]): boolean {
  if (prefixes.includes('/')) return path.startsWith('/')
  if (/%2e|%2f|%5c/i.test(path) || path.includes('\\')) return false
  return prefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))
}

/** The answer as it came, read on its way. `done` hears once what it used, however it ends. */
function counted(body: ReadableStream<Uint8Array>, contentType: string | null, pass: Extract<SpendPass, { state: 'go' }>): ReadableStream<Uint8Array> {
  const reader = readUsage(contentType)
  const source = body.getReader()
  let isOver = false
  const finish = () => {
    if (isOver) return
    isOver = true
    const used = reader.end()
    // one that broke off or never said what it used is charged for what was sent, and for what came back until then
    if (used) pass.done(used)
    else pass.done({ ...pass.sent, output: reader.roughOutput() }, true)
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await source.read()
        if (done) {
          finish()
          controller.close()
          return
        }
        reader.push(value)
        // Counted before whoever asked sees the end: an engine reports its use in that moment, and the report takes the place of what was measured
        if (reader.isOver()) finish()
        controller.enqueue(value)
      } catch (error) {
        finish()
        controller.error(error)
      }
    },
    async cancel(reason) {
      finish()
      await source.cancel(reason).catch(() => {})
    },
  })
}

export async function startKeyProxy(opts: KeyProxyOptions = {}): Promise<KeyProxy> {
  const grants = new Map<string, Grant>()
  const upstreamFetch = opts.fetch ?? fetch
  const peerEnviron = opts.peerEnviron === false ? null : (opts.peerEnviron ?? (process.platform === 'linux' ? procPeerEnviron() : null))
  const outcome = (o: KeyProxyOutcome) => opts.onOutcome?.(o)
  const deny = (status: number, result: KeyProxyResult, sessionId?: string) => {
    outcome({ result, ...(sessionId ? { sessionId } : {}) })
    return Response.json({ error: { type: 'key_proxy', code: result } }, { status })
  }
  const refused = (grant: Grant, error: CredentialRefused) => {
    grant.refusal = error.message
    outcome({ result: 'credential_refused', sessionId: grant.input.sessionId })
    return Response.json({ type: 'error', error: { type: 'key_proxy', code: 'credential_refused', message: error.message } }, { status: 403 })
  }

  let port = 0
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    maxRequestBodySize: MAX_REQUEST_BYTES,
    async fetch(req, srv) {
      const arrived = performance.now()
      let url: URL
      try {
        url = new URL(req.url)
      } catch {
        return deny(400, 'bad_request')
      }
      const match = /^\/k\/([0-9a-f]{32})\/([a-z0-9.-]+(?::\d{1,5})?)(\/.*)?$/.exec(url.pathname)
      if (!match) return deny(404, 'unknown_route')
      const [, route, host, rest] = match as unknown as [string, string, string, string | undefined]
      const grant = grants.get(route)
      if (!grant) return deny(404, 'unknown_route')
      const { sessionId } = grant.input
      const target = grant.input.targets.get(host)
      if (!target) return deny(403, 'host_not_allowed', sessionId)
      const path = rest ?? '/'
      if (!pathAllowed(path, target.paths)) return deny(403, 'path_not_allowed', sessionId)
      if (!METHODS.has(req.method)) return deny(405, 'bad_request', sessionId)
      // A request with no credential at all (the Claude CLI's `HEAD /api/hello` reachability check) is passed on
      // as it came, with no key: it gets nothing the agent could not get from the provider itself
      const found = findToken(req, url)
      const presented = found ? digestOf(found.token) : null
      if (found && (!presented || !timingSafeEqual(presented, grant.digest))) {
        const other = presented && [...grants.values()].some(g => g !== grant && timingSafeEqual(presented, g.digest))
        return deny(401, other ? 'stolen_token' : 'bad_token', sessionId)
      }
      if (peerEnviron) {
        const peer = srv.requestIP(req)
        const environ = peer ? peerEnviron(peer.port, port, grant.input.pid?.()) : null
        // The grant's address as a whole word of the environment: `…/k/<route>` then the end of the value or a `/`
        const base = `http://127.0.0.1:${port}/k/${route}`
        if (!environ || !environ.split('\0').some(entry => { const at = entry.indexOf(base); return at > 0 && (entry.length === at + base.length || entry[at + base.length] === '/') })) {
          return deny(401, 'wrong_process', sessionId)
        }
      }
      const { credential } = grant
      // Whoever holds no key says so with the token all the same, or its use is counted for nobody
      if (!found && credential.kind === 'none' && req.method === 'POST') return deny(401, 'bad_token', sessionId)
      // A key has nowhere to go in an AWS signature: only a `sigv4` grant takes one
      if (found?.carrier === 'sigv4' && credential.kind !== 'sigv4') return deny(400, 'bad_request', sessionId)
      let body: ArrayBuffer | undefined
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        try {
          body = await req.arrayBuffer()
        } catch {
          return deny(400, 'bad_request', sessionId)
        }
      }

      let encoding = req.headers.get('content-encoding')
      const request = () => ({ sessionId, connectionSlug: grant.input.connectionSlug, method: req.method, path, body, encoding })
      const lookedFrom = performance.now()
      if (opts.look) {
        // Whatever goes wrong here, nothing leaves that nobody looked at
        const looked = await opts.look(request(), req.signal).catch((): LookPass => ({ state: 'refused', status: 403, message: LEFT_OUT.failed }))
        if (looked?.state === 'refused') {
          outcome({ result: 'message_rules', sessionId })
          grant.heldBack = looked.message
          return Response.json({ type: 'error', error: { type: 'key_proxy', code: 'message_rules', message: looked.message } }, { status: looked.status })
        }
        grant.heldBack = null
        if (looked) {
          body = looked.body.buffer
          encoding = null
        }
      }
      const lookedMs = performance.now() - lookedFrom

      // Before the key is read: a request can wait for minutes until a budget has room, and a sign-in runs out meanwhile
      const asked = performance.now()
      const pass = opts.spending ? await opts.spending(request(), req.signal) : null
      const waitedMs = performance.now() - asked
      if (pass?.state === 'refused') {
        outcome({ result: 'budget_ended', sessionId })
        return Response.json({ type: 'error', error: { type: 'key_proxy', code: 'budget_ended', message: pass.message } }, { status: pass.status })
      }
      // Until the request has left, whatever goes wrong here costs nothing
      const denyFree = (status: number, result: KeyProxyResult) => {
        pass?.done(null)
        return deny(status, result, sessionId)
      }
      const refusedFree = (error: CredentialRefused) => {
        pass?.done(null)
        return refused(grant, error)
      }

      let secret: string | AwsCredentials | null = null
      if (found && credential.kind !== 'none') {
        try {
          secret = await credential.load()
        } catch (error) {
          if (error instanceof CredentialRefused) return refusedFree(error)
          secret = null
        }
        if (!secret) return denyFree(502, 'no_key')
        grant.refusal = null
      }

      let headers = new Headers()
      for (const [name, value] of req.headers) {
        if (!HOP_BY_HOP.has(name.toLowerCase())) headers.set(name, value)
      }
      if (encoding === null) headers.delete('content-encoding')
      const upstreamUrl = new URL(`${target.origin}${path}`)
      for (const [name, value] of url.searchParams) upstreamUrl.searchParams.append(name, value)
      const carriers = found ? [found.carrier, ...found.also] : []
      const putKey = (key: string) => {
        for (const carrier of carriers) {
          if (carrier === 'query:key') upstreamUrl.searchParams.set('key', key)
          else headers.set(carrier, carrier === 'authorization' ? `Bearer ${key}` : key)
        }
      }
      const dropToken = () => {
        for (const carrier of carriers) {
          if (carrier === 'query:key') upstreamUrl.searchParams.delete('key')
          else headers.delete(carrier)
        }
      }
      if (found && credential.kind === 'none') {
        dropToken()
      } else if (found && secret) {
        if (credential.kind === 'key' && typeof secret === 'string') {
          putKey(secret)
        } else if (credential.kind === 'bearer' && typeof secret === 'string') {
          dropToken()
          headers.set('authorization', `Bearer ${secret}`)
        } else if (credential.kind === 'sigv4' && typeof secret === 'object') {
          dropToken()
          for (const name of SIGV4_REQUEST_HEADERS) headers.delete(name)
          try {
            headers = await signAwsRequest({ method: req.method, url: upstreamUrl, headers, ...(body ? { body } : {}) }, {
              credentials: secret,
              region: awsRegionOfHost(host) ?? credential.region,
              service: credential.service,
            })
          } catch {
            return denyFree(502, 'no_key')
          }
        } else {
          return denyFree(502, 'no_key')
        }
      }
      const addedMs = performance.now() - arrived - waitedMs - lookedMs
      let upstream: Response
      try {
        upstream = await upstreamFetch(upstreamUrl, { method: req.method, headers, ...(body ? { body } : {}), redirect: 'manual', signal: req.signal })
      } catch {
        // Broken off after it left: the model may have read it
        if (req.signal.aborted) pass?.done({ ...pass.sent, output: 0 }, true)
        return denyFree(502, 'upstream_error')
      }
      if (found && upstream.status === 401 && credential.kind === 'bearer' && typeof secret === 'string' && credential.rejected) {
        // The provider refused the minted token: mint once more, so a revoked credential is named in this answer, and
        // a token that was only revoked or ran out early is replaced on this same request (a 401 did nothing upstream)
        credential.rejected(secret)
        let next: string | null = null
        try {
          next = await credential.load()
        } catch (error) {
          if (error instanceof CredentialRefused) {
            await upstream.body?.cancel().catch(() => {})
            return refusedFree(error)
          }
        }
        if (next && next !== secret) {
          await upstream.body?.cancel().catch(() => {})
          headers.set('authorization', `Bearer ${next}`)
          try {
            upstream = await upstreamFetch(upstreamUrl, { method: req.method, headers, ...(body ? { body } : {}), redirect: 'manual', signal: req.signal })
          } catch {
            return denyFree(502, 'upstream_error')
          }
        }
      }
      if (found && (upstream.status === 401 || upstream.status === 403) && credential.kind === 'key' && credential.refused) {
        const next = await credential.refused().then(() => credential.load()).catch(() => null)
        if (next && next !== secret) {
          await upstream.body?.cancel().catch(() => {})
          putKey(next)
          try {
            upstream = await upstreamFetch(upstreamUrl, { method: req.method, headers, ...(body ? { body } : {}), redirect: 'manual', signal: req.signal })
          } catch {
            return denyFree(502, 'upstream_error')
          }
        }
      }
      outcome({ result: found ? 'forwarded' : 'forwarded_anonymous', sessionId, status: upstream.status, addedMs, ...(opts.look && { lookedMs }) })
      const out = new Headers()
      // Bun's fetch has already decoded the body: its length and encoding no longer hold
      for (const [name, value] of upstream.headers) {
        const lower = name.toLowerCase()
        if (!HOP_BY_HOP.has(lower) && lower !== 'content-encoding') out.append(name, value)
      }
      let answer = upstream.body
      // An error costs nothing; an answer without a body says nothing of what it used
      if (pass && (upstream.status >= 400 || !answer)) pass.done(upstream.status >= 400 ? null : { ...pass.sent, output: 0 }, true)
      else if (pass && answer) answer = counted(answer, upstream.headers.get('content-type'), pass)
      return new Response(answer, { status: upstream.status, statusText: upstream.statusText, headers: out })
    },
    error() {
      return Response.json({ error: { type: 'key_proxy', code: 'bad_request' } }, { status: 500 })
    },
  })
  port = server.port!

  return {
    port,
    grant(input) {
      const credential: GrantCredential | undefined = input.credential ?? (input.loadKey ? { kind: 'key', load: input.loadKey } : undefined)
      if (!credential) throw new Error('A key proxy grant needs a credential (loadKey or credential).')
      const route = randomBytes(16).toString('hex')
      const token = `nxkp_${randomBytes(32).toString('base64url')}`
      const grant: Grant = { route, digest: digestOf(token), input, credential, refusal: null, heldBack: null }
      grants.set(route, grant)
      return {
        token,
        baseUrl: `http://127.0.0.1:${port}/k/${route}`,
        hosts: [...input.targets.keys()],
        refusal: () => grant.refusal,
        heldBack: () => grant.heldBack,
        revoke: () => { grants.delete(route) },
      }
    },
    revokeSession(sessionId) {
      for (const [route, grant] of grants) if (grant.input.sessionId === sessionId) grants.delete(route)
    },
    size: () => grants.size,
    async stop() {
      grants.clear()
      await server.stop(true)
    },
  }
}
