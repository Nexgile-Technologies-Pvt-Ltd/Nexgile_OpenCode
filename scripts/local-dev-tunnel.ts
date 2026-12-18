/**
 * `bun run local:dev`'s way to staging's database from a machine whose network closes the database's port (5432):
 * a Claude Code web session, whose container sends HTTPS out through a proxy and nothing else, or an office network
 * (CLAUDE.md; docs/cloud/fly.md, "The relay on port 443"). `scripts/local-dev.ts` starts it when the port does not
 * answer, and then gives platform-api `127.0.0.1:<port>` as its database.
 *
 * It listens on 127.0.0.1 only and, for each connection of the local API, opens one stream to the database by the
 * first of these routes that works on this machine:
 *
 *   connect      through the machine's HTTPS proxy, `CONNECT <database>:5432` (needs a proxy that passes that port)
 *   relay        a WebSocket to the relay on port 443 (infra/fly/staging/db-relay), through the proxy when one is set
 *   relay-poll   the same relay over plain HTTPS requests, for a proxy that passes no WebSocket (slower)
 *   direct       the database's own port (what local:dev uses without this file; here for `probe` and for tests)
 *
 * On every route this file itself runs PostgreSQL's TLS with the database and checks the server's certificate
 * against the repository's CA and the database's name, exactly as `sslmode=verify-full` does. The proxy and the
 * relay see ciphertext. Only the loopback side, between the local API and this file, is plain. It holds no
 * password: the local API's connection string carries the login, as before.
 *
 *   bun scripts/local-dev-tunnel.ts serve --port <n> --db-host <name> --db-port <n> --ca <file> [--relay <url>] [--route <route>|auto]
 *   bun scripts/local-dev-tunnel.ts probe --db-host <name> --db-port <n> --ca <file> [--relay <url>]
 *
 * Both print JSON lines: one `attempt` for each route tried, then `ready` or `failed`. A proxy's address is printed
 * as host:port, never with its credentials.
 */
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import net from 'node:net'
import { Duplex } from 'node:stream'
import tls from 'node:tls'

export type TunnelRoute = 'direct' | 'connect' | 'relay' | 'relay-poll'
export const TUNNEL_ROUTES: readonly TunnelRoute[] = ['direct', 'connect', 'relay', 'relay-poll']

/** What each route is, for a person. */
export const ROUTE_LABEL: Readonly<Record<TunnelRoute, string>> = {
  direct: "the database's own port",
  connect: "this machine's proxy (CONNECT to the database's port)",
  relay: 'the relay on port 443 (WebSocket)',
  'relay-poll': 'the relay on port 443 (HTTPS requests)',
}

type Env = Readonly<Record<string, string | undefined>>

export interface TunnelConfig {
  db: {
    /** The database's name: what the certificate must carry, and what a proxy or the network is asked for. */
    host: string
    port: number
    /** The address to dial instead of `host` (tests, where the name is not in DNS). */
    dial?: string
    /** The certificate authority of the database's server certificate, PEM. */
    ca: string
  }
  /** The relay's base URL (`https://<host>`), or null when none is configured. */
  relay: string | null
  /** Where the proxy and the extra certificate authorities are read from: `process.env`. */
  env: Env
  /** For each step of opening a stream. Default 15 s. */
  timeoutMs?: number
}

export interface Attempt {
  route: TunnelRoute
  ok: boolean
  /** Why it did not work. Never a credential. */
  why?: string
  ms: number
}

// ---------------------------------------------------------------------------------------------------------------
// The proxy of this machine

export interface ProxySetting {
  protocol: 'http:' | 'https:'
  host: string
  port: number
  /** The `Proxy-Authorization` header, when the proxy's URL names a user. */
  authorization: string | null
  /** The whole URL, for `fetch`. Never printed. */
  href: string
  /** host:port, for messages. */
  label: string
}

/** The variables a proxy for HTTPS is read from, in this order. */
export const PROXY_VARIABLES = ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'HTTP_PROXY', 'http_proxy'] as const

