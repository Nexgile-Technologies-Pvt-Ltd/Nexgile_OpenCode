/**
 * The front door of an installation on one machine (CTL-10, docs/cloud/single-customer.md#on-one-machine): one program in front of everything, with the company's
 * certificate. A cloud does this with its load balancer, its bucket of files and its network for files.
 *
 * | Name in the browser | What answers |
 * | --- | --- |
 * | the app, `cowork.acme.test` | the files of the web app, and platform-api below the paths that are its own (`isPlatformPath`) |
 * | the frames, `cowork.acme-frames.test` | the files of the frames, a site of its own (docs/cloud/security.md) |
 * | a preview of an app, `brave-otter-41.acme-previews.test` | platform-api, which knows the workspace that the app runs in (docs/cloud/previews.md) |
 * | the files, `files.acme.test` | the object storage: browsers upload and read there with signed addresses |
 *
 * The web app is built once for all installations (`infra/deploy/web-env/installation.json`) with names that nobody has; `names.ts` puts the real ones in.
 */
import { createServer as createPlainServer, request as askUpstream, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { lookup } from 'node:dns/promises'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream'
import { isPlatformPath } from '../../apps/web/build/dev-proxy.ts'
import { answerStatic, loadSite, siteFile, type StaticSite } from '../../apps/web/scripts/serve-dist.ts'
import { placedText, placedTexts, type SiteNames } from './names.ts'

const LOOK_MS = 1_000
const KEPT_ALIVE_MS = 75_000
/** Smaller ones gain nothing. */
const PACK_FROM_BYTES = 1_024
const PACKED = /^(?:text\/|application\/(?:javascript|json|manifest\+json|wasm)|image\/svg)/

/** What stands between two programs and belongs to neither of them (RFC 9110, 7.6.1). */
const OF_THE_LINE = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'])

export interface FrontOptions {
  /** The folder with `app/` and `frames/`: the web app's `dist` and `dist-frames`. */
  web: string
  /** The folder of every version (`versions/`), each with such a folder `web/`: a page that was opened before an update finds the files of its own version there. Null: this one alone. */
  versions?: string | null
  names: SiteNames
  tls: { cert: string; key: string }
  /** `host:port`. Every address that the name has is a copy of platform-api. */
  platform: string
  storage: string
  hostname?: string
  port: number
  /** Whoever comes without TLS is sent to the app's https address. Null: nobody listens there. */
  plainPort: number | null
  /** Every address of a name: by the name service unless a test says it. */
  addressesOf?(name: string): Promise<string[]>
  log?(event: string, fields: Record<string, unknown>): void
}

export interface Front {
  port: number
  plainPort: number | null
  stop(): Promise<void>
}

const takes = (host: string, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const line = connect({ host, port, timeout: LOOK_MS })
    const say = (isSo: boolean) => { line.destroy(); resolve(isSo) }
    line.once('connect', () => say(true)).once('error', () => say(false)).once('timeout', () => say(false))
  })

/** The copies behind one name: each is asked whether it is ready, and the ready ones get the requests in turn. */
class Copies {
  private ready: string[] = []
  private known: string[] = []
  private turn = 0
  private readonly timer: ReturnType<typeof setInterval>
  private readonly port: number
  private readonly name: string

  constructor(at: string, private readonly readyAt: string, private readonly addressesOf: NonNullable<FrontOptions['addressesOf']>, private readonly log: NonNullable<FrontOptions['log']>) {
    const parts = /^(.+):(\d+)$/.exec(at)
    if (!parts) throw new Error(`${at} is not host:port`)
    this.name = parts[1]!
    this.port = Number(parts[2])
    this.timer = setInterval(() => void this.look(), LOOK_MS)
    void this.look()
  }

  /**
   * The next ready one that takes a connection; while none is ready, one that is known, which then says itself that it cannot. A copy that is stopped for the next version shuts its door up to a
   * second before it is asked again: whoever comes in that second goes to the other one, and nothing of their request was sent twice.
   */
  async next(): Promise<{ host: string; port: number } | null> {
    const from = this.ready.length > 0 ? this.ready : this.known
    const first = this.turn++
    for (let i = 0; i < from.length; i++) {
      const host = from[(first + i) % from.length]!
      if (await takes(host, this.port)) return { host, port: this.port }
      this.lost(host)
    }
    return null
  }

