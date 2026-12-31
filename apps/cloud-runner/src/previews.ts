/**
 * The runner's part of preview addresses (SHW-1, docs/cloud/previews.md): a visitor's request to an app that runs in
 * this workspace, brought by platform-api's previews door over the runner's own port.
 *
 * - **Who may ask:** only platform-api. Each request carries a token (`preview-calls.ts`) signed with PLT-09's keys that
 *   names this workspace, this runner, one preview, one port and whose app it is. Nothing else on this port is reached
 *   with it, and no other token opens this way.
 * - **What is reached:** the port of that app's own sandbox through the port router (`dev-server-ports.ts`), never an
 *   address: the runner's own ports (RPC, health, the browser proxy) and another chat's app on the same port are out of
 *   reach, also for a token that names their numbers.
 * - **A person's own editor** (SHW-6, `web-editor/`) goes the same way, to its own sandbox and past the port router, which does not know it. The token names
 *   its person and the visitor, and the runner lets them through only when they are the same.
 * - **HTTP** is relayed by `relayHttpOverStream`; the app sees `Host: localhost:<port>`, as in the workspace's own
 *   browser. A **WebSocket**'s handshake goes to the app as it came, and then its bytes, both ways, as they are.
 * - **Limits:** a sandbox's bridge takes 64 streams. Short requests use at most `SHORT_STREAMS` of them at once and wait
 *   for their turn up to `TURN_WAIT_MS`; WebSockets and event streams use at most `LONG_STREAMS` and are refused beyond
 *   that, so a page that many people keep open never stops the app from answering.
 * - **The state of the code** (SHW-2): each answer of an app carries the branch and the commit of the folder it runs in (`git-state.ts`). An app cannot
 *   write those headers itself.
 * - **An app that does not run** is started again as it was started when it was shared (`preview-apps.ts`), when platform-api says that a visitor
 *   waits. **A visitor's comment** becomes a message of the app's chat, and the address goes into the text of the chat's pull request
 *   (`preview-starters.ts`).
 * - **The end:** when the chat of an app is deleted, its app is not reached any more (`thread_ended`) and platform-api
 *   hears of it (`session.deleted`), which ends the preview.
 *
 * Logs and metrics carry ids, ports, results, statuses and times; never a path, a header or a body.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose'
import {
  PREVIEW_CALL_BRANCH_HEADER, PREVIEW_CALL_COMMIT_HEADER, PREVIEW_CALL_FROM_APP, PREVIEW_CALL_MAX_LIFETIME_SECONDS, PREVIEW_CALL_PREFIX, PREVIEW_CALL_PROBLEM_STATUS, PREVIEW_CALL_RESULT_HEADER,
  PREVIEW_CALL_TOKEN_HEADER, PREVIEW_CALL_TOKEN_TYP, PREVIEW_CALL_WITHOUT_HEADER, PreviewCallClaims, PreviewCommentArgs, PreviewDescribeArgs,
  PreviewDescribeResult, PreviewLinkArgs, PreviewStartArgs, WEB_EDITOR_PORT, personOfEditor, type PreviewAppsResult, type PreviewCallProblem, type PreviewCommentResult, type PreviewLinkResult,
  type PreviewStartResult,
} from '@nexgile/platform-client/internal'
import { connectThroughInbound, type PortRouterResult, type PortRouterWithOutcome } from '@nexgile/server-core/dev-servers/port-router'
import type { RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { relayHttpOverStream } from '@nexgile/shared/sandbox/http-relay'
import { threadAppOwner } from '@nexgile/shared/threads/apps'
import type { ThreadPreview } from '@nexgile/shared/threads/previews'
import { atomicWriteJson } from './atomic-json.ts'
import { CLOCK_TOLERANCE_SECONDS } from './auth.ts'
import { isFeatureDisabled } from './disabled-features.ts'
import type { RunnerEventEntry } from './events-outbox.ts'
import type { GitState } from './git-state.ts'
import type { JwksCache } from './jwks.ts'
import { logEvent } from './log.ts'
import type { PreviewApps } from './preview-apps.ts'
import { EDITOR_KEY_HEADER, WEB_EDITOR_FEATURE, type WayToEditor } from './web-editor/way.ts'

/** OPS-16's switch. */
export const PREVIEWS_FEATURE = 'cloud.previews'

