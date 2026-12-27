/**
 * Waiting for the runner connection's first answer (WEB-01): `connected`, or `failed` with the
 * reason the client gives (a refused token is the server's handshake error, `kind: 'auth'`).
 */
import type { TransportConnectionError, TransportConnectionState, WsRpcClient } from '@nexgile/app-ui/transport/client'

export class RunnerConnectionError extends Error {
  constructor(readonly state: TransportConnectionState) {
    super(state.lastError?.message ?? 'The runner connection failed')
    this.name = 'RunnerConnectionError'
  }
  get kind(): TransportConnectionError['kind'] | undefined {
    return this.state.lastError?.kind
  }
}

/**
 * Connects and resolves once the handshake is accepted; rejects on the first failure, except one that `passes`: then the
 * client's own next attempt counts.
 */
export function connectRunner(client: Pick<WsRpcClient, 'connect' | 'onConnectionStateChanged'>, passes: (state: TransportConnectionState) => boolean = () => false): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let done = false
    let unsubscribe: (() => void) | undefined
    const settle = (state: TransportConnectionState) => {
      if (done) return
      if (state.status === 'connected') resolve()
      else if (state.status === 'failed' && !passes(state)) reject(new RunnerConnectionError(state))
      else return
      done = true
      unsubscribe?.()
    }
    // The listener is called at once with the current state, then on every change
    unsubscribe = client.onConnectionStateChanged(settle)
    if (done) {
      unsubscribe()
      return
    }
    client.connect()
  })
}
