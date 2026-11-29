/** Waiting for the runner's first answer (WEB-01, host/connection.ts). */
import { describe, expect, test } from 'bun:test'
import type { TransportConnectionState } from '@nexgile/app-ui/transport/client'
import { connectRunner, RunnerConnectionError } from '../connection'

function fakeClient(sequence: Array<Partial<TransportConnectionState>>, initial: Partial<TransportConnectionState> = { status: 'idle' }) {
  const base: TransportConnectionState = { mode: 'remote', status: 'idle', url: 'ws://x', attempt: 0, updatedAt: 0 }
  let state = { ...base, ...initial }
  const listeners = new Set<(state: TransportConnectionState) => void>()
  let connects = 0
  return {
    get listeners() { return listeners.size },
    get connects() { return connects },
    getConnectionState: () => state,
    onConnectionStateChanged(callback: (state: TransportConnectionState) => void) {
      listeners.add(callback)
      callback(state)
      return () => listeners.delete(callback)
    },
    connect() {
      connects += 1
      queueMicrotask(() => {
        for (const next of sequence) {
          state = { ...state, ...next }
          for (const listener of [...listeners]) listener(state)
        }
      })
    },
  }
}

describe('connectRunner', () => {
  test('resolves once the handshake is accepted, and stops listening', async () => {
    const client = fakeClient([{ status: 'connecting' }, { status: 'connected' }])
    await connectRunner(client)
    expect(client.connects).toBe(1)
    expect(client.listeners).toBe(0)
  })

  test('rejects on a refused token with the server reason and kind', async () => {
    const client = fakeClient([{ status: 'connecting' }, { status: 'failed', lastError: { kind: 'auth', message: 'Invalid token', code: 'AUTH_FAILED' } }])
    const error = await connectRunner(client).then(() => null, (failure: unknown) => failure)
    expect(error).toBeInstanceOf(RunnerConnectionError)
    expect((error as RunnerConnectionError).message).toBe('Invalid token')
    expect((error as RunnerConnectionError).kind).toBe('auth')
    expect(client.listeners).toBe(0)
  })

  test('a failure after connecting is not this wait’s business', async () => {
    const client = fakeClient([{ status: 'connected' }, { status: 'failed', lastError: { kind: 'network', message: 'gone' } }])
    await expect(connectRunner(client)).resolves.toBeUndefined()
  })

  test('a client that is already connected resolves without connecting again', async () => {
    const client = fakeClient([], { status: 'connected' })
    await connectRunner(client)
    expect(client.connects).toBe(0)
    expect(client.listeners).toBe(0)
  })
})