  async look(): Promise<void> {
    const found = await this.addressesOf(this.name).catch(() => [])
    if (found.length > 0) this.known = [...new Set(found)].sort()
    const isReady = await Promise.all(this.known.map((host) => fetch(`http://${host}:${this.port}${this.readyAt}`, { signal: AbortSignal.timeout(LOOK_MS) }).then((answer) => answer.ok, () => false)))
    const ready = this.known.filter((_, i) => isReady[i])
    if (ready.join() !== this.ready.join()) this.log('front.copies', { ready: ready.length, known: this.known.length })
    this.ready = ready
  }

  /** One that did not answer gets nothing until it was asked again. */
  lost(host: string): void {
    this.ready = this.ready.filter((one) => one !== host)
  }

  stop(): void {
    clearInterval(this.timer)
  }
}

/** The head of a request as it came, without what belongs to the line, and with who asks behind what other doors already said. */
function headFor(req: IncomingMessage, keepUpgrade = false): Record<string, string | string[]> {
  const named = new Set(String(req.headers.connection ?? '').toLowerCase().split(',').map((one) => one.trim()))
  const head: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || OF_THE_LINE.has(name) || (named.has(name) && name !== 'upgrade')) continue
    head[name] = value
  }
  if (keepUpgrade) Object.assign(head, { connection: 'Upgrade', upgrade: String(req.headers.upgrade) })
  const from = req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? ''
  head['x-forwarded-for'] = [req.headers['x-forwarded-for'], from].flat().filter(Boolean).join(', ')
  head['x-forwarded-proto'] = 'https'
  return head
}

const plain = (res: ServerResponse, status: number, text: string, more: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...more }).end(text)
}

