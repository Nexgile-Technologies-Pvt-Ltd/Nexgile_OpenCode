/**
 * From where a request came (CTL-4), kept beside its principal, as the session is (modules/identity/sessions.ts), and never in the principal
 * itself, which is logged. The authenticator says it of everybody whom it recognises (`withAddresses`); a door that finds out by itself who somebody is
 * says it with `comesFrom`: the gateway for a token in its first message, the socket of the documents, the doors of previews and hosted applications. One that
 * forgets it lets nobody in where a list is on: a caller without an address is refused (address-lists.ts).
 */
import { type Address, readAddress, writeAddress } from '@nexgile/platform-client'
import type { Principal } from '../../http/context.ts'
import type { Authenticator } from '../../http/middleware/authenticate.ts'

export interface CameFrom {
  /** Null: no proxy in front said it, or fewer proxies wrote an address than stand there. */
  address: Address | null
  userAgent: string | null
  /** Organisations that this caller was written down for: once for each request, however often its rights are asked. */
  written: Set<string>
  /** The platform asks by itself, for somebody who is not there (`ofThePlatform`). */
  isPlatform?: true
}

const FROM = new WeakMap<object, CameFrom>()

/**
 * The address that our own proxies saw, and never one that the caller wrote. `clientIp` is what `resolveClientIp` found, which falls back to the
 * address of the connection for a line in the log; here a header that is too short, or an entry that is no address, is no address.
 */
export function trustedAddress(clientIp: string | null | undefined, forwardedFor: string | null | undefined, trustProxyHops: number): Address | null {
  if (!clientIp) return null
  if (trustProxyHops > 0) {
    const entries = (forwardedFor ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')
    const ours = entries.at(-trustProxyHops)
    // fewer entries than our proxies: none of ours. An entry may have a port behind the address (`203.0.113.7:4711`), and one of version 6 brackets
    if (!ours || !/^\[?[0-9a-fA-F:.]+\]?(?::\d+)?$/.test(ours) || clientIp === 'unknown') return null
    const bare = ours.replace(/^\[([^\]]+)\](?::\d+)?$/, '$1').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1')
    const [seen, taken] = [readAddress(bare), readAddress(clientIp)]
    return seen && taken && writeAddress(seen) === writeAddress(taken) ? taken : null
  }
  return readAddress(clientIp)
}

/** Where a request came from, for whoever will turn out to have sent it. */
export const fromRequest = (request: Pick<Request, 'headers'>, clientIp: string, trustProxyHops: number): CameFrom =>
  ({ address: trustedAddress(clientIp, request.headers.get('x-forwarded-for'), trustProxyHops), userAgent: request.headers.get('user-agent')?.slice(0, 512) || null, written: new Set() })

/**
 * A question of the platform itself about a sign-in that nobody uses at the moment, such as whether a device is still one of the person's: no list of
 * addresses answers it. What is sent there then says nothing of the organisation (notifications/push/sender.ts).
 */
export function ofThePlatform<P extends Principal>(principal: P): P {
  FROM.set(principal, { address: null, userAgent: null, written: new Set(), isPlatform: true })
  return principal
}

/** Whoever it is came from there. */
export function comesFrom<P extends Principal>(principal: P, from: CameFrom | undefined): P {
  // the one of a caller whom nobody knows is the same object for all of them
  if (from && principal.kind !== 'anonymous') FROM.set(principal, from)
  return principal
}

export const whereFrom = (principal: Principal): CameFrom | undefined => FROM.get(principal)

/** The authenticator of the service (http/deps.ts): whoever it recognises, for whichever door asks, comes from the address of the request. */
export const withAddresses = (inner: Authenticator, trustProxyHops: number): Authenticator => ({
  authenticate: async (input) => comesFrom(await inner.authenticate(input), fromRequest(input.request, input.clientIp, trustProxyHops)),
})
