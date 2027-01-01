/** Where somebody comes from, as far as a limit needs it. The address itself is never written down (#2177). */
import { createHash } from 'node:crypto'
import type { keyedDigests } from '../ledger/keyed-digest.ts'

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** `203.0.113.7:51234` and `[2001:db8::1]:443`: some proxies, such as the Application Gateway of Azure, write the port behind the address. */
const PORT = /^(?:\[([^\]]*)\]|(\d+(?:\.\d+){3}))(?::\d+)?$/

/** One address of version 4, or the first half of one of version 6: all of it belongs to one household or one company. An address that cannot be read is a network of its own. */
export function networkOf(address: string): string {
  const typed = address.trim().toLowerCase()
  const [, new6, old4] = PORT.exec(typed) ?? []
  const plain = (new6 ?? old4 ?? typed).split('%')[0]!
  const inside = /^(?:::ffff:|::)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(plain)?.[1] ?? plain
  if (V4.test(inside) && inside.split('.').every((part) => Number(part) < 256)) return inside
  const halves = plain.split('::')
  if (!/^[0-9a-f:.]+$/.test(plain) || !plain.includes(':') || halves.length > 2) return 'unknown'
  const [front, back] = halves.map((half) => (half === '' ? [] : half.split(':'))) as [string[], string[] | undefined]
  const all = back === undefined ? front : [...front, ...Array.from({ length: Math.max(0, 8 - front.length - back.length) }, () => '0'), ...back]
  if (all.length !== 8 || all.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return 'unknown'
  return `${all.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':')}::`
}

export const plainDigest = (...parts: string[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
/** Another one each day, so that nobody can follow a network, and nobody who has only the database can try all addresses. */
export const digestOfNetwork = (digests: ReturnType<typeof keyedDigests>, { day, network }: { day: string; network: string }): string => digests(plainDigest('network', day, network))[0].digest.slice(0, 32)
