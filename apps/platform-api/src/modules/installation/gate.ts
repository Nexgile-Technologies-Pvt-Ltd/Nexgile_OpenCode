/**
 * The gate for calls that leave the installation (CTL-10): each of them names its kind (outgoing.ts) and is refused while that kind is closed.
 *
 * What is closed belongs to the process, as the addresses of its settings do: `main.ts` sets it at the start, `installation.ts` again whenever an administrator
 * switches one. Where several organisations share the product, only `PLATFORM_OUTGOING_OFF` closes anything.
 */
import type { OutgoingKind } from '@nexgile/platform-client'

let closed: ReadonlySet<OutgoingKind> = new Set()

export function setClosed(kinds: Iterable<OutgoingKind>): void {
  closed = new Set(kinds)
}

let isProxyAsked = false

/** PLATFORM_PROXY_RESOLVES: no name outside is known here, so a name that is not found goes to the company's proxy as it is (http/safe-fetch.ts). */
export function setProxyResolves(resolves: boolean): void {
  isProxyAsked = resolves
}

export const proxyResolves = (): boolean => isProxyAsked

let inside: Partial<Record<OutgoingKind, readonly string[]>> = {}

/**
 * The parts of the company's own network (CIDRs) where calls of a kind may go although the addresses are private, for a company that runs the product itself:
 * PLATFORM_ALLOW_PRIVATE_DATA_HOSTS for the programs that people connect. A kind that is not named here calls no address inside.
 */
export function setAllowedInside(ranges: Partial<Record<OutgoingKind, readonly string[]>>): void {
  inside = { ...ranges }
}

export const allowedInside = (kind: OutgoingKind): readonly string[] => inside[kind] ?? []

export const isClosed = (kind: OutgoingKind): boolean => closed.has(kind)

let tell: (host: string, why: string) => void = () => {}

/** Who hears of a call that the proxy or the certificates of the company held back: whoever looks after the installation reads it in the log, and a person only that a host cannot be reached. */
export function onHeldBack(hear: (host: string, why: string) => void): void {
  tell = hear
}

export const tellHeldBack = (host: string, why: string): void => tell(host, why)

/** The call did not leave. Nothing outside is at fault, so whoever tries again gets the same until somebody opens it. */
export class OutgoingClosed extends Error {
  override readonly name = 'OutgoingClosed'
  constructor(readonly kind: OutgoingKind) {
    super(`this installation lets no calls out to ${kind.replaceAll('_', ' ')}`)
  }
}

/** Before a call that `safeFetch` does not make. */
export function leave(kind: OutgoingKind): void {
  if (closed.has(kind)) throw new OutgoingClosed(kind)
}

type Send = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** `send`, `fetch` without it, for calls of one kind: refused like a host that cannot be reached while the kind is closed. */
export function fetchOut(kind: OutgoingKind, send?: Send): typeof fetch {
  const out: Send = async (input, init) => {
    leave(kind)
    return send ? send(input, init) : fetch(input, init)
  }
  return Object.assign(out, { preconnect: fetch.preconnect }) as typeof fetch
}
