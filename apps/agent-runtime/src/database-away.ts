/**
 * Why a database does not answer. Its driver says "Failed to connect" for a name that no machine has, for a port at which nobody listens and for
 * a firewall, and whoever has set up the address needs to know which of them it is.
 */
import { lookup } from 'node:dns/promises'
import { connect } from 'node:net'

const WAIT_MS = 3_000

export interface Away {
  host: string
  port: number
  says: string
}

/** Null: the address cannot be read, as one with several machines in it. No part of the login is in the answer. */
export async function whyAway(url: string, waitMs = WAIT_MS): Promise<Away | null> {
  const address = URL.parse(url)
  if (!address || address.hostname === '') return null
  const host = address.hostname.replace(/^\[|\]$/g, '')
  const port = Number(address.port || 5432)
  const says = (words: string): Away => ({ host, port, says: words })
  try {
    await lookup(host)
  } catch {
    return says('No machine has this name in the network of this program.')
  }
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
