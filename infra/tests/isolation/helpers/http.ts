/**
 * Talking to the platform as a person, the way the web app does: the development sign-in (PLT-03's `dev-oidc`, a
 * `loginHint` signs the person in without a page) followed with a cookie jar, then API calls that carry the session
 * cookie and, for unsafe methods, `Origin` and `X-CSRF-Token` (PLT-01). `upgradeStatus` sends a WebSocket upgrade by
 * hand and reads only the HTTP status line, because the gateway refuses before the upgrade (docs/cloud/runner-gateway.md).
 * A person signed in for the first time accepts the legal documents (OPS-14) before anything else, as on the web.
 */
import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import type { IsolationTarget } from './target.ts'

export interface Session {
  email: string
  userId: string
  /** The `Cookie` header value (the web origin's cookies only). */
  cookie: string
  csrfToken: string
}

export interface Answer {
  status: number
  text: string
  /** The JSON body, or null when it is not JSON. */
  json: unknown
  headers: Headers
}

/** `name=value` pairs of each host, kept across redirects. */
class CookieJar {
  private readonly hosts = new Map<string, Map<string, string>>()

  take(url: string, res: Response): void {
    const host = new URL(url).host
    const jar = this.hosts.get(host) ?? new Map<string, string>()
    for (const raw of res.headers.getSetCookie()) {
      const [pair] = raw.split(';')
      const at = pair!.indexOf('=')
      if (at <= 0) continue
      const name = pair!.slice(0, at).trim()
      const value = pair!.slice(at + 1).trim()
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(raw) || value === '') jar.delete(name)
      else jar.set(name, value)
    }
    this.hosts.set(host, jar)
  }

  header(url: string): string {
    const jar = this.hosts.get(new URL(url).host)
    return jar ? [...jar].map(([k, v]) => `${k}=${v}`).join('; ') : ''
  }
}

/** Signs `email` in through the development sign-in and answers the session (fails naming the step that went wrong). */
export async function signIn(target: IsolationTarget, email: string): Promise<Session> {
  if (!target.local) throw new Error('signIn: staging sign-in uses OPS-03\'s test accounts (OPS-12 M3)')
  const jar = new CookieJar()
  let url = `${target.web}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(email)}&returnTo=${encodeURIComponent('/')}`
  for (let hop = 0; hop < 10; hop++) {
    const res = await fetch(url, { redirect: 'manual', headers: { cookie: jar.header(url) }, signal: AbortSignal.timeout(15_000) })
    jar.take(url, res)
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).toString()
      continue
    }
    break
  }
  const cookie = jar.header(target.web)
  let me = await fetch(`${target.web}/api/v1/me`, { headers: { cookie }, signal: AbortSignal.timeout(15_000) })
  // OPS-14: a new person accepts the legal documents first, as the web app's acceptance screen does
  if (me.status === 403 && (await legalNotAccepted(me))) {
    await acceptLegalDocuments(target, cookie)
    me = await fetch(`${target.web}/api/v1/me`, { headers: { cookie }, signal: AbortSignal.timeout(15_000) })
  }
  if (me.status !== 200) throw new Error(`signIn ${email}: GET /api/v1/me answered ${me.status} after the sign-in`)
  const body = (await me.json()) as { user: { id: string; email: string | null }; csrfToken: string }
  if ((body.user.email ?? '').toLowerCase() !== email.toLowerCase()) throw new Error(`signIn ${email}: signed in as ${body.user.email}`)
  return { email, userId: body.user.id, cookie, csrfToken: body.csrfToken }
}

async function legalNotAccepted(res: Response): Promise<boolean> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null
  return body?.error?.code === 'legal_not_accepted'
}

