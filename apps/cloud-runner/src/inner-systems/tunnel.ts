/**
 * MCH-12 (#2337): one connection of a program to a system in the company's network, over a WebSocket to platform-api, which joins it with the
 * relay's (`SYSTEMS_TUNNEL_PATH`; `@nexgile/tunnel` says what is spoken). It settles once the system answered.
 */
import { SYSTEMS_TUNNEL_PATH, type SystemOpen } from '@nexgile/platform-client/internal'
import { TUNNEL_LIMITS, TunnelFailed, TunnelStream } from '@nexgile/tunnel'

export interface SystemTunnelOptions {
  baseUrl: string
  token: () => string
  /** Pauses before the next try, when the platform is not reached at all (one of its copies stops, or is not there yet). */
  retryMs?: readonly number[]
  /** The platform gives up on a silent relay sooner than this. */
  openMs?: number
}

/**
 * The runner's own way out (RUN-09's gateway): `fetch` takes it by itself, a WebSocket of Bun only when it is told. It leaves it aside for the hosts of
 * `NO_PROXY`, as `fetch` does.
 */
const wayOut = (url: string, env: NodeJS.ProcessEnv = process.env): { proxy?: string } => {
  const proxy = url.startsWith('wss:') ? (env.HTTPS_PROXY ?? env.https_proxy) : (env.HTTP_PROXY ?? env.http_proxy)
  return proxy ? { proxy } : {}
}

export async function openSystemTunnel(o: SystemTunnelOptions, open: Omit<SystemOpen, 't'>): Promise<TunnelStream> {
  const pauses = o.retryMs ?? [250, 1000, 2000]
  for (let i = 0; ; i++) {
    const { stream, isReached } = begin(o, open)
    try {
      await stream.opened
      return stream
    } catch (error) {
      // Nothing of the program was sent before the system answered, so another try repeats nothing
      const pause = pauses[i]
      if (isReached() || pause === undefined) throw error
      await Bun.sleep(pause)
    }
  }
}

function begin(o: SystemTunnelOptions, open: Omit<SystemOpen, 't'>): { stream: TunnelStream; isReached(): boolean } {
  const url = `${o.baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws')}${SYSTEMS_TUNNEL_PATH}`
  const socket = new WebSocket(url, { headers: { authorization: `Bearer ${o.token()}` }, perMessageDeflate: false, ...wayOut(url) } as unknown as string[])
  socket.binaryType = 'arraybuffer'
  let isReached = false
  const stream = new TunnelStream({
    send: (message) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(message as string)
    },
    close: () => socket.close(),
  })
  // whoever has the stream hears of it by `opened`, or by its end
  stream.on('error', () => undefined)
  const timer = setTimeout(() => stream.destroy(new TunnelFailed('silent')), o.openMs ?? 45_000)
  void stream.opened.then(() => clearTimeout(timer), () => clearTimeout(timer))
  socket.addEventListener('open', () => {
    isReached = true
    socket.send(JSON.stringify({ t: 'open', ...open } satisfies SystemOpen))
  })
  socket.addEventListener('message', ({ data }) => stream.heard(typeof data === 'string' ? data : new Uint8Array(data as ArrayBuffer)))
  socket.addEventListener('close', () => stream.lost())
  socket.addEventListener('error', () => stream.lost())
  return { stream, isReached: () => isReached }
}

export { TUNNEL_LIMITS, TunnelFailed }
