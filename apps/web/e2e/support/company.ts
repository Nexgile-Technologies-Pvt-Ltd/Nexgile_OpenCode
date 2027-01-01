/**
 * MCH-9: the network of a made-up company, for a machine that stands in it (docs/cloud/own-machines.md). Its only way out is a proxy that opens each
 * connection and shows a certificate of the company's own, as many do. The names lead to the servers of the local stack: a machine there finds none of
 * them by itself.
 *
 * - `proxy` and `certificates` are what the machine's settings say.
 * - `lost()` and `back()`: the way out is away, and there again.
 * - `asked` holds each `host:port` that somebody wanted, and `refused` those that lead nowhere.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingMessage, type RequestOptions, type Server } from 'node:http'
import { createServer as createTlsServer, request as httpsRequest } from 'node:https'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { createSecureContext, type SecureContext } from 'node:tls'
import { certificateFor, newAuthority } from '../../../../infra/dev/authority.ts'
import { stackSetting } from './admin.ts'
import { REPO_ROOT } from './people.ts'

/** Where a name of the company leads: a server of this computer. */
type Place = { to: string } | { port: number }

const HERE = '127.0.0.1'

/** The address of this computer that containers reach. */
function containerHost(): string {
  const set = process.env.NEXGILE_DEV_CONTAINER_HOST || stackSetting('NEXGILE_DEV_CONTAINER_HOST')
  return set || execFileSync('docker', ['network', 'inspect', 'bridge', '--format', '{{(index .IPAM.Config 0).Gateway}}'], { encoding: 'utf8' }).trim()
}

export class Company {
  private readonly authority = newAuthority('Example company')
  private readonly folder = mkdtempSync(join(tmpdir(), 'company-'))
  /** For the machine's settings. */
  readonly certificates = join(this.folder, 'company.pem')
  readonly asked: string[] = []
  readonly refused: string[] = []
  proxy = ''
  private readonly shown = new Map<string, SecureContext>()
  private readonly lines = new Set<Duplex>()
  private isAway = false
  private readonly door: Server
  private readonly opened: Server

  /** `places`: `host:port` → where it leads. An address (`to`) is opened and read by the proxy; a port is only passed through. */
  constructor(private readonly places: Readonly<Record<string, Place>>) {
    writeFileSync(this.certificates, this.authority.certificate)
    this.door = createServer((req, res) => void this.pass(req, new URL(req.url ?? '', 'http://nowhere.test'), 'http:').then(answer => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    }, () => res.writeHead(502).end()))
    this.door.on('connect', (req, socket, head) => this.line(req.url ?? '', socket, head))
    const first = certificateFor(this.authority, ['proxy.company.test'])
    this.opened = createTlsServer({ ...first, SNICallback: (name, done) => done(null, this.contextOf(name)) }, (req, res) => void this.pass(req, new URL(req.url ?? '/', `https://${req.headers.host}`), 'https:').then(answer => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    }, () => res.writeHead(502).end()))
  }

  async open(): Promise<this> {
    const host = containerHost()
    await new Promise<void>((resolve, reject) => this.door.once('error', reject).listen(0, host, resolve))
    this.proxy = `http://${host}:${(this.door.address() as AddressInfo).port}`
    return this
  }

  /** The company's network is away: nothing goes out any more, also what was open. */
  lost(): void {
    this.isAway = true
    for (const line of this.lines) line.destroy()
  }

  back(): void {
    this.isAway = false
  }

  async close(): Promise<void> {
    this.lost()
    this.door.closeAllConnections()
    await new Promise(resolve => this.door.close(resolve))
    rmSync(this.folder, { recursive: true, force: true })
  }

  private contextOf(name: string): SecureContext {
    const context = this.shown.get(name) ?? createSecureContext(certificateFor(this.authority, [name]))
    this.shown.set(name, context)
    return context
  }

  private placeOf(authority: string): Place | null {
    this.asked.push(authority)
    const place = this.places[authority]
    if (!place) this.refused.push(authority)
    return place && !this.isAway ? place : null
  }

  private line(authority: string, socket: Duplex, head: Buffer): void {
    this.lines.add(socket)
    socket.on('close', () => this.lines.delete(socket)).on('error', () => socket.destroy())
    const place = this.placeOf(authority)
    if (!place) return void socket.end(`HTTP/1.1 ${this.isAway ? '503 Service Unavailable' : '403 Forbidden'}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
    if ('to' in place) {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
      if (head.length > 0) socket.unshift(head)
      return void this.opened.emit('connection', socket)
    }
    const onwards: Socket = connect(place.port, HERE, () => {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
      if (head.length > 0) onwards.write(head)
      onwards.pipe(socket).pipe(onwards)
    })
    onwards.on('error', () => socket.destroy()).on('close', () => socket.destroy())
    socket.on('close', () => onwards.destroy())
  }

  private pass(req: IncomingMessage, url: URL, scheme: 'http:' | 'https:'): Promise<IncomingMessage> {
    const place = this.placeOf(`${url.hostname}:${url.port || (scheme === 'https:' ? 443 : 80)}`)
    if (!place) return Promise.reject(new Error('refused'))
    const to = new URL('to' in place ? place.to : `http://${HERE}:${place.port}`)
    const options: RequestOptions & { ca?: Buffer; servername?: string } = { host: HERE, port: to.port, method: req.method, path: url.pathname + url.search, headers: req.headers }
    return new Promise((resolve, reject) => {
      const isTls = to.protocol === 'https:'
      const onwards = isTls ? httpsRequest({ ...options, servername: to.hostname, ca: readFileSync(join(REPO_ROOT, 'infra', '.data', 'fake-github', 'tls', 'cert.pem')) }, resolve) : httpRequest(options, resolve)
      onwards.on('error', reject)
      req.pipe(onwards)
    })
  }
}