/** Plain requests to one app at once; more wait for their turn. */
export const SHORT_STREAMS = 24
/** WebSockets and event streams of one app at once; more are refused. With the ones above, 4 of the bridge's 64 stay free for the workspace's own browser. */
export const LONG_STREAMS = 36
/** How long a plain request waits for its turn. */
export const TURN_WAIT_MS = 20_000
/** Plain requests of one app that wait at once; more are refused at once. */
export const MOST_WAITING = 512

/**
 * How long the app may take to accept a connection. A small server lets only a few wait at once (five in Python's own), and the system tries the
 * others again after 1, 3 and 7 seconds: a page with many pictures is slow then, and whole.
 */
export const CONNECT_MS = 10_000

/** In the runner's configuration folder. */
export const PREVIEW_CHATS_FILE = 'preview-chats.json'
const CHATS_KEPT = 1_000
const TOKENS_KEPT = 1_000
const MAX_TOKEN_CHARS = 4_096

export type PreviewTokenVerifier = (token: string) => Promise<PreviewCallClaims | null>

export interface PreviewTokenOptions {
  jwks: JwksCache
  issuer: string
  workspaceId: string
  runnerId: string
  now?: () => number
}

/**
 * Checks the door's token. A token is good for many requests until it ends, so what was checked is remembered for that
 * long, by its digest.
 */
export function previewTokenVerifier(options: PreviewTokenOptions): PreviewTokenVerifier {
  const now = options.now ?? Date.now
  const known = new Map<string, PreviewCallClaims>()
  return async (token) => {
    if (!token || token.length > MAX_TOKEN_CHARS) return null
    const digest = createHash('sha256').update(token).digest('base64')
    const before = known.get(digest)
    const seconds = Math.floor(now() / 1000)
    if (before) {
      if (before.exp + CLOCK_TOLERANCE_SECONDS > seconds) return before
      known.delete(digest)
      return null
    }
    let kind: string | undefined
    try {
      const header = decodeProtectedHeader(token)
      if (header.alg !== 'EdDSA') return null
      kind = header.typ
    } catch {
      return null
    }
    if (kind !== PREVIEW_CALL_TOKEN_TYP) return null
    const check = async (keys: Awaited<ReturnType<JwksCache['keySet']>>): Promise<JWTPayload | 'no_key' | null> => {
      if (!keys) return null
      try {
        const { payload } = await jwtVerify(token, keys, {
          algorithms: ['EdDSA'],
          issuer: options.issuer,
          audience: `nexgile-runner:${options.workspaceId}`,
          typ: PREVIEW_CALL_TOKEN_TYP,
          clockTolerance: CLOCK_TOLERANCE_SECONDS,
          requiredClaims: ['exp', 'iat', 'jti'],
          currentDate: new Date(now()),
        })
        return payload
      } catch (error) {
        return (error as { code?: unknown }).code === 'ERR_JWKS_NO_MATCHING_KEY' ? 'no_key' : null
      }
    }
    let payload = await check(await options.jwks.keySet())
    // A key we do not know: the platform may have changed its key
    if (payload === 'no_key') payload = await check(await options.jwks.refetchForUnknownKid())
    if (!payload || payload === 'no_key') return null
    const parsed = PreviewCallClaims.safeParse(payload)
    if (!parsed.success) return null
    const claims = parsed.data
    if (claims.ws.toLowerCase() !== options.workspaceId || claims.rid.toLowerCase() !== options.runnerId) return null
    if (claims.exp - claims.iat > PREVIEW_CALL_MAX_LIFETIME_SECONDS || claims.iat > seconds + CLOCK_TOLERANCE_SECONDS) return null
    known.set(digest, claims)
    if (known.size > TOKENS_KEPT) known.delete(known.keys().next().value!)
    return claims
  }
}

/** The turns of one app's streams. */
class Turns {
  short = 0
  long = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly limits: { short: number; long: number; waiting: number; waitMs: number }) {}

  /** A turn for a plain request, or false when too many wait or it waited too long. */
  async takeShort(): Promise<boolean> {
    if (this.short < this.limits.short) {
      this.short += 1
      return true
    }
    if (this.waiting.length >= this.limits.waiting) return false
    return new Promise((resolve) => {
      const go = () => {
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        const at = this.waiting.indexOf(go)
        if (at !== -1) this.waiting.splice(at, 1)
        resolve(false)
      }, this.limits.waitMs)
      this.waiting.push(go)
    })
  }

  giveShort(): void {
    // The turn goes to the next one that waits, so the number of short streams stays
    const next = this.waiting.shift()
    if (next) next()
    else this.short -= 1
  }

  takeLong(): boolean {
    if (this.long >= this.limits.long) return false
    this.long += 1
    return true
  }

  giveLong(): void {
    this.long -= 1
  }

  get idle(): boolean {
    return this.short === 0 && this.long === 0 && this.waiting.length === 0
  }
}

