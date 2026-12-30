/**
 * Whether an address leads out of the network in which the Runtime stands, by the one rule for addresses (addresses.ts; CNX-11, #2019). What an
 * administrator of an area types into a page may not lead to the machine itself, to other machines beside it, or to the place where a cloud hands
 * out its keys, unless the settings file names the host.
 *
 * It is asked when an address is saved, and for each page of the web. Later a name can lead elsewhere, but only `https:` is taken: a machine inside
 * has no certificate for this name, so nothing is sent to it.
 */
import { lookup } from 'node:dns/promises'
import { judge, numbersIn, placeOfName, plainHost } from './addresses.ts'

/** Every address of a name. Rejects when the name leads nowhere. */
export type LookUp = (host: string) => Promise<string[]>
export const lookUp: LookUp = async (host) => (await lookup(host, { all: true })).map(({ address }) => address)

/** What the settings file says beside the rule. */
export interface Reach {
  /** Hosts inside that may be reached, in small letters. */
  hosts: readonly string[]
  /** Everything may but what no setting opens: a program for development, on the machine of whoever works with it. */
  isOpen: boolean
  /** The company's proxy finds this host. */
  isOverProxy?(host: string): boolean
}

export type NotOutside = 'not_encrypted' | 'inside' | 'never' | 'unknown'

/**
 * `https://*.files.example.com`: a system keeps its files at many hosts, and the link in its answer says at which one. The host that the settings file
 * names stands for those below it: it is what gives the links.
 */
const MANY = /^\*\./
const isNamedIn = (hosts: readonly string[], name: string): boolean => hosts.includes(name) || (MANY.test(name) && hosts.includes(name.replace(MANY, '')))

/** What an address says by itself, or null. `address`: a full one. */
export function whyNotOutside(address: string, { hosts, isOpen }: Reach): Exclude<NotOutside, 'unknown'> | null {
  const { protocol, host } = new URL(address)
  const name = plainHost(host)
  const place = placeOfName(name)
  if (place === 'never') return 'never'
  if (isOpen || isNamedIn(hosts, name)) return null
  if (place === 'inside') return 'inside'
  return protocol === 'https:' ? null : 'not_encrypted'
}

/** The same, and where its name leads now. `unknown`: nobody could say. */
export async function whereItLeads(address: string, reach: Reach, ask: LookUp = lookUp): Promise<NotOutside | null> {
  const problem = whyNotOutside(address, reach)
  if (problem !== null) return problem
  const name = plainHost(new URL(address).host)
  if (reach.isOpen) return null
  const isNamed = isNamedIn(reach.hosts, name)
  const is = judge(name, numbersIn(name) ?? (await ask(name).catch(() => [])), { isNamed, isOverProxy: reach.isOverProxy?.(name) ?? false })
  // whoever names a host in the settings knows it, also when nobody here does now. And nobody knows one of many hosts by its star
  return is === 'open' || (is === 'unknown' && (isNamed || MANY.test(name))) ? null : is
}
