/** A way to a server of this machine that can be cut and laid again (CMP-3): what a database that goes away is for whoever asks it. */
import { lookup } from 'node:dns/promises'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { hostname } from 'node:os'

/** The name of this machine: `127.0.0.1` means another one on each, so nobody says by it that two are the same. */
export const HOST = hostname()

export interface WayTo {
  port(): number
  /** Each time that somebody began to sign in there, with what they said. */
  began: string[]
  cut(): Promise<void>
  /** At the same port as before. */
  begin(): Promise<void>
}

export async function wayTo(to: { host: string; port: number }): Promise<WayTo> {
  const open = new Set<Socket>()
  let server: Server | null = null
  let port = 0
  const began: string[] = []
  const { address } = await lookup(HOST)
  const begin = () => new Promise<void>((done, fail) => {
    server = createServer((near) => {
      const far = connect(to)
      near.once('data', (data) => began.push(data.toString('latin1')))
      for (const [one, other] of [[near, far], [far, near]] as const) {
        open.add(one)
        one.on('error', () => other.destroy()).on('close', () => { open.delete(one); other.destroy() }).pipe(other)
      }
    }).on('error', fail).listen(port, address, () => { port = (server!.address() as { port: number }).port; done() })
  })
  const cut = async () => {
    const closed = new Promise((done) => server!.close(done))
    for (const one of open) one.destroy()
    await closed
  }
  await begin()
  return { port: () => port, began, begin, cut }
}
