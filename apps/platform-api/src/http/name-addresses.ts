/**
 * The addresses of a host name that a customer wrote down.
 *
 * Whoever owns a name also runs the server that is asked for it, and that server may never answer. `dns.lookup` and the look-up inside of `fetch` wait for it in
 * a few threads that all calls of this process share: with a dozen such names at once no other name was found for ten seconds, for no customer. So a name is
 * asked for with c-ares, which needs no thread, and whoever calls then connects to the addresses (`fetchAt` in safe-fetch.ts), so that `fetch` looks nothing up.
 * `__tests__/name-addresses.test.ts` names every file that may still do it in the old way.
 */
import { lookup } from 'node:dns/promises'
import { connect, type Socket } from 'node:net'

/** Throws when the name is not known, and after about 6 seconds when nobody says so. */
export async function addressesOfName(host: string): Promise<readonly string[]> {
  // this machine by definition (RFC 6761), which Bun asks the threads for
  if (/(?:^|\.)localhost\.?$/i.test(host)) return ['127.0.0.1', '::1']
  // elsewhere, on the machines of developers, the system knows more than its list of name servers: a company's own network, for one
  const found = process.platform === 'linux' ? await Bun.dns.lookup(host, { backend: 'c-ares' }) : await lookup(host, { all: true, verbatim: true })
  return found.map(({ address }) => address)
}

/** So long an address is alone before the next one is tried beside it, as browsers do it (RFC 8305). */
const NEXT_AFTER_MS = 250

/** The first of the addresses that takes a connection; `undefined` when none does, or when the time is over. Nothing is sent. */
export function firstToConnect(addresses: readonly string[], port: number, signal?: AbortSignal | null, open: (to: { host: string; port: number }) => Pick<Socket, 'on' | 'destroy'> = connect): Promise<string | undefined> {
  const { promise, resolve } = Promise.withResolvers<string | undefined>()
  const sockets: Array<Pick<Socket, 'on' | 'destroy'>> = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let refused = 0
  let isOver = false
  const end = (address?: string) => {
    if (isOver) return
    isOver = true
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
    for (const socket of sockets) socket.destroy()
    resolve(address)
  }
  const stop = () => end()
  const next = () => {
    clearTimeout(timer)
    const host = addresses[sockets.length]
    if (isOver || host === undefined) return
    const socket = open({ host, port })
    sockets.push(socket)
    socket.on('connect', () => end(host))
    socket.on('error', () => {
      refused += 1
      if (refused === addresses.length) end()
      else next()
    })
    timer = setTimeout(next, NEXT_AFTER_MS)
  }
  if (signal?.aborted || addresses.length === 0) return Promise.resolve(undefined)
  signal?.addEventListener('abort', stop)
  next()
  return promise
}
