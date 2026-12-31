/**
 * A Unix socket, mode 0600, for the small programs that Git runs in a session (`infra/runner/bin/`): one JSON line per connection and
 * one JSON line back. The credential socket (`credential-socket.ts`) and the one for signatures (`person-git/signing-socket.ts`) are two
 * of them.
 *
 * - A line longer than `maxBytes`, one that did not come within `readMs`, and more than `maxConnections` at once are answered
 *   `{ "error": "bad_request" }`, and the connection is closed.
 * - When the socket was closed between the connection and the request: `{ "error": "closed" }`.
 * - A client keeps its side open until the answer arrives (Bun closes a Unix socket connection whose client half-closed, so its answer
 *   would be lost).
 */
import { chmodSync, lstatSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'

export type SocketAnswer = Record<string, string | boolean>

export interface LineSocketOptions {
  path: string
  /** What the error of something else at that path begins with. */
  name: string
  maxBytes: number
  readMs: number
  maxConnections: number
  /** Written as JSON. */
  answer(line: string): Promise<object>
  /** A connection that asked nothing it could answer, and why. */
  refused(reason: string): void
}

export interface LineSocket {
  path: string
  close(): Promise<void>
}

/** How many this process has opened: no two of them have the same name of their own. */
let sockets = 0

export async function startLineSocket({ path, name, maxBytes, readMs, maxConnections, answer, refused }: LineSocketOptions): Promise<LineSocket> {
  let open = 0
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  isSocketThere(path, name)

  const onConnection = (socket: Socket) => {
    open++
    let counted = true
    // Counted until answered or gone (Bun does not always emit `close` on the server side after `end`).
    const release = () => {
      if (!counted) return
      counted = false
      open--
    }
    let done = false
    const chunks: Buffer[] = []
    let length = 0
    const finish = (body: object) => {
      if (done) return
      done = true
      clearTimeout(timer)
      release()
      socket.end(`${JSON.stringify(body)}\n`)
    }
    const refuse = (reason: string) => {
      if (done) return
      refused(reason)
      finish({ error: 'bad_request' })
    }
    socket.on('close', release)
    socket.on('error', release)
    const timer = setTimeout(() => refuse('timeout'), readMs)
    if (open > maxConnections) {
      // Answered on the next turn: a write inside the connection callback can be lost.
      setImmediate(() => refuse('too_many_connections'))
      return
    }
    const handle = (line: string) => {
      if (done) return
      clearTimeout(timer)
      // One that connected before the socket was closed gets nothing after it: its program asks again at the address
      if (isClosed) return finish({ error: 'closed' })
      socket.pause()
      void answer(line).then(finish, () => finish({ error: 'bad_request' }))
    }
    socket.on('data', (chunk: Buffer) => {
      if (done) return
      const newline = chunk.indexOf(0x0a)
      chunks.push(newline >= 0 ? chunk.subarray(0, newline) : chunk)
      length += chunks.at(-1)!.length
      if (length > maxBytes) return refuse('too_large')
      if (newline >= 0) handle(Buffer.concat(chunks).toString('utf8'))
    })
    socket.on('end', () => {
      if (done) return
      if (length === 0) return refuse('empty')
      handle(Buffer.concat(chunks).toString('utf8'))
    })
  }

  let isClosed = false
  const server: Server = createServer({ allowHalfOpen: true }, onConnection)
  // It listens under a name of its own and then takes the address in one step, also from the socket before it: whoever asks finds
  // either the old one or the new one, never nothing. And Bun removes the name that a server listened on when it closes: the end
  // of the old one must not take the address away.
  const ownName = `${path}.${(++sockets).toString(36)}`
  if (isSocketThere(ownName, name)) unlinkSync(ownName)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(ownName, () => {
      server.off('error', reject)
      resolve()
    })
  })
  chmodSync(ownName, 0o600)
  const { ino } = lstatSync(ownName)
  renameSync(ownName, path)

  return {
    path,
    close: () => new Promise<void>(resolve => {
      isClosed = true
      // Bun does not always call close's callback once the last connection is gone; do not wait for it long.
      const timer = setTimeout(resolve, 200)
      server.close(() => { clearTimeout(timer); resolve() })
      try {
        // the address may be another socket's by now
        if (lstatSync(path).ino === ino) unlinkSync(path)
      } catch { /* already gone */ }
    }),
  }
}

/** Whether a socket is there, such as the one of a runner that was killed; anything else at that path is not touched. */
function isSocketThere(path: string, name: string): boolean {
  let stat
  try {
    stat = lstatSync(path)
  } catch {
    return false
  }
  if (!stat.isSocket()) throw new Error(`${name}: ${path} exists and is not a socket`)
  return true
}
