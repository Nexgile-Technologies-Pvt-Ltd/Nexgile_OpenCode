/**
 * MCP servers that are programs of this machine and speak over their standard input and output (stdio). Only `dev` starts them. The Runtime
 * cannot start a program, neither here nor in production: for it, each of them is a server with an address on this machine and a key, and
 * what arrives there goes to the program, one message in a line.
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio
 */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { appendFileSync, closeSync, openSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, resolve } from 'node:path'
import type { Surroundings } from '../command.ts'
import type { Finding } from '../findings.ts'
import { type Child, startChild } from './child.ts'
import { lastWords } from './docker.ts'
import type { Place } from './place.ts'
import { AREA, type DevFile, type LocalProgram, programsIn } from './settings.ts'

/** Without sessions, and with a greeting. */
const NEWER = '2026-07-28'
const OLDER = '2025-11-25'
/** Errors that only a server of the newer version has. */
const NEWER_ERRORS = [-32020, -32021, -32022]
const CLIENT = { name: 'nexgile-agents', version: '1' }

const LIMITS = {
  /** Many older servers say nothing at all to a question that they do not know. */
  silentMs: 5_000,
  /** `npx` and `uvx` download a program before they start it. */
  readyMs: 120_000,
  /** A person who waits for it wants to know for what. */
  tellMs: 3_000,
  /** One that does not start is not tried again before. */
  againMs: 5_000,
  /** A Runtime that ended has not said that it needs a session no more. It asks for a new one when it does. */
  idleMs: 15 * 60_000,
}
type Limits = typeof LIMITS
const STOP_MS = 2_000
const MOST_BYTES = 64_000_000

/** What each program gets of the variables of the shell: how to find its files, and the way to the internet. Keys are not among them. */
const FOR_ALL = new Set(['APPDATA', 'COMSPEC', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'HTTPS_PROXY', 'HTTP_PROXY', 'LANG', 'LOCALAPPDATA', 'LOGNAME', 'NODE_EXTRA_CA_CERTS', 'NO_PROXY', 'PATH', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'PROGRAMFILES', 'SHELL', 'SSL_CERT_FILE', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'TERM', 'TMP', 'TMPDIR', 'USER', 'USERNAME', 'USERPROFILE'])

type Message = Record<string, unknown>
const isMessage = (value: unknown): value is Message => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What becomes of one request. */
interface Exchange {
  answered(answer: Message): void
  /** A server of the older version asks something in the middle of its work. */
  asked?(request: Message): void
  /** The program has ended before it answered. */
  lost(): void
}

/** One process of a program. */
class Talk {
  /** Where a question goes that belongs to no request. */
  ear: ServerResponse | null = null
  usedAt = performance.now()
  isStopped = false
  private readonly child: Child
  private readonly open = new Map<number, Exchange>()
  private lastId = 0

  constructor(
    { command: [file, ...args] }: LocalProgram,
    options: { env: Surroundings['env']; cwd: string; log: string },
    /** It has ended although nobody stopped it: with what, and why it never began. */
    onGone: (exit: number | null, notBegun: string | null) => void,
  ) {
    this.child = startChild(file!, args, { ...options, onLine: (line) => this.hear(line, options.log) })
    void this.child.ended.then((exit) => {
      if (!this.isStopped) onGone(exit, this.child.notBegun())
      if (this.ear) breakOff(this.ear)
      const lost = [...this.open.values()]
      this.open.clear()
      for (const exchange of lost) exchange.lost()
    })
  }

  get hasEnded(): boolean {
    return this.isStopped || this.child.hasEnded()
  }
  get isIdle(): boolean {
    return this.open.size === 0
  }

  /** Several of our Runtime's clients can share a process, so each request gets a number of its own here. Returns what calls it off. */
  ask(message: Message, exchange: Exchange): () => void {
    const id = ++this.lastId
    this.open.set(id, exchange)
    this.say({ ...message, id })
    return () => {
      if (this.open.delete(id) && message.method !== 'initialize') this.say({ method: 'notifications/cancelled', params: { requestId: id, reason: 'Nobody waits for it any more.' } })
    }
  }

  say(message: Message): void {
    this.usedAt = performance.now()
    this.child.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  }

  async stop(): Promise<void> {
    this.isStopped = true
    await this.child.stop(STOP_MS)
  }

  private hear(line: string, log: string): void {
    this.usedAt = performance.now()
    let said: unknown
    try {
      said = JSON.parse(line)
    } catch {
      // some greet the person there. Only messages belong into it, so the rest is for whoever looks for a mistake
      appendFileSync(log, `${line}\n`)
      return
    }
    if (!isMessage(said)) return
    const { id, method } = said
    if (method !== undefined) return id === undefined ? undefined : this.asked(said)
    const exchange = this.open.get(id as number)
    this.open.delete(id as number)
    exchange?.answered(said)
  }

