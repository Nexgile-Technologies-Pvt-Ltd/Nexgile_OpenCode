/**
 * One browser-like connection to a workspace through the runner gateway (PLT-08), for OPS-08's L2 and L3: the upgrade
 * with the session cookie and the web origin (PLT-08's `RawWs`, which reads a refused upgrade's answer), the handshake,
 * requests by id (`invoke`), and the runner's push events (`on`). The envelopes go through the transport's own codec
 * (`serializeEnvelope`), as the web app's client does. A close the driver did not ask for is counted as unexpected.
 */
import { gatewayCloseInfo, workspaceRpcUrl } from '@nexgile/platform-client'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { isRefused, RawWs, type WsClose } from '../../../apps/platform-api/scripts/lib/raw-ws.ts'
import { deserializeEnvelope, serializeEnvelope } from '../../../packages/server-core/src/transport/codec.ts'

export class GatewayRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`the gateway refused the upgrade: HTTP ${status} ${code}`)
  }
}

export class RpcError extends Error {
  constructor(
    readonly channel: string,
    readonly code: string,
    message: string,
  ) {
    super(`${channel}: ${code} ${message}`.trim())
  }
}

/**
 * The gateway closed the connection before the handshake answered: 4101 `workspace_starting` (the wake goes on; try
 * again), 4102 `workspace_unavailable` with its reason (`workspace_capacity` at the cap, OPS-13), and the like.
 */
export class GatewayClosed extends Error {
  constructor(readonly close: WsClose) {
    super(`the gateway closed the connection before the handshake: ${describeGatewayClose(close)}`)
  }
}

/** `4106 session_ended` and the like. */
export const describeGatewayClose = (close: WsClose) => {
  const info = gatewayCloseInfo(close.code)
  return info ? `${close.code} ${info.key}` : `${close.code}${close.reason ? ` ${close.reason}` : ''}`
}

interface Pending {
  channel: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface GatewayOpenOptions {
  /** The web origin (`http://localhost:5180`), sent as `Origin`. */
  base: string
  orgId: string
  workspaceId: string
  /** The `Cookie` header with the session cookie. */
  cookie: string
  timeoutMs?: number
  /** How long the connection may take until its handshake is answered (default `timeoutMs`). */
  openTimeoutMs?: number
  /** Called once when the connection closes without `close()` having been called. */
  onUnexpectedClose?: (close: WsClose) => void
}

export class GatewayRpc {
  private readonly pending = new Map<string, Pending>()
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  private closing = false
  private seq = 0
  /** The channels the runner registered (`handshake_ack.registeredChannels`). */
  registered: string[] = []

  private constructor(
    private readonly ws: RawWs,
    private readonly timeoutMs: number,
  ) {}

  static async open(options: GatewayOpenOptions): Promise<GatewayRpc> {
    const timeoutMs = options.timeoutMs ?? 30_000
    const openTimeoutMs = options.openTimeoutMs ?? timeoutMs
    const url = workspaceRpcUrl(options.base, options.orgId, options.workspaceId)
    const opened = await RawWs.open(url, { headers: { Origin: new URL(options.base).origin, Cookie: options.cookie, 'User-Agent': 'nexgile-load' }, timeoutMs: openTimeoutMs })
    if (isRefused(opened)) {
      let code = ''
      try {
        code = (JSON.parse(opened.body) as { error?: { code?: string } }).error?.code ?? ''
      } catch {
        // not JSON
      }
      throw new GatewayRefused(opened.status, code)
    }
    const rpc = new GatewayRpc(opened, timeoutMs)
    let ack: { registeredChannels?: unknown }
    try {
      ack = await rpc.handshake(openTimeoutMs)
    } catch (error) {
      if (opened.closed) throw new GatewayClosed(opened.closed)
      await rpc.close()
      throw error
    }
    rpc.registered = Array.isArray(ack.registeredChannels) ? (ack.registeredChannels as string[]) : []
    // Messages that arrived after the ack, before onMessage was set; from now on each is handled as it arrives and
    // RawWs's list is emptied, so a long run (L5's 24 hours) does not keep every message
    const ackAt = opened.messages.findIndex((t) => t.includes('"handshake_ack"'))
    const early = opened.messages.slice(ackAt + 1)
    opened.messages.length = 0
    opened.onMessage = (text) => {
      opened.messages.length = 0
      rpc.onText(text)
    }
    for (const text of early) rpc.onText(text)
    void opened.waitClose(24 * 3600_000).then((close) => {
      if (!close) return
      for (const [, p] of rpc.pending) {
        clearTimeout(p.timer)
        p.reject(new Error(`closed ${describeGatewayClose(close)} while waiting for ${p.channel}`))
      }
      rpc.pending.clear()
      if (!rpc.closing) options.onUnexpectedClose?.(close)
    })
    return rpc
  }

  private async handshake(timeoutMs: number): Promise<{ registeredChannels?: unknown }> {
    const id = `load-handshake-${crypto.randomUUID()}`
    this.ws.send(serializeEnvelope({ id, type: 'handshake', protocolVersion: PROTOCOL_VERSION, clientCapabilities: [] } as never))
    const ack = await this.ws.until((m) => m?.type === 'handshake_ack' || m?.type === 'error', timeoutMs)
    if (ack.type !== 'handshake_ack') throw new RpcError('handshake', ack.error?.code ?? 'error', ack.error?.message ?? '')
    return ack
  }

  private onText(text: string): void {
    let envelope: { id?: string; type?: string; channel?: string; args?: unknown[]; result?: unknown; error?: { code?: string; message?: string } }
    try {
      envelope = deserializeEnvelope(text) as typeof envelope
    } catch {
      return
    }
    if ((envelope.type === 'response' || envelope.type === 'error') && envelope.id) {
      const p = this.pending.get(envelope.id)
      if (!p) return
      this.pending.delete(envelope.id)
      clearTimeout(p.timer)
      if (envelope.error) p.reject(new RpcError(p.channel, envelope.error.code ?? 'error', envelope.error.message ?? ''))
      else p.resolve(envelope.result)
    } else if (envelope.type === 'event' && envelope.channel) {
      for (const listener of this.listeners.get(envelope.channel) ?? []) {
        try {
          listener(...(envelope.args ?? []))
        } catch {
          // a listener's error is not the connection's
        }
      }
    }
  }

  /** Calls `channel` with `args`; rejects with `RpcError` on an error answer, or after the timeout. */
  invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    if (this.ws.closed) return Promise.reject(new Error(`closed ${describeGatewayClose(this.ws.closed)}`))
    const id = `load-${++this.seq}-${crypto.randomUUID()}`
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${channel}: no answer within ${this.timeoutMs} ms`))
      }, this.timeoutMs)
      this.pending.set(id, { channel, resolve: resolve as (v: unknown) => void, reject, timer })
      this.ws.send(serializeEnvelope({ id, type: 'request', channel, args } as never))
    })
  }

  /** Listens to the runner's pushes on `channel`; answers the function that stops listening. */
  on(channel: string, listener: (...args: unknown[]) => void): () => void {
    const set = this.listeners.get(channel) ?? new Set()
    set.add(listener)
    this.listeners.set(channel, set)
    return () => set.delete(listener)
  }

  get closed(): WsClose | null {
    return this.ws.closed
  }

  async close(): Promise<void> {
    this.closing = true
    if (!this.ws.closed) {
      this.ws.close(1000)
      await this.ws.waitClose(3_000)
    }
    this.ws.destroy()
  }
}
