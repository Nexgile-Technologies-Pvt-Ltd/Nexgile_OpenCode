/**
 * Where the Runtime of the tests calls a program back: `https://localhost:<port>/<path>`, with a certificate of an authority that this Runtime trusts,
 * because every such call goes to a certificate. It keeps each call, and hands it on to a program that listens on this machine without one, as the
 * front of a company does it.
 */
import { join } from 'node:path'
import { authorityIn, certificateFor } from '../../infra/dev/authority.ts'
import { MEMORIES_FOLDER } from '../agents-dev.ts'

export interface Call {
  path: string
  headers: Record<string, string>
  body: string
  /** In seconds. */
  now: number
}
export interface Receiver {
  /** `https://localhost:<port>` */
  address: string
  calls: Call[]
  /** What comes below this path goes on to a program at this port. */
  passOn(path: string, port: number): void
  /** The program is gone. What still comes is taken, because a host that takes nothing is called less and less. */
  passNoMore(path: string): void
  end(): Promise<void>
}

/** `folder`: where the files of `agents:dev` are. `port`: the one that an administrator has allowed there with its host. */
export function startReceiver({ folder, receiverPort: port }: { folder: string; receiverPort: number }): Receiver {
  const { cert, key } = certificateFor(authorityIn(join(folder, MEMORIES_FOLDER), 'Made-up memory services of the local stack'), ['localhost'])
  const calls: Call[] = []
  const ports = new Map<string, number>()
  const server = Bun.serve({
    port, hostname: '127.0.0.1', tls: { cert, key },
    async fetch(request) {
      const { pathname: path, search } = new URL(request.url)
      const [body, headers] = [await request.text(), Object.fromEntries(request.headers)]
      calls.push({ path, headers, body, now: Math.floor(Date.now() / 1000) })
      const to = [...ports].find(([begins]) => path.startsWith(begins))?.[1]
      if (to === undefined) return new Response(null, { status: 204 })
      const { host: _, connection: __, ...rest } = headers
      return await fetch(`http://127.0.0.1:${to}${path}${search}`, { method: request.method, headers: rest, body }).catch(() => new Response(null, { status: 502 }))
    },
  })
  return { address: `https://localhost:${port}`, calls, passOn: (path, to) => void ports.set(path, to), passNoMore: (path) => void ports.delete(path), end: () => server.stop(true) }
}