export interface RunnerPreviewsOptions {
  /** Null (a runner without a platform): every call is refused. */
  verify: PreviewTokenVerifier | null
  ports: Pick<PortRouterWithOutcome, 'attempt' | 'ports'>
  /** How the shared apps are started again; null: they are not (tests of the way alone). */
  apps?: PreviewApps | null
  /** The branch and the commit of a folder. */
  gitOf?: (folder: string) => GitState | null
  comment?: (threadId: string | null, comment: PreviewCommentArgs) => Promise<PreviewCommentResult>
  /** Keeps the address for a thread's report and its pull request. False: there is no such thread. */
  link?: (threadId: string, preview: ThreadPreview | null, sharedUntil?: string | null) => Promise<boolean>
  /** MCH-2: what the machine of a thread says of its app on a port; undefined: the thread works here. Null: that machine does not run. */
  appElsewhere?: (threadId: string, port: number) => Promise<unknown>
  appsElsewhere?: () => Array<{ threadId: string; port: number; command: string }>
  /** False while the engine starts or the runner stops: calls wait outside. */
  ready?: () => boolean
  /** Whether a chat of the workspace is still there. */
  chatExists: (sessionId: string) => boolean
  chatTitle?: (sessionId: string) => string | undefined
  /** The thread of a project whose chat this is: its app runs under a name of its own. */
  threadOfChat?: (sessionId: string) => { threadId: string } | undefined
  chatOfThread?: (threadId: string) => string | undefined
  /** SHW-6: where a person's own editor is; null: it does not run. */
  editorOf?: (person: string) => WayToEditor | null
  /** The command of the newest dev server that an owner runs. */
  commandOf?: (owner: string) => string | null
  /** A visitor's request came: the workspace is in use. */
  used?: () => void
  /** Where the chats are kept whose app was shared, over a restart. */
  chatsFile?: string
  emit?: (events: RunnerEventEntry[]) => void
  limits?: { short?: number; long?: number; waiting?: number; waitMs?: number }
}

export interface RunnerPreviews {
  /** Answers the request when it is one for an app; false when it is not. */
  request(req: IncomingMessage, res: ServerResponse): boolean
  /** Takes the upgrade when it is one for an app; false when it is not. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean
  describe(args: PreviewDescribeArgs): Promise<PreviewDescribeResult>
  running(): Promise<PreviewAppsResult>
  start(args: PreviewStartArgs): Promise<PreviewStartResult>
  comment(args: PreviewCommentArgs): Promise<PreviewCommentResult>
  link(args: PreviewLinkArgs): Promise<PreviewLinkResult>
  /** A chat was deleted: platform-api hears of it when an app of the chat was shared. */
  chatDeleted(sessionId: string): void
  /** Streams open now, by kind. */
  open(): { short: number; long: number }
}

const THREAD_APP_PREFIX = threadAppOwner('')
/** **Run** of a workstream's own page (`projectRunOwner` in server-core's project-run.ts). */
const PROJECT_RUN_PREFIX = 'project-'

/** Ports of databases, queues, debuggers and mail servers: they listen, and no browser can open them. */
const NO_PAGE = new Set([3306, 5432, 5672, 6379, 9042, 9229, 11211, 11434, 27017, 1025, 1521, 1433, 2525, 5005, 5678])
const MOST_LISTED = 200

/** The thread whose app an owner is, or null. */
export const threadOfApp = (owner: string): string | null => (owner.startsWith(THREAD_APP_PREFIX) ? owner.slice(THREAD_APP_PREFIX.length) : null)
/** The workstream whose own Run an owner is, or null. */
export const projectOfRun = (owner: string): string | null => (owner.startsWith(PROJECT_RUN_PREFIX) ? owner.slice(PROJECT_RUN_PREFIX.length) : null)