/** True when `NO_PROXY` (or `no_proxy`) takes this host, or this host and port, out of the proxy's reach. */
export function noProxy(host: string, port: number, value: string | undefined): boolean {
  if (!value) return false
  const name = host.toLowerCase().replace(/^\[|\]$/g, '')
  for (const raw of value.split(',')) {
    let entry = raw.trim().toLowerCase()
    if (!entry) continue
    if (entry === '*') return true
    const withPort = /^([^:]+|\[[^\]]+\]):(\d+)$/.exec(entry)
    if (withPort) {
      if (Number(withPort[2]) !== port) continue
      entry = withPort[1] as string
    }
    entry = entry.replace(/^\[|\]$/g, '').replace(/^\*\./, '.')
    if (entry.startsWith('.') ? name.endsWith(entry) || name === entry.slice(1) : name === entry || name.endsWith(`.${entry}`)) return true
  }
  return false
}

/**
 * The proxy this machine sends HTTPS through, for one target, or null when there is none for it. Throws for a proxy
 * this file cannot speak to (SOCKS), naming the variable and never its value.
 */
export function proxyFromEnv(env: Env, target: { host: string; port: number }): ProxySetting | null {
  if (noProxy(target.host, target.port, env.NO_PROXY ?? env.no_proxy)) return null
  for (const variable of PROXY_VARIABLES) {
    const value = env[variable]
    if (!value) continue
    let url: URL
    try {
      url = new URL(value.includes('://') ? value : `http://${value}`)
    } catch {
      throw new Error(`${variable} is not a URL`)
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${variable} names a ${url.protocol.replace(':', '')} proxy, which this tunnel does not speak to`)
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
    const authorization = url.username ? `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64')}` : null
    return { protocol: url.protocol, host: url.hostname.replace(/^\[|\]$/g, ''), port, authorization, href: url.href, label: `${url.hostname}:${port}` }
  }
  return null
}

/** A message that may quote a URL, without the credentials a URL can carry. */
export function withoutCredentials(message: string): string {
  return message.replace(/\/\/[^/@\s]+@/g, '//<credentials>@')
}

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g
let outerCaCache: { key: string; value: string[] | undefined } | null = null

/**
 * The certificate authorities for the connection to the relay: the ones Bun ships, plus the ones this machine names
 * (a proxy that opens TLS presents its own, and the machine's bundle carries it). Undefined: Bun's own only.
 */
export function outerCa(env: Env, platform: string = process.platform, read: (file: string) => string = file => readFileSync(file, 'utf8')): string[] | undefined {
  const files = [...new Set([env.NODE_EXTRA_CA_CERTS, env.SSL_CERT_FILE, env.REQUESTS_CA_BUNDLE, env.CURL_CA_BUNDLE, platform === 'linux' ? '/etc/ssl/certs/ca-certificates.crt' : undefined].filter((f): f is string => !!f))]
  const key = `${platform}\n${files.join('\n')}`
  if (outerCaCache?.key === key) return outerCaCache.value
  const extra: string[] = []
  for (const file of files) {
    try {
      extra.push(...(read(file).match(PEM_CERTIFICATE) ?? []))
    } catch {
      /* named but not readable: the machine's own business */
    }
  }
  const value = extra.length > 0 ? [...tls.rootCertificates, ...extra] : undefined
  outerCaCache = { key, value }
  return value
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP: the head of an answer, and CONNECT

export interface HttpHead {
  status: number
  reason: string
  /** Lower-case names. */
  headers: Map<string, string>
  /** What followed the head in the same bytes. */
  rest: Buffer
}

/** The head of an HTTP/1.1 answer, or null while it is not complete. */
export function parseHttpHead(buffer: Buffer): HttpHead | null {
  const end = buffer.indexOf('\r\n\r\n')
  if (end < 0) return null
  const lines = buffer.subarray(0, end).toString('latin1').split('\r\n')
  const status = /^HTTP\/1\.[01] (\d{3})(?: (.*))?$/.exec(lines[0] ?? '')
  if (!status) throw new Error('the other end did not answer in HTTP')
  const headers = new Map<string, string>()
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':')
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
  }
  return { status: Number(status[1]), reason: status[2] ?? '', headers, rest: buffer.subarray(end + 4) }
}

