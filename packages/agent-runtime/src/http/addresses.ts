/**
 * The one rule for addresses that somebody typed on a page, wrote into a package or sent with a request (FIN-5, #2091). The Runtime stands in the
 * company's own network, so without it such an address could make the Runtime ask systems there that nobody outside may reach, or the place where
 * a cloud gives a machine its keys. What stands in the settings file is not held against it: whoever writes that file runs the machine.
 *
 * Everybody who takes such an address asks here: calls to other programs, websites of a knowledge base, pages of the web, saved connections, chat
 * programs, alerts, and the sites of a sealed box. `testing/addresses.ts` is the list that each of them passes.
 *
 * - `wayTo` (inside.ts) says how to make one call, to the very number that was looked at.
 * - `whyNotOutside` and `whereItLeads` (outside.ts) look at an address when somebody saves it.
 * - The sealed box connects by itself (box/sites.ts).
 */
import { BlockList, isIP } from 'node:net'

/** `never`: no setting opens it. `inside`: the settings can name the host. */
export type Place = 'outside' | 'inside' | 'never'

type Family = 'ipv4' | 'ipv6'
const listOf = (nets: Readonly<Partial<Record<Family, string>>>): BlockList => {
  const list = new BlockList()
  for (const [family, text] of Object.entries(nets) as Array<[Family, string]>)
    for (const net of text.split(' ')) {
      const [address, prefix] = net.split('/')
      list.addSubnet(address!, Number(prefix), family)
    }
  return list
}

/** Where a machine in a cloud asks for its own keys, the own cable, many receivers at once, and nobody. */
const NEVER = listOf({
  ipv4: '0.0.0.0/8 169.254.0.0/16 100.100.100.200/32 168.63.129.16/32 192.0.0.0/24 224.0.0.0/4 240.0.0.0/4',
  ipv6: '::/128 fe80::/10 fec0::/10 ff00::/8 fd00:ec2::/32 fd20:ce::/32',
})
/** This machine, the networks of companies, and what is given to nobody (https://www.iana.org/assignments/iana-ipv4-special-registry). */
const INSIDE = listOf({
  ipv4: '127.0.0.0/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 198.18.0.0/15 192.0.2.0/24 192.31.196.0/24 192.52.193.0/24 192.88.99.0/24 192.175.48.0/24 198.51.100.0/24 203.0.113.0/24',
  ipv6: '2001::/23 2001:db8::/32 2002::/16 2620:4f:8000::/48 3fff::/20',
})
/** The only part of IPv6 that is given to machines on the internet. */
const GIVEN = listOf({ ipv6: '2000::/3' })

/** Names of the first kind, for a way through a proxy, which looks them up itself. */
const NEVER_NAMED = ['metadata.google.internal', 'metadata.goog', 'metadata.azure.internal', 'metadata.tencentyun.com', 'instance-data.ec2.internal', 'instance-data']
/** Names that no machine on the internet has. */
const INSIDE_NAMED = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|private|corp|home|lan|home\.arpa)$/

export function placeOf(ip: string): Place {
  const plain = ip.replace(/^([^%]*)%.*$/, '$1')
  const kind = isIP(plain)
  if (kind === 0) return 'never'
  if (kind === 4) return NEVER.check(plain, 'ipv4') ? 'never' : INSIDE.check(plain, 'ipv4') ? 'inside' : 'outside'
  const old = oldInNew(plain)
  if (old !== null) {
    const place = placeOf(old.ip)
    // a machine on the internet has no such address: whoever writes one wants to get past a rule
    return old.isTranslated || place === 'never' ? place : 'inside'
  }
  if (NEVER.check(plain, 'ipv6')) return 'never'
  return GIVEN.check(plain, 'ipv6') && !INSIDE.check(plain, 'ipv6') && !ip.includes('%') ? 'outside' : 'inside'
}

/**
 * An address of the old kind in one of the new kind: `::ffff:10.0.0.7`, `2002:0a00:0007::`, and `64:ff9b::10.0.0.7`, by which a network without the
 * old kind reaches them all.
 */
