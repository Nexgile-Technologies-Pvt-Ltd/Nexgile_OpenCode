/**
 * A browser tab's runner connection that comes back by itself (OPS-08's L8): the gateway connection of `driver/gateway.ts`,
 * reopened after an unexpected close as the web app does (WEB-05's close handling, apps/web/src/host/connectors/
 * close-codes.ts): at once after 4103 `runner_disconnected`, 4107 and 4108; after `retryMs` for 4101
 * `workspace_starting`, a close without a code (1006, the instance died) and a refused or failed upgrade (the API is
 * down); never after a close that ends the tab (4104 protocol violation, 4106 session ended), which is recorded.
 * The retry is a fixed `retryMs` (1 s, the web client's shortest), so the time measured is the platform's, not a
 * backoff's. An attempt that nobody answers is given up after 10 s, as the web client's (`connectTimeout` of
 * packages/server-core/src/transport/client.ts).
 *
 * Each drop is kept: when, why, and when the tab had a working connection again (a handshake answered).
 */
import { gatewayCloseInfo } from '@nexgile/platform-client'
import type { WsClose } from '../../../apps/platform-api/scripts/lib/raw-ws.ts'
import { describeGatewayClose, GatewayClosed, GatewayRefused, GatewayRpc } from './gateway.ts'

export interface Drop {
  /** performance.now() of the close. */
  at: number
  close: string
  /** performance.now() of the next working connection; null while still down (or given up). */
  back: number | null
  attempts: number
  /** Why the tab stopped trying, when it did. */
  gaveUp?: string
}

export interface TabOptions {
  base: string
  orgId: string
  workspaceId: string
  cookie: string
  label: string
  retryMs?: number
  /** How long the tab keeps trying after a drop (default 5 minutes). */
  giveUpMs?: number
}

/** What the tab does after `close`: reopen at once, after the retry, or not at all. */
export function afterClose(close: WsClose): 'now' | 'retry' | 'stop' {
  const info = gatewayCloseInfo(close.code)
  if (!info) return 'retry'
  if (info.reconnect === 'now') return 'now'
  if (info.reconnect === 'backoff' || info.key === 'gateway_restarting' || info.key === 'rate_limited' || info.key === 'too_slow') return 'retry'
  // 4102 is the workspace's state, which this tab does not handle (L8's workspaces stay wanted running)
  if (info.key === 'workspace_unavailable') return 'retry'
  return 'stop'
}

const OPEN_TIMEOUT_MS = 10_000

export class Tab {
  rpc: GatewayRpc | null = null
  readonly drops: Drop[] = []
  private stopped = false
  private readonly retryMs: number
  private readonly giveUpMs: number

  constructor(readonly o: TabOptions) {
    this.retryMs = o.retryMs ?? 1_000
    this.giveUpMs = o.giveUpMs ?? 300_000
  }

  get connected(): boolean {
    return !!this.rpc && !this.rpc.closed
  }

  /** The current drop, while the tab is down. */
  get down(): Drop | null {
    const last = this.drops.at(-1)
    return last && last.back === null && !last.gaveUp ? last : null
  }

  private open(): Promise<GatewayRpc> {
    return GatewayRpc.open({ base: this.o.base, orgId: this.o.orgId, workspaceId: this.o.workspaceId, cookie: this.o.cookie, timeoutMs: 30_000, openTimeoutMs: OPEN_TIMEOUT_MS, onUnexpectedClose: (close) => this.onClose(close) })
  }

  /** The first connection; throws when it fails. */
  async connect(): Promise<void> {
    this.rpc = await this.open()
  }

  private onClose(close: WsClose): void {
    this.rpc = null
    if (this.stopped) return
    const drop: Drop = { at: performance.now(), close: describeGatewayClose(close), back: null, attempts: 0 }
    this.drops.push(drop)
    const next = afterClose(close)
    if (next === 'stop') {
      drop.gaveUp = `closed ${drop.close}`
      return
    }
    void this.reopen(drop, next === 'now' ? 0 : this.retryMs)
  }

  private async reopen(drop: Drop, firstWait: number): Promise<void> {
    let wait = firstWait
    while (!this.stopped) {
      if (wait > 0) await Bun.sleep(wait)
      if (this.stopped) return
      drop.attempts++
      try {
        const rpc = await this.open()
        if (this.stopped) {
          await rpc.close()
          return
        }
        this.rpc = rpc
        drop.back = performance.now()
        return
      } catch (error) {
        if (performance.now() - drop.at > this.giveUpMs) {
          drop.gaveUp = `not back after ${Math.round(this.giveUpMs / 1000)} s: ${error instanceof Error ? error.message : String(error)}`
          return
        }
        if (error instanceof GatewayClosed) {
          const next = afterClose(error.close)
          if (next === 'stop') {
            drop.gaveUp = `closed ${describeGatewayClose(error.close)}`
            return
          }
          wait = next === 'now' ? 0 : this.retryMs
        } else if (error instanceof GatewayRefused && (error.status === 401 || error.status === 403 || error.status === 404)) {
          drop.gaveUp = error.message
          return
        } else wait = this.retryMs
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true
    const rpc = this.rpc
    this.rpc = null
    await rpc?.close()
  }
}

/**
 * The drops that began in `[from, to)` (performance.now()), and how long each took to come back; `null` for one that
 * did not come back.
 */
export function dropsBetween(tabs: readonly Tab[], from: number, to: number): Array<{ tab: string; ms: number | null; close: string; attempts: number }> {
  const out: Array<{ tab: string; ms: number | null; close: string; attempts: number }> = []
  for (const t of tabs) for (const d of t.drops) if (d.at >= from && d.at < to) out.push({ tab: t.o.label, ms: d.back === null ? null : d.back - d.at, close: d.close, attempts: d.attempts })
  return out
}
