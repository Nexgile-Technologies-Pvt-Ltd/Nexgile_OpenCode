/** Only one `dev` works in a folder. The lock is a socket: the system lets go of it when its program ends, however that happens. */
import { rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileError } from '../exit.ts'

const TRIES = 3

/** Null when another program holds it. */
export async function hold(id: string, windows: boolean): Promise<(() => void) | null> {
  // not in the folder itself: the path of a socket has at most about 100 signs
  const path = windows ? `\\\\.\\pipe\\nexgile-agents-${id}` : join(tmpdir(), `nexgile-agents-${id}.sock`)
  for (let left = TRIES; ; left--) {
    const server = createServer((socket) => socket.destroy())
    const wrong = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      server.once('error', resolve)
      server.listen(path, () => resolve(null))
    })
    if (wrong === null) {
      server.unref()
      return () => void server.close()
    }
    if (wrong.code !== 'EADDRINUSE') throw fileError(wrong, path, 'write')
    if (windows || left === 0 || (await answers(path))) return null
    // left behind by a program that was killed
    rmSync(path, { force: true })
  }
}

const answers = (path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(path)
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    // whatever else it is, somebody else may have it
    socket.once('error', (err: NodeJS.ErrnoException) => resolve(err.code !== 'ECONNREFUSED' && err.code !== 'ENOENT'))
  })