const authority = (host: string, port: number): string => (host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`)

/** The request that asks a proxy for a tunnel to host:port. */
export function connectRequest(host: string, port: number, authorization: string | null): string {
  const to = authority(host, port)
  return [`CONNECT ${to} HTTP/1.1`, `Host: ${to}`, ...(authorization ? [`Proxy-Authorization: ${authorization}`] : []), 'Proxy-Connection: Keep-Alive', 'User-Agent: nexgile-local-dev', '', ''].join('\r\n')
}

function readHead(stream: Duplex, timeoutMs: number, who: string): Promise<HttpHead> {
  return new Promise((resolve, reject) => {
    let buffer: Buffer = Buffer.alloc(0)
    const timer = setTimeout(() => finish(new Error(`${who} did not answer in ${Math.round(timeoutMs / 1000)} s`)), timeoutMs)
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk])
      if (buffer.length > 64 * 1024) return finish(new Error(`${who} answered with a head that is too long`))
      try {
        const head = parseHttpHead(buffer)
        if (head) finish(null, head)
      } catch (e) {
        finish(new Error(`${who}: ${(e as Error).message}`))
      }
    }
    const onError = (e: Error): void => finish(new Error(`${who}: ${e.message}`))
    const onClose = (): void => finish(new Error(`${who} closed the connection`))
    function finish(error: Error | null, head?: HttpHead): void {
      clearTimeout(timer)
      stream.off('data', onData)
      stream.off('error', onError)
      stream.off('close', onClose)
      stream.pause()
      if (error) reject(error)
      else resolve(head as HttpHead)
    }
    stream.on('data', onData)
    stream.on('error', onError)
    stream.on('close', onClose)
    // A stream an earlier step paused does not flow again for a new listener alone
    stream.resume()
  })
}

function tcp(host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`${authority(host, port)} did not answer in ${Math.round(timeoutMs / 1000)} s`))
    }, timeoutMs)
    socket.once('connect', () => {
      clearTimeout(timer)
      socket.off('error', onError)
      socket.setNoDelay(true)
      resolve(socket)
    })
    const onError = (e: Error & { code?: string }): void => {
      clearTimeout(timer)
      reject(new Error(`${authority(host, port)}: ${e.code ?? e.message}`))
    }
    socket.once('error', onError)
  })
}

function secure(socket: Duplex, options: { servername: string; ca?: string | string[] }, timeoutMs: number): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    // (the cast: node:tls takes any Duplex as its transport, its types name net.Socket)
    const secured = tls.connect({ socket: socket as net.Socket, servername: options.servername, rejectUnauthorized: true, ...(options.ca ? { ca: options.ca } : {}) })
    const timer = setTimeout(() => {
      secured.destroy()
      reject(new Error(`the TLS handshake with ${options.servername} did not finish in ${Math.round(timeoutMs / 1000)} s`))
    }, timeoutMs)
    const onError = (e: Error & { code?: string }): void => {
      clearTimeout(timer)
      secured.destroy()
      reject(new Error(`TLS with ${options.servername}: ${e.code ?? e.message}`))
    }
    secured.once('error', onError)
    secured.once('secureConnect', () => {
      clearTimeout(timer)
      secured.off('error', onError)
      if (!secured.authorized) {
        secured.destroy()
        return reject(new Error(`TLS with ${options.servername}: the certificate was not accepted (${String(secured.authorizationError)})`))
      }
      resolve(secured)
    })
  })
}

async function viaProxy(proxy: ProxySetting, host: string, port: number, timeoutMs: number, env: Env): Promise<Duplex> {
  let socket: Duplex
  try {
    socket = await tcp(proxy.host, proxy.port, timeoutMs)
  } catch (e) {
    throw new Error(`the proxy ${proxy.label} is not reachable (${(e as Error).message})`)
  }
  try {
    if (proxy.protocol === 'https:') socket = await secure(socket, { servername: proxy.host, ca: outerCa(env) }, timeoutMs)
    socket.write(connectRequest(host, port, proxy.authorization))
    const head = await readHead(socket, timeoutMs, `the proxy ${proxy.label}`)
    if (head.status !== 200) {
      const reason = head.headers.get('x-deny-reason') ?? head.headers.get('proxy-status') ?? head.reason
      throw new Error(`the proxy ${proxy.label} refused a tunnel to ${authority(host, port)}: ${head.status}${reason ? ` ${reason}` : ''}`)
    }
    if (head.rest.length > 0) socket.unshift(head.rest)
    return socket
  } catch (e) {
    socket.destroy()
    throw e
  }
}

// ---------------------------------------------------------------------------------------------------------------
// A WebSocket as a byte stream (RFC 6455, a client: every frame it sends is masked)

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
export const wsAccept = (key: string): string => createHash('sha1').update(key + WS_GUID).digest('base64')

const OP = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa } as const

export function encodeFrame(opcode: number, payload: Uint8Array, mask: Uint8Array | null): Buffer {
  const length = payload.length
  const head = length < 126 ? 2 : length < 65536 ? 4 : 10
  const frame = Buffer.allocUnsafe(head + (mask ? 4 : 0) + length)
  frame[0] = 0x80 | opcode
  const maskBit = mask ? 0x80 : 0
  if (length < 126) {
    frame[1] = maskBit | length
  } else if (length < 65536) {
    frame[1] = maskBit | 126
    frame.writeUInt16BE(length, 2)
  } else {
    frame[1] = maskBit | 127
    frame.writeUInt32BE(Math.floor(length / 2 ** 32), 2)
    frame.writeUInt32BE(length >>> 0, 6)
  }
  if (!mask) {
    frame.set(payload, head)
    return frame
  }
  frame.set(mask, head)
  const body = head + 4
  for (let i = 0; i < length; i++) frame[body + i] = (payload[i] as number) ^ (mask[i & 3] as number)
  return frame
}

export interface Frame {
  fin: boolean
  opcode: number
  payload: Buffer
}

/** Frames out of the bytes of a connection, however they are cut. Each payload is a copy of its own. */
export class FrameDecoder {
  private buffer: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): Frame[] {
    this.buffer = this.buffer.length > 0 ? Buffer.concat([this.buffer, chunk]) : chunk
    const frames: Frame[] = []
    for (;;) {
      const b = this.buffer
      if (b.length < 2) break
      const first = b[0] as number
      const second = b[1] as number
      const masked = (second & 0x80) !== 0
      let length = second & 0x7f
      let offset = 2
      if (length === 126) {
        if (b.length < 4) break
        length = b.readUInt16BE(2)
        offset = 4
      } else if (length === 127) {
        if (b.length < 10) break
        const high = b.readUInt32BE(2)
        if (high > 0) throw new Error('a WebSocket frame of 4 GiB or more')
        length = b.readUInt32BE(6)
        offset = 10
      }
      const maskAt = offset
      if (masked) offset += 4
      if (b.length < offset + length) break
      const payload = Buffer.from(b.subarray(offset, offset + length))
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] = (payload[i] as number) ^ (b[maskAt + (i & 3)] as number)
      frames.push({ fin: (first & 0x80) !== 0, opcode: first & 0x0f, payload })
      this.buffer = b.subarray(offset + length)
    }
    return frames
  }
}

class WebSocketStream extends Duplex {
  private readonly decoder = new FrameDecoder()
  private readonly keepAlive: ReturnType<typeof setInterval>

  constructor(
    private readonly transport: Duplex,
    first: Buffer,
  ) {
    super()
    transport.on('data', (chunk: Buffer) => this.feed(chunk))
    transport.on('error', (e: Error) => this.destroy(e))
    transport.on('close', () => {
      if (!this.destroyed) this.push(null)
    })
    // A proxy in between may close what is silent; the relay's own pings are answered in `frame`
    this.keepAlive = setInterval(() => this.send(OP.ping, Buffer.alloc(0)), 25_000)
    ;(this.keepAlive as { unref?: () => void }).unref?.()
    if (first.length > 0) this.feed(first)
    transport.resume()
  }

  private send(opcode: number, payload: Uint8Array, done?: (error?: Error | null) => void): void {
    if (this.transport.destroyed || this.transport.writableEnded) return void done?.(new Error('the connection to the relay is closed'))
    this.transport.write(encodeFrame(opcode, payload, randomBytes(4)), done)
  }

  private feed(chunk: Buffer): void {
    try {
      for (const frame of this.decoder.push(chunk)) this.frame(frame)
    } catch (e) {
      this.destroy(e as Error)
    }
  }

  private frame(frame: Frame): void {
    if (frame.opcode === OP.ping) return this.send(OP.pong, frame.payload)
    if (frame.opcode === OP.pong) return
    if (frame.opcode === OP.close) {
      const code = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1005
      const reason = frame.payload.subarray(2).toString('utf8')
      this.send(OP.close, frame.payload.subarray(0, 2))
      if (code === 1000 || code === 1005) this.push(null)
      else this.destroy(new Error(`the relay closed the stream: ${reason || code}`))
      return
    }
    // A message's fragments are the stream's bytes in order, so each is handed on as it comes
    if (frame.payload.length > 0 && !this.push(frame.payload)) this.transport.pause()
  }

  override _read(): void {
    this.transport.resume()
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.send(OP.binary, chunk, done)
  }

  override _final(done: (error?: Error | null) => void): void {
    this.send(OP.close, Buffer.from([0x03, 0xe8]), () => done())
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    clearInterval(this.keepAlive)
    this.transport.destroy()
    done(error)
  }
}

async function webSocket(transport: Duplex, host: string, path: string, timeoutMs: number): Promise<Duplex> {
  const key = randomBytes(16).toString('base64')
  transport.write([`GET ${path} HTTP/1.1`, `Host: ${host}`, 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Key: ${key}`, 'Sec-WebSocket-Version: 13', 'User-Agent: nexgile-local-dev', '', ''].join('\r\n'))
  const head = await readHead(transport, timeoutMs, `the relay ${host}`)
  if (head.status !== 101) {
    const deny = head.headers.get('x-deny-reason')
    throw new Error(`the relay ${host} answered ${head.status}${head.reason ? ` ${head.reason}` : ''} to the WebSocket request${deny ? ` (${deny})` : ''}: ${head.status === 403 || head.status === 407 ? 'a proxy in between does not allow this host' : 'something in between passes no WebSocket'}`)
  }
  if (head.headers.get('sec-websocket-accept') !== wsAccept(key)) throw new Error(`the relay ${host} did not complete the WebSocket handshake`)
  return new WebSocketStream(transport, head.rest)
}

