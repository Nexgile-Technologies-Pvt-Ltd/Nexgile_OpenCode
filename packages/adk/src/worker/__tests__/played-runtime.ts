/**
 * Plays the Runtime for a worker, with the rules of docs/agents/worker-protocol.md: it gives calls out, takes them back, and knows which
 * worker is lost. For the tests of a worker in any language; that the real one has the same rules is tested in apps/agent-runtime.
 *
 * As a program: `bun packages/adk/src/worker/__tests__/play.ts`. It prints `{"address":…,"key":…}`, and a test in another language gives it
 * calls over `/play/…` (see `play` below).
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createServer as createHttps } from 'node:https'
import type { AddressInfo } from 'node:net'

/** Made up: a real one is random. */
export const PLAYED_KEY = `nxr_${'made-up-worker-key'.padEnd(43, '0')}`

export interface NewCall {
  function: string
  version?: string
  kind?: 'read' | 'action'
  input?: object
  timeoutSeconds?: number
  secrets?: Record<string, string>
  system?: string
}

export interface PlayedCall {
  id: string
  run: string
  function: string
  version: string
  kind: 'read' | 'action'
  input: object
  timeoutSeconds: number
  secrets: Record<string, string>
  system?: string
  key: string
  /** `unknown`: an action whose worker was lost, or whose time was over. */
  state: 'waiting' | 'given' | 'begun' | 'done' | 'failed' | 'unknown' | 'canceled'
  ticket: string | null
  /** The names of the workers that had it, one for each time that it was given. */
  givenTo: string[]
  /** How often a worker heard that it may begin. */
  begun: number
  /** How often a worker said that it is alive after that. */
  beats: number
  output?: unknown
  error?: { code: string; message: string; again?: boolean; nothingHappened?: boolean }
}

export interface PlayedFile {
  name: string
  type: string
  bytes: Uint8Array
}

export interface Times {
  /** Given and not begun. */
  givenMs: number
  /** Begun and silent. */
  silentMs: number
  /** After the time of the call, for a result that is on its way. */
  graceMs: number
}

/**
 * `good`: as it should be. `busy`: 503. `full`: 429. `closed`: each connection is cut without an answer. `page`: a proxy answers with a page of its own.
 * `moved`: it sends the worker to `/login` of another name, as the entrance of a company network does (the test looks whether it goes there).
 * `lostGive`: a call is given out, and its answer is lost on the way; after that, `good` again. `lostTaken`: the same with the answer to a
 * result. `revoked`: the key was taken back. `small`: a proxy takes 100,000 bytes at most. `older`: a Runtime without workers. `noReturns`:
 * one of the first with workers, which takes no call back. `cutFiles`: each file is cut on its way once, whether it goes out or comes in. `noFiles`: one
 * that is older than files for workers.
 */
export type Mode = 'good' | 'busy' | 'full' | 'closed' | 'page' | 'moved' | 'lostGive' | 'lostTaken' | 'revoked' | 'small' | 'older' | 'noReturns' | 'cutFiles' | 'noFiles'

interface Poll {
  offer: Offer
  answer(call: PlayedCall | null): void
}
interface Offer {
  worker: string
  connection: string
  functions: Array<{ name: string; version: string; kind: string }>
  waitSeconds: number
}

const MOST_BYTES = 10_000_000
const over = (state: PlayedCall['state']): boolean => !['waiting', 'given', 'begun'].includes(state)

/** What the tests of a worker need of a Runtime: this one, or the real one behind a door that can be shut (apps/agent-runtime). */
export interface RuntimeOfTests {
  readonly address: string
  readonly key: string
  /** Gives a call only to a worker whose shapes fit to it, as the real one does. The played one gives it, and the worker has to look itself. */
  readonly looksAtShapes: boolean
  mode: Mode
  readonly calls: ReadonlyMap<string, PlayedCall>
  /** Everything that came, for a test that looks at it. */
  readonly requests: ReadonlyArray<{ path: string; body: any; mode: Mode }>
  /** Puts a file where a call can have it. What comes back stands for it in an input. */
  putFile(file: PlayedFile): string
  /** A file that a worker has handed over, by the text that stands for it in an output. */
  handedOver(text: string): Promise<PlayedFile>
  add(call: NewCall): PlayedCall
  /** Nobody waits for its result any longer. */
  cancel(id: string): void
  /** The call, as soon as `holds`. Without one: as soon as it is over. A call that nobody waits for may be older than the truth. */
  when(id: string, holds?: (call: PlayedCall) => boolean, withinMs?: number): Promise<PlayedCall>
  close(): Promise<void>
}

