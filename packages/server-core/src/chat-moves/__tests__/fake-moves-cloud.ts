/**
 * Nexgile Cloud with a few workspaces, for one person who sends chats to it (CLI-5): in memory, and as strict as the real one.
 * It takes the routes, sizes and checksums of `@nexgile/platform-client` and nothing else. Also for the desktop app's end-to-end
 * tests, so nothing of Bun is used here.
 */
import { createHash } from 'node:crypto'
import { CHAT_MOVE_LIMITS, ChatMoveAskRequest, ChatMoveBeginRequest, ChatMoveTargetsRequest, chatMoveParts, type ChatMove } from '@nexgile/platform-client'

export interface Asked { method: string; path: string; status: number }
export type Problem = { status: number; code: string; reason?: string; retryAfter?: number } | 'cut'

export interface AskedOut {
  method: string
  /** The two names behind `chat-moves/`. */
  id: string | undefined
  what: string | undefined
  url: URL
  body: unknown
  say(status: number, body: unknown): Response
  no(status: number, code: string, reason?: string): Response
}

export class FakeMovesCloud {
  workspaces = [{ id: '01a2273d-97a2-7000-9e62-918f72541c91', name: 'shop-demo', state: 'stopped', hasRepository: true }]
  mayCreate = true
  /** Which access tokens are good. */
  accepts = (token: string): boolean => token === 'good'
  /** How long every answer takes. */
  takesMs = 1
  moves = new Map<string, { move: ChatMove; parts: Map<number, Uint8Array> }>()
  asked: Asked[] = []
  /** Said once each, before anything else, to a request whose line matches. */
  problems: Array<{ on: RegExp; problem: Problem; times: number }> = []
  isOffline = false
  starting = 0
  /** How often it is asked before the workspace has the chat. */
  takes = 2
  failure: ChatMove['failure'] = null
  has: string[] = []
  isTaking = false
  /** Another call finishes the move in the moment in which this one hears that it can not. */
  isFinishedMeanwhile = false
  open = 0
  mostOpen = 0

  constructor(readonly orgId: string) {}

