/**
 * The front of the stack's fake model (WEB-11 step 3): the request log and scripted upstreams.
 *
 * It listens on the fake model's port and passes every request to the model server behind it
 * (`startFakeLlmServer` or `startScriptedLlmServer` on a free loopback port), except:
 *
 * - `GET /_dev/requests[?after=<seq>]`: the recorded requests, newest last; `DELETE /_dev/requests`
 *   empties the log. Each entry has `seq`, `at`, `method`, `url`, the JSON `body`, the headers with
 *   keys and cookies replaced by `<redacted>`, and `upstream` when it was forwarded. The log keeps
 *   the last `maxLoggedRequests` entries, so a stack that runs for days stays small; parallel tests
 *   read their own part with `after`, never by emptying the log.
 * - `POST /_dev/upstreams` `{ "model": "scripted-<8 hex>", "baseUrl": "http://127.0.0.1:<port>/v1" }`
 *   registers a test's own model server; from then on a request whose JSON body has that `model`
 *   is forwarded to it unchanged (method, path after `/v1`, query, headers, body), and its answer
 *   comes back as it is sent, streaming included. `GET /v1/models` lists the model too.
 *   `DELETE /_dev/upstreams/<model>` removes it; `GET /_dev/upstreams` lists them. Only loopback
 *   addresses are accepted, so the fake model never becomes a way out of the machine. A runner
 *   cannot reach a test's own port (RUN-11 refuses it), but it reaches this one.
 *
 * - `POST /_dev/sites` `{ "site": "site-<8 hex>", "origin": "http://127.0.0.1:<port>" }` registers a test's own web
 *   app (TST-4.3: the fixture shop the test agent tests); from then on `/_dev/sites/<site>/<path>` is forwarded to
 *   `<origin>/<path>` unchanged (any method, the query, headers, body), and its answer comes back as it is sent.
 *   `/_dev/sites/<site>` without the slash redirects to it, so the app's relative links stay under it.
 *   `DELETE /_dev/sites/<site>` removes it; `GET /_dev/sites` lists them. Loopback origins only, as for upstreams. A
 *   runner's browser reaches this port (`host.docker.internal:4120`) in development only, through RUN-09's gateway.
 *
 * - `GET /_dev/layers/<file>`: a large program that a workspace fetches (SHW-6, `layer-files.ts`).
 *
 * `POST /v1/messages`, as one asks Anthropic, is answered by `made-up-messages.ts`: the Runtimes of trials ask this way.
 * `POST /v1/images/generations` makes pictures, as OpenAI does (FIL-6). A word in square brackets in the prompt asks for something else: `[refuse]`, `[jpeg]`,
 * `[webp]`, `[fewer]`, `[no_picture]`, or a status such as `[503]`.
 * `POST /voices/<service>/…` speaks in tones, as each of the speech services does (`made-up-voices.ts`, EVR-4).
 * `POST /v1/audio/transcriptions` hears speech that is made of tones (`made-up-speech.ts`, EVR-3); the log has the fields and the seconds, never the sound.
 * A request for any other model gets the fixed reply, as before. Development and test only.
 */
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { answerAsOpenAi, oddIn } from '../../packages/agent-runtime/src/testing/picture-vendors.ts'
import { layerFiles, LAYERS_PATH } from './layer-files.ts'
import { answerMessages } from './made-up-messages.ts'
import { madeUpSpeechService } from './made-up-speech.ts'
import { madeUpVoice, VOICE_DELAY_MS } from './made-up-voices.ts'

/** `scripted-` and 8 lowercase hex digits: the ids `scriptedModel` (apps/web/e2e) makes. */
export const SCRIPTED_MODEL_PATTERN = /^scripted-[0-9a-f]{8}$/
/** Most scripted upstreams kept; registering one more drops the oldest (a test that crashed before its teardown). */
export const MAX_UPSTREAMS = 100
/** `site-` and 8 lowercase hex digits: the ids `fixtureSite` (apps/web/e2e/specs/support/fixture-shop.ts) makes. */
export const FIXTURE_SITE_PATTERN = /^site-[0-9a-f]{8}$/
/** Most fixture sites kept; registering one more drops the oldest. */
export const MAX_SITES = 100
/** Most requests kept in the log. */
export const MAX_LOGGED_REQUESTS = 1000
/** Largest request body read (a chat with attachments is a few megabytes). */
export const MAX_BODY_BYTES = 64 * 1024 * 1024