/** A PNG, and nothing that only says so. */
function isPng(base64: string): boolean {
  return Buffer.from(base64.slice(0, 16), 'base64').subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
}

/** Headers of the way between, which are not the visitor's and which the app does not get. */
const NOT_THE_VISITORS = new Set(['host', EDITOR_KEY_HEADER, PREVIEW_CALL_TOKEN_HEADER, PREVIEW_CALL_WITHOUT_HEADER, PREVIEW_CALL_RESULT_HEADER, 'traceparent', 'tracestate'])

/** The person whose own editor the token is for; null: it is for an app. */
const editorIn = ({ owner, port }: PreviewCallClaims): string | null => (port === WEB_EDITOR_PORT ? personOfEditor(owner) : null)

/** The visitor's path and query: what follows the prefix; null when the request is not for an app. */
export function previewPath(url: string | undefined): string | null {
  if (!url || !url.startsWith(`${PREVIEW_CALL_PREFIX}/`)) return null
  return url.slice(PREVIEW_CALL_PREFIX.length)
}

/** The headers for the app: the visitor's, with the host the app knows itself by. */
export function appHeaders(req: Pick<IncomingMessage, 'rawHeaders' | 'headers'>, port: number): Array<[string, string]> {
  const without = new Set(String(req.headers[PREVIEW_CALL_WITHOUT_HEADER] ?? '').toLowerCase().split(',').map(name => name.trim()).filter(Boolean))
  const out: Array<[string, string]> = [['Host', `localhost:${port}`]]
  const raw = req.rawHeaders
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i]!.toLowerCase()
    if (!NOT_THE_VISITORS.has(name) && !without.has(name)) out.push([raw[i]!, raw[i + 1]!])
  }
  return out
}