export class PlayedRuntime implements RuntimeOfTests {
  readonly key = PLAYED_KEY
  readonly looksAtShapes = false
  readonly calls = new Map<string, PlayedCall>()
  readonly requests: Array<{ path: string; body: any; mode: Mode }> = []
  mode: Mode = 'good'
  private readonly polls = new Set<Poll>()
  private readonly files = new Map<string, PlayedFile>()
  private readonly wasCut = new Set<string>()
  private readonly tickets = new Map<string, { call: PlayedCall; limit: NodeJS.Timeout | null; silence: NodeJS.Timeout | null }>()
  private readonly watchers = new Set<() => void>()

  private constructor(
    private readonly server: Server,
    private readonly times: Times,
    private readonly connection: string,
  ) {}

  get port(): number {
    return (this.server.address() as AddressInfo).port
  }
  get address(): string {
    return `http://127.0.0.1:${this.port}`
  }

  static async start({ port = 0, times = {}, connection = 'probe', certificate }: { port?: number; connection?: string; times?: Partial<Times>; certificate?: { key: string; cert: string } } = {}): Promise<PlayedRuntime> {
    const answer = (request: IncomingMessage, response: ServerResponse): void => void played.handle(request, response).catch(() => response.destroy())
    const server = certificate ? createHttps(certificate, answer) : createServer(answer)
    const played: PlayedRuntime = new PlayedRuntime(server, { givenMs: 10_000, silentMs: 30_000, graceMs: 5_000, ...times }, connection)
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
    return played
  }