/** OPS-14: accepts what `GET /api/v1/legal/required` lists, with its CSRF token (`GET /api/v1/me` is refused until then). */
async function acceptLegalDocuments(target: IsolationTarget, cookie: string): Promise<void> {
  const res = await fetch(`${target.web}/api/v1/legal/required`, { headers: { cookie }, signal: AbortSignal.timeout(15_000) })
  if (res.status !== 200) throw new Error(`GET /api/v1/legal/required answered ${res.status}`)
  const { required, csrfToken } = (await res.json()) as { required: Array<{ document: string; version: string }>; csrfToken: string }
  if (required.length === 0) return
  const accept = await fetch(`${target.web}/api/v1/legal/accept`, {
    method: 'POST',
    headers: { cookie, origin: target.web, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify(required.map(({ document, version }) => ({ document, version }))),
    signal: AbortSignal.timeout(15_000),
  })
  if (accept.status !== 200) throw new Error(`POST /api/v1/legal/accept answered ${accept.status}`)
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** One API call as `who` (null: signed out). */
export async function call(target: IsolationTarget, who: Session | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const h: Record<string, string> = { accept: 'application/json', ...headers }
  if (who) h.cookie = who.cookie
  if (UNSAFE.has(method)) {
    h.origin ??= target.web
    if (who) h['x-csrf-token'] ??= who.csrfToken
  }
  if (body !== undefined) h['content-type'] = 'application/json'
  const res = await fetch(`${target.web}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(30_000) })
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: res.status, text, json, headers: res.headers }
}

/**
 * A GET of a streaming route (server-sent events) as `who`: answers the status and, when the route refused (not 200),
 * the body; an accepted stream is closed at once with an empty text.
 */
export async function callStream(target: IsolationTarget, who: Session | null, path: string): Promise<Answer> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 30_000)
  try {
    const res = await fetch(`${target.web}${path}`, { headers: { accept: 'text/event-stream', ...(who ? { cookie: who.cookie } : {}) }, redirect: 'manual', signal: ctl.signal })
    if (res.status === 200) {
      ctl.abort()
      return { status: 200, text: '', json: null, headers: res.headers }
    }
    const text = await res.text()
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { status: res.status, text, json, headers: res.headers }
  } finally {
    clearTimeout(timer)
  }
}

/** `call` that fails unless the status is `expected`. */
export async function callOk<T = unknown>(target: IsolationTarget, who: Session | null, method: string, path: string, body?: unknown, expected: number | number[] = [200, 201]): Promise<T> {
  const a = await call(target, who, method, path, body)
  const ok = Array.isArray(expected) ? expected.includes(a.status) : a.status === expected
  if (!ok) throw new Error(`${method} ${path} as ${who?.email ?? 'nobody'} answered ${a.status}: ${a.text.slice(0, 300)}`)
  return a.json as T
}

/**
 * The answer to an error call with its request id replaced by `<request-id>`, so two answers can be compared byte for
 * byte (OPS-12 step 2: the answer for another organisation's id equals the answer for an id that does not exist).
 */
export function comparable(a: Answer): string {
  const id = (a.json as { error?: { requestId?: string } } | null)?.error?.requestId ?? a.headers.get('x-request-id') ?? ''
  const text = id ? a.text.split(id).join('<request-id>') : a.text
  return `${a.status} ${text}`
}

/**
 * Sends a WebSocket upgrade for `path` by hand and answers the HTTP status of the reply (101 when it was accepted), then
 * closes the socket. `origin` null sends none; `cookie` null sends none.
 */
export async function upgradeStatus(target: IsolationTarget, path: string, opts: { cookie: string | null; origin: string | null }): Promise<number> {
  const url = new URL(path, target.web)
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
  if (url.protocol !== 'http:') throw new Error('upgradeStatus: only the local http origin (staging goes through OPS-12 M3)')
  const lines = [
    `GET ${url.pathname}${url.search} HTTP/1.1`,
    `Host: ${url.host}`,
    'Connection: Upgrade',
    'Upgrade: websocket',
    'Sec-WebSocket-Version: 13',
    `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
  ]
  if (opts.origin) lines.push(`Origin: ${opts.origin}`)
  if (opts.cookie) lines.push(`Cookie: ${opts.cookie}`)
  const request = `${lines.join('\r\n')}\r\n\r\n`
  return await new Promise<number>((resolve, reject) => {
    const socket = connect({ host: url.hostname === 'localhost' ? '127.0.0.1' : url.hostname, port })
    let data = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`upgradeStatus ${path}: no answer within 15 s`))
    }, 15_000)
    socket.on('connect', () => socket.write(request))
    socket.on('data', (chunk) => {
      data += chunk.toString('latin1')
      const m = /^HTTP\/1\.[01] (\d{3})/.exec(data)
      if (m) {
        clearTimeout(timer)
        socket.destroy()
        resolve(Number(m[1]))
      }
    })
    socket.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

/** A fresh id nobody has, shaped like the platform's (UUID v7). */
export const unknownId = () => Bun.randomUUIDv7()

export interface SocketOutcome {
  opened: boolean
  /** The close code, or null when the socket was still open after `waitMs`. */
  closeCode: number | null
  /** Messages received before the close (a refused socket must send none). */
  messages: number
}

/**
 * Opens a WebSocket with `headers` (cookie, origin) and answers how it ended within `waitMs`: refused sockets that
 * upgrade first and close at once (SPC-02's collab socket closes with 4401) show as `opened` with their close code.
 */
export async function socketOutcome(url: string, headers: Record<string, string>, waitMs = 3_000): Promise<SocketOutcome> {
  return await new Promise<SocketOutcome>((resolve) => {
    const out: SocketOutcome = { opened: false, closeCode: null, messages: 0 }
    let done = false
    const finish = (closeCode: number | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ ...out, closeCode })
    }
    // Bun's WebSocket takes headers as its second argument's `headers`
    const ws = new WebSocket(url, { headers } as unknown as string[])
    // Still open after `waitMs`: answered first, so this side's own close is not taken for the server's
    const timer = setTimeout(() => {
      finish(null)
      try {
        ws.close(1000)
      } catch {
        // already closed
      }
    }, waitMs)
    ws.addEventListener('open', () => {
      out.opened = true
    })
    ws.addEventListener('message', () => {
      out.messages++
    })
    ws.addEventListener('close', (e) => finish((e as CloseEvent).code))
  })
}
