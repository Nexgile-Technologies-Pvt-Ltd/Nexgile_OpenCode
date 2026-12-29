/**
 * Calls to an address that somebody typed on a page or sent with a request (OPN-2). The settings of a connection come from whoever runs the
 * installation. An address like this one does not, so the rule for it (addresses.ts) is asked before each call, and a host inside has to stand in
 * the settings (`network.insideHosts`). The call goes to the very number that was looked at: a name that says another one a moment later leads
 * nowhere else.
 */
import { lookup as ask } from 'node:dns/promises'
import { isIP } from 'node:net'
import { isNamed, judge, numbersIn, overProxy, plainHost } from './addresses.ts'

export interface InsideRules {
  /** `network.insideHosts` */
  insideHosts: readonly string[]
  /** Another way to ask for the numbers of a name, for tests. */
  lookup?(host: string): Promise<string[]>
  /** Whether a proxy finds this address (`OpenNetwork.isOverProxy`). Without it, the environment of the process says so. */
  isOverProxy?(url: URL): boolean
}

/** For `fetch`, so that it asks exactly the number that was looked at. Through a proxy it is the address as it was, and the proxy looks the name up. */
export interface WayInit {
  headers: Record<string, string>
  tls?: object
  proxy?: false
  /** The address as it was asked for, by which `Network.fetch` knows the host. */
  asked?: string
}
export type Way =
  | { kind: 'open'; url: string; init: WayInit }
  /** `inside`: the settings can allow it. `unknown`: nobody knows the name now. */
  | { kind: 'closed'; why: 'inside' | 'never' | 'unknown' }

/** How to call an address, looked at now: call this before each call, and not only when the address was written down. */
export async function wayTo(url: URL, { insideHosts, lookup = numbersOf, isOverProxy = (one) => overProxy(one) }: InsideRules): Promise<Way> {
  const name = plainHost(url.hostname)
  const throughProxy = isOverProxy(url)
  const numbers = numbersIn(name) ?? (await lookup(name).catch(() => []))
  const is = judge(name, numbers, { isNamed: isNamed(insideHosts, url), isOverProxy: throughProxy })
  if (is !== 'open') return { kind: 'closed', why: is }
  if (throughProxy) return { kind: 'open', url: url.href, init: { headers: {} } }
  const [number] = numbers as [string]
  const direct = new URL(url.href)
  direct.hostname = isIP(number) === 6 ? `[${number}]` : number
  return { kind: 'open', url: direct.href, init: { headers: { host: url.host }, proxy: false, asked: url.href, ...(url.protocol === 'https:' && !isIP(name) && { tls: { serverName: name } }) } }
}

/** What a call says beside, together with its way. No header of the caller takes the place of one of the way. */
export const byWay = ({ init: { headers, ...rest } }: Extract<Way, { kind: 'open' }>, init: RequestInit & { headers?: Record<string, string> }): RequestInit =>
  ({ ...init, headers: { ...init.headers, ...headers }, ...rest }) as RequestInit

const numbersOf = async (host: string): Promise<string[]> => (await ask(host, { all: true, verbatim: true })).map(({ address }) => address)
