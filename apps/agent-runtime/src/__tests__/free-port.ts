import { createServer } from 'node:net'

/**
 * A port that is free now, for a program that has to have the same address after a new start. It is none of those that an operating system
 * gives to a connection that somebody opens, from 32768 on: until the program listens there, one of them would take it now and then.
 */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 10_000 + Math.floor(Math.random() * 22_000)
    const server = createServer()
    const isFree = await new Promise<boolean>((resolve) => server.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => resolve(true)))
    if (!isFree) continue
    await new Promise((resolve) => server.close(resolve))
    return port
  }
}