  /** Nothing says to which request a question belongs, so it is clear only while there is one. */
  private asked(request: Message): void {
    if (request.method === 'ping') return this.say({ id: request.id, result: {} })
    const [only, ...others] = this.open.values()
    if (only?.asked && others.length === 0) return only.asked(request)
    if (this.ear) return void this.ear.write(eventOf(request))
    this.say({ id: request.id, error: { code: -32601, message: 'This client answers no questions.' } })
  }
}

type Version = typeof NEWER | typeof OLDER

/** One connection of the file. */
class LocalServer {
  /** With the version that it speaks. Null: it does not start. */
  private found: Promise<Version | null> | null = null
  private failedAt = -Infinity
  /** All requests of the newer version go to the same process. */
  private shared: Talk | null = null
  /** A process that nobody has greeted yet. */
  private spare: Talk | null = null
  private readonly sessions = new Map<string, Talk>()
  /** Every process that runs. */
  private readonly talks = new Set<Talk>()
  private readonly log: string
  private isStopped = false

  constructor(
    private readonly name: string,
    readonly program: LocalProgram,
    private readonly options: { cwd: string; env: Surroundings['env']; place: Place; tell(line: string): void; limits: Limits },
  ) {
    this.log = options.place.path(logOf(name))
    closeSync(openSync(this.log, 'w', 0o600))
  }