// ---------------------------------------------------------------------------------------------------------------
// The relay over plain HTTPS requests

/** The most one `send` carries: the relay refuses a body over 2 MiB. */
const POLL_MAX_SEND = 1024 * 1024

class PollStream extends Duplex {
  private readonly stop = new AbortController()
  private over = false

  private constructor(
    private readonly base: string,
    private readonly id: string,
    private readonly init: Record<string, unknown>,
  ) {
    super()
    void this.receive()
  }

  static async open(base: string, init: Record<string, unknown>, timeoutMs: number): Promise<PollStream> {
    const answer = await fetch(`${base}/v1/poll/open`, { ...init, method: 'POST', signal: AbortSignal.timeout(timeoutMs) })
    if (answer.status !== 200) {
      const deny = answer.headers.get('x-deny-reason')
      await answer.body?.cancel()
      throw new Error(`the relay answered ${answer.status} to /v1/poll/open${deny ? ` (${deny})` : ''}`)
    }
    const body = (await answer.json().catch(() => ({}))) as { id?: unknown }
    if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(body.id)) throw new Error('the relay did not answer /v1/poll/open as the relay does: something in between answered instead')
    return new PollStream(base, body.id, init)
  }

  private async receive(): Promise<void> {
    let failures = 0
    while (!this.over) {
      try {
        const answer = await fetch(`${this.base}/v1/poll/${this.id}/recv`, { ...this.init, method: 'POST', signal: this.stop.signal })
        if (answer.status === 200) {
          failures = 0
          this.push(Buffer.from(await answer.arrayBuffer()))
        } else if (answer.status === 204) {
          failures = 0
          await answer.body?.cancel()
        } else {
          await answer.body?.cancel()
          this.over = true
          this.push(null)
        }
      } catch (e) {
        if (this.over) return
        failures += 1
        if (failures > 3) return void this.destroy(new Error(`the relay stopped answering (${withoutCredentials((e as Error).message)})`))
        await Bun.sleep(300 * failures)
      }
    }
  }

  private async send(body: Buffer): Promise<void> {
    for (let at = 0; at < body.length; at += POLL_MAX_SEND) {
      const answer = await fetch(`${this.base}/v1/poll/${this.id}/send`, { ...this.init, method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: body.subarray(at, at + POLL_MAX_SEND), signal: this.stop.signal })
      await answer.body?.cancel()
      if (answer.status !== 204) throw new Error(`the relay answered ${answer.status} to a send`)
    }
  }

  override _read(): void {}

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.send(chunk).then(() => done(), done)
  }

  override _writev(chunks: Array<{ chunk: Buffer }>, done: (error?: Error | null) => void): void {
    this.send(Buffer.concat(chunks.map(c => c.chunk))).then(() => done(), done)
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    const wasOver = this.over
    this.over = true
    this.stop.abort()
    if (!wasOver) void fetch(`${this.base}/v1/poll/${this.id}/close`, { ...this.init, method: 'POST', signal: AbortSignal.timeout(5000) }).then(r => r.body?.cancel(), () => {})
    done(error)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// PostgreSQL's TLS, and the routes

/** PostgreSQL's SSLRequest (length 8, code 80877103) and GSSENCRequest (80877104). */
export const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47])
export const GSSENC_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 48])

