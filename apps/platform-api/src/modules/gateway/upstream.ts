/**
 * The gateway's connection to a runner (PLT-08 step 4): a client WebSocket to the provider's `rpcUrl`, opened within
 * a time limit. A `wss://` URL is checked against the CA of RUNNER_TLS_CA_FILE (PLT-15 step 8) with
 * `rejectUnauthorized: true`; the check is never turned off. `ws://` is what the Docker and fake providers give in
 * development and test.
 *
 * While a runner instance is warming up (less than RUNNER_WARMUP_MS since it became ready: its RPC listener opens
 * about a second after `/health` answers), a connection closed before it opened is tried again with a backoff of
 * 100 ms doubling to 1 s, within the same time limit (as PLT-15's `callRunner` does).
 */
import { proxyTo } from '../runners/provider.ts'
import { caFileReader } from '../runners/tls-ca-file.ts'

export class UpstreamError extends Error {
  constructor(
    readonly reason: 'timeout' | 'refused' | 'endpoint_invalid' | 'tls_ca_unreadable',
    message: string,
    readonly closeCode: number | null = null,
  ) {
    super(message)
    this.name = 'UpstreamError'
  }
}

export interface UpstreamHandlers {
  onMessage(data: string | Buffer): void
  onClose(code: number, reason: string): void
}

export interface Upstream {
  send(text: string): void
  /** Bytes queued toward the runner and not yet written to the socket. */
  readonly bufferedAmount: number
  close(code: number, reason: string): void
  readonly closed: boolean
}

export interface UpstreamOptions {
  /** The CA text for `wss://` (RUNNER_TLS_CA_FILE), or null for the system's roots. */
  tlsCa: string | null
  /** RUNNER_DIAL_PROXY: an HTTP proxy of this machine the connection is opened through (a developer's machine); null or absent: none. */
  proxy?: string | null
  /** OPS-04: the W3C `traceparent` header the upgrade sends, so the runner continues the connection's trace. */
  traceparent?: string
  /** The whole time to open, retries included. */
  timeoutMs: number
  /** True while the runner instance is warming up: a connection closed before it opened is tried again. */
  warmingUp(): boolean
  handlers: UpstreamHandlers
}

const RETRY_FIRST_MS = 100
const RETRY_MAX_MS = 1_000

/**
 * Reads RUNNER_TLS_CA_FILE (null when unset), and again whenever it changes, so a rotated CA is trusted from the next
 * upstream on without a restart (runners/tls-ca-file.ts); throws `tls_ca_unreadable` when it cannot be read.
 */
export function tlsCaReader(file: string | null): () => string | null {
  return caFileReader(file, () => new UpstreamError('tls_ca_unreadable', `RUNNER_TLS_CA_FILE cannot be read: ${file}`))
}

function openOnce(url: string, o: UpstreamOptions, deadline: number): Promise<Upstream> {
  return new Promise<Upstream>((resolve, reject) => {
    const secure = url.startsWith('wss://')
    // Bun's WebSocket takes TLS options and headers as a second argument (not in the DOM type).
    const init = {
      ...(secure ? { tls: { ...(o.tlsCa !== null ? { ca: o.tlsCa } : {}), rejectUnauthorized: true } } : {}),
      ...(o.traceparent ? { headers: { traceparent: o.traceparent } } : {}),
      ...proxyTo(url, o.proxy),
    }
    const socket = Object.keys(init).length > 0 ? new (WebSocket as unknown as new (u: string, options: unknown) => WebSocket)(url, init) : new WebSocket(url)
    // Bun's own binary type: messages arrive as Buffer
    ;(socket as unknown as { binaryType: string }).binaryType = 'nodebuffer'
    let opened = false
    let closed = false
    const timer = setTimeout(
      () => {
        if (opened) return
        closed = true
        try {
          socket.close()
        } catch {
          // not open yet
        }
        reject(new UpstreamError('timeout', 'The runner did not open the connection in time'))
      },
      Math.max(1, deadline - Date.now()),
    )
    const upstream: Upstream = {
      send(text) {
        if (!closed) socket.send(text)
      },
      get bufferedAmount() {
        return socket.bufferedAmount
      },
      close(code, reason) {
        if (closed) return
        closed = true
        try {
          socket.close(code, reason)
        } catch {
          // already closing
        }
      },
      get closed() {
        return closed
      },
    }
    socket.onopen = () => {
      if (closed) return
      opened = true
      clearTimeout(timer)
      resolve(upstream)
    }
    socket.onmessage = (event) => {
      if (opened && !closed) o.handlers.onMessage(event.data as string | Buffer)
    }
    socket.onclose = (event) => {
      const wasClosed = closed
      closed = true
      clearTimeout(timer)
      if (!opened) {
        if (!wasClosed) reject(new UpstreamError('refused', 'The runner closed the connection before it opened', event.code))
        return
      }
      o.handlers.onClose(event.code, event.reason)
    }
    socket.onerror = () => {
      // the close event follows
    }
  })
}

/** Opens the connection (see the module comment); rejects with `UpstreamError`. */
export async function openUpstream(url: string, o: UpstreamOptions): Promise<Upstream> {
  if (!url.startsWith('ws://') && !url.startsWith('wss://')) throw new UpstreamError('endpoint_invalid', 'The runner endpoint is not a WebSocket URL')
  const deadline = Date.now() + o.timeoutMs
  let delay = RETRY_FIRST_MS
  for (;;) {
    try {
      return await openOnce(url, o, deadline)
    } catch (err) {
      if (!(err instanceof UpstreamError) || err.reason !== 'refused' || !o.warmingUp()) throw err
    }
    const left = deadline - Date.now()
    if (left <= delay) throw new UpstreamError('timeout', 'The runner did not open its connection in time (still warming up)')
    await new Promise((r) => setTimeout(r, delay))
    delay = Math.min(delay * 2, RETRY_MAX_MS)
  }
}
