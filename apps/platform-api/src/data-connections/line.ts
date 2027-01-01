/**
 * WIS-4 (#2366): the way from the platform to a database of a customer. The rules for addresses are those of every other host that a customer names
 * (http/safe-fetch.ts): nothing in the network of the platform is called. `PLATFORM_ALLOW_PRIVATE_DATA_HOSTS` names what a single company that runs the
 * platform itself allows beside them, and only there a connection may go without encryption.
 */
import { lookup } from 'node:dns/promises'
import { connect as openSocket, isIP, type Socket } from 'node:net'
import { type Around, SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { blockedRange } from '../http/safe-fetch.ts'
import { leave } from '../modules/installation/gate.ts'

export interface LineRules {
  /** CIDRs. */
  allowPrivate: readonly string[]
  resolve?: (host: string) => Promise<readonly string[]>
}
/** So long one address of several may take. */
const ONE_ADDRESS_MS = 5_000
const MOST_ADDRESSES = 6

const addresses = async (host: string): Promise<readonly string[]> => (await lookup(host, { all: true, verbatim: true })).map(({ address }) => address)
const no = (code: string, message: string): SqlFailure => new SqlFailure('not_sent', code, message, false)

/** Every address of the machine, or a `SqlFailure`: one that may not be called is enough for a no. */
export async function addressesOf(named: string, { allowPrivate, resolve = addresses }: LineRules, isPlain: boolean): Promise<readonly string[]> {
  const host = named.replace(/^\[|\]$/g, '').toLowerCase()
  const found = isIP(host) !== 0 ? [host] : await resolve(host).catch(() => [])
  if (found.length === 0) throw no('not_reachable', `The name of the machine "${host}" is not known.`)
  for (const address of found) {
    if (blockedRange(address, allowPrivate) !== null) throw no('not_reachable', 'The machine has an address inside of a private network, which is not called from here.')
    // without encryption only what the operator of this installation has named, and nothing in the open network
    if (isPlain && !isNamed(address, allowPrivate)) throw no('not_encrypted', 'This machine is only called on an encrypted connection.')
  }
  return found.slice(0, MOST_ADDRESSES)
}
/** An address of the open network is in no refused range, so it is asked about as one that is. */
const isNamed = (address: string, allowPrivate: readonly string[]): boolean => blockedRange(address) !== null && blockedRange(address, allowPrivate) === null

const isPlainUrl = ({ protocol }: URL): boolean => protocol === 'http:'

export function lineOf(rules: LineRules, { isPlain }: { isPlain: boolean }): Required<Pick<Around, 'fetch' | 'connect'>> {
  return {
    async fetch(input, init) {
      leave('sources')
      const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw no('not_reachable', 'This address is not called.')
      if (isPlainUrl(url) && !isPlain) throw no('not_encrypted', `The address "${url.hostname}" is only called on an encrypted connection.`)
      const [first] = await addressesOf(url.hostname, rules, isPlainUrl(url))
      const headers = new Headers(init?.headers)
      if (isPlainUrl(url)) {
        // no certificate says who answers, so exactly the address is called that was looked at
        headers.set('host', url.host)
        url.hostname = first!.includes(':') ? `[${first}]` : first!
      }
      return fetch(url, { ...init, headers, redirect: 'manual' })
    },
    async connect({ host, port }, signal) {
      leave('sources')
      let last: unknown = no('not_reachable', 'The machine does not answer.')
      const found = await addressesOf(host, rules, isPlain)
      for (const [at, address] of found.entries()) {
        signal.throwIfAborted()
        try {
          return await socketTo(address, port, at === found.length - 1 ? signal : AbortSignal.any([signal, AbortSignal.timeout(ONE_ADDRESS_MS)]))
        } catch (error) {
          signal.throwIfAborted()
          last = error
        }
      }
      throw last
    },
  }
}

function socketTo(host: string, port: number, signal: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = openSocket({ host, port })
    const end = (settle: () => void) => {
      signal.removeEventListener('abort', stop)
      socket.off('error', failed)
      settle()
    }
    const stop = () => end(() => {
      socket.on('error', () => undefined).destroy()
      reject(signal.reason as Error)
    })
    const failed = (error: Error) => end(() => {
      socket.destroy()
      reject(error)
    })
    signal.addEventListener('abort', stop, { once: true })
    socket.once('error', failed)
    socket.once('connect', () => end(() => resolve(socket.setNoDelay(true))))
  })
}