function readByte(stream: Duplex, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`no answer to the TLS request in ${Math.round(timeoutMs / 1000)} s`)), timeoutMs)
    const onData = (chunk: Buffer): void => finish(null, chunk)
    const onError = (e: Error): void => finish(e)
    const onEnd = (): void => finish(new Error('the stream closed before the database answered'))
    function finish(error: Error | null, chunk?: Buffer): void {
      clearTimeout(timer)
      stream.off('data', onData)
      stream.off('error', onError)
      stream.off('end', onEnd)
      stream.off('close', onEnd)
      stream.pause()
      if (error) reject(error)
      else resolve(chunk as Buffer)
    }
    stream.on('data', onData)
    stream.on('error', onError)
    stream.on('end', onEnd)
    stream.on('close', onEnd)
    stream.resume()
  })
}

/** Asks the far end for TLS as a PostgreSQL client does, then checks its certificate against the CA and the name. */
async function postgresTls(stream: Duplex, db: TunnelConfig['db'], timeoutMs: number): Promise<Duplex> {
  stream.write(SSL_REQUEST)
  const answer = await readByte(stream, timeoutMs)
  // 'S' and nothing after it: bytes that follow in the clear are not the server's to send (CVE-2021-23222)
  if (answer.length !== 1 || answer[0] !== 0x53) throw new Error(answer[0] === 0x4e ? 'the far end refuses TLS, which staging\'s database never does' : 'the far end did not answer as PostgreSQL does')
  return secure(stream, { servername: db.host, ca: db.ca }, timeoutMs)
}

