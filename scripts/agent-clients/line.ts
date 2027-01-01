/**
 * The line between a small library and the Runtime, for its tests: a port of this machine that hands each request on, and loses, breaks or answers
 * some of them by itself, as a bad network, a load balancer or a proxy does. It also speaks TLS with a certificate of an authority that nobody
 * knows, and there is a proxy that wants a name and a password.
 */
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, request, type Server, type ServerResponse } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { type AddressInfo, connect, type Socket } from 'node:net'
import { createCertificateDer, derToPem, newRsaKeyPair } from '../../infra/dev/certificates.ts'

export interface Fault {
  /** Which requests: a regular expression over `POST /api/v1/…`. Without it, all. */
  at?: string
  /** So many of them, and then no more. */
  times?: number
  /** After so many that went through. */
  skip?: number
  /**
   * `drop`: the Runtime hears nothing of it, and nobody answers. `lose`: the Runtime does it, and its answer gets lost. `once`: of each request, known
   * by its `Idempotency-Key`, the first try is lost, dropped or goes through, by chance that is the same every time.
   */
  do?: 'drop' | 'lose' | 'once'
  /** The request breaks after so many bytes of its body, or the answer after so many of its own. */
  cutRequest?: number
  cutAnswer?: number
  /** The answer comes in small parts over so many milliseconds, and breaks just before its end. */
  slowly?: number
  /** The line answers by itself. */
  status?: number
  headers?: Record<string, string>
  body?: unknown
}

export interface SeenRequest {
  method: string
  path: string
  headers: IncomingHttpHeaders
  /** What came back, or null when the line broke. */
  status: number | null
  at: number
}

export interface TestLine {
  address: string
  /** Each request that came. */
  seen: SeenRequest[]
  /** Nobody listens for so long. */
  away(ms: number): Promise<void>
  end(): Promise<void>
}

export async function startLine(to: string, faults: Fault[] = [], tls?: { cert: string; key: string }): Promise<TestLine> {
  const target = new URL(to)
  const seen: SeenRequest[] = []
  const met = faults.map(() => 0)
  const tried = new Set<string>()
  const open = new Set<Socket>()

  const faultOf = (method: string, path: string): Fault | null => {
    for (const [index, fault] of faults.entries()) {
      if (fault.at !== undefined && !new RegExp(fault.at).test(`${method} ${path}`)) continue
      const number = met[index]!++
      if (number >= (fault.skip ?? 0) && number < (fault.skip ?? 0) + (fault.times ?? Number.POSITIVE_INFINITY)) return fault
    }
    return null
  }
  /** What happens to the first try of a request: the same for the same name, and different ones for different names. */
  const chance = (headers: IncomingHttpHeaders): 'drop' | 'lose' | null => {
    const name = String(headers['idempotency-key'] ?? '')
    if (name === '' || tried.has(name)) return null
    tried.add(name)
    return (['lose', 'lose', 'drop', null] as const)[createHash('sha256').update(name).digest()[0]! % 4]!
  }

  const handle = (asked: IncomingMessage, answer: ServerResponse): void => {
    const [method, path] = [asked.method!, asked.url!]
    const one: SeenRequest = { method, path, headers: asked.headers, status: null, at: Date.now() }
    seen.push(one)
    const fault = faultOf(method, path)
    const does = fault?.do === 'once' ? chance(asked.headers) : (fault?.do ?? null)
    const cut = (): void => void asked.socket.destroy()
    if (fault?.status !== undefined) {
      asked.resume()
      one.status = fault.status
      const body = typeof fault.body === 'string' ? fault.body : JSON.stringify(fault.body ?? { error: { code: 'unavailable', message: 'The line said this.' } })
      return void answer.writeHead(fault.status, { 'content-type': typeof fault.body === 'string' ? 'text/html' : 'application/json', ...fault.headers }).end(body)
    }
    if (does === 'drop') return cut()
    const passed = request({ host: target.hostname, port: target.port, method, path: `${target.pathname.replace(/\/$/, '')}${path}`, headers: { ...asked.headers, host: target.host } })
    let had = 0
    asked.on('data', (bytes: Buffer) => {
      had += bytes.length
      if (fault?.cutRequest !== undefined && had >= fault.cutRequest) {
        passed.destroy()
        cut()
      } else if (!passed.write(bytes)) {
        asked.pause()
        passed.once('drain', () => asked.resume())
      }
    })
    asked.on('end', () => passed.end())
    passed.on('response', (came) => {
      if (does === 'lose') {
        came.resume()
        return void came.on('end', cut)
      }
      one.status = came.statusCode!
      answer.writeHead(came.statusCode!, came.headers)
      answer.flushHeaders()
      if (fault?.slowly !== undefined) {
        void came.toArray().then(async (all: Buffer[]) => {
          const bytes = Buffer.concat(all)
          for (let part = 0; part < 63 && !answer.destroyed; part++) {
            answer.write(bytes.subarray(Math.floor((part * bytes.length) / 64), Math.floor(((part + 1) * bytes.length) / 64)))
            await Bun.sleep(fault.slowly! / 63)
          }
          cut()
        }, cut)
        return
      }
      let gone = 0
      came.on('data', (bytes: Buffer) => {
        const left = (fault?.cutAnswer ?? Number.POSITIVE_INFINITY) - gone
        if (left <= 0) return
        gone += bytes.length
        answer.write(bytes.subarray(0, Math.min(bytes.length, left)))
        // what was written has to go out before the end
        if (bytes.length >= left) setTimeout(cut, 20)
      })
      came.on('end', () => answer.end())
      came.on('error', cut)
    })
    passed.on('error', cut)
    answer.on('close', () => passed.destroy())
  }

  let server: Server
  const listen = async (port: number): Promise<number> => {
    server = tls ? createTlsServer(tls, handle) : createServer(handle)
    server.on('connection', (socket: Socket) => {
      open.add(socket)
      socket.once('close', () => open.delete(socket))
      socket.on('error', () => {})
    })
    server.on('tlsClientError', () => {})
    server.requestTimeout = 0
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    return (server.address() as AddressInfo).port
  }
  const stop = async (): Promise<void> => {
    // a server that is closed already never says 'close' again
    if (!server.listening) return
    const closed = once(server, 'close')
    server.close()
    for (const socket of open) socket.destroy()
    await closed
  }
  // Below the numbers that a system gives out by itself (Linux from 32768, the others from 49152): while nobody listens, no program beside gets it.
  const free = async (tries = 50): Promise<number> => listen(20_000 + Math.floor(Math.random() * 12_000)).catch((error: unknown) => (tries > 0 ? free(tries - 1) : Promise.reject(error)))
  const port = await free()
  return {
    address: tls ? `https://localhost:${port}` : `http://127.0.0.1:${port}`,
    seen,
    async away(ms) {
      await stop()
      await new Promise((resolve) => setTimeout(resolve, ms))
      await listen(port)
    },
    end: stop,
  }
}

