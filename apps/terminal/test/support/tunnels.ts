/** A made-up Nexgile Cloud with one workspace: its lines lead to ports of this computer, as `tunnel-line.ts` says it (CLI-4). */
import net from 'node:net'
import type { ServerWebSocket } from 'bun'
import type { CloudTunnel, CloudTunnelTarget, CloudWorkspaceList } from '@nexgile/shared/cloud/types'
import { readTunnelText, TUNNEL_CLOSED_WITH_NO, TUNNEL_LINE_PATH, TunnelHello, type TunnelNo, type TunnelWhat } from '@nexgile/platform-client/tunnel-line'
import { TunnelPipe } from '@nexgile/server-core/tunnels/pipe'
import type { CloudWay } from '../../src/cloud/place'
import type { Output } from '../../src/output'

export const ORG = '01936f3c-7a2b-7c4d-8e5f-60718293a4b1'
export const SHOP = '01936f3c-7a2b-7c4d-8e5f-60718293a4b2'

interface Way { pipe: TunnelPipe | null; to: CloudTunnelTarget | null }

export class MadeUpLines {
  /** Port of the workspace to a port of this computer. */
  readonly ports = new Map<number, { at: number; what?: TunnelWhat }>()
  /** What answers SSH there. */
  ssh: number | null = null
  hostKey = 'ssh-ed25519 AAAAhost'
  /** Said instead of a line. */
  no: TunnelNo | null = null
  /** The workspace starts first, for so long. */
  wakesMs = 0
  /** It does not run: a line starts it, unless it says that it does not want to. */
  sleeps = false
  /** What the platform says instead of a ticket. */
  refuses: Exclude<CloudTunnel, { state: 'open' }> | null = null
  /** Tickets that are over. */
  readonly used = new Set<string>()
  readonly asked: CloudTunnelTarget[] = []
  readonly hellos: TunnelHello[] = []
  readonly headers: Headers[] = []
  private server: ReturnType<typeof Bun.serve> | null = null
  private port = 0
  readonly open = new Set<ServerWebSocket<Way>>()
  list: CloudWorkspaceList = {
    state: 'ok', address: 'https://cloud.shop.test',
    organisations: [{ id: ORG, slug: 'acme', name: 'Acme', workspaces: [{ id: SHOP, name: 'shop-demo', state: 'running', role: 'owner', repositories: ['acme/shop'] }] }],
  }

  get address(): string { return `http://127.0.0.1:${this.port}` }

  start(): this {
    const self = this
    this.server = Bun.serve<Way>({
      port: this.port, hostname: '127.0.0.1',
      fetch(request, server) {
        self.headers.push(request.headers)
        if (new URL(request.url).pathname !== TUNNEL_LINE_PATH) return new Response('not found', { status: 404 })
        return server.upgrade(request, { data: { pipe: null, to: null } }) ? undefined : new Response('no', { status: 400 })
      },
      websocket: {
        open: (ws) => { self.open.add(ws) },
        message(ws, message) {
          if (ws.data.pipe) return ws.data.pipe.hear(message)
          const hello = typeof message === 'string' ? readTunnelText(TunnelHello, message) : null
          if (!hello) return ws.close(TUNNEL_CLOSED_WITH_NO)
          self.hellos.push(hello)
          void self.lead(ws, hello)
        },
        close(ws) {
          self.open.delete(ws)
          ws.data.pipe?.close()
        },
      },
    })
    this.port = this.server.port!
    return this
  }

  private async lead(ws: ServerWebSocket<Way>, { ticket, look, wake = true }: TunnelHello): Promise<void> {
    const say = (message: unknown) => ws.sendText(JSON.stringify(message))
    const refuse = (why: TunnelNo) => {
      say({ t: 'no', why })
      ws.close(TUNNEL_CLOSED_WITH_NO, why)
    }
    if (this.sleeps && !wake) return refuse('asleep')
    this.sleeps = false
    if (this.wakesMs > 0) {
      for (let i = 0; i < 3; i++) {
        say({ t: 'waking' })
        await Bun.sleep(this.wakesMs / 3)
      }
    }
    if (this.no) return refuse(this.no)
    if (this.used.has(ticket)) return refuse('ticket')
    const to = JSON.parse(ticket.slice(ticket.indexOf(' ') + 1)) as CloudTunnelTarget
    const at = to.kind === 'ssh' ? this.ssh : this.ports.get(to.port)?.at ?? null
    if (at === null) return refuse('nothing_there')
    const stream = net.connect({ port: at, host: '127.0.0.1', allowHalfOpen: true })
    stream.on('error', () => {})
    if (!(await new Promise<boolean>((resolve) => stream.once('connect', () => resolve(true)).once('error', () => resolve(false))))) return refuse('nothing_there')
    const what = to.kind === 'port' ? this.ports.get(to.port)?.what : undefined
    say({ t: 'open', ...(to.kind === 'ssh' && { hostKey: this.hostKey, user: 'nexgile' }), ...(what && { what }) })
    if (look) {
      stream.destroy()
      return ws.close(1000)
    }
    ws.data.pipe = new TunnelPipe({ stream, send: (message) => void ws.send(message), onEnd: () => ws.close(1000) })
  }

  /** Every line ends, as when a right was lost (`why`) or the machine went away. */
  cut(why?: TunnelNo): void {
    for (const ws of this.open) {
      if (why) {
        ws.sendText(JSON.stringify({ t: 'no', why }))
        ws.close(TUNNEL_CLOSED_WITH_NO, why)
      } else ws.terminate()
    }
  }

  /** The platform is away; `start` brings it back at the same address. */
  async stop(): Promise<void> {
    await this.server?.stop(true)
    this.server = null
  }

  readonly way: CloudWay = {
    workspaces: async () => this.list,
    ticket: async (at, to) => {
      this.asked.push(to)
      if (this.refuses) return this.refuses
      if (!this.server) return { state: 'unreachable', address: this.address }
      return { state: 'open', address: this.address, ticket: `${this.asked.length}-${'x'.repeat(40)} ${JSON.stringify(to)}`, seconds: 120, workspace: { id: at.workspaceId, name: 'shop-demo' } }
    },
  }
}

/** What a command writes. */
export function paper(): Output & { text(): string; said: string[]; written: string[] } {
  const [said, written]: [string[], string[]] = [[], []]
  return {
    said, written, cells: 80, isTerminal: false,
    out: (text) => void written.push(text),
    note: (text) => void said.push(text),
    lines: (lines) => written.push(...lines.map((line) => line.map((piece) => piece.text).join(''))),
    text: () => [...written, ...said].join('\n'),
  }
}

/** A program that listens, such as a database: it answers each word with the same one, and ends when the other side does. */
export async function echo(words = ''): Promise<{ port: number; server: net.Server; close(): void }> {
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on('error', () => {})
    if (words) socket.write(words)
    socket.pipe(socket)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as net.AddressInfo).port, server, close: () => server.close() }
}

export async function freePort(): Promise<number> {
  const { port, server } = await echo()
  await new Promise((resolve) => server.close(resolve))
  return port
}

export async function until(holds: () => boolean, ms = 8_000): Promise<void> {
  for (const end = Date.now() + ms; !holds();) {
    if (Date.now() > end) throw new Error('it did not happen')
    await Bun.sleep(10)
  }
}