const relayOf = (config: TunnelConfig): URL => {
  if (!config.relay) throw new Error('no relay is configured (DATABASE_RELAY_URL of infra/dev/staging-db.env)')
  return new URL(config.relay)
}

/** One stream to the database by one route, with PostgreSQL's TLS done and the certificate checked. */
export async function openRoute(route: TunnelRoute, config: TunnelConfig): Promise<Duplex> {
  const timeoutMs = config.timeoutMs ?? 15_000
  const dial = config.db.dial ?? config.db.host
  let stream: Duplex
  if (route === 'direct') {
    stream = await tcp(dial, config.db.port, timeoutMs)
  } else if (route === 'connect') {
    const proxy = proxyFromEnv(config.env, { host: config.db.host, port: config.db.port })
    if (!proxy) throw new Error('this machine names no HTTPS proxy (HTTPS_PROXY)')
    stream = await viaProxy(proxy, dial, config.db.port, timeoutMs, config.env)
  } else {
    const relay = relayOf(config)
    const overTls = relay.protocol === 'https:'
    const port = Number(relay.port || (overTls ? 443 : 80))
    const proxy = proxyFromEnv(config.env, { host: relay.hostname, port })
    const ca = outerCa(config.env)
    if (route === 'relay') {
      let transport: Duplex = proxy ? await viaProxy(proxy, relay.hostname, port, timeoutMs, config.env) : await tcp(relay.hostname, port, timeoutMs)
      try {
        if (overTls) transport = await secure(transport, { servername: relay.hostname, ca }, timeoutMs)
        stream = await webSocket(transport, relay.host, '/v1/pg', timeoutMs)
      } catch (e) {
        transport.destroy()
        throw e
      }
    } else {
      stream = await PollStream.open(relay.origin, { ...(proxy ? { proxy: proxy.href } : {}), ...(overTls && ca ? { tls: { ca } } : {}) }, timeoutMs)
    }
  }
  try {
    return await postgresTls(stream, config.db, timeoutMs)
  } catch (e) {
    stream.destroy()
    throw e
  }
}

