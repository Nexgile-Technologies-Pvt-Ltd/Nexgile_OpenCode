/**
 * MCH-12 (#2337): the requests of a program in a workspace to an `https` or `http` system. The relay reads each one, holds it to the
 * paths and methods of its file, signs in, and sends one of its own to the system. HTTP/1.1, one request after another.
 *
 * - **What was checked is what is sent.** The path goes on as it was read here, and a request that could be read in two ways (two lengths,
 *   a length and pieces, a space before the colon, a line that goes on in the next) is refused, so nothing hides behind a request.
 * - **The host is the system's own**, whatever the program wrote: an address in the file is one server and not each one that shares it.
 * - **A server may listen to more than the first line.** Where the file names paths or methods, a header that asks for another one is held
 *   to them too, and a connection is changed to a WebSocket only: one of `h2c` carries requests that nobody would look at.
 * - **Nothing comes back with what the relay signed in with.** An answer to `TRACE` is the request itself, so it is not passed on. Every other
 *   answer is searched for it, because a page for finding errors can show the request too; so the relay asks for none that is compressed.
 * - **A redirect is not followed here.** The program gets it as it is. Where it leads to is another connection, and is looked up again.
 * - **Bodies pass through** and are kept nowhere, however long they are. A connection that the system turns into something else
 *   (`101`) goes on as one of bytes.
 */
import type { Duplex } from 'node:stream'
import { GitFailure } from '../git/failure.ts'
import { SecretSearch } from '../git/credential.ts'
import { SystemFailed } from './connect.ts'
import { type PathRule, isAllOpen, isLetThrough, meaningOf } from './paths.ts'
import { Reader, TooLong, write } from './reader.ts'

const HEAD_BYTES = 128 * 1024
const LINE_BYTES = 8 * 1024
/** A program may keep a connection for its next request this long; the rest of a head comes at once. */
const IDLE_MS = 10 * 60_000
const HEAD_MS = 30_000
/** Between one step and the next, neither of them passed on. */
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'te', 'transfer-encoding', 'upgrade', 'expect', 'trailer'])
/** Their answer repeats the request, or is a connection to somewhere else. */
const NEVER = new Set(['TRACE', 'TRACK', 'CONNECT'])
/** Many servers take the value of one of these for the method, or for the path, whatever the first line says. */
const OTHER_METHOD = new Set(['x-http-method-override', 'x-http-method', 'x-method-override'])
const OTHER_PATH = new Set(['x-original-url', 'x-rewrite-url'])
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

type Headers = [name: string, value: string][]

export interface HttpSystem {
  name: string
  kind: 'https' | 'http'
  host: string
  port: number
  /** The names that programs use. */
  hosts: readonly string[]
  rules: readonly PathRule[]
}

export interface HttpDeps {
  system: HttpSystem
  /** A connection to the system, ready to be written to. */
  connect(): Promise<Duplex>
  /** What the relay signs in with, read for each request; null: what the program sends goes on. */
  signIn(): [name: string, value: string] | null
  onRequest(): void
}

/** Answered here, and not by the system. */
class Answered extends Error {
  constructor(
    readonly status: number,
    readonly sentence: string,
    /** What follows cannot be read any more. */
    readonly ends = false,
  ) {
    super(sentence)
  }
}
/** The connection to the system ended before anything of an answer came. */
class Unanswered extends Answered {}
interface Way {
  stream: Duplex
  reader: Reader
}
const REASONS: Readonly<Record<number, string>> = { 400: 'Bad Request', 403: 'Forbidden', 405: 'Method Not Allowed', 408: 'Request Timeout', 421: 'Misdirected Request', 431: 'Request Header Fields Too Large', 502: 'Bad Gateway' }

