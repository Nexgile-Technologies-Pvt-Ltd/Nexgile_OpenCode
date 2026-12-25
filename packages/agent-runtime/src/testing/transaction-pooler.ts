/**
 * A pooler in transaction mode, as small as a test needs it: each transaction gets a connection of the server that is free, nobody resets
 * it, and it stays when its client is gone. It knows no prepared statements, as PgBouncer without `max_prepared_statements`. A client
 * signs in over a connection of its own, which everybody uses after that. So there are always enough, and it needs no password.
 */
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'

const [READY, QUERY, SYNC, TERMINATE] = [...'ZQSX'].map((letter) => letter.charCodeAt(0))
const IDLE = 'I'.charCodeAt(0)

/** Cuts what arrives into messages: a letter, a length, and that many bytes. */
function messages(take: (message: Buffer) => void): (bytes: Buffer) => void {
  let rest: Buffer = Buffer.alloc(0)
  return (bytes) => {
    rest = Buffer.concat([rest, bytes])
    while (rest.length >= 5 && rest.length > rest.readInt32BE(1)) {
      const size = rest.readInt32BE(1) + 1
      take(rest.subarray(0, size))
      rest = rest.subarray(size)
    }
  }
}

/** For one login and one database, without encryption. `gives`: the connection that became free last, as PgBouncer does, or first. `url`: the same address, through the pooler. */
export async function startTransactionPooler(databaseUrl: string, gives: 'last' | 'first' = 'last'): Promise<{ url: string; close(): void }> {
  const url = new URL(databaseUrl)
  const sockets = new Set<Socket>()
  const know = (socket: Socket): Socket => sockets.add(socket) && socket.on('error', () => {}).on('close', () => sockets.delete(socket))
  interface Shared {
    socket: Socket
    answer(message: Buffer): void
  }
  const free: Shared[] = []
  const at = { host: url.hostname, port: Number(url.port || 5432) }
  const pooler = createServer((client) => {
    know(client)
    let isIn = false
    let mine: Shared | null = null
    let open = 0
    const answer = (message: Buffer): void => {
      client.write(message)
      if (message[0] !== READY) return
      open--
      if (open > 0 || message[5] !== IDLE) return
      free.push(mine!)
      mine = null
    }
    const made: Shared = {
      socket: know(connect(at)),
      answer(message) {
        client.write(message)
        if (message[0] !== READY) return
        isIn = true
        free.push(made)
      },
    }
    made.socket.on('data', messages((message) => made.answer(message)))
    const ask = messages((message) => {
      if (message[0] === TERMINATE) return
      mine ??= (gives === 'last' ? free.pop() : free.shift())!
      mine.answer = answer
      if (message[0] === QUERY || message[0] === SYNC) open++
      mine.socket.write(message)
    })
    client.on('data', (bytes: Buffer) => (isIn ? ask(bytes) : void made.socket.write(bytes)))
    client.on('close', () => mine?.socket.destroy())
  })
  await new Promise<void>((resolve) => pooler.listen(0, '127.0.0.1', resolve))
  url.hostname = '127.0.0.1'
  url.port = String((pooler.address() as AddressInfo).port)
  return {
    url: url.href,
    close() {
      pooler.close()
      for (const socket of sockets) socket.destroy()
    },
  }
}