function oldInNew(ip: string): { ip: string; isTranslated: boolean } | null {
  const groups = groupsOf(ip)
  if (groups === null) return null
  const v4 = (high: number, low: number, isTranslated = false) => ({ ip: [high >> 8, high & 255, low >> 8, low & 255].join('.'), isTranslated })
  const [a, b, c, d, e, f, g, h] = groups as [number, number, number, number, number, number, number, number]
  if (a === 0x2002) return v4(b, c)
  const isEmpty = c === 0 && d === 0 && e === 0
  if (a === 0x64 && b === 0xff9b && isEmpty && f === 0) return v4(g, h, true)
  if (a !== 0 || b !== 0 || c !== 0 || d !== 0) return null
  // "::" and "::1" are addresses of their own
  return (e === 0 && f === 0xffff) || (e === 0xffff && f === 0) || (e === 0 && f === 0 && (g !== 0 || h > 1)) ? v4(g, h) : null
}

function groupsOf(ip: string): number[] | null {
  const plain = ip.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, ...parts: string[]) => {
    const [a, b, c, d] = parts.slice(0, 4).map(Number) as [number, number, number, number]
    return `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  })
  const [head = '', tail] = plain.split('::')
  const read = (text: string): number[] => (text === '' ? [] : text.split(':').map((one) => Number.parseInt(one, 16)))
  const [first, last] = [read(head), read(tail ?? '')]
  const all = tail === undefined ? first : [...first, ...Array<number>(Math.max(0, 8 - first.length - last.length)).fill(0), ...last]
  return all.length === 8 && all.every((one) => one >= 0 && one <= 0xffff) ? all : null
}

/** As a browser writes it: `0x7f.1` is 127.0.0.1. Without the brackets of IPv6 and the dot at the end. */
export const plainHost = (host: string): string => new URL(`https://${host}/`).hostname.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '')

/** What a host says by itself. Null: only its numbers can tell. `name`: as `plainHost` gives it. */
export function placeOfName(name: string): Place | null {
  if (isIP(name) !== 0) return placeOf(name)
  if (NEVER_NAMED.includes(name)) return 'never'
  return !name.includes('.') || INSIDE_NAMED.test(name) ? 'inside' : null
}

/** The numbers that need no service for names: of an address with a number, and of this machine. */
export const numbersIn = (name: string): string[] | null => (isIP(name) !== 0 ? [name] : name === 'localhost' || name.endsWith('.localhost') ? ['127.0.0.1'] : null)

export interface Known {
  /** The settings name this host. */
  isNamed: boolean
  /** The company's proxy finds it. Many a network does not know the names of the internet itself, so a name that nobody knows here is fine then. */
  isOverProxy: boolean
}
export type Judgement = 'open' | 'inside' | 'never' | 'unknown'

/** Whether a host may be called. One number that may not is enough: the next call could go there. */
export function judge(name: string, numbers: readonly string[], { isNamed, isOverProxy }: Known): Judgement {
  const places = [placeOfName(name), ...numbers.map(placeOf)]
  if (places.includes('never')) return 'never'
  if (places.includes('inside') && !isNamed) return 'inside'
  return numbers.length === 0 && !isOverProxy ? 'unknown' : 'open'
}

/** Whether a list of the settings names the host: a name, `.example.com` for it and all below it, `*.example.com` for all below it, or one with its port. */
export function isNamed(list: readonly string[], { hostname, host }: Pick<URL, 'hostname' | 'host'>): boolean {
  const name = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  return list.some((one) => {
    const wanted = one.toLowerCase()
    if (wanted === '*') return true
    if (wanted.startsWith('*.')) return name.endsWith(wanted.slice(1))
    return wanted.startsWith('.') ? name.endsWith(wanted) || name === wanted.slice(1) : wanted === name || wanted === hostname || wanted === host
  })
}

/** Whether Bun's `fetch` asks the proxy of the environment for this address. */
export function overProxy({ protocol, hostname, host }: Pick<URL, 'protocol' | 'hostname' | 'host'>, env: Record<string, string | undefined> = process.env): boolean {
  if (!(protocol === 'https:' ? env.HTTPS_PROXY || env.https_proxy : env.HTTP_PROXY || env.http_proxy)) return false
  const direct = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')
  // for Bun a name in this list stands for everything below it too
  return !isNamed(direct.flatMap((one) => (one === '*' ? [one] : [one.replace(/^\*?\./, ''), one.replace(/^(?:\*?\.)?/, '.')])), { hostname, host })
}

/** The same for an address with "https:" on this host. */
export const overHttpsProxy = (host: string, env?: Record<string, string | undefined>): boolean => overProxy({ protocol: 'https:', hostname: host, host }, env)