  async close(): Promise<void> {
    for (const { limit, silence } of this.tickets.values()) [limit, silence].forEach((timer) => timer && clearTimeout(timer))
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  // --- What a workflow would do -----------------------------------------------------------------------------------------------

  add({ function: name, version = '1', kind = 'read', input = {}, timeoutSeconds = 60, secrets = {}, system }: NewCall): PlayedCall {
    const call: PlayedCall = { id: randomBytes(8).toString('hex'), run: 'run-1', function: name, version, kind, input, timeoutSeconds, secrets, ...(system !== undefined && { system }), key: randomBytes(16).toString('hex'), state: 'waiting', ticket: null, givenTo: [], begun: 0, beats: 0 }
    this.calls.set(call.id, call)
    this.give()
    return call
  }

  cancel(id: string): void {
    this.end(this.calls.get(id)!, 'canceled')
  }

  putFile(file: PlayedFile, before = ''): string {
    const id = `${before}file-${crypto.randomUUID()}`
    this.files.set(id, file)
    return id
  }

  async handedOver(text: string): Promise<PlayedFile> {
    return this.files.get(text)!
  }

  async when(id: string, holds: (call: PlayedCall) => boolean = (call) => over(call.state), withinMs = 60_000): Promise<PlayedCall> {
    const call = this.calls.get(id)!
    return new Promise((resolve, reject) => {
      const look = () => {
        if (!holds(call)) return
        clearTimeout(timer)
        this.watchers.delete(look)
        resolve(call)
      }
      const timer = setTimeout(() => {
        this.watchers.delete(look)
        reject(new Error(`The call of ${call.function} is still ${call.state}: ${JSON.stringify(call).slice(0, 500)}`))
      }, withinMs)
      this.watchers.add(look)
      look()
    })
  }

  // --- The rules --------------------------------------------------------------------------------------------------------------

  private changed(): void {
    for (const look of this.watchers) look()
  }

  private end(call: PlayedCall, state: PlayedCall['state']): void {
    if (over(call.state)) return
    call.state = state
    const ticket = call.ticket && this.tickets.get(call.ticket)
    if (ticket) [ticket.limit, ticket.silence].forEach((timer) => timer && clearTimeout(timer))
    this.changed()
  }

  private give(): void {
    for (const call of this.calls.values()) {
      if (call.state !== 'waiting') continue
      const poll = [...this.polls].find(({ offer }) => offer.connection === this.connection && offer.functions.some((fn) => fn.name === call.function && fn.version === call.version && fn.kind === call.kind))
      if (!poll) continue
      this.polls.delete(poll)
      call.state = 'given'
      call.givenTo.push(poll.offer.worker)
      call.ticket = `wkt_${randomBytes(16).toString('base64url')}`
      this.tickets.set(call.ticket, { call, limit: null, silence: setTimeout(() => this.takeBack(call), this.times.givenMs) })
      poll.answer(call)
      this.changed()
    }
  }

  private takeBack(call: PlayedCall): void {
    const { limit = null, silence = null } = this.tickets.get(call.ticket!) ?? {}
    for (const timer of [limit, silence]) if (timer) clearTimeout(timer)
    call.state = 'waiting'
    call.ticket = null
    this.changed()
    this.give()
  }

  private lost(call: PlayedCall): void {
    if (call.kind === 'action') return this.end(call, 'unknown')
    if (call.givenTo.length >= 3) {
      call.error = { code: 'worker_lost', message: 'Three workers disappeared while they ran it.', again: true }
      return this.end(call, 'failed')
    }
    this.takeBack(call)
  }

  private alive(name: string): object {
    const ticket = this.tickets.get(name)
    if (!ticket) return { goOn: false, why: 'unknown' }
    const { call } = ticket
    if (call.ticket !== name) return { goOn: false, why: 'too_late' }
    if (over(call.state)) return { goOn: false, why: call.state === 'canceled' ? 'canceled' : 'too_late' }
    if (ticket.silence) clearTimeout(ticket.silence)
    ticket.silence = setTimeout(() => this.lost(call), this.times.silentMs)
    if (call.state === 'given') {
      call.state = 'begun'
      call.begun++
      ticket.limit = setTimeout(() => {
        call.error = { code: 'timeout', message: 'The function took too long.', again: true }
        this.end(call, call.kind === 'action' ? 'unknown' : 'failed')
      }, call.timeoutSeconds * 1_000 + this.times.graceMs)
    } else call.beats++
    this.changed()
    return { goOn: true }
  }

  /** The worker has to stop. */
  private back(name: string): object {
    const call = this.tickets.get(name)?.call
    if (!call) return { taken: false, why: 'unknown' }
    if (call.ticket !== name || over(call.state)) return { taken: false, why: call.state === 'canceled' ? 'canceled' : 'too_late' }
    if (call.kind === 'action' && call.state === 'begun') this.end(call, 'unknown')
    else this.takeBack(call)
    return { taken: true }
  }

  private result(name: string, body: { output?: unknown; error?: PlayedCall['error'] }): object {
    const ticket = this.tickets.get(name)
    if (!ticket) return { taken: false, why: 'unknown' }
    const { call } = ticket
    if (call.ticket !== name) return { taken: false, why: 'too_late' }
    // the same once more, because the answer was lost
    if (over(call.state)) return call.state === 'canceled' ? { taken: false, why: 'canceled' } : JSON.stringify({ output: call.output, error: call.error }) === JSON.stringify({ output: body.output, error: body.error }) ? { taken: true } : { taken: false, why: 'too_late' }
    if (body.error) call.error = body.error
    else call.output = body.output
    this.end(call, !body.error ? 'done' : call.kind === 'action' && body.error.nothingHappened !== true ? 'unknown' : 'failed')
    return { taken: true }
  }

  /** Why the call of this ticket gets no file now. */
  private notAtWork(name: string): string | null {
    const call = this.tickets.get(name)?.call
    if (!call) return 'unknown'
    if (call.ticket !== name || over(call.state)) return call.state === 'canceled' ? 'canceled' : 'too_late'
    return call.state === 'given' ? 'not_begun' : null
  }

  /** Whether this is the first time that it goes over the line, and the line is cut. */
  private isCut(what: string): boolean {
    const isCut = this.mode === 'cutFiles' && !this.wasCut.has(what)
    this.wasCut.add(what)
    return isCut
  }

  private file(request: IncomingMessage, response: ServerResponse, { ticket, id, query, bytes, refuse }: { ticket: string; id: string | undefined; query: URLSearchParams; bytes: Buffer; refuse(status: number, code: string, message: string, reason?: string): void }): void {
    const why = this.notAtWork(ticket)
    if (why !== null) return refuse(409, 'conflict', `Not now: ${why}.`, why)
    const digest = (of: Uint8Array) => createHash('sha256').update(of).digest()
    if (request.method === 'POST' && id === undefined) {
      const [name, type] = [query.get('name'), query.get('type') ?? 'application/octet-stream']
      if (!name || request.headers['content-type'] !== 'application/octet-stream') return refuse(400, 'bad_request', 'name: is missing')
      if (name.endsWith('.exe')) return refuse(409, 'conflict', 'This is a program, and none is taken here.', 'not_taken')
      const file = this.putFile({ name, type, bytes: new Uint8Array(bytes) }, 'came:')
      if (this.isCut(`give ${name}`)) return void response.destroy()
      return void response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ file, size: bytes.length, sha256: digest(bytes).toString('hex') }))
    }
    if (request.method !== 'GET' || id === undefined) return refuse(405, 'method_not_allowed', 'This address does not take this.')
    const file = this.files.get(id)
    if (!file || !JSON.stringify(this.tickets.get(ticket)!.call.input).includes(id)) return refuse(404, 'not_found', 'This call has no such file.', 'not_there')
    if (file.name.startsWith('held')) return refuse(409, 'conflict', 'This file holds something that must not leave.', 'held')
    const name = encodeURIComponent(file.name).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
    const headers = { 'content-type': file.type, 'content-length': String(file.bytes.length), 'content-disposition': `attachment; filename="file"; filename*=UTF-8''${name}`, 'repr-digest': `sha-256=:${digest(file.bytes).toString('base64')}:` }
    response.writeHead(200, headers)
    if (!this.isCut(`read ${id}`)) return void response.end(file.bytes)
    response.write(file.bytes.subarray(0, file.bytes.length / 2), () => response.destroy())
  }

  // --- The requests ------------------------------------------------------------------------------------------------------------

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const bytes = Buffer.concat(parts)
    const path = new URL(request.url!, 'http://localhost').pathname
    const send = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }
    const refuse = (status: number, code: string, message: string, reason?: string): void => send(status, { error: { code, message, ...(reason && { reason }), requestId: 'request-1' } })
    const { searchParams: query } = new URL(request.url!, 'http://localhost')
    const [, ofFile, id] = /^\/api\/v1\/worker\/calls\/([^/]+)\/files(?:\/([^/]+))?$/.exec(path) ?? []
    const read = (): any => (bytes.length === 0 ? {} : JSON.parse(bytes.toString('utf8')))
    if (path.startsWith('/play/')) return this.play(path.slice(6), read(), query, send)

    const { mode } = this
    let body: any
    try {
      body = ofFile ? null : read()
    } catch {
      return refuse(400, 'bad_request', 'The body is not JSON in UTF-8.')
    }
    this.requests.push({ path, body, mode })
    this.changed()
    if (mode === 'closed') return void response.destroy()
    if (mode === 'busy') return refuse(503, 'unavailable', 'The Runtime cannot answer at the moment.')
    if (mode === 'full') return refuse(429, 'too_many', 'This access key has too many workers.')
    if (mode === 'page') return void response.writeHead(200, { 'content-type': 'text/html' }).end('<h1>We will be back soon</h1>')
    if (mode === 'moved') return void response.writeHead(302, { location: `http://localhost:${this.port}/login` }).end()
    if (mode === 'older') return refuse(404, 'not_found', 'There is nothing at this address.')
    if (mode === 'revoked' || request.headers.authorization !== `Bearer ${this.key}`) return refuse(401, 'not_signed_in', 'This access key is not known here, or it has ended.')
    if (ofFile && mode === 'small' && bytes.length > 100_000) return void response.writeHead(413, { 'content-type': 'text/html' }).end('<h1>413 Request Entity Too Large</h1>')
    if (ofFile && mode !== 'noFiles') return this.file(request, response, { ticket: ofFile, id, query, bytes, refuse })
    if (ofFile) return refuse(404, 'not_found', 'There is nothing at this address.')
    if (request.method !== 'POST') return refuse(405, 'method_not_allowed', 'This address takes POST.')
    if (!/^application\/json\b/.test(request.headers['content-type'] ?? '')) return refuse(415, 'wrong_type', 'Send the body as application/json.')
    if (bytes.length > (mode === 'small' ? 100_000 : MOST_BYTES)) return void response.writeHead(413, { 'content-type': 'text/html' }).end('<h1>413 Request Entity Too Large</h1>')

    if (path === '/api/v1/worker/next') {
      const wrong = wrongIn(body)
      if (wrong) return refuse(400, 'bad_request', wrong)
      const poll: Poll = {
        offer: body,
        answer: (call) => {
          clearTimeout(timer)
          if (this.mode === 'lostGive') {
            this.mode = 'good'
            return void response.destroy()
          }
          send(200, { call: call && { ticket: call.ticket, function: call.function, version: call.version, kind: call.kind, input: call.input, secrets: call.secrets, key: call.key, attempt: call.givenTo.length, timeoutSeconds: call.timeoutSeconds, run: call.run, step: `step-${call.id}`, ...(call.system !== undefined && { system: call.system }), somethingNew: { of: 'a newer Runtime' } } })
        },
      }
      const timer = setTimeout(() => {
        this.polls.delete(poll)
        poll.answer(null)
      }, body.waitSeconds * 1_000)
      response.on('close', () => {
        clearTimeout(timer)
        this.polls.delete(poll)
      })
      this.polls.add(poll)
      return this.give()
    }
    const [, ticket, what] = /^\/api\/v1\/worker\/calls\/([^/]+)\/(alive|result)$/.exec(path) ?? []
    if (!ticket) return refuse(404, 'not_found', 'There is nothing at this address.')
    if (what === 'alive') return send(200, this.alive(ticket))
    const isError = typeof body.error === 'object' && body.error !== null
    if (body.givenBack === true && mode !== 'noReturns') return send(200, this.back(ticket))
    if (isError === 'output' in body || (isError && (!/^[a-z0-9_]{1,60}$/.test(body.error.code) || typeof body.error.message !== 'string' || Array.from(body.error.message as string).length > 2_000))) return refuse(400, 'bad_request', 'The body is { output } or { error: { code, message } }.')
    const answer = this.result(ticket, body)
    if (this.mode === 'lostTaken') {
      this.mode = 'good'
      return void response.destroy()
    }
    send(200, answer)
  }

  /**
   * For a test in another language:
   *
   * - `POST /play/calls` with a `NewCall` gives the call with its `id`.
   * - `GET /play/calls/<id>?within=<ms>` gives the call as soon as it is over, or as it is after this time.
   * - `POST /play/calls/<id>/cancel`
   * - `POST /play/files` with `{ "name": …, "type": …, "base64": … }` gives `{ "file": … }` for an input. `GET /play/files?file=…` gives the same back, also for one of an output.
   * - `POST /play/mode` with `{ "mode": "busy" }`
   * - `GET /play/requests`: what came from the worker.
   */
  private async play(path: string, body: any, query: URLSearchParams, send: (status: number, body: unknown) => void): Promise<void> {
    const [, id, what] = /^calls\/([0-9a-f]+)(\/cancel)?$/.exec(path) ?? []
    if (path === 'calls') return send(200, this.add(body as NewCall))
    if (path === 'mode') {
      this.mode = body.mode as Mode
      return send(200, {})
    }
    if (path === 'requests') return send(200, this.requests)
    if (path === 'files') {
      const file = this.files.get(query.get('file') ?? '')
      if (file) return send(200, { name: file.name, type: file.type, base64: Buffer.from(file.bytes).toString('base64') })
      return send(200, { file: this.putFile({ name: body.name as string, type: body.type as string, bytes: new Uint8Array(Buffer.from(body.base64 as string, 'base64')) }) })
    }
    if (!id || !this.calls.has(id)) return send(404, {})
    if (what) this.cancel(id)
    send(200, await this.when(id, undefined, Number(query.get('within') ?? 60_000)).catch(() => this.calls.get(id)))
  }
}

function wrongIn(body: any): string | null {
  const isText = (value: unknown, most: number): boolean => typeof value === 'string' && value !== '' && value.length <= most
  if (!isText(body?.worker, 100)) return 'worker: 1 to 100 characters'
  if (!isText(body.connection, 64)) return 'connection: the name of a connection'
  if (!(body.waitSeconds >= 0 && body.waitSeconds <= 25)) return 'waitSeconds: 0 to 25'
  if (!Array.isArray(body.functions) || body.functions.length === 0 || body.functions.length > 200) return 'functions: 1 to 200'
  for (const fn of body.functions) {
    if (!isText(fn?.name, 200) || !isText(fn.version, 200) || !['read', 'action'].includes(fn.kind)) return 'functions: name, version, and kind "read" or "action"'
    const other = Object.keys(fn).find((name) => !['name', 'version', 'kind', 'input', 'output'].includes(name))
    if (other) return `functions: ${other} is not known`
  }
  const other = Object.keys(body).find((name) => !['worker', 'connection', 'functions', 'waitSeconds'].includes(name))
  return other ? `${other} is not known` : null
}
