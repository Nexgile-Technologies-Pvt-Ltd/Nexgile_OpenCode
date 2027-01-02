/**
 * The runner connection of a cloud workspace page (WEB-05): `WsRpcClient` with its reconnect and replay
 * (`reconnectClientId`/`lastSeq`), plus two things the page needs and the client does not have:
 *
 * - **Offline**: the `offline` event ends the connection at once (its own `close` can come minutes later, and until then
 *   the page looked as if all was well while nothing it sent arrived). While `navigator.onLine` is false no connection is
 *   attempted; the attempt the client's backoff asked for waits for the `online` event, which reconnects at once.
 * - **Hold**: while the page asks the platform what a close means (or shows a state that needs the person, such as
 *   a failed workspace or the error screen), attempts wait; `release()` lets the one that waited go.
 *
 * Both work by overriding `connect()`, which every attempt goes through (the first, the client's backoff timer,
 * `reconnectNow`, and a call made while nothing is connected).
 */
import { WsRpcClient, type WsRpcClientOptions } from '@nexgile/app-ui/transport/client'
import { OFFLINE_CLOSE_REASON, RESTING_CLOSE_REASON } from '@nexgile/shared/protocol'

/** Where the client learns whether the browser is online (the page's `navigator` and `window` by default). */
export interface OnlineSource {
  online(): boolean
  /** Calls `listener` on each `online` event; returns the unsubscribe. */
  onOnline(listener: () => void): () => void
  /** The same for each `offline` event. */
  onOffline(listener: () => void): () => void
}

function onWindow(event: 'online' | 'offline', listener: () => void): () => void {
  window.addEventListener(event, listener)
  return () => window.removeEventListener(event, listener)
}

export function browserOnline(): OnlineSource {
  return {
    online: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    onOnline: listener => onWindow('online', listener),
    onOffline: listener => onWindow('offline', listener),
  }
}

export class CloudRpcClient extends WsRpcClient {
  private holds = 0
  /** An attempt was asked for while held or offline. */
  private waiting = false
  private dead = false
  private readonly stopOnline: () => void
  private readonly stopOffline: () => void

  constructor(url: string, options: WsRpcClientOptions | undefined, private readonly source: OnlineSource = browserOnline()) {
    super(url, options)
    this.stopOnline = source.onOnline(() => {
      if (this.dead || this.holds > 0) return
      // Back online: try at once, not at the end of the backoff the offline attempts built up
      if (this.waiting || !this.isConnected) {
        this.waiting = false
        this.reconnectNow()
      }
    })
    this.stopOffline = source.onOffline(() => this.loseConnection(OFFLINE_CLOSE_REASON))
  }

  override connect(): void {
    if (this.dead) return
    if (this.holds > 0 || !this.source.online()) {
      this.waiting = true
      return
    }
    this.waiting = false
    super.connect()
  }

  /** Attempts wait until `release()`. Holds nest. */
  hold(): void {
    this.holds += 1
  }

  /** Detach a held socket synchronously. A slow close handshake must not
   * strand the editor if the person comes back before the gateway replies. */
  pauseSocket(): void {
    if (!this.held || !this.isConnected || this.dead) return
    this.loseConnection(RESTING_CLOSE_REASON)
    // Save replay state and replace the normal backoff with an attempt
    // waiting for release(), without opening a socket while held.
    this.reconnectNow()
  }

  /** Ends one hold; the last one lets an attempt that waited go now. */
  release(): void {
    if (this.holds === 0) return
    this.holds -= 1
    if (this.holds === 0 && this.waiting) this.connect()
  }

  get held(): boolean {
    return this.holds > 0
  }

  /** An attempt is waiting for `release()` or the `online` event. */
  get waitingToConnect(): boolean {
    return this.waiting
  }

  override destroy(): void {
    this.dead = true
    this.waiting = false
    this.stopOnline()
    this.stopOffline()
    super.destroy()
  }
}