/** Whether a route reaches the database from this machine: a stream is opened, its certificate checked, and closed. */
export async function probeRoute(route: TunnelRoute, config: TunnelConfig): Promise<Attempt> {
  const started = Date.now()
  try {
    const stream = await openRoute(route, config)
    stream.destroy()
    return { route, ok: true, ms: Date.now() - started }
  } catch (e) {
    return { route, ok: false, why: withoutCredentials(e instanceof Error ? e.message : String(e)).slice(0, 300), ms: Date.now() - started }
  }
}

/** The routes worth trying when the database's own port does not answer, best first. */
export function autoRoutes(config: TunnelConfig): TunnelRoute[] {
  let proxied = false
  try {
    proxied = proxyFromEnv(config.env, { host: config.db.host, port: config.db.port }) !== null
  } catch {
    proxied = false
  }
  return [...(proxied ? (['connect'] as const) : []), ...(config.relay ? (['relay', 'relay-poll'] as const) : [])]
}

// ---------------------------------------------------------------------------------------------------------------
// The listener on 127.0.0.1

export interface Tunnel {
  port: number
  close(): Promise<void>
}

/**
 * Listens on 127.0.0.1 and gives each connection a stream of its own by `route`. A client that asks for TLS first
 * (`SSLRequest`) is told no: this side is the loopback, and the TLS that matters is the one this file runs.
 */