  /** Starts it, when it is not there yet, and finds out what it speaks. */
  ready(): Promise<Version | null> {
    if (performance.now() - this.failedAt < this.options.limits.againMs) return Promise.resolve(null)
    return (this.found ??= this.look())
  }

  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const session = request.headers['mcp-session-id'] as string | undefined
    const talk = session === undefined ? null : this.sessions.get(session)
    if (talk === undefined || talk?.hasEnded) return end(response, 404)
    if (request.method === 'DELETE' && talk) {
      this.sessions.delete(session!)
      end(response, 204)
      return this.leave(talk)
    }
    if (request.method === 'GET' && talk) {
      talk.ear?.end()
      talk.ear = response
      response.on('close', () => {
        if (talk.ear === response) talk.ear = null
      })
      return beginStream(response)
    }
    if (request.method !== 'POST') return end(response, 405)
    const message = await messageIn(request)
    if (message === null) return end(response, 400)
    const { id, method, params } = message
    if (method === undefined || id === undefined) {
      // the answer to a question of the program, or a word that has no answer. The numbers of requests are other ones there
      if (talk && method !== 'notifications/cancelled') talk.say(method === undefined ? message : { method, params })
      return end(response, talk ? 202 : 400)
    }
    const asked = { method, params }
    if (talk) return this.pass(talk, asked, id, response)
    const version = await this.ready()
    if (version === null || this.isStopped) return end(response, 503)
    if (method === 'initialize') return this.greet(asked, id, response)
    if (version === OLDER) return json(response, { jsonrpc: '2.0', id, error: { code: -32601, message: 'This server begins with "initialize".' } })
    if (this.shared === null || this.shared.hasEnded) this.shared = this.start(this.options.tell)
    this.pass(this.shared, asked, id, response)
  }

  /** Ends the sessions that nobody has used for long. */
  forget(): void {
    for (const [id, talk] of this.sessions) {
      if (!talk.hasEnded && (!talk.isIdle || talk.ear || performance.now() - talk.usedAt < this.options.limits.idleMs)) continue
      this.sessions.delete(id)
      void this.leave(talk)
    }
  }

  async stop(): Promise<void> {
    this.isStopped = true
    await Promise.all([...this.talks].map((talk) => talk.stop()))
  }

  /** `onGone`: with what to say when it has ended by itself. */
  private start(onGone: (why: string) => void): Talk {
    const { log, program, options: { cwd, env } } = this
    const talk: Talk = new Talk(program, { cwd, env, log }, (exit, notBegun) => {
      this.talks.delete(talk)
      onGone(this.wordsFor(exit, notBegun))
    })
    this.talks.add(talk)
    return talk
  }

  private wordsFor(exit: number | null, notBegun: string | null): string {
    const words = notBegun ?? lastWords(readFileSync(this.log, 'utf8'))
    const how = notBegun === null ? `has ended by itself${exit === null ? '' : ` with ${exit}`}` : 'cannot be started'
    return `The program of "${this.name}" ${how}${words === '' ? '' : `: ${words}`}${/[.!?]$/.test(words) ? '' : '.'} ${notBegun === null ? `Everything that it wrote is in ${this.options.place.show(logOf(this.name))}. ` : ''}It is started again when a run needs it.`
  }

  private async leave(talk: Talk): Promise<void> {
    await talk.stop()
    this.talks.delete(talk)
  }

  /** One request, and its answer: as JSON, or in a stream when the program asks something first. */
  private pass(talk: Talk, asked: Message, id: unknown, response: ServerResponse, exchange: Partial<Exchange> = {}): void {
    const callOff = talk.ask(asked, {
      answered(answer) {
        if (response.headersSent) response.end(eventOf({ ...answer, id }))
        else json(response, { ...answer, id })
      },
      asked(request) {
        if (!response.headersSent) beginStream(response)
        response.write(eventOf(request))
      },
      // nobody knows what it has done by then. A connection that breaks says so
      lost: () => breakOff(response),
      ...exchange,
    })
    response.on('close', callOff)
  }

  /** The older version: whoever greets gets a process of their own. */
  private greet(asked: Message, id: unknown, response: ServerResponse): void {
    const talk = this.spare?.hasEnded === false ? this.spare : this.start(this.options.tell)
    this.spare = null
    const session = randomUUID()
    this.pass(talk, asked, id, response, {
      answered: (answer) => {
        if ('result' in answer) this.sessions.set(session, talk)
        json(response, { ...answer, id }, { 'mcp-session-id': session })
      },
      lost: () => end(response, 503),
    })
    // it said no, or whoever asked has gone before the answer
    response.on('close', () => {
      if (!this.sessions.has(session)) void this.leave(talk)
    })
  }

  /** Some older servers end when they are asked something that they do not know, so those are greeted at once the second time. */
  private async look(): Promise<Version | null> {
    let why = ''
    for (const begins of [NEWER, OLDER] as const) {
      const found = await this.try(begins)
      if (this.isStopped) return null
      if (found.version !== null) {
        this.options.tell(`Program: "${this.name}" answers. What it writes beside its answers is in ${this.options.place.show(logOf(this.name))}`)
        return found.version
      }
      ;({ why } = found)
      if (found.isSilent) break
    }
    this.options.tell(why)
    this.found = null
    this.failedAt = performance.now()
    return null
  }

  /** Starts a process and asks it what it is, or greets it. */
  private async try(begins: Version): Promise<{ version: Version | null; why: string; isSilent: boolean }> {
    let why = ''
    const { promise, resolve: settle } = Promise.withResolvers<'newer' | 'older' | 'greeted' | 'gone' | 'silent'>()
    let hear = (words: string): void => void (why = words)
    const talk = this.start((words) => hear(words))
    const lost = () => settle('gone')
    const greet = () => void talk.ask({ method: 'initialize', params: { protocolVersion: OLDER, capabilities: {}, clientInfo: CLIENT } }, { answered: () => settle('greeted'), lost })
    let isGreeted = begins === OLDER
    if (isGreeted) greet()
    else {
      const _meta = { 'io.modelcontextprotocol/protocolVersion': NEWER, 'io.modelcontextprotocol/clientInfo': CLIENT, 'io.modelcontextprotocol/clientCapabilities': {} }
      talk.ask({ method: 'server/discover', params: { _meta } }, { answered: ({ error }) => settle(!isMessage(error) || NEWER_ERRORS.includes(error.code as number) ? 'newer' : 'older'), lost })
    }
    // it can also be one that is downloaded first, so the question stays open beside the greeting
    const greeting = setTimeout(() => {
      if (!isGreeted) greet()
      isGreeted = true
    }, this.options.limits.silentMs)
    const silence = setTimeout(settle, this.options.limits.readyMs, 'silent')
    const said = await promise
    clearTimeout(greeting)
    clearTimeout(silence)
    hear = this.options.tell
    if (said === 'newer') this.shared = talk
    else if (said === 'older' && !isGreeted) this.spare = talk
    // this one knows us as somebody who answers no questions
    else await this.leave(talk)
    if (said === 'silent') why = `The program of "${this.name}" runs and gives no answer. Is it an MCP server that speaks over its standard input and output? Everything that it wrote is in ${this.options.place.show(logOf(this.name))}.`
    return { version: said === 'newer' ? NEWER : said === 'older' || said === 'greeted' ? OLDER : null, why, isSilent: said === 'silent' }
  }
}

export class LocalServers {
  /** Only the Runtime of this folder has it. */
  readonly key = randomBytes(32).toString('base64url')
  private readonly servers = new Map<string, LocalServer>()
  private door: Server | null = null
  private sweep: ReturnType<typeof setInterval> | undefined

