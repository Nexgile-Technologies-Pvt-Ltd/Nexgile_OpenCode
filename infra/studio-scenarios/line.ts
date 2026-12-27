/** A line to a service that a scenario can break: to a database, a business system, a model or Studio. The service itself knows nothing of it. */
import { connect, createServer, type Server, type Socket } from 'node:net'

const HOST = '127.0.0.1'
const listenAt = (server: Server, port: number): Promise<void> => new Promise((resolve, reject) => void server.once('error', reject).listen(port, HOST, resolve))
/**
 * Lets a server listen at a port that is free, and stays free for it while it is away. The system gives its own numbers, from 32768 on, to
 * whatever opens a connection, so a program that is started again could find its port taken.
 */
export async function listenSomewhere(server: Server): Promise<number> {
  for (let tries = 0; ; tries++) {
    const port = 20_000 + Math.floor(Math.random() * 12_000)
    try {
      await listenAt(server, port)
      return port
    } catch (error) {
      if (tries === 50 || (error as { code?: string }).code !== 'EADDRINUSE') throw error
    }
  }
}

export class Line {
  readonly #open = new Set<Socket>()
  #server: Server | null = null
  #isSilent = false
  port = 0
  private constructor(readonly target: number) {}

  static async to(target: number): Promise<Line> {
    const line = new Line(target)
    await line.#listen()
    return line
  }

  async #listen(): Promise<void> {
    const server = createServer((socket) => this.#enter(socket))
    if (this.port === 0) this.port = await listenSomewhere(server)
    else await listenAt(server, this.port)
    this.#server = server
  }
  #enter(socket: Socket): void {
    this.#open.add(socket)
    socket.on('error', () => {}).on('close', () => this.#open.delete(socket))
    // what is said into a silent line is lost, and nobody hears of it
    if (this.#isSilent) return void socket.resume()
    const other = connect(this.target, HOST)
    other.on('error', () => {}).on('close', () => socket.destroy())
    socket.on('close', () => other.destroy())
    socket.pipe(other).pipe(socket)
  }
  #cut(): void {
    for (const socket of this.#open) socket.destroy()
  }

  /** As when the service is started again: whoever talks to it is cut off, and until it is back it takes no connection. */
  async goneFor(ms: number, meanwhile: () => Promise<unknown> = async () => {}): Promise<void> {
    const closed = new Promise((resolve) => this.#server!.close(resolve))
    this.#cut()
    await closed
    this.#server = null
    try {
      await Promise.all([Bun.sleep(ms), meanwhile()])
    } finally {
      await this.#listen()
    }
  }
  /** As when the service hangs: it takes each connection and never says a word. Whoever still waits when it is over is cut off. */
  async silentFor(ms: number): Promise<void> {
    this.#cut()
    this.#isSilent = true
    await Bun.sleep(ms)
    this.#isSilent = false
    this.#cut()
  }
  async close(): Promise<void> {
    const server = this.#server
    this.#cut()
    if (server) await new Promise((resolve) => server.close(resolve))
  }
}

/** Gives the work a line, and takes it away again. */
export async function withLine<T>(target: number, work: (line: Line) => Promise<T>): Promise<T> {
  const line = await Line.to(target)
  try {
    return await work(line)
  } finally {
    await line.close()
  }
}

/** What a service in trouble answers with, besides nothing at all. */
const TROUBLES: Record<string, (well: () => Promise<Response>) => Promise<Response>> = {
  'error 500': async () => new Response('{"error":{"message":"internal error"}}', { status: 500 }),
  'too many calls': async () => new Response('{"error":{"message":"slow down"}}', { status: 429, headers: { 'retry-after': '1' } }),
  'a page of the proxy': async () => new Response('<html><body><h1>503 Service Unavailable</h1></body></html>', { status: 503, headers: { 'content-type': 'text/html' } }),
  'a slow answer': async (well) => (await Bun.sleep(4_000), well()),
  'half an answer': async (well) => {
    const answer = await well(), whole = new Uint8Array(await answer.arrayBuffer())
    return new Response(whole.slice(0, whole.length >> 1), { headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' } })
  },
  'a page with a good status': async () => new Response('<html><body>Please sign in to the network</body></html>', { headers: { 'content-type': 'text/html' } }),
}
/** Stands before a service that is spoken to over HTTP, and answers in its place each time that `isBad` says so, with one trouble after the other. */
export async function withTroubles<T>(target: number, isBad: (count: number) => boolean, work: (port: number, seen: Map<string, number>) => Promise<T>): Promise<T> {
  const seen = new Map<string, number>(), kinds = Object.keys(TROUBLES)
  let count = 0, bad = 0
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 60,
    async fetch(request) {
      const { pathname, search } = new URL(request.url), body = await request.arrayBuffer()
      const well = async () => {
        const answer = await fetch(`http://127.0.0.1:${target}${pathname}${search}`, { method: request.method, headers: { 'content-type': request.headers.get('content-type') ?? 'application/json' }, ...(body.byteLength > 0 && { body }) })
        return new Response(await answer.arrayBuffer(), { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/json' } })
      }
      if (!isBad(++count)) return well()
      const kind = kinds[bad++ % kinds.length]!
      seen.set(kind, (seen.get(kind) ?? 0) + 1)
      return TROUBLES[kind]!(well)
    },
  })
  try {
    return await work(server.port!, seen)
  } finally {
    await server.stop(true)
  }
}
