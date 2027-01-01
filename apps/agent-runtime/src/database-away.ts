/**
 * Why a database does not answer. Its driver says "Failed to connect" for a name that no machine has, for a name service that nobody reaches,
 * for a port at which nobody listens and for a firewall, and whoever has set up the address needs to know which of them it is.
 */
import { lookup } from 'node:dns/promises'
import { connect } from 'node:net'

const WAIT_MS = 3_000
/** A name service that says nothing is asked several times by the machine itself, which can take a minute. */
const NAME_WAIT_MS = 10_000

/** What the machine says when its name service gives no answer at all. */
const SILENT = new Set(['EAI_AGAIN', 'ETIMEOUT', 'ETIMEDOUT'])

export interface Away {
  host: string
  port: number
  says: string
}

/** Null: the address cannot be read, as one with several machines in it. No part of the login is in the answer. */
export async function whyAway(url: string, { waitMs = WAIT_MS, nameWaitMs = NAME_WAIT_MS, find = lookup }: { waitMs?: number; nameWaitMs?: number; find?: (host: string) => Promise<unknown> } = {}): Promise<Away | null> {
  const address = URL.parse(url)
  if (!address || address.hostname === '') return null
  const host = address.hostname.replace(/^\[|\]$/g, '')
  const port = Number(address.port || 5432)
  const says = (words: string): Away => ({ host, port, says: words })
  const late = Promise.withResolvers<'silent'>()
  const timer = setTimeout(late.resolve, nameWaitMs, 'silent')
  const name = await Promise.race([find(host).then(() => 'found', ({ code }) => (SILENT.has(code) ? 'silent' : 'none')), late.promise])
  clearTimeout(timer)
  if (name === 'silent') return says('The service that knows the names of machines does not answer this program, so nobody knows which one it is: mostly a rule of the network stands between ("network.dns" in a cluster).')
  if (name === 'none') return says('No machine has this name in the network of this program.')
  const code = await new Promise<string | null>((resolve) => {
    const socket = connect({ host, port, timeout: waitMs })
    const end = (with_: string | null): void => {
      socket.destroy()
      resolve(with_)
    }
    socket.once('connect', () => end(null))
    socket.once('timeout', () => end('ETIMEDOUT'))
    socket.once('error', (error: NodeJS.ErrnoException) => end(error.code ?? 'unknown error'))
  })
  if (code === null) return says('Something answers there, and no database lets this program in: it is no PostgreSQL, or it is still starting.')
  if (code === 'ECONNREFUSED') return says('The machine is there, and nothing listens at this port.')
  if (code === 'ETIMEDOUT') return says('Nothing answers there: a firewall stands between, or it is a machine of another network.')
  return says(`There is no way to it from here (${code}).`)
}