  constructor(
    private readonly place: Place,
    private readonly around: Surroundings,
    private readonly tell: (line: string) => void,
    private readonly limits: Limits = LIMITS,
  ) {}

  /** Has an address for them, when this file names one. Nothing is started. */
  async open(file: DevFile): Promise<void> {
    if (this.door || programsIn(file).size === 0) return
    const door = createServer((request, response) => {
      // some clients repeat a request by themselves when a connection that they had used before breaks. A call must not be done twice
      response.setHeader('connection', 'close')
      void this.handle(request, response).catch(() => breakOff(response))
    })
    await new Promise<void>((done, fail) => door.once('error', fail).listen(0, '127.0.0.1', done))
    this.door = door
    this.sweep = setInterval(() => this.servers.forEach((server) => server.forget()), this.limits.idleMs / 10)
  }

  addressOf(name: string): string {
    return `http://127.0.0.1:${(this.door!.address() as AddressInfo).port}/${encodeURIComponent(name)}`
  }

  /** Variables that a program wants and that are not there. */
  wrongIn(file: DevFile): Finding[] {
    return [...programsIn(file)].flatMap(([name, { env }]) =>
      env.filter((variable) => !this.around.env[variable]).flatMap((variable) => file.findingFor(`areas.${AREA}.connections.${name}.program.env`, `The variable ${variable} is empty or not set.`) ?? []),
    )
  }

  /** Whether this file names other programs than those that are here. */
  areOther(file: DevFile): boolean {
    const wanted = programsIn(file)
    return wanted.size !== this.servers.size || [...wanted].some(([name, program]) => !isSame(program, this.servers.get(name)?.program))
  }

  /** Starts the programs of this file, and ends those that it names no more, or in other words. */
  async use(file: DevFile): Promise<void> {
    const wanted = programsIn(file)
    const over = [...this.servers].filter(([name, { program }]) => !isSame(program, wanted.get(name)))
    for (const [name] of over) this.servers.delete(name)
    await Promise.all(over.map(([, server]) => server.stop()))
    const cwd = dirname(resolve(this.around.cwd, file.name))
    for (const [name, program] of wanted) {
      if (this.servers.has(name)) continue
      const env = Object.fromEntries(Object.entries(this.around.env).filter(([variable]) => FOR_ALL.has(variable.toUpperCase()) || program.env.includes(variable)))
      const server = new LocalServer(name, program, { cwd, env, place: this.place, tell: this.tell, limits: this.limits })
      this.servers.set(name, server)
      void server.ready()
    }
  }

  /** Settles when each of them answers, or does not start. */
  async ready(stop: AbortSignal): Promise<void> {
    const stopped = new Promise<void>((done) => stop.addEventListener('abort', () => done(), { once: true }))
    const open = new Set(this.servers.keys())
    const all = Promise.all([...this.servers].map(([name, server]) => server.ready().then(() => open.delete(name))))
    const timer = setTimeout(() => this.tell(`Waiting for the program of ${[...open].map((name) => `"${name}"`).join(', ')} ...`), this.limits.tellMs)
    await Promise.race([all, stopped])
    clearTimeout(timer)
  }

  async close(): Promise<void> {
    clearInterval(this.sweep)
    this.door?.close()
    await Promise.all([...this.servers.values()].map((server) => server.stop()))
    this.door?.closeAllConnections()
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const [given, wanted] = [Buffer.from(request.headers.authorization ?? ''), Buffer.from(`Bearer ${this.key}`)]
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return end(response, 401)
    const server = this.servers.get(decodeURIComponent((request.url ?? '').slice(1)))
    return server ? server.handle(request, response) : end(response, 404)
  }
}

const isSame = (one: LocalProgram, other: LocalProgram | undefined): boolean => JSON.stringify(one) === JSON.stringify(other)
const logOf = (name: string): string => `mcp-${name}.log`
const eventOf = (message: Message): string => `data: ${JSON.stringify(message)}\n\n`

function end(response: ServerResponse, status: number): void {
  response.writeHead(status).end()
}
/** The connection itself: with Bun, an answer that is given up arrives as an empty one. */
const breakOff = (response: ServerResponse): void => void response.socket?.destroy()
function json(response: ServerResponse, message: Message, headers: Record<string, string> = {}): void {
  response.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(message))
}
function beginStream(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).flushHeaders()
}

async function messageIn(request: IncomingMessage): Promise<Message | null> {
  const parts: Buffer[] = []
  let bytes = 0
  for await (const part of request as AsyncIterable<Buffer>) {
    if ((bytes += part.length) > MOST_BYTES) return null
    parts.push(part)
  }
  try {
    const said: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'))
    return isMessage(said) ? said : null
  } catch {
    return null
  }
}