export function startTunnel(route: TunnelRoute, config: TunnelConfig, port: number, log: (event: Record<string, unknown>) => void = () => {}): Promise<Tunnel> {
  const clients = new Set<net.Socket>()
  const server = net.createServer((client) => {
    clients.add(client)
    client.setNoDelay(true)
    let buffered: Buffer = Buffer.alloc(0)
    let upstream: Duplex | null = null
    let startupSeen = false
    let piping = false
    const begin = (): void => {
      if (piping || !upstream || !startupSeen) return
      piping = true
      client.off('data', onData)
      if (buffered.length > 0) upstream.write(buffered)
      client.pipe(upstream)
      upstream.pipe(client)
    }
    const onData = (chunk: Buffer): void => {
      buffered = buffered.length > 0 ? Buffer.concat([buffered, chunk]) : chunk
      while (buffered.length >= 8 && (buffered.subarray(0, 8).equals(SSL_REQUEST) || buffered.subarray(0, 8).equals(GSSENC_REQUEST))) {
        client.write('N')
        buffered = buffered.subarray(8)
      }
      if (buffered.length >= 8) startupSeen = true
      begin()
    }
    client.on('data', onData)
    client.on('error', () => {})
    client.on('close', () => {
      clients.delete(client)
      upstream?.destroy()
    })
    openRoute(route, config).then(
      (stream) => {
        if (client.destroyed) return void stream.destroy()
        upstream = stream
        stream.on('error', (e: Error) => {
          log({ event: 'stream_failed', route, why: withoutCredentials(e.message).slice(0, 300) })
          client.destroy()
        })
        stream.on('close', () => client.destroy())
        begin()
      },
      (e: unknown) => {
        log({ event: 'connection_failed', route, why: withoutCredentials(e instanceof Error ? e.message : String(e)).slice(0, 300) })
        client.destroy()
      },
    )
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve({
        port: (server.address() as net.AddressInfo).port,
        close: () =>
          new Promise<void>((done) => {
            for (const client of clients) client.destroy()
            server.close(() => done())
          }),
      })
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------
// The command

export interface TunnelArgs {
  command: 'serve' | 'probe'
  port: number
  route: TunnelRoute | 'auto'
  dbHost: string
  dbPort: number
  ca: string
  relay: string | null
}

export function parseTunnelArgs(argv: readonly string[]): TunnelArgs {
  const [command, ...rest] = argv
  if (command !== 'serve' && command !== 'probe') throw new Error('the first argument is serve or probe')
  const values = new Map<string, string>()
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] as string
    const value = rest[i + 1]
    if (!/^--(port|route|db-host|db-port|ca|relay)$/.test(name) || value === undefined) throw new Error(`unknown or incomplete argument ${name}`)
    values.set(name.slice(2), value)
  }
  const need = (name: string): string => {
    const value = values.get(name)
    if (!value) throw new Error(`--${name} is missing`)
    return value
  }
  const portOf = (name: string, text: string, min: number): number => {
    const value = Number(text)
    if (!Number.isInteger(value) || value < min || value > 65535) throw new Error(`--${name} must be a port number`)
    return value
  }
  const route = values.get('route') ?? 'auto'
  if (route !== 'auto' && !TUNNEL_ROUTES.includes(route as TunnelRoute)) throw new Error(`--route is auto or one of ${TUNNEL_ROUTES.join(', ')}`)
  const relay = values.get('relay') ?? null
  if (relay !== null) {
    const url = new URL(relay)
    const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('--relay must be an https:// URL')
  }
  return {
    command,
    port: command === 'serve' ? portOf('port', need('port'), 0) : 0,
    route: route as TunnelRoute | 'auto',
    dbHost: need('db-host'),
    dbPort: portOf('db-port', need('db-port'), 1),
    ca: need('ca'),
    relay,
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const print = (event: Record<string, unknown>): void => console.log(JSON.stringify({ ts: new Date().toISOString(), ...event }))
  let args: TunnelArgs
  let config: TunnelConfig
  try {
    args = parseTunnelArgs(argv)
    config = { db: { host: args.dbHost, port: args.dbPort, ca: readFileSync(args.ca, 'utf8') }, relay: args.relay, env: process.env }
  } catch (e) {
    print({ event: 'failed', why: e instanceof Error ? e.message : String(e) })
    return 2
  }
  if (args.command === 'probe') {
    let reached = false
    for (const route of TUNNEL_ROUTES) {
      const attempt = await probeRoute(route, config)
      reached ||= attempt.ok
      print({ event: 'attempt', ...attempt })
    }
    return reached ? 0 : 3
  }
  let route: TunnelRoute | null = args.route === 'auto' ? null : args.route
  for (const candidate of route ? [route] : autoRoutes(config)) {
    const attempt = await probeRoute(candidate, config)
    print({ event: 'attempt', ...attempt })
    route = attempt.ok ? candidate : null
    if (attempt.ok) break
  }
  if (!route) {
    print({ event: 'failed', why: 'no route reaches the database from this machine' })
    return 3
  }
  try {
    const tunnel = await startTunnel(route, config, args.port, print)
    print({ event: 'ready', route, port: tunnel.port })
  } catch (e) {
    print({ event: 'failed', why: `127.0.0.1:${args.port}: ${e instanceof Error ? e.message : String(e)}` })
    return 1
  }
  // Runs until local:dev stops it
  await new Promise<never>(() => {})
  return 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
