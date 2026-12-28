/** Stands between a connector and its database, so that a test can cut or slow the way between them. */
import { connect, createServer, type Socket } from 'node:net'
import type { SystemFault } from './connector-tests.ts'

export interface Proxy {
  readonly port: number
  /** How many reads have reached the database. */
  reads(): number
  /** Everything that was sent to the database, and forgets it. */
  taken(): Buffer
  fault(kind: SystemFault): Promise<void>
  close(): Promise<void>
}

/**
 * `marks`: bytes that only the statement of a read has. `isGone`: for `not_reachable`, nobody listens there any more. Else a connection comes
 * about and ends at once. For `lost_answer`, no answer comes back any more, also not to a question on another connection about the first one.
 */
export async function startProxy(to: { host: string; port: number }, marks: Buffer, isGone = false): Promise<Proxy> {
  const pairs = new Set<{ near: Socket; far: Socket }>()
  let mode: SystemFault = 'none'
  let count = 0
  let isCut = false
  const seen: Buffer[] = []
  const server = createServer((near) => {
    if (mode === 'not_reachable') return near.destroy()
    const far = connect({ ...to, noDelay: true })
    const pair = { near, far }
    pairs.add(pair)
    let hasAsked = false
    const end = () => {
      pairs.delete(pair)
      near.destroy()
      far.destroy()
    }
    near.on('data', (data) => {
      const bytes = Buffer.from(data as Uint8Array)
      seen.push(bytes)
      if (bytes.includes(marks)) {
        count++
        hasAsked = true
        isCut = isGone && mode === 'lost_answer'
      }
      far.write(data)
    })
    far.on('data', (data) => {
      if (hasAsked && mode === 'slow') return
      if (isCut || (hasAsked && (mode === 'lost_answer' || mode === 'server_error'))) return end()
      near.write(data)
    })
    for (const socket of [near, far]) {
      socket.on('error', end)
      socket.on('close', end)
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  return {
    port,
    reads: () => count,
    taken: () => Buffer.concat(seen.splice(0)),
    async fault(kind) {
      mode = kind
      isCut = false
      // what was open before does not survive it
      if (kind === 'not_reachable') for (const { near, far } of [...pairs]) (near.destroy(), far.destroy())
      if (isGone && server.listening !== (kind !== 'not_reachable')) await new Promise<void>((resolve) => (server.listening ? server.close(() => resolve()) : server.listen(port, '127.0.0.1', resolve)))
      await Bun.sleep(20)
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        for (const { near, far } of [...pairs]) (near.destroy(), far.destroy())
      }),
  }
}