const REDACTED_HEADERS = new Set(['authorization', 'proxy-authorization', 'x-api-key', 'api-key', 'cookie', 'set-cookie', 'x-goog-api-key'])
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host', 'content-length'])
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

export interface LoggedRequest {
  /** 1, 2, 3 … since the fake model started (kept across `DELETE /_dev/requests`). */
  seq: number
  /** ISO time the request arrived. */
  at: string
  method: string
  url: string
  headers: Record<string, string>
  /** The parsed JSON body, the text when it is not JSON, or `{ bytes }` for a binary upload. */
  body: unknown
  /** The scripted model it was forwarded to. */
  upstream?: string
}

export interface FakeLlmFrontOptions {
  /** Where the model server behind it listens (`http://127.0.0.1:<port>`). */
  backendOrigin: string
  port?: number
  host?: string
  maxLoggedRequests?: number
  /** One line per request (the stack's `infra/.data/logs/fake-llm.log`); default: none. */
  log?: (line: string) => void
}

export interface FakeLlmFront {
  /** `http://<host>:<port>/v1` */
  baseUrl: string
  origin: string
  port: number
  requests: LoggedRequest[]
  upstreams: Map<string, string>
  /** The fixture sites: id → origin. */
  sites: Map<string, string>
  close(): Promise<void>
}

/** Why a registration is refused, or null when `{ model, baseUrl }` is acceptable. */
export function upstreamProblem(input: unknown, own: { port: number }): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'send { "model": "scripted-<8 hex>", "baseUrl": "http://127.0.0.1:<port>/v1" }'
  const extra = Object.keys(input).filter(k => k !== 'model' && k !== 'baseUrl')
  if (extra.length > 0) return `unknown field ${JSON.stringify(extra[0]).slice(0, 40)}`
  const { model, baseUrl } = input as { model?: unknown; baseUrl?: unknown }
  if (typeof model !== 'string' || !SCRIPTED_MODEL_PATTERN.test(model)) return 'model must be "scripted-" and 8 lowercase hex digits'
  if (typeof baseUrl !== 'string' || baseUrl.length > 2048) return 'baseUrl must be an http address'
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return 'baseUrl is not an address'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'baseUrl must start with http: or https:'
  if (url.username || url.password) return 'baseUrl must not hold a user name or password'
  if (url.hash || url.search) return 'baseUrl must not have a query or fragment'
  if (!LOOPBACK_HOSTS.has(url.hostname)) return `baseUrl must be on this machine (127.0.0.1, localhost or [::1]), not ${url.hostname.slice(0, 80)}`
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
  if (port === own.port) return 'baseUrl is the fake model itself'
  return null
}

/** Why a site's registration is refused, or null when `{ site, origin }` is acceptable. */
export function siteProblem(input: unknown, own: { port: number }): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'send { "site": "site-<8 hex>", "origin": "http://127.0.0.1:<port>" }'
  const extra = Object.keys(input).filter(k => k !== 'site' && k !== 'origin')
  if (extra.length > 0) return `unknown field ${JSON.stringify(extra[0]).slice(0, 40)}`
  const { site, origin } = input as { site?: unknown; origin?: unknown }
  if (typeof site !== 'string' || !FIXTURE_SITE_PATTERN.test(site)) return 'site must be "site-" and 8 lowercase hex digits'
  if (typeof origin !== 'string' || origin.length > 200) return 'origin must be an http address'
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return 'origin is not an address'
  }
  if (url.protocol !== 'http:') return 'origin must start with http:'
  if (url.username || url.password) return 'origin must not hold a user name or password'
  if (url.hash || url.search || (url.pathname !== '/' && url.pathname !== '')) return 'origin must be a scheme, host and port only'
  if (!LOOPBACK_HOSTS.has(url.hostname)) return `origin must be on this machine (127.0.0.1, localhost or [::1]), not ${url.hostname.slice(0, 80)}`
  if (Number(url.port || 80) === own.port) return 'origin is the fake model itself'
  return null
}

