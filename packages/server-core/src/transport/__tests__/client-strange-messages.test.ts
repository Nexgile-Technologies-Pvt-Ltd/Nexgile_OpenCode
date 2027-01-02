/**
 * What a server sends that no server of ours would: nobody catches what the listener of a socket throws, so in a service that calls the runners of many
 * customers one message would end the service for all of them. Each of these ends its own connection at most.
 */
import { afterEach, expect, test } from 'bun:test'
import { WsRpcClient } from '../client'

const open: Array<{ destroy(): void }> = []
afterEach(() => {
  for (const one of open.splice(0)) one.destroy()
})

/** A server that says `says` to each handshake, and the client that came. `thrown`: what nobody caught. */
async function met(...says: unknown[]): Promise<{ client: WsRpcClient; thrown: unknown[] }> {
  const thrown: unknown[] = []
  const note = (err: unknown): void => void thrown.push(err)
  process.on('uncaughtException', note)
  const server = Bun.serve({
    port: 0,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response('no', { status: 400 })),
    websocket: {
      message(ws) { for (const one of says) ws.send(typeof one === 'string' ? one : JSON.stringify(one)) },
    },
  })
  const client = new WsRpcClient(`ws://127.0.0.1:${server.port}`, { autoReconnect: false, connectTimeout: 1_000 })
  open.push({ destroy: () => { client.destroy(); server.stop(true); process.off('uncaughtException', note) } })
  client.connect()
  await Bun.sleep(100)
  return { thrown, client }
}

test('channels that are no list are no handshake', async () => {
  for (const registeredChannels of [5, true, 'a', { a: 1 }]) {
    const { thrown, client } = await met({ id: 'a', type: 'handshake_ack', clientId: 'x', registeredChannels })
    expect([registeredChannels, thrown, client.isConnected]).toEqual([registeredChannels, [], false])
  }
  expect((await met({ id: 'a', type: 'handshake_ack', clientId: 'x', registeredChannels: ['a'] })).client.isConnected).toBe(true)
  expect((await met({ id: 'a', type: 'handshake_ack', clientId: 'x', registeredChannels: null })).client.isConnected).toBe(true)
})

test('a refusal whose code is no code is none', async () => {
  for (const code of [{ toString: 1, valueOf: 1 }, [], null]) {
    const { thrown, client } = await met({ id: 'a', type: 'error', error: { code, message: 'no' } })
    expect([thrown, client.isConnected, client.getConnectionState().status]).toEqual([[], false, 'connecting'])
  }
  expect((await met({ id: 'a', type: 'error', error: { code: 'AUTH_FAILED', message: 'no' } })).client.getConnectionState().lastError?.code).toBe('AUTH_FAILED')
})

test('what comes after it on an open connection still arrives', async () => {
  const deep = `${'['.repeat(200_000)}${']'.repeat(200_000)}`
  const { thrown, client } = await met(
    { id: 'a', type: 'handshake_ack', clientId: 'x' },
    `{"id":"b","type":"event","channel":"some:news","args":${deep}}`,
    { id: 'c', type: 'error', error: { code: { toString: 1, valueOf: 1 }, message: 'no' } },
    { id: 'd', type: 'response', error: { code: { toString: 1, valueOf: 1 }, message: 'no' } },
  )
  expect([thrown, client.isConnected]).toEqual([[], true])
})
