/**
 * The country of an address, looked up in a file of our own, so that no address of anybody leaves the platform (SEE-6). The file is made by
 * `scripts/ip-countries.ts` out of what the five registries of the internet publish every day: to which country they gave which addresses. That is where a
 * provider is at home and not where a person sits, which is what "from a new country" needs: whoever is with a provider of another country shows, whoever moves
 * inside one does not. It says nothing about private addresses and those that nobody holds.
 */
import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { gunzipSync } from 'node:zlib'

export const COUNTRIES_FILE = new URL('./ip-countries.bin.gz', import.meta.url)

/** Ranges in their order, none of which touch: from, to, and the country of each. */
interface Ranges {
  from: Float64Array
  to: Float64Array
  country: Uint8Array
}
interface Countries {
  codes: string[]
  /** Addresses as numbers. */
  four: Ranges
  /** The first 48 bits of the address: nobody gets less than that. */
  six: Ranges
}
export type Range = readonly [from: number, to: number, country: string]

/** One JSON line with the day, the codes and the number of ranges, then for each range the distance to the last one, its length and its country. */
export function packCountries(day: string, four: readonly Range[], six: readonly Range[]): Uint8Array {
  const codes = [...new Set([...four, ...six].map(([, , country]) => country))].sort()
  const bytes = [...Buffer.from(`${JSON.stringify({ day, codes, four: four.length, six: six.length })}\n`)]
  const write = (value: number) => {
    let left = value
    for (; left > 127; left = Math.floor(left / 128)) bytes.push((left % 128) + 128)
    bytes.push(left)
  }
  for (const ranges of [four, six]) {
    let last = 0
    for (const [from, to, country] of ranges) {
      write(from - last)
      write(to - from)
      bytes.push(codes.indexOf(country))
      last = to
    }
  }
  return Uint8Array.from(bytes)
}

export function readCountries(bytes: Uint8Array): Countries & { day: string } {
  const end = bytes.indexOf(10)
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end))) as { day: string; codes: string[]; four: number; six: number }
  let at = end + 1
  const read = (): number => {
    let [value, times] = [0, 1]
    for (;;) {
      const byte = bytes[at++]!
      value += (byte & 127) * times
      if (byte < 128) return value
      times *= 128
    }
  }
  const ranges = (count: number): Ranges => {
    const all = { from: new Float64Array(count), to: new Float64Array(count), country: new Uint8Array(count) }
    let last = 0
    for (let i = 0; i < count; i++) {
      const from = last + read()
      last = from + read()
      all.from[i] = from
      all.to[i] = last
      all.country[i] = bytes[at++]!
    }
    return all
  }
  return { day: head.day, codes: head.codes, four: ranges(head.four), six: ranges(head.six) }
}

const fourOf = (address: string): number => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0)

/** The eight groups of an address of version 6. */
function groupsOf(address: string): number[] {
  const [start = '', rest] = address.split('::')
  const groups = (text: string) => text.split(':').filter(Boolean).map((group) => Number.parseInt(group, 16))
  if (rest === undefined) return groups(start)
  const [first, last] = [groups(start), groups(rest)]
  return [...first, ...Array<number>(8 - first.length - last.length).fill(0), ...last]
}

function find({ from, to, country }: Ranges, value: number): number | null {
  let [low, high] = [0, from.length - 1]
  while (low <= high) {
    const middle = (low + high) >> 1
    if (value < from[middle]!) high = middle - 1
    else if (value > to[middle]!) low = middle + 1
    else return country[middle]!
  }
  return null
}

let kept: Countries | null = null
const all = (): Countries => (kept ??= readCountries(gunzipSync(readFileSync(COUNTRIES_FILE))))

/** The two letters of the country (ISO 3166). Null: nobody knows, such as for an address inside a company. */
export function countryOf(address: string): string | null {
  // an address of version 4 inside one of version 6
  const inside = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1]
  const text = inside ?? address
  const version = isIP(text)
  if (version === 0 || text.includes('%')) return null
  const { four, six, codes } = all()
  let found: number | null
  if (version === 4) found = find(four, fourOf(text))
  else {
    const [a, b, c] = groupsOf(text.includes('.') ? '::' : text)
    found = find(six, a! * 2 ** 32 + b! * 2 ** 16 + c!)
  }
  return found === null ? null : codes[found]!
}