/** A site's request: `/_dev/sites/site-0123abcd/cart?x=1` is `{ site, rest: '/cart?x=1' }`; without the slash after the site, `rest` is null. */
export function siteRequest(url: string): { site: string; rest: string | null } | null {
  const match = /^\/_dev\/sites\/([^/?#]+)(\/[^#]*|\?[^#]*)?$/.exec(url)
  if (!match) return null
  const tail = match[2] ?? ''
  return { site: decodeURIComponent(match[1]!), rest: tail.startsWith('/') ? tail : null }
}

/** A site's address for `rest` (`/cart?x=1`): always on its own origin, whatever the path (`//other.host/` stays a path). */
export function siteTarget(origin: string, rest: string): URL {
  const target = new URL(origin)
  const at = rest.indexOf('?')
  target.pathname = at === -1 ? rest : rest.slice(0, at)
  target.search = at === -1 ? '' : rest.slice(at)
  return target
}

/** The upstream address for an incoming path: `/v1/chat/completions` on `http://h:p/v1` is `http://h:p/v1/chat/completions`. */
export function upstreamUrl(baseUrl: string, incoming: string): URL {
  const base = new URL(baseUrl)
  const [path = '', query] = incoming.split('?', 2) as [string, string | undefined]
  const rest = path.startsWith('/v1/') || path === '/v1' ? path.slice(3) : path
  const target = new URL(base.toString())
  target.pathname = `${base.pathname.replace(/\/+$/, '')}${rest.startsWith('/') ? rest : `/${rest}`}`
  target.search = query ? `?${query}` : ''
  return target
}

function redact(headers: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    out[name] = REDACTED_HEADERS.has(name.toLowerCase()) ? '<redacted>' : Array.isArray(value) ? value.join(', ') : value
  }
  return out
}

function forwardHeaders(headers: IncomingHttpHeaders, bodyLength: number): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP_BY_HOP.has(name.toLowerCase())) continue
    out[name] = value
  }
  out['content-length'] = String(bodyLength)
  return out
}

function responseHeaders(headers: IncomingHttpHeaders): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    const lower = name.toLowerCase()
    if (lower === 'connection' || lower === 'keep-alive' || lower === 'transfer-encoding' || lower === 'proxy-connection') continue
    out[name] = value
  }
  return out
}

function json(res: ServerResponse, status: number, value: unknown): void {
  const text = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': String(Buffer.byteLength(text)) })
  res.end(text)
}

function openAiError(res: ServerResponse, status: number, message: string, type = 'invalid_request_error'): void {
  json(res, status, { error: { message, type, code: null } })
}

function parseBody(bytes: Buffer, contentType: string): unknown {
  if (bytes.length === 0) return null
  if (/multipart\/form-data/i.test(contentType) || /octet-stream|audio\//i.test(contentType)) return { bytes: bytes.length }
  const text = bytes.toString('utf8')
  try {
    return JSON.parse(text)
  } catch {
    return text.length > 4096 ? `${text.slice(0, 4096)}…` : text
  }
}

function readBody(req: IncomingMessage): Promise<Buffer | 'too_large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) over = true
      else chunks.push(chunk)
    })
    req.on('end', () => resolve(over ? 'too_large' : Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** Sends `bytes` to `target` and pipes the answer back as it arrives; a dead upstream is a 502. */
function forward(req: IncomingMessage, res: ServerResponse, bytes: Buffer, target: URL, label: string, timeoutMs = 120_000): void {
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const upstream = send(target, { method: req.method, headers: forwardHeaders(req.headers, bytes.length) }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, responseHeaders(answer.headers))
    answer.pipe(res)
    answer.on('error', () => res.destroy())
  })
  upstream.setTimeout(timeoutMs, () => upstream.destroy(new Error(`no answer in ${timeoutMs / 1000} s`)))
  upstream.on('error', (error) => {
    if (res.headersSent) {
      res.destroy()
      return
    }
    openAiError(res, 502, `${label} did not answer: ${error.message}`, 'upstream_error')
  })
  // The caller went away: stop the upstream too
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy()
  })
  upstream.end(bytes)
}

