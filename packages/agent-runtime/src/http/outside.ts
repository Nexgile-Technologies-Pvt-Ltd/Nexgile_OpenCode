/**
 * Whether an address leads out of the network in which the Runtime stands (CNX-11, #2019). What stands in the settings file may lead anywhere:
 * whoever writes it runs the machine. What an administrator of an area types into a page may not lead to the machine itself, to other machines
 * beside it, or to the place where a cloud hands out its keys, unless the settings file names the host.
 *
 * It is asked when an address is saved. Later a name can lead elsewhere, but only `https:` is taken: a machine inside has no certificate for
 * this name, so nothing is sent to it.
 */
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

/** Every address of a name. Rejects when the name leads nowhere. */
export type LookUp = (host: string) => Promise<string[]>
export const lookUp: LookUp = async (host) => (await lookup(host, { all: true })).map(({ address }) => address)

/** What the settings file says beside the rule. */
export interface Reach {
  /** Hosts inside that may be reached, in small letters. */
  hosts: readonly string[]
  /** Everything may: a program for development, on the machine of whoever works with it. */
  isOpen: boolean
  /** The company's proxy finds this host. Many a network does not know the names of the internet itself, so a name that is not known here is fine then. */
  isOverProxy?(host: string): boolean
}

/** Whether Bun's `fetch` asks the proxy for an address with "https:" on this host. */
export function overProxy(host: string, env: Record<string, string | undefined> = process.env): boolean {
  if ((env.HTTPS_PROXY || env.https_proxy || '') === '') return false
  const direct = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map((one) => one.trim().toLowerCase().replace(/^\*?\./, '')).filter((one) => one !== '')
  return !direct.some((one) => one === '*' || host === one || host.endsWith(`.${one}`))
}

/** https://www.iana.org/assignments/iana-ipv4-special-registry */
const NOT_OUTSIDE = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) NOT_OUTSIDE.addSubnet(net, bits, 'ipv4')
/** The only part of IPv6 that is given to machines on the internet, and what of it holds another address or none. */
const GIVEN = new BlockList()
GIVEN.addSubnet('2000::', 3, 'ipv6')
const NOT_GIVEN = new BlockList()
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) NOT_GIVEN.addSubnet(net, bits, 'ipv6')
/** Where a network without IPv4 reaches the old addresses. The last four bytes are one of those. */
const TRANSLATED = /^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/

/** Whether an IP address is one on the internet. */
export function isOutside(ip: string): boolean {
  if (isIP(ip) === 4) return !NOT_OUTSIDE.check(ip, 'ipv4')
  if (isIP(ip) !== 6 || ip.includes('%')) return false
  const [, high, low] = TRANSLATED.exec(plainHost(`[${ip}]`)) ?? []
  if (high !== undefined && low !== undefined) {
    const [a, b] = [Number.parseInt(high, 16), Number.parseInt(low, 16)]
    return isOutside([a >> 8, a & 255, b >> 8, b & 255].join('.'))
  }
  return GIVEN.check(ip, 'ipv6') && !NOT_GIVEN.check(ip, 'ipv6')
}

/** As a browser writes it: `0x7f.1` is 127.0.0.1. Without the brackets of IPv6 and the dot at the end. */
export const plainHost = (host: string): string => new URL(`https://${host}/`).hostname.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '')
/** Names that no machine on the internet has. */
const INSIDE_NAME = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|private|corp|home|lan|home\.arpa)$/

export type NotOutside = 'not_encrypted' | 'inside' | 'unknown'

/** What an address says by itself, or null. `address`: a full one. */
export function whyNotOutside(address: string, { hosts, isOpen }: Reach): Exclude<NotOutside, 'unknown'> | null {
  const { protocol, host } = new URL(address)
  const name = plainHost(host)
  if (isOpen || hosts.includes(name)) return null
  if (isIP(name) !== 0 ? !isOutside(name) : !name.includes('.') || INSIDE_NAME.test(name)) return 'inside'
  return protocol === 'https:' ? null : 'not_encrypted'
}

/** The same, and where its name leads now. `unknown`: nobody could say. */
export async function whereItLeads(address: string, reach: Reach, ask: LookUp = lookUp): Promise<NotOutside | null> {
  const problem = whyNotOutside(address, reach)
  if (problem !== null) return problem
  const name = plainHost(new URL(address).host)
  if (reach.isOpen || reach.hosts.includes(name) || isIP(name) !== 0) return null
  const found = await ask(name).catch(() => [])
  if (found.length === 0) return reach.isOverProxy?.(name) ? null : 'unknown'
  return found.every(isOutside) ? null : 'inside'
}
