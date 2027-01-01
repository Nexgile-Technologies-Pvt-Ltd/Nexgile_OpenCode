/**
 * What stands before a program in the walk with many at once (LST-4): it hands each request on as it came, `Host` and all. While `fails` is set it
 * answers itself, as an object store or a Git host does that has too much to do. With several programs behind it, it goes to the next one when one does
 * not take the connection, as a load balancer does. What changes something, and a call that waits, is never handed on twice.
 */
export interface Failure { status: number; headers?: Record<string, string>; body?: string }

/** Nobody took the request: it did not begin. Bun says it in one of these ways. */
export const isNotTaken = (error: unknown): boolean => ['ConnectionRefused', 'ECONNREFUSED', 'FailedToOpenSocket'].includes((error as { code?: string }).code ?? '')

/**
 * Whether the request may go over a connection that was used before. `fetch` sends it again on a new one when that connection breaks: when a program is
 * killed, the next one would take it. So what changes something, and a call that waits for minutes, gets a connection of its own.
 */
export const mayShare = (method: string, path: string): boolean => (method === 'GET' || method === 'HEAD') && !path.includes('waitFor=')

export interface WayOptions {
  /** Where it listens; without it, on a free port that only this machine reaches. */
  at?: { hostname: string; port: number }
  /** A word in the JSON answers, and what stands there for the one who asks: a server has another address inside a container. */
  instead?: readonly [string, string]
}

/** Hops that are of one connection only. */
const OF_THE_HOP = ['connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade']

export class Way {
  fails: Failure | null = null
  /** Requests that it answered itself. */
  failed = 0
  handed = 0
  private next = 0
  private readonly server: Bun.Server<undefined>

  constructor(private readonly behind: readonly string[], private readonly options: WayOptions = {}) {
    this.server = Bun.serve({ hostname: '127.0.0.1', port: 0, ...options.at, idleTimeout: 0, maxRequestBodySize: 512 * 1024 * 1024, fetch: request => this.hand(request) })
  }

  get address(): string {
    return `http://127.0.0.1:${this.server.port}`
  }

  hand = async (request: Request): Promise<Response> => {
    if (this.fails) {
      this.failed++
      return new Response(this.fails.body ?? null, { status: this.fails.status, headers: this.fails.headers })
    }
    this.handed++
    const { pathname, search } = new URL(request.url)
    const headers = new Headers(request.headers)
    const { instead } = this.options
    for (const name of instead ? [...OF_THE_HOP, 'accept-encoding'] : OF_THE_HOP) headers.delete(name)
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer()
    const from = this.next++
    for (let n = 0; n < this.behind.length; n++) {
      try {
        // what is packed stays packed, or its length would be a lie
        const answer = await fetch(`${this.behind[(from + n) % this.behind.length]}${pathname}${search}`, { method: request.method, headers, body, redirect: 'manual', decompress: false, keepalive: mayShare(request.method, search) })
        if (!instead || !answer.headers.get('content-type')?.includes('json')) return answer
        const own = new Headers(answer.headers)
        own.delete('content-length')
        return new Response((await answer.text()).replaceAll(...instead), { status: answer.status, headers: own })
      } catch (error) {
        if (!isNotTaken(error)) break
      }
    }
    return new Response('nobody is there', { status: 502 })
  }

  close = (): Promise<void> => this.server.stop(true)
}