export async function startFakeLlmFront(options: FakeLlmFrontOptions): Promise<FakeLlmFront> {
  const requests: LoggedRequest[] = []
  const upstreams = new Map<string, string>()
  const sites = new Map<string, string>()
  const maxLogged = options.maxLoggedRequests ?? MAX_LOGGED_REQUESTS
  const speech = madeUpSpeechService()
  const log = options.log ?? (() => {})
  let seq = 0
  let ownPort = options.port ?? 0
  const backend = new URL(options.backendOrigin)

  const record = (req: IncomingMessage, body: unknown, upstream?: string): LoggedRequest => {
    const entry: LoggedRequest = { seq: ++seq, at: new Date().toISOString(), method: req.method ?? '', url: req.url ?? '', headers: redact(req.headers), body, ...(upstream ? { upstream } : {}) }
    requests.push(entry)
    if (requests.length > maxLogged) requests.splice(0, requests.length - maxLogged)
    const model = body && typeof body === 'object' && 'model' in body ? String((body as { model: unknown }).model) : ''
    const stream = body && typeof body === 'object' && (body as { stream?: unknown }).stream === true
    log(`[fake-llm] request ${entry.seq}: ${entry.method} ${entry.url}${model ? ` model=${model.slice(0, 80)}` : ''}${stream ? ' stream' : ''}${upstream ? ' -> scripted upstream' : ''}`)
    return entry
  }

  const layer = layerFiles()
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = req.url ?? '/'
    const path = url.split('?')[0] ?? '/'
    const method = req.method ?? 'GET'
    if (method === 'GET' && path.startsWith(LAYERS_PATH)) return layer(path, res)
    const bytes = await readBody(req)
    if (bytes === 'too_large') return openAiError(res, 413, `request bodies over ${MAX_BODY_BYTES} bytes are refused`)

    if (path === '/_dev/requests') {
      if (method === 'GET') {
        const after = Number(new URL(url, 'http://x').searchParams.get('after') ?? '0')
        return json(res, 200, { requests: Number.isFinite(after) && after > 0 ? requests.filter(r => r.seq > after) : requests, lastSeq: seq })
      }
      if (method === 'DELETE') {
        requests.length = 0
        res.writeHead(204).end()
        return
      }
      res.writeHead(405, { allow: 'GET, DELETE' }).end()
      return
    }
    if (path === '/_dev/upstreams') {
      if (method === 'GET') return json(res, 200, { upstreams: [...upstreams].map(([model, baseUrl]) => ({ model, baseUrl })) })
      if (method !== 'POST') {
        res.writeHead(405, { allow: 'GET, POST' }).end()
        return
      }
      let input: unknown
      try {
        input = JSON.parse(bytes.toString('utf8'))
      } catch {
        return openAiError(res, 400, 'the body is not JSON')
      }
      const problem = upstreamProblem(input, { port: ownPort })
      if (problem) return openAiError(res, 400, problem)
      const { model, baseUrl } = input as { model: string; baseUrl: string }
      upstreams.delete(model)
      upstreams.set(model, baseUrl)
      while (upstreams.size > MAX_UPSTREAMS) {
        const oldest = upstreams.keys().next().value as string
        upstreams.delete(oldest)
        log(`[fake-llm] dropped scripted upstream ${oldest}: more than ${MAX_UPSTREAMS}`)
      }
      log(`[fake-llm] scripted upstream ${model} -> ${baseUrl}`)
      return json(res, 201, { model, baseUrl })
    }
    if (path.startsWith('/_dev/upstreams/')) {
      if (method !== 'DELETE') {
        res.writeHead(405, { allow: 'DELETE' }).end()
        return
      }
      const model = decodeURIComponent(path.slice('/_dev/upstreams/'.length))
      if (!upstreams.delete(model)) return openAiError(res, 404, `no scripted upstream ${model.slice(0, 40)}`, 'not_found')
      log(`[fake-llm] removed scripted upstream ${model}`)
      res.writeHead(204).end()
      return
    }
    if (path === '/_dev/sites') {
      if (method === 'GET') return json(res, 200, { sites: [...sites].map(([site, origin]) => ({ site, origin })) })
      if (method !== 'POST') {
        res.writeHead(405, { allow: 'GET, POST' }).end()
        return
      }
      let input: unknown
      try {
        input = JSON.parse(bytes.toString('utf8'))
      } catch {
        return openAiError(res, 400, 'the body is not JSON')
      }
      const problem = siteProblem(input, { port: ownPort })
      if (problem) return openAiError(res, 400, problem)
      const { site, origin } = input as { site: string; origin: string }
      const clean = new URL(origin).origin
      sites.delete(site)
      sites.set(site, clean)
      while (sites.size > MAX_SITES) {
        const oldest = sites.keys().next().value as string
        sites.delete(oldest)
        log(`[fake-llm] dropped fixture site ${oldest}: more than ${MAX_SITES}`)
      }
      log(`[fake-llm] fixture site ${site} -> ${clean}`)
      return json(res, 201, { site, origin: clean })
    }
    const siteCall = path.startsWith('/_dev/sites/') ? siteRequest(url) : null
    if (siteCall) {
      const origin = sites.get(siteCall.site)
      if (siteCall.rest === null) {
        if (method === 'DELETE') {
          if (!sites.delete(siteCall.site)) return openAiError(res, 404, `no fixture site ${siteCall.site.slice(0, 40)}`, 'not_found')
          log(`[fake-llm] removed fixture site ${siteCall.site}`)
          res.writeHead(204).end()
          return
        }
        if (!origin) return openAiError(res, 404, `no fixture site ${siteCall.site.slice(0, 40)}`, 'not_found')
        const query = url.includes('?') ? url.slice(url.indexOf('?')) : ''
        res.writeHead(308, { location: `/_dev/sites/${encodeURIComponent(siteCall.site)}/${query}`, 'content-length': '0' }).end()
        return
      }
      if (!origin) return openAiError(res, 404, `no fixture site ${siteCall.site.slice(0, 40)}`, 'not_found')
      log(`[fake-llm] fixture site ${siteCall.site}: ${method} ${(siteCall.rest.split('?')[0] ?? '').slice(0, 120)}`)
      return forward(req, res, bytes, siteTarget(origin, siteCall.rest), `fixture site ${siteCall.site} at ${origin}`, 30_000)
    }
    if (path.startsWith('/_dev/')) return openAiError(res, 404, 'not found', 'not_found')

    if (method === 'POST' && path === '/v1/audio/transcriptions') {
      const said = speech(bytes, String(req.headers['content-type'] ?? ''))
      record(req, said.asked)
      return json(res, said.status, said.body)
    }

    const body = parseBody(bytes, String(req.headers['content-type'] ?? ''))
    const voice = madeUpVoice(method, path, req.headers, body)
    if (voice) {
      record(req, body)
      await sleep(VOICE_DELAY_MS)
      res.writeHead(voice.status, { 'content-type': voice.contentType, 'cache-control': 'no-store' })
      for (const chunk of voice.chunks) if (!res.write(chunk)) await new Promise<void>((resolve) => { res.once('drain', resolve); res.once('close', resolve) })
      res.end()
      return
    }
    const model = body && typeof body === 'object' && !Array.isArray(body) ? (body as { model?: unknown }).model : undefined
    const upstream = typeof model === 'string' ? upstreams.get(model) : undefined
    record(req, body, upstream ? (model as string) : undefined)
    if (upstream) return forward(req, res, bytes, upstreamUrl(upstream, url), `scripted upstream ${model as string} at ${upstream}`)

    // The model list: the backend's models and every scripted one
    if (method === 'GET' && /\/models\/?$/.test(path) && upstreams.size > 0) {
      const list = await new Promise<{ status: number; value: any }>((resolve) => {
        const r = httpRequest(new URL(url, backend), { method: 'GET', headers: forwardHeaders(req.headers, 0) }, (answer) => {
          const chunks: Buffer[] = []
          answer.on('data', (c: Buffer) => chunks.push(c))
          answer.on('end', () => {
            try {
              resolve({ status: answer.statusCode ?? 502, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
            } catch {
              resolve({ status: 502, value: null })
            }
          })
        })
        r.on('error', () => resolve({ status: 502, value: null }))
        r.end()
      })
      if (list.status === 200 && list.value && Array.isArray(list.value.data)) {
        const listed = new Set(list.value.data.map((m: { id?: unknown }) => m?.id))
        for (const id of upstreams.keys()) if (!listed.has(id)) list.value.data.push({ id, object: 'model', owned_by: 'e2e-scripted' })
        return json(res, 200, list.value)
      }
    }
    // the server behind this one speaks as OpenAI does. The Runtime of a trial asks as one asks Anthropic
    if (method === 'POST' && path === '/v1/messages') {
      const said = answerMessages(new Headers(forwardHeaders(req.headers, bytes.length) as Record<string, string>), body)
      res.writeHead(said.status, { 'content-type': said.type }).end(said.text)
      return
    }
    if (method === 'POST' && path === '/v1/images/generations' && body !== null && typeof body === 'object') {
      const { status, headers, body: said } = await pictures(body as Record<string, unknown>)
      res.writeHead(status, headers).end(said)
      return
    }
    forward(req, res, bytes, new URL(url, backend), 'the fake model')
  }
  let drawn = 0
  const pictures = async (body: Record<string, unknown>) => {
    const answer = await answerAsOpenAi(body, oddIn(String(body.prompt)), drawn++)
    return { status: answer.status, headers: { 'content-type': 'application/json' }, body: await answer.text() }
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (!res.headersSent) openAiError(res, 500, error instanceof Error ? error.message : String(error), 'server_error')
      else res.destroy()
    })
  })
  const host = options.host ?? '127.0.0.1'
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, host, resolve)
  })
  ownPort = (server.address() as AddressInfo).port
  const urlHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host
  const origin = `http://${urlHost}:${ownPort}`
  return {
    baseUrl: `${origin}/v1`,
    origin,
    port: ownPort,
    requests,
    upstreams,
    sites,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
