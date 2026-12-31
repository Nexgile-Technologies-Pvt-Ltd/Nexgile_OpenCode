/**
 * Addresses and ranges of the internet, version 4 and 6, for the list of addresses from which an organisation can be reached (CTL-4,
 * docs/cloud/allowed-addresses.md). The page that edits the list and the platform that holds to it read them with the same code.
 *
 * An address of version 4 that comes written as one of version 6 (`::ffff:192.0.2.1`) is the one of version 4: that is how a server that
 * listens for both sees it (RFC 4291, 2.5.5.2).
 */
export interface Address {
  version: 4 | 6
  value: bigint
}

export interface Range {
  version: 4 | 6
  first: bigint
  last: bigint
  /** As it is written everywhere: `203.0.113.0/24`, `2001:db8:1::/48`. One address alone has its prefix too (`/32`, `/128`). */
  text: string
  prefix: number
}

export type RangeProblem = 'not_an_address' | 'prefix' | 'everything'

const BITS = { 4: 32, 6: 128 } as const
const MAPPED = 0xffffn << 32n

function version4(text: string): bigint | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  let value = 0n
  for (const part of parts) {
    // `010` is 8 for some programs and 10 for others
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) return null
    value = value << 8n | BigInt(part)
  }
  return value
}

function version6(text: string): bigint | null {
  let rest = text
  // the end may be written as an address of version 4
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(rest)
  if (dotted) {
    const end = version4(dotted[2]!)
    if (end === null) return null
    rest = `${dotted[1]}${(end >> 16n).toString(16)}:${(end & 0xffffn).toString(16)}`
  }
  const halves = rest.split('::')
  if (halves.length > 2) return null
  const groupsOf = (half: string) => (half === '' ? [] : half.split(':'))
  const [before, after] = [groupsOf(halves[0]!), groupsOf(halves[1] ?? '')]
  const missing = 8 - before.length - after.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  let value = 0n
  for (const group of [...before, ...Array<string>(halves.length === 1 ? 0 : missing).fill('0'), ...after]) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null
    value = value << 16n | BigInt(`0x${group}`)
  }
  return value
}

/** Null for anything that is not one address. */
export function readAddress(text: string): Address | null {
  const four = version4(text)
  if (four !== null) return { version: 4, value: four }
  const six = text.length <= 45 && text.includes(':') ? version6(text) : null
  if (six === null) return null
  return six >> 32n === 0xffffn ? { version: 4, value: six - MAPPED } : { version: 6, value: six }
}

/** The shortest way to write it (RFC 5952). */
export function writeAddress({ version, value }: Address): string {
  if (version === 4) return [24n, 16n, 8n, 0n].map((shift) => value >> shift & 255n).join('.')
  const groups = Array.from({ length: 8 }, (_, i) => (value >> BigInt(112 - 16 * i) & 0xffffn).toString(16))
  let [start, length] = [0, 0]
  for (let i = 0; i < 8; i++) {
    let end = i
    while (end < 8 && groups[end] === '0') end++
    if (end - i > length) [start, length] = [i, end - i]
  }
  if (length < 2) return groups.join(':')
  return `${groups.slice(0, start).join(':')}::${groups.slice(start + length).join(':')}`
}

/** The range that an address begins, with so many of its first bits fixed. */
export function rangeOf({ version, value }: Address, prefix: number): Range {
  const free = BigInt(BITS[version] - prefix)
  const first = value >> free << free
  return { version, first, last: first + (1n << free) - 1n, prefix, text: `${writeAddress({ version, value: first })}/${prefix}` }
}

/** What somebody typed: an address, or one with `/` and the number of its fixed bits. Bits behind them are dropped: `192.0.2.7/24` is `192.0.2.0/24`. */
export function readRange(typed: string): Range | RangeProblem {
  const [, text, bits] = /^\s*([^\s/]+)(?:\/([^\s/]*))?\s*$/.exec(typed) ?? []
  const address = text === undefined ? null : readAddress(text)
  if (!address) return 'not_an_address'
  if (bits === undefined) return rangeOf(address, BITS[address.version])
  // a mapped address counts its bits from the front of version 6
  const isMapped = address.version === 4 && text!.includes(':')
  const prefix = /^(?:0|[1-9]\d{0,2})$/.test(bits) ? Number(bits) - (isMapped ? 96 : 0) : -1
  if (prefix < 0 || prefix > BITS[address.version]) return 'prefix'
  return prefix === 0 ? 'everything' : rangeOf(address, prefix)
}

const holds = (range: Range, { version, value }: Address): boolean => range.version === version && value >= range.first && value <= range.last

/** The narrowest range that has the address. */
export function narrowestOf<R extends { range: Range }>(entries: readonly R[], address: Address): R | null {
  let found: R | null = null
  for (const entry of entries) if (holds(entry.range, address) && (!found || entry.range.prefix > found.range.prefix)) found = entry
  return found
}

/** Many ranges, asked with each request: joined and sorted once, then found by halves. */
export class AddressSet {
  private readonly spans: Record<4 | 6, Array<readonly [first: bigint, last: bigint]>> = { 4: [], 6: [] }

  constructor(ranges: Iterable<Range>) {
    const sorted = [...ranges].sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0))
    for (const { version, first, last } of sorted) {
      const spans = this.spans[version]
      const before = spans.at(-1)
      if (before && first <= before[1] + 1n) spans[spans.length - 1] = [before[0], last > before[1] ? last : before[1]]
      else spans.push([first, last])
    }
  }

  has({ version, value }: Address): boolean {
    const spans = this.spans[version]
    let [low, high] = [0, spans.length - 1]
    while (low <= high) {
      const middle = (low + high) >> 1
      const [first, last] = spans[middle]!
      if (value < first) high = middle - 1
      else if (value > last) low = middle + 1
      else return true
    }
    return false
  }
}

const PRIVATE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', 'fc00::/7', 'fe80::/10', '::1/128'].map((text) => readRange(text) as Range)

/** Whether nobody on the internet has such an address: it counts only where Nexgile runs in the same network (RFC 1918, 6598, 4193). */
export function isPrivateRange(range: Range): boolean {
  return PRIVATE.some((one) => one.version === range.version && range.first >= one.first && range.last <= one.last)
}