/** The chats whose app was shared, newest last. A file that cannot be read or written costs a late end of a preview, no more: the next visit ends it. */
function sharedChats(file: string | undefined): { add(id: string): void; delete(id: string): boolean } {
  let ids: string[] = []
  try {
    const read: unknown = file ? JSON.parse(readFileSync(file, 'utf8')) : []
    if (Array.isArray(read)) ids = read.filter((id): id is string => typeof id === 'string').slice(-CHATS_KEPT)
  } catch {
    // none kept yet
  }
  const write = () => {
    try {
      if (file) atomicWriteJson(file, ids)
    } catch (error) {
      logEvent('preview.call', { kind: 'chats', result: 'error', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
  return {
    add(id) {
      if (ids.includes(id)) return
      ids = [...ids, id].slice(-CHATS_KEPT)
      write()
    },
    delete(id) {
      if (!ids.includes(id)) return false
      ids = ids.filter(other => other !== id)
      write()
      return true
    },
  }
}

const PROBLEM_OF: Record<Exclude<PortRouterResult, 'ok'>, PreviewCallProblem> = { no_listener: 'no_listener', timeout: 'no_answer', limit: 'busy' }

export function createRunnerPreviews(options: RunnerPreviewsOptions): RunnerPreviews {
  const limits = {
    short: options.limits?.short ?? SHORT_STREAMS,
    long: options.limits?.long ?? LONG_STREAMS,
    waiting: options.limits?.waiting ?? MOST_WAITING,
    waitMs: options.limits?.waitMs ?? TURN_WAIT_MS,
  }
  const apps = new Map<string, Turns>()
  const turnsOf = (claims: PreviewCallClaims): { turns: Turns; done: () => void } => {
    const key = `${claims.owner}:${claims.port}`
    let turns = apps.get(key)
    if (!turns) apps.set(key, turns = new Turns(limits))
    const mine = turns
    return { turns: mine, done: () => { if (mine.idle && apps.get(key) === mine) apps.delete(key) } }
  }

  const told = (kind: 'http' | 'socket', result: string, started: number, more: Record<string, unknown> = {}) => {
    logEvent('preview.call', { kind, result, ms: Math.round(performance.now() - started), ...more }, 'debug')
  }

  /** A stream to the app, and what our side adds to the request. */
  const wayTo = async (claims: PreviewCallClaims): Promise<{ stream?: Duplex; result: PortRouterResult; port: number; own: Array<[string, string]> }> => {
    const person = editorIn(claims)
    if (person === null) {
      const port = options.apps?.portOf(claims.owner, claims.port) ?? claims.port
      return { ...await options.ports.attempt(port, { onlyOwner: claims.owner, attemptMs: CONNECT_MS }), port, own: [] }
    }
    const way = options.editorOf?.(person)
    if (!way) return { result: 'no_listener', port: claims.port, own: [] }
    try {
      const stream = await connectThroughInbound(way.socket, way.port, CONNECT_MS)
      stream.on('error', () => undefined)
      return { stream, result: 'ok', port: way.port, own: [[EDITOR_KEY_HEADER, way.key]] }
    } catch {
      return { result: 'no_listener', port: way.port, own: [] }
    }
  }

  /** The claims of the call, or why it goes no further. */
  const check = async (req: IncomingMessage): Promise<PreviewCallClaims | PreviewCallProblem> => {
    const token = req.headers[PREVIEW_CALL_TOKEN_HEADER]
    const claims = typeof token === 'string' && options.verify ? await options.verify(token) : null
    if (!claims) return 'refused'
    const editor = editorIn(claims)
    if (editor !== null && editor !== claims.person) return 'refused'
    if (isFeatureDisabled(editor === null ? PREVIEWS_FEATURE : WEB_EDITOR_FEATURE)) return 'off'
    if (options.ready && !options.ready()) return 'busy'
    if (claims.chat && !options.chatExists(claims.chat)) return 'thread_ended'
    options.used?.()
    return claims
  }

  const problem = (res: ServerResponse, why: PreviewCallProblem) => {
    if (res.headersSent || res.destroyed) return
    res.writeHead(PREVIEW_CALL_PROBLEM_STATUS[why], { [PREVIEW_CALL_RESULT_HEADER]: why, 'Content-Length': '0', 'Cache-Control': 'no-store', Connection: 'close' })
    res.end()
  }

  const relay = async (req: IncomingMessage, res: ServerResponse, path: string): Promise<void> => {
    const started = performance.now()
    let gone = false
    res.once('close', () => { gone = true })
    const claims = await check(req)
    if (typeof claims === 'string') {
      told('http', claims, started)
      problem(res, claims)
      return
    }
    const about = { preview: claims.sub, port: claims.port }
    const { turns, done } = turnsOf(claims)
    if (!await turns.takeShort()) {
      told('http', 'busy', started, about)
      problem(res, 'busy')
      done()
      return
    }
    let held = 'short' as 'short' | 'long'
    try {
      if (gone) return
      const [{ stream, result, port, own }, code] = await Promise.all([wayTo(claims), codeOf(claims.owner, claims.port)])
      if (!stream) {
        const why = PROBLEM_OF[result as Exclude<PortRouterResult, 'ok'>] ?? 'no_answer'
        told('http', why, started, about)
        problem(res, why)
        return
      }
      if (gone) {
        stream.destroy()
        return
      }
      const relayed = await relayHttpOverStream(req, res, stream, {
        path,
        headers: [...appHeaders(req, port), ...own],
        failed: failed => problem(failed, 'no_answer'),
        mapHead: (_status, headers) => {
          // An event stream stays open: it waits in the other queue, so it holds no turn of the plain requests
          if (/^text\/event-stream\b/i.test(String(headers['content-type'] ?? '')) && turns.takeLong()) {
            held = 'long'
            turns.giveShort()
          }
          const answer = { ...headers }
          for (const name of Object.keys(answer)) if (name.startsWith(PREVIEW_CALL_RESULT_HEADER)) delete answer[name]
          answer[PREVIEW_CALL_RESULT_HEADER] = PREVIEW_CALL_FROM_APP
          if (code?.branch) answer[PREVIEW_CALL_BRANCH_HEADER] = encodeURIComponent(code.branch)
          if (code) answer[PREVIEW_CALL_COMMIT_HEADER] = code.commit
          return answer
        },
      })
      told('http', relayed.status === null ? 'no_answer' : relayed.complete ? 'app' : 'cut', started, { ...about, status: relayed.status, up: relayed.bytesUp, down: relayed.bytesDown })
    } finally {
      if (held === 'long') turns.giveLong()
      else turns.giveShort()
      done()
    }
  }

  const refuseUpgrade = (socket: Duplex, why: PreviewCallProblem) => {
    socket.end(`HTTP/1.1 ${PREVIEW_CALL_PROBLEM_STATUS[why]} Refused\r\n${PREVIEW_CALL_RESULT_HEADER}: ${why}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
  }

  const pipe = async (req: IncomingMessage, socket: Duplex, head: Buffer, path: string): Promise<void> => {
    const started = performance.now()
    let gone = false
    socket.on('error', () => undefined)
    socket.once('close', () => { gone = true })
    const claims = String(req.headers.upgrade ?? '').toLowerCase() === 'websocket' ? await check(req) : 'refused'
    if (typeof claims === 'string') {
      told('socket', claims, started)
      refuseUpgrade(socket, claims)
      return
    }
    const about = { preview: claims.sub, port: claims.port }
    const { turns, done } = turnsOf(claims)
    if (!turns.takeLong()) {
      told('socket', 'busy', started, about)
      refuseUpgrade(socket, 'busy')
      return
    }
    const { stream, result, port, own } = await wayTo(claims)
    if (!stream || gone) {
      turns.giveLong()
      done()
      stream?.destroy()
      if (gone) return
      const why = PROBLEM_OF[result as Exclude<PortRouterResult, 'ok'>] ?? 'no_answer'
      told('socket', why, started, about)
      refuseUpgrade(socket, why)
      return
    }
    let open = true
    const close = () => {
      if (!open) return
      open = false
      turns.giveLong()
      done()
      stream.destroy()
      socket.destroy()
      told('socket', 'app', started, about)
    }
    stream.on('error', close)
    stream.on('close', close)
    socket.on('error', close)
    socket.on('close', close)
    const lines = [...appHeaders(req, port), ...own].filter(([name]) => !/^(?:connection|upgrade)$/i.test(name)).map(([name, value]) => `${name}: ${value.replace(/[\r\n]/g, ' ')}`)
    stream.write(`GET ${path} HTTP/1.1\r\n${lines.join('\r\n')}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)
    if (head.length > 0) stream.write(head)
    stream.pipe(socket)
    socket.pipe(stream)
  }

  const shared = sharedChats(options.chatsFile)

  const chatOf = (owner: string): string | null => {
    if (options.chatExists(owner)) return owner
    const thread = threadOfApp(owner)
    return thread === null ? null : options.chatOfThread?.(thread) ?? null
  }

  /** What an app shows; null when its folder is no repository, or is not known. */
  const codeOf = async (owner: string, port: number): Promise<GitState | null> => {
    const folder = options.gitOf ? await options.apps?.folderOf(owner, port).catch(() => null) : null
    return folder ? options.gitOf!(folder) : null
  }

  const isOn = (): void => {
    if (isFeatureDisabled(PREVIEWS_FEATURE)) throw new Error('Preview addresses are switched off.')
  }

  /** The thread behind an app and its chat: a comment about a workstream's own Run has none. */
  const threadBehind = (owner: string, chat: string): string | null => threadOfApp(owner) ?? options.threadOfChat?.(chat)?.threadId ?? null

  return {
    request(req, res) {
      const path = previewPath(req.url)
      if (path === null) return false
      relay(req, res, path).catch((error: unknown) => {
        logEvent('preview.call', { kind: 'http', result: 'error', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
        problem(res, 'no_answer')
      })
      return true
    },
    upgrade(req, socket, head) {
      const path = previewPath(req.url)
      if (path === null) return false
      pipe(req, socket, head, path).catch((error: unknown) => {
        logEvent('preview.call', { kind: 'socket', result: 'error', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
        socket.destroy()
      })
      return true
    },
    async describe({ port, sessionId }) {
      if (sessionId && !options.chatExists(sessionId)) return { state: 'unknown_chat' }
      const thread = sessionId ? options.threadOfChat?.(sessionId) : undefined
      const there = thread && await options.appElsewhere?.(thread.threadId, port)
      if (there === null) return { state: 'no_listener' }
      if (there !== undefined) {
        // It is shared for this workspace: the chat's end is told from here
        const said = PreviewDescribeResult.parse(there)
        if (said.state === 'app' && said.chat) shared.add(said.chat)
        return said
      }
      // The chat's own app first, then the one of its thread, then whichever answers on the port
      const orders = [...(sessionId ? [{ onlyOwner: sessionId }] : []), ...(thread ? [{ onlyOwner: threadAppOwner(thread.threadId) }] : []), {}]
      for (const order of orders) {
        const { stream, owner, terminalId } = await options.ports.attempt(port, order)
        stream?.destroy()
        if (!stream || !owner) continue
        const chat = chatOf(owner)
        if (chat) shared.add(chat)
        const title = (chat && options.chatTitle?.(chat)) || null
        const command = options.commandOf?.(owner) ?? null
        await options.apps?.keep(owner, port, terminalId)
        const code = await codeOf(owner, port)
        return { state: 'app', owner, chat, title: title?.slice(0, 200) ?? null, command: command?.slice(0, 500) ?? null, branch: code?.branch ?? null }
      }
      return { state: 'no_listener' }
    },
    async running() {
      isOn()
      const apps = (await options.ports.ports()).filter(({ port }) => !NO_PAGE.has(port)).slice(0, MOST_LISTED).map(({ owner, port }) => {
        const chat = chatOf(owner)
        return { port, owner, chat, title: ((chat && options.chatTitle?.(chat)) || null)?.slice(0, 200) ?? null, command: options.commandOf?.(owner)?.slice(0, 500) ?? null }
      })
      // Those of threads on machines of their own, as they said last
      for (const { threadId, port, command } of options.appsElsewhere?.() ?? []) {
        const chat = options.chatOfThread?.(threadId) ?? null
        apps.push({ port, owner: threadAppOwner(threadId), chat, title: ((chat && options.chatTitle?.(chat)) || null)?.slice(0, 200) ?? null, command: command.slice(0, 500) || null })
      }
      return { apps: apps.sort((a, b) => a.port - b.port).slice(0, MOST_LISTED) }
    },
    async start({ owner, port, chat, again }) {
      isOn()
      if (chat && !options.chatExists(chat)) return { state: 'gone' }
      if (!options.apps) return { state: 'unknown', command: null }
      options.used?.()
      return options.apps.start(owner, port, again ?? false)
    },
    async comment(args) {
      isOn()
      if (!options.chatExists(args.chat) || !options.comment) return { state: 'gone' }
      if (args.picture !== null && !isPng(args.picture)) throw new Error('The picture of a comment is a PNG.')
      options.used?.()
      return options.comment(threadBehind(args.owner, args.chat), args)
    },
    async link({ owner, chat, url, until, sharedUntil }) {
      if (!options.chatExists(chat)) return { state: 'gone' }
      const thread = threadBehind(owner, chat)
      if (!thread || !options.link) return { state: 'no_thread' }
      if (sharedUntil) shared.add(chat)
      const kept = await options.link(thread, url && until !== null ? { url, until: new Date(until).toISOString() } : null, ...(sharedUntil === undefined ? [] : [sharedUntil === null ? null : new Date(sharedUntil).toISOString()]))
      return { state: kept ? 'kept' : 'no_thread' }
    },
    chatDeleted(sessionId) {
      options.apps?.forget(sessionId)
      if (!shared.delete(sessionId)) return
      options.emit?.([{ id: randomUUID(), type: 'session.deleted', at: new Date().toISOString(), sessionId, data: {} }])
    },
    open() {
      let short = 0
      let long = 0
      for (const turns of apps.values()) {
        short += turns.short
        long += turns.long
      }
      return { short, long }
    },
  }
}

/** The channels of preview addresses (platform-api's previews service only). */
export function registerPreviewHandlers(server: RpcServer, previews: Pick<RunnerPreviews, 'describe' | 'running' | 'start' | 'comment' | 'link'> | null): void {
  const there = () => {
    if (!previews) throw new Error('Previews are not set up on this runner.')
    return previews
  }
  server.handle(RPC_CHANNELS.previews.DESCRIBE, async (_ctx, args: unknown): Promise<PreviewDescribeResult> => there().describe(PreviewDescribeArgs.parse(args)))
  server.handle(RPC_CHANNELS.previews.APPS, async (): Promise<PreviewAppsResult> => there().running())
  server.handle(RPC_CHANNELS.previews.START, async (_ctx, args: unknown): Promise<PreviewStartResult> => there().start(PreviewStartArgs.parse(args)))
  server.handle(RPC_CHANNELS.previews.COMMENT, async (_ctx, args: unknown): Promise<PreviewCommentResult> => there().comment(PreviewCommentArgs.parse(args)))
  server.handle(RPC_CHANNELS.previews.LINK, async (_ctx, args: unknown): Promise<PreviewLinkResult> => there().link(PreviewLinkArgs.parse(args)))
}