  readonly fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    const line = `${method} ${url.pathname}`
    const say = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      this.asked.push({ method, path: url.pathname, status })
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
    }
    const no = (status: number, code: string, reason?: string, retryAfter?: number) =>
      say(status, { error: { code, message: code, requestId: 'r', ...(reason || retryAfter ? { details: { ...(reason ? { reason } : {}), ...(retryAfter ? { retryAfterSeconds: retryAfter } : {}) } } : {}) } }, retryAfter ? { 'retry-after': String(retryAfter) } : {})
    this.open++
    this.mostOpen = Math.max(this.mostOpen, this.open)
    try {
      await new Promise(resolve => setTimeout(resolve, this.takesMs))
      init.signal?.throwIfAborted()
      if (this.isOffline) throw new TypeError('fetch failed')
      const problem = this.problems.find(one => one.times > 0 && one.on.test(line))
      if (problem) {
        problem.times--
        if (problem.problem === 'cut') throw new TypeError('socket closed')
        if (this.isFinishedMeanwhile) for (const { move } of this.moves.values()) move.state = 'taking'
        return no(problem.problem.status, problem.problem.code, problem.problem.reason, problem.problem.retryAfter)
      }
      if (!this.accepts(new Headers(init.headers).get('authorization')?.replace(/^Bearer /, '') ?? '')) return no(401, 'unauthenticated')
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null
      if (line === `POST /api/v1/orgs/${this.orgId}/chat-moves/targets`) {
        const { remotes } = ChatMoveTargetsRequest.parse(body)
        // A name or a password of the person has no business here
        if (remotes.some(remote => /\/\/[^/]*@/.test(remote))) return no(400, 'bad_request')
        const has = remotes.some(remote => remote.endsWith('origin.git'))
        return say(200, { workspaces: this.workspaces.map(one => ({ ...one, hasRepository: has && one.hasRepository })), repository: has ? { id: this.orgId, fullName: 'acme/shop demo' } : null, mayCreate: this.mayCreate })
      }
      const base = this.workspaces.map(({ id }) => `/api/v1/orgs/${this.orgId}/workspaces/${id}/chat-moves`).find(one => url.pathname === one || url.pathname.startsWith(`${one}/`))
      if (!base) return no(404, 'not_found')
      const [id, what, number] = url.pathname.slice(base.length + 1).split('/')
      const out = await this.out({ method, id, what, url, body, say, no })
      if (out) return out
      if (method === 'POST' && id === 'ask') {
        const { folders } = ChatMoveAskRequest.parse(body)
        if (this.starting-- > 0) return say(200, { state: 'starting' })
        return say(200, { state: 'ready', has: folders.map(folder => folder.commits.filter(sha => this.has.includes(sha))), known: folders.map(() => true), sources: [] })
      }
      if (method === 'POST' && !id) {
        const begin = ChatMoveBeginRequest.parse(body)
        const before = this.moves.get(begin.id)
        if (before) return before.move.sizeBytes === begin.sizeBytes ? say(200, { move: before.move }) : no(409, 'conflict', 'other_move')
        const move: ChatMove = {
          id: begin.id, state: 'uploading', sizeBytes: begin.sizeBytes, partBytes: CHAT_MOVE_LIMITS.partBytes, parts: chatMoveParts(begin.sizeBytes), arrived: [], failure: null,
          chatId: null, branchRenamed: false, differs: 0, createdAt: '2026-12-31T10:00:00.000Z', finishedAt: null,
        }
        this.moves.set(begin.id, { move, parts: new Map() })
        return say(200, { move })
      }
      const one = this.moves.get(id!)
      if (!one) return no(404, 'not_found')
      const { move, parts } = one
      if (method === 'PUT' && what === 'parts') {
        const part = Number(number)
        const bytes = new Uint8Array(await new Response(init.body as Blob).arrayBuffer())
        if (move.state !== 'uploading') return no(409, 'conflict', 'not_uploading')
        const expected = part < move.parts ? move.partBytes : move.sizeBytes - (move.parts - 1) * move.partBytes
        if (part < 1 || part > move.parts || bytes.length !== expected) return no(400, 'bad_request', 'part_size')
        if (createHash('sha256').update(bytes).digest('hex') !== url.searchParams.get('sha256')) return no(400, 'checksum_mismatch')
        parts.set(part, bytes)
        move.arrived = [...parts.keys()].sort((a, b) => a - b)
        return say(200, { part, sizeBytes: bytes.length })
      }
      if (method === 'POST' && what === 'finish') {
        if (move.state === 'failed') Object.assign(move, { state: 'taking', failure: null })
        else if (move.state === 'uploading') {
          if (move.arrived.length < move.parts) return no(409, 'conflict', 'parts_missing')
          move.state = 'taking'
        }
        return say(200, { move })
      }
      if (method === 'GET') {
        if (move.state === 'taking' && this.takes-- <= 0 && !this.isTaking) {
          if (this.failure) Object.assign(move, { state: 'failed', failure: this.failure })
          else Object.assign(move, { state: 'taken', chatId: '261231-brave-otter' })
        }
        return say(200, { move })
      }
      if (method === 'DELETE') {
        if (move.state === 'taken') return no(409, 'conflict', 'chat_is_there')
        if (move.state === 'dropped' || move.state === 'expired') return say(200, { move })
        if (this.isTaking || move.state === 'taking') return no(409, 'conflict', 'being_taken')
        Object.assign(move, { state: 'dropped' })
        parts.clear()
        return say(200, { move })
      }
      return no(404, 'not_found')
    } finally {
      this.open--
    }
  }) as typeof fetch

  /** The routes of a chat that leaves (`fake-chats-cloud.ts`). */
  protected async out(_asked: AskedOut): Promise<Response | null> {
    return null
  }

  /** The file as it arrived. */
  file(): Buffer {
    const [one] = [...this.moves.values()].filter(({ parts }) => parts.size)
    return Buffer.concat([...one!.parts].sort(([a], [b]) => a - b).map(([, bytes]) => bytes))
  }

  count(on: RegExp): number {
    return this.asked.filter(({ method, path, status }) => on.test(`${method} ${path} ${status}`)).length
  }
}