export interface TestProxy {
  /** Without a name and a password: `http://127.0.0.1:<port>`. */
  address: string
  /** Where it was asked to go. */
  went: string[]
  end(): Promise<void>
}

/** A proxy of a company, which lets nobody through who does not say the name and the password. */
/** Without a name it is open to everybody. */
export async function startProxy(name: string | null, password = ''): Promise<TestProxy> {
  const went: string[] = []
  const wanted = `Basic ${Buffer.from(`${name}:${password}`).toString('base64')}`
  const isRefused = ({ headers }: IncomingMessage): boolean => name !== null && headers['proxy-authorization'] !== wanted
  const open = new Set<Socket>()
  const server = createServer((asked, answer) => {
    if (isRefused(asked)) return void answer.writeHead(407, { 'proxy-authenticate': 'Basic realm="proxy"' }).end()
    const to = new URL(asked.url!)
    went.push(to.host)
    const { 'proxy-authorization': _, ...headers } = asked.headers
    const passed = request(to, { method: asked.method, headers }, (came) => came.pipe(answer.writeHead(came.statusCode!, came.headers)))
    passed.on('error', () => asked.socket.destroy())
    asked.pipe(passed)
  })
  server.on('connection', (socket: Socket) => {
    open.add(socket)
    socket.once('close', () => open.delete(socket))
    socket.on('error', () => {})
  })
  server.on('connect', (asked: IncomingMessage, here: Socket) => {
    if (isRefused(asked)) return void here.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="proxy"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    went.push(asked.url!)
    const [host, port] = asked.url!.split(':')
    const there = connect({ host: host === 'localhost' ? '127.0.0.1' : host!, port: Number(port) }, () => {
      here.write('HTTP/1.1 200 Connection established\r\n\r\n')
      here.pipe(there).pipe(here)
    })
    there.on('error', () => here.destroy())
    here.on('error', () => there.destroy())
    here.on('close', () => there.destroy())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    went,
    async end() {
      server.close()
      for (const socket of open) socket.destroy()
    },
  }
}

/** An authority of a company, and a certificate for `localhost` that it has signed. */
export function madeUpAuthority(): { ca: string; cert: string; key: string } {
  const [authority, pair] = [newRsaKeyPair(), newRsaKeyPair()]
  const day = 86_400_000
  const issuer = { commonName: 'Acme internal authority', organization: 'Acme', publicKey: authority.publicKey }
  const [notBefore, notAfter] = [new Date(Date.now() - day), new Date(Date.now() + 30 * day)]
  return {
    ca: derToPem(createCertificateDer({ ...issuer, signingKey: authority.privateKey, notBefore, notAfter, isCa: true })),
    cert: derToPem(createCertificateDer({ commonName: 'localhost', organization: 'Acme', publicKey: pair.publicKey, signingKey: authority.privateKey, issuer, notBefore, notAfter, isCa: false, dnsNames: ['localhost'] })),
    key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  }
}