function headersOf(lines: readonly string[], bad: (why: string) => Error): Headers {
  return lines.map((line) => {
    const colon = line.indexOf(':')
    const name = line.slice(0, colon)
    const value = line.slice(colon + 1).replace(/^[ \t]+|[ \t]+$/g, '')
    // a line that begins with a space would belong to the one before it: no program writes that, and servers differ about it
    // oxlint-disable-next-line no-control-regex
    if (colon < 1 || !TOKEN.test(name) || /[\u0000\r\n]/.test(value)) throw bad('a header that is none')
    return [name, value]
  })
}
const valuesOf = (headers: Headers, name: string) => headers.filter(([n]) => n.toLowerCase() === name).map(([, v]) => v)
/** The names that `Connection` lists are for this step alone, too. */
const passedOn = (headers: Headers): Headers => {
  const listed = new Set(valuesOf(headers, 'connection').flatMap((v) => v.split(',').map((t) => t.trim().toLowerCase())))
  return headers.filter(([n]) => !HOP.has(n.toLowerCase()) && !listed.has(n.toLowerCase()))
}

/** The values of these headers; `X_A` is `X-A` for servers that hand headers on as variables. */
const saidIn = (headers: Headers, names: ReadonlySet<string>) => headers.filter(([n]) => names.has(n.toLowerCase().replaceAll('_', '-'))).map(([, v]) => v)

/** Shorter ones are found in anything. */
const SHORTEST_SECRET = 12
/** What an answer must not repeat of the header that the relay signs in with: what is sent, and the password in it. */
function secretsIn([, value]: [name: string, value: string]): string[] {
  const basic = /^Basic (.+)$/.exec(value)?.[1]
  const said = basic === undefined ? [value.replace(/^Bearer /, '')] : [basic, Buffer.from(basic, 'base64').toString().replace(/^[^:]*:/, '')]
  return said.filter((one) => one.length >= SHORTEST_SECRET)
}

type Body = { kind: 'none' } | { kind: 'length'; bytes: number } | { kind: 'pieces' } | { kind: 'rest' }

/** How long the body is. Anything that servers could read in two ways is refused. */
function bodyOf(headers: Headers, bad: (why: string) => Error, otherwise: Body): Body {
  const encodings = valuesOf(headers, 'transfer-encoding')
  const lengths = valuesOf(headers, 'content-length')
  if (encodings.length > 0) {
    if (encodings.length > 1 || encodings[0]!.toLowerCase() !== 'chunked' || lengths.length > 0) throw bad('a body whose length can be read in two ways')
    return { kind: 'pieces' }
  }
  if (lengths.length === 0) return otherwise
  if (new Set(lengths).size > 1 || !/^\d{1,15}$/.test(lengths[0]!)) throw bad('a body whose length can be read in two ways')
  return { kind: 'length', bytes: Number(lengths[0]) }
}

/** Passes the body on, in pieces when it came in pieces or its length is not known. `search`: for what must not be in it. */
async function passBody(from: Reader, to: Duplex, body: Body, isInPieces: boolean, bad: (why: string) => Error, search: SecretSearch | null = null): Promise<void> {
  const send = async (came: Buffer) => passOn(search ? Buffer.from(search.pass(came)) : came)
  const passOn = async (part: Buffer) => {
    if (part.length === 0) return
    if (isInPieces) await write(to, Buffer.concat([Buffer.from(`${part.length.toString(16)}\r\n`), part, Buffer.from('\r\n')]))
    else await write(to, part)
  }
  if (body.kind === 'length') {
    for (let left = body.bytes; left > 0; ) {
      const part = await from.some(left)
      if (!part) throw bad('a body that broke off')
      left -= part.length
      await send(part)
    }
  } else if (body.kind === 'rest') {
    for (let part = await from.some(); part; part = await from.some()) await send(part)
  } else if (body.kind === 'pieces') {
    for (;;) {
      const line = await from.until('\r\n', LINE_BYTES)
      const size = /^([0-9a-f]{1,13})[ \t]*(?:;[^\r\n]*)?\r\n$/i.exec(line?.toString('latin1') ?? '')?.[1]
      if (size === undefined) throw bad('a body that broke off')
      let left = Number.parseInt(size, 16)
      if (left === 0) break
      while (left > 0) {
        const part = await from.some(left)
        if (!part) throw bad('a body that broke off')
        left -= part.length
        await send(part)
      }
      if ((await from.exactly(2))?.toString('latin1') !== '\r\n') throw bad('a body that broke off')
    }
    // what comes after the last piece is read and not passed on
    for (;;) {
      const line = await from.until('\r\n', LINE_BYTES)
      if (!line) throw bad('a body that broke off')
      if (line.length === 2) break
    }
  }
  if (search) await passOn(Buffer.from(search.rest()))
  if (isInPieces) await write(to, '0\r\n\r\n')
}