export async function startFront(o: FrontOptions): Promise<Front> {
  const log = o.log ?? (() => {})
  const addressesOf = o.addressesOf ?? (async (name: string) => (await lookup(name, { all: true, family: 4 })).map((one) => one.address))
  const platform = new Copies(o.platform, '/readyz', addressesOf, log)
  const storage = new Copies(o.storage, '/healthz', addressesOf, log)
  const site = (folder: string, spaFallback: boolean): StaticSite => loadSite(`${o.web}/${folder}`, spaFallback, placedTexts(`${o.web}/${folder}`, o.names))
  const sites = new Map([[o.names.app, { folder: 'app', site: site('app', true) }], [o.names.frames, { folder: 'frames', site: site('frames', false) }]])
  /**
   * A file of the code that this version does not have, of another one that lies beside it. A page loads much of its code only when somebody needs it, also what it takes to send a form.
   * Whoever had it open while the version changed, forwards or back, goes on with the version that they have; `pack.ts` leaves the one before in its place. The names of
   * these files hold a sum of what is in them, so none is ever taken for another.
   */
  const ofAnotherVersion = (folder: string, path: string): StaticSite | null => {
    if (!o.versions || !path.startsWith('/assets/')) return null
    for (const version of readdirSync(o.versions)) {
      const dir = resolve(o.versions, version, 'web', folder)
      if (dir === resolve(o.web, folder) || !existsSync(join(dir, '_headers.json'))) continue
      const texts = new Map<string, string>()
      const other = loadSite(dir, false, texts)
      const file = siteFile(other, path)
      if (!file || !existsSync(file)) continue
      const text = placedText(file, o.names)
      if (text !== null) texts.set(file, text)
      return other
    }
    return null
  }
  const { previews } = o.names
  const isPreview = (host: string): boolean => previews !== null && host.endsWith(`.${previews}`)
  /** Whether platform-api answers there. */
  const isPlatforms = (host: string, path: string): boolean => isPreview(host) || (host === o.names.app && isPlatformPath(path))
  const packed = new Map<string, Uint8Array<ArrayBuffer>>()
  const open = new Set<Socket>()

  async function serve(folder: string, from: StaticSite, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `https://${req.headers.host}`)
    const asked = () => new Request(url, { method: req.method })
    let answer = answerStatic(from, asked())
    const other = answer.status === 404 ? ofAnotherVersion(folder, url.pathname) : null
    if (other) answer = answerStatic(other, asked())
    const head = Object.fromEntries(answer.headers)
    const type = head['content-type'] ?? ''
    if (req.method !== 'GET' || !answer.body) {
      res.writeHead(answer.status, head).end()
      return
    }
    let bytes = new Uint8Array(await answer.arrayBuffer())
    if (PACKED.test(type) && bytes.length >= PACK_FROM_BYTES) {
      head.vary = head.vary ? `${head.vary}, Accept-Encoding` : 'Accept-Encoding'
      if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
        const key = `${req.headers.host} ${answer.status} ${url.pathname}`
        const kept = packed.get(key) ?? Bun.gzipSync(bytes)
        // the paths of pages are many and all the same file: only files are kept
        if (/\.[a-z0-9]+$/i.test(key)) packed.set(key, kept)
        bytes = kept
        head['content-encoding'] = 'gzip'
      }
    }
    res.writeHead(answer.status, { ...head, 'content-length': String(bytes.length) }).end(bytes)
  }

  async function passOn(to: Copies, what: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const copy = await to.next()
    const away = (reason: string) => {
      log('front.away', { what, reason })
      if (res.headersSent) return void res.destroy()
      res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(JSON.stringify({ error: { code: 'platform_unavailable', message: `The ${what} did not answer` } }))
    }
    if (!copy) return away('nobody is there')
    const upstream = askUpstream({ ...copy, method: req.method, path: req.url, headers: headFor(req) }, (answer) => {
      const head = Object.fromEntries(Object.entries(answer.headers).filter(([name, value]) => value !== undefined && !OF_THE_LINE.has(name))) as Record<string, string | string[]>
      res.writeHead(answer.statusCode ?? 502, head)
      // what is written in small pieces over a long time, such as the events of a page, goes on at once
      res.flushHeaders()
      pipeline(answer, res, () => {})
    })
    upstream.on('error', (err: NodeJS.ErrnoException) => {
      to.lost(copy.host)
      away(err.code ?? err.name)
    })
    res.on('close', () => upstream.destroy())
    pipeline(req, upstream, () => {})
  }

  const server = createServer({ cert: o.tls.cert, key: o.tls.key, keepAliveTimeout: KEPT_ALIVE_MS, requestTimeout: 0 }, (req, res) => {
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
    const { pathname } = new URL(req.url ?? '/', 'https://x')
    if (host === o.names.storage) return void passOn(storage, 'object storage', req, res)
    if (isPlatforms(host, pathname)) return void passOn(platform, 'platform', req, res)
    const from = sites.get(host)
    if (!from) return plain(res, 421, 'This machine does not answer for that name.')
    serve(from.folder, from.site, req, res).catch((err) => {
      log('front.failed', { reason: err instanceof Error ? err.message.slice(0, 200) : 'unknown' })
      if (!res.headersSent) plain(res, 500, 'This did not work.')
      else res.destroy()
    })
  })

  // a WebSocket, also one that the platform refuses: the bytes of both sides as they come
  server.on('upgrade', async (req: IncomingMessage, socket: Socket, rest: Buffer) => {
    socket.on('error', () => {})
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
    const copy = isPlatforms(host, new URL(req.url ?? '/', 'https://x').pathname) ? await platform.next() : null
    if (!copy) return void socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    if (socket.destroyed) return
    const onwards = connect(copy.port, copy.host, () => {
      const head = Object.entries(headFor(req, true)).flatMap(([name, value]) => [value].flat().map((one) => `${name}: ${one}`))
      onwards.write(`${req.method} ${req.url} HTTP/1.1\r\n${head.join('\r\n')}\r\n\r\n`)
      if (rest.length > 0) onwards.write(rest)
      onwards.pipe(socket)
      socket.pipe(onwards)
    })
    onwards.setNoDelay(true)
    for (const one of [onwards, socket]) open.add(one)
    const end = () => {
      for (const one of [onwards, socket]) { one.destroy(); open.delete(one) }
    }
    onwards.on('close', end).on('error', () => {
      if (onwards.bytesRead === 0) platform.lost(copy.host)
      end()
    })
    socket.on('close', end).on('error', end)
  })

  const listen = (one: ReturnType<typeof createPlainServer> | typeof server, port: number) =>
    new Promise<number>((resolve, reject) => one.once('error', reject).listen(port, o.hostname ?? '0.0.0.0', () => resolve((one.address() as AddressInfo).port)))
  const port = await listen(server, o.port)
  const plainServer = o.plainPort === null ? null : createPlainServer((req, res) => {
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
    const known = [o.names.app, o.names.frames, o.names.storage].includes(host) || isPreview(host) ? host : o.names.app
    plain(res, 308, 'https', { location: `https://${known}${req.url?.startsWith('/') ? req.url : '/'}` })
  })
  const plainPort = plainServer ? await listen(plainServer, o.plainPort!) : null
  log('front.listens', { port, plain: plainPort, app: o.names.app })

  return {
    port,
    plainPort,
    async stop() {
      platform.stop()
      storage.stop()
      for (const one of open) one.destroy()
      server.closeAllConnections()
      plainServer?.closeAllConnections()
      await Promise.all([server, plainServer].map((one) => one && new Promise<void>((resolve) => one.close(() => resolve()))))
    },
  }
}