interface Request {
  method: string
  /** With the query, as it is sent. */
  target: string
  headers: Headers
  body: Body
  /** HTTP/1.1, which knows bodies in pieces. */
  isNew: boolean
  keepsOpen: boolean
  expects: boolean
  /** The protocol it asks to change to. */
  upgrade: string | null
}

export class HttpPassage {
  constructor(private readonly deps: HttpDeps) {}

  /** Until the program closes, or an answer that ends the connection. */
  async serve(program: Duplex): Promise<void> {
    const from = new Reader(program)
    let way: Way | null = null
    const drop = () => {
      way?.stream.destroy()
      way = null
    }
    try {
      for (;;) {
        let request: Request | null = null
        try {
          request = await this.read(from)
          if (!request) return
          this.deps.onRequest()
          this.check(request)
          if (request.expects) await write(program, 'HTTP/1.1 100 Continue\r\n\r\n')
          // a connection that the system closed meanwhile is found out before anything is sent on it
          if (way?.stream.destroyed || way?.stream.readableEnded) drop()
          const isUsed = way !== null
          way ??= await this.open()
          const goesOn = await this.pass(request, from, program, way).catch(async (err: unknown) => {
            // the system closed a connection that was idle just as this went out; nothing of an answer came
            if (!(err instanceof Unanswered) || !isUsed || request!.body.kind !== 'none' || !['GET', 'HEAD'].includes(request!.method)) throw err
            drop()
            way = await this.open()
            return this.pass(request!, from, program, way)
          })
          if (goesOn === 'bytes') return
          if (!goesOn.systemKeeps) drop()
          if (!goesOn.programKeeps) return
        } catch (err) {
          if (!(err instanceof Answered)) {
            // an answer that broke off must not look like a whole one
            program.destroy()
            throw err
          }
          drop()
          // a body that was not read would be taken for the next request
          const ends = err.ends || !request || !request.keepsOpen || request.body.kind !== 'none'
          await this.answer(program, request, err, ends)
          if (ends) return
        }
      }
    } finally {
      drop()
      program.end()
    }
  }

  private async read(from: Reader): Promise<Request | null> {
    const bad = (why: string) => new Answered(400, `This request has ${why}, so it was not sent on.`, true)
    // some programs send an empty line after a body
    let first = await within(from.peek(1), IDLE_MS)
    while (first && (first[0] === 13 || first[0] === 10)) {
      await from.exactly(1)
      first = await within(from.peek(1), IDLE_MS)
    }
    if (!first) return null
    const head = await within(from.until('\r\n\r\n', HEAD_BYTES), HEAD_MS).catch((err: unknown) => {
      if (err instanceof TooLong) throw new Answered(431, 'The headers of this request are too long.', true)
      if (err instanceof TimedOut) throw new Answered(408, 'The request did not come to its end.', true)
      throw err
    })
    if (!head) return null
    const [line = '', ...lines] = head.toString('latin1').slice(0, -4).split('\r\n')
    const [, method, target, minor] = /^([!#$%&'*+.^_`|~0-9A-Za-z-]{1,40}) ([\x21-\x7e]+) HTTP\/1\.([01])$/.exec(line) ?? []
    if (!method || !target) throw bad('a first line that is none')
    const headers = headersOf(lines, bad)
    const hosts = valuesOf(headers, 'host')
    if (hosts.length !== 1) throw bad(hosts.length === 0 ? 'no host' : 'two hosts')
    this.checkHost(hosts[0]!)
    const connection = valuesOf(headers, 'connection').flatMap((v) => v.split(',').map((t) => t.trim().toLowerCase()))
    const upgrade = connection.includes('upgrade') ? this.upgradeOf(valuesOf(headers, 'upgrade')) : null
    return {
      method,
      target: this.targetOf(target),
      headers,
      body: bodyOf(headers, bad, { kind: 'none' }),
      isNew: minor === '1',
      keepsOpen: minor === '1' ? !connection.includes('close') : connection.includes('keep-alive'),
      expects: valuesOf(headers, 'expect').some((v) => v.toLowerCase() === '100-continue'),
      upgrade,
    }
  }

  /** What it may ask the system to change to; without a word of it the request goes on as any other, which servers may do as well. */
  private upgradeOf(values: readonly string[]): string | null {
    const asked = values.flatMap((v) => v.split(',')).map((v) => v.trim())
    const upgrade = asked.filter((v) => v !== '' && (isAllOpen(this.deps.system.rules) || v.toLowerCase() === 'websocket')).join(', ')
    return /^[\x21-\x7e][\x20-\x7e]{0,200}$/.test(upgrade) ? upgrade : null
  }

  private checkHost(value: string): void {
    const { system } = this.deps
    const [, host = '', port] = /^(\[[0-9a-f:.]+\]|[^:]*)(?::(\d{1,5}))?$/i.exec(value) ?? []
    const isHere = system.hosts.includes(host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')) && Number(port ?? (system.kind === 'https' ? 443 : 80)) === system.port
    if (!isHere) throw new Answered(421, `This connection leads to ${system.hosts[0]} and to no other host.`, true)
  }

  /** The path and the query, as they are sent on. */
  private targetOf(target: string): string {
    const refused = new Answered(400, 'The path of this request can be read in more than one way, so it was not sent on.')
    let text = target
    if (!text.startsWith('/')) {
      const url = URL.parse(text)
      if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '') throw refused
      this.checkHost(url.host)
      text = text.replace(/^[a-z]+:\/\/[^/?#]*/i, '') || '/'
      if (!text.startsWith('/')) text = `/${text}`
    }
    const [path = '', ...query] = text.split('?')
    if (text.includes('#') || meaningOf(path) === null) throw refused
    return query.length > 0 ? `${path}?${query.join('?')}` : path
  }

  private check({ method: first, target, headers }: Request): void {
    const { system } = this.deps
    const methods = [first, ...saidIn(headers, OTHER_METHOD).map((v) => v.slice(0, 40).toUpperCase())]
    const never = methods.find((m) => NEVER.has(m.toUpperCase()))
    if (never) throw new Answered(405, `The relay does not pass on ${never}.`)
    if (isAllOpen(system.rules)) return
    const paths = [target, ...saidIn(headers, OTHER_PATH)].map((v) => v.split('?')[0]!)
    const method = methods.find((m) => !paths.every((path) => isLetThrough(system.rules, m, path)))
    if (method === undefined) return
    const anyMethod = system.rules.map((r) => ({ ...r, methods: null }))
    const byMethod = paths.every((path) => isLetThrough(anyMethod, method, path))
    throw byMethod ? new Answered(405, `${system.name} is not open for ${method} here. The relay's file says what is let through.`) : new Answered(403, `This path of ${system.name} is not open. The relay's file says what is let through.`)
  }

  private async open(): Promise<Way> {
    const stream = await this.deps.connect().catch((err: unknown) => {
      throw new Answered(502, (err as Error).message)
    })
    return { stream, reader: new Reader(stream) }
  }

  private async pass(request: Request, from: Reader, program: Duplex, way: Way): Promise<'bytes' | { programKeeps: boolean; systemKeeps: boolean }> {
    const { system } = this.deps
    let signIn: [string, string] | null
    try {
      signIn = this.deps.signIn()
    } catch {
      throw new Answered(502, `The relay could not read what it signs in to ${system.name} with.`)
    }
    const headers = passedOn(request.headers).filter(([n]) => !['host', 'content-length', ...(signIn ? [signIn[0].toLowerCase(), 'accept-encoding'] : [])].includes(n.toLowerCase()))
    const usual = system.port === (system.kind === 'https' ? 443 : 80)
    const host = `${system.host.includes(':') ? `[${system.host}]` : system.host}${usual ? '' : `:${system.port}`}`
    const { body } = request
    const own: Headers = [
      ['Host', host],
      ...headers,
      ...(signIn ? ([signIn, ['Accept-Encoding', 'identity']] as Headers) : []),
      ...(body.kind === 'length' ? ([['Content-Length', String(body.bytes)]] as Headers) : body.kind === 'pieces' ? ([['Transfer-Encoding', 'chunked']] as Headers) : []),
      ...(request.upgrade ? ([['Connection', 'Upgrade'], ['Upgrade', request.upgrade]] as Headers) : []),
    ]
    const broke = new Unanswered(502, `${system.name} closed the connection before it answered.`, true)
    // the answer can come before the whole of the body went: a server that refuses it does not read on
    let isSent = false
    const sending = (async () => {
      await write(way.stream, `${request.method} ${request.target} HTTP/1.1\r\n${own.map(([n, v]) => `${n}: ${v}\r\n`).join('')}\r\n`)
      if (body.kind !== 'none') await passBody(from, way.stream, body, body.kind === 'pieces', () => new Answered(400, 'The body of this request broke off.', true))
      isSent = true
    })()
    sending.catch(() => undefined)
    const answer = await Promise.race([this.answerHead(way.reader, broke), sending.then(() => new Promise<never>(() => undefined), (err: unknown) => (err instanceof Answered ? Promise.reject(err) : new Promise<never>(() => undefined)))])
    const { status } = answer
    const search = signIn ? new SecretSearch(secretsIn(signIn)) : null
    const repeats = `${system.name} answered with what the relay signs in to it with, so the answer was not passed on.`
    try {
      for (const [n, v] of [...answer.headers, ['', answer.reason] as const]) search?.check(`${n}: ${v}`)
    } catch {
      throw new Answered(502, repeats, true)
    }
    if (status === 101) {
      if (!request.upgrade) throw broke
      await write(program, `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\n${[...passedOn(answer.headers), ['Upgrade', valuesOf(answer.headers, 'upgrade')[0] ?? request.upgrade] as [string, string]].map(([n, v]) => `${n}: ${v}\r\n`).join('')}\r\n`)
      await pipeBoth(from.release(), way.reader.release())
      return 'bytes'
    }
    const hasNone = request.method === 'HEAD' || status === 204 || status === 304
    const unclear = () => new Answered(502, `${system.name} answered with something that cannot be read as HTTP.`, true)
    const answerBody: Body = hasNone ? { kind: 'none' } : bodyOf(answer.headers, unclear, { kind: 'rest' })
    const isOpenEnded = answerBody.kind === 'pieces' || answerBody.kind === 'rest'
    const inPieces = isOpenEnded && request.isNew
    const length = answerBody.kind === 'length' ? String(answerBody.bytes) : hasNone ? valuesOf(answer.headers, 'content-length')[0] : undefined
    const programKeeps = request.keepsOpen && isSent && (request.isNew || !isOpenEnded)
    const told: Headers = [
      ...passedOn(answer.headers).filter(([n]) => n.toLowerCase() !== 'content-length' && n.toLowerCase() !== 'alt-svc'),
      ...(length === undefined ? [] : ([['Content-Length', length]] as Headers)),
      ...(inPieces ? ([['Transfer-Encoding', 'chunked']] as Headers) : []),
      ['Connection', programKeeps ? 'keep-alive' : 'close'],
    ]
    await write(program, `HTTP/1.1 ${status} ${answer.reason}\r\n${told.map(([n, v]) => `${n}: ${v}\r\n`).join('')}\r\n`)
    // from here on an answer of our own cannot be given any more: what broke off ends as something broken
    const cut = () => new Error('The answer broke off.')
    await passBody(way.reader, program, answerBody, inPieces, cut, search).catch((err: unknown) => {
      throw err instanceof GitFailure ? new SystemFailed('wrong_answer', repeats) : err
    })
    const closes = valuesOf(answer.headers, 'connection').some((v) => /(?:^|,)\s*close\s*(?:,|$)/i.test(v))
    return { programKeeps, systemKeeps: answer.isNew && !closes && answerBody.kind !== 'rest' && isSent }
  }

  /** The head of the answer; those before it (`100`, `103`) are left out. */
  private async answerHead(reader: Reader, broke: Error): Promise<{ status: number; reason: string; headers: Headers; isNew: boolean }> {
    for (;;) {
      const head = await reader.until('\r\n\r\n', HEAD_BYTES).catch(() => null)
      if (!head) throw broke
      const [line = '', ...lines] = head.toString('latin1').slice(0, -4).split('\r\n')
      const [, minor, status, reason = ''] = /^HTTP\/1\.([01]) (\d{3})(?: ([^\r\n]*))?$/.exec(line) ?? []
      if (!status) throw broke
      if (status !== '101' && status.startsWith('1')) continue
      return { status: Number(status), reason, headers: headersOf(lines, () => broke), isNew: minor === '1' }
    }
  }

  /** In JSON for a program that asks for it: npm shows the sentence of `error`. */
  private async answer(program: Duplex, request: Request | null, { status, sentence }: Answered, ends: boolean): Promise<void> {
    const isJson = request !== null && valuesOf(request.headers, 'accept').some((v) => /json/i.test(v))
    const text = isJson ? JSON.stringify({ error: sentence }) : `${sentence}\n`
    const head = [`HTTP/1.1 ${status} ${REASONS[status]}`, `Content-Type: ${isJson ? 'application/json' : 'text/plain; charset=utf-8'}`, `Content-Length: ${Buffer.byteLength(text)}`, 'X-Nexgile-Relay: answered', ...(ends ? ['Connection: close'] : [])]
    await write(program, `${head.join('\r\n')}\r\n\r\n${request?.method === 'HEAD' ? '' : text}`)
  }
}

export class TimedOut extends Error {}
export async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new TimedOut('It took too long.')), ms)))])
  } finally {
    clearTimeout(timer)
  }
}

/** One side is gone, and the other one has got all of it: it is not waited for any longer than this. */
const LEFT_MS = 10_000

/** Both ways, until both have ended or one broke. What one side sent before it left still arrives. */
export function pipeBoth(a: Duplex, b: Duplex): Promise<void> {
  return new Promise((resolve) => {
    const timers: ReturnType<typeof setTimeout>[] = []
    let closed = 0
    const over = () => {
      a.destroy()
      b.destroy()
    }
    for (const [one, other] of [[a, b], [b, a]] as const) {
      one.once('error', over)
      one.once('close', () => {
        if (one.readableEnded) {
          // nobody takes what the other one still sends, and its end would not be seen
          other.resume()
          timers.push(setTimeout(over, LEFT_MS))
        } else other.destroy()
        if (++closed < 2) return
        for (const timer of timers) clearTimeout(timer)
        resolve()
      })
      one.pipe(other)
    }
  })
}
