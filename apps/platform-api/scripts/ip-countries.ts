/**
 * Makes `src/audit/overview/ip-countries.bin.gz` again: to which country the five registries of the internet (AFRINIC, APNIC, ARIN, LACNIC, RIPE NCC) gave
 * which addresses. They publish it together every day as the "extended allocation and assignment report" of the NRO, for everybody to use, and say that it is
 * no statement about where an address is used today (docs/legal/third-party-terms.md). Once or twice a year is enough: addresses seldom change their country.
 *
 *   bun apps/platform-api/scripts/ip-countries.ts              # fetches the report of today
 *   bun apps/platform-api/scripts/ip-countries.ts <file>       # one that is there already
 */
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { COUNTRIES_FILE, packCountries, type Range } from '../src/audit/overview/countries.ts'

export const REPORT = 'https://ftp.ripe.net/pub/stats/ripencc/nro-stats/latest/nro-delegated-stats'
/** No countries: Europe and Asia as a whole, and "nobody". */
const NOT_ONE = new Set(['ZZ', 'EU', 'AP'])

/** Ranges beside each other with the same country become one. */
function joined(ranges: Array<[number, number, string]>): Range[] {
  ranges.sort(([a], [b]) => a - b)
  const out: Array<[number, number, string]> = []
  for (const [from, to, country] of ranges) {
    const last = out.at(-1)
    if (last && from <= last[1] + 1 && last[2] === country) last[1] = Math.max(last[1], to)
    else if (!last || from > last[1]) out.push([from, to, country])
    else if (to > last[1]) out.push([last[1] + 1, to, country])
  }
  return out
}

/** The first 48 bits of an address of version 6, as the report writes it: `2001:200::`. */
const first48 = (address: string): number => {
  const [a = 0, b = 0, c = 0] = address.split('::')[0]!.split(':').map((group) => Number.parseInt(group || '0', 16))
  return a * 2 ** 32 + b * 2 ** 16 + c
}

/** One line: `ripencc|DE|ipv4|5.1.0.0|65536|20120702|assigned|…`. */
export function rangesOf(report: string): { day: string; four: Range[]; six: Range[] } {
  const [four, six]: [Array<[number, number, string]>, Array<[number, number, string]>] = [[], []]
  let day = ''
  for (const line of report.split('\n')) {
    const [who, country = '', type, start = '', size, , state] = line.split('|')
    if (who === '2') day = type ?? ''
    if ((state !== 'assigned' && state !== 'allocated') || !/^[A-Z]{2}$/.test(country) || NOT_ONE.has(country)) continue
    if (type === 'ipv4') {
      const from = start.split('.').reduce((sum, part) => sum * 256 + Number(part), 0)
      four.push([from, from + Number(size) - 1, country])
    } else if (type === 'ipv6') {
      const from = first48(start)
      six.push([from, from + 2 ** Math.max(0, 48 - Number(size)) - 1, country])
    }
  }
  return { day, four: joined(four), six: joined(six) }
}

if (import.meta.main) {
  const [file] = process.argv.slice(2)
  const report = file ? await readFile(file, 'utf8') : await (await fetch(REPORT)).text()
  const { day, four, six } = rangesOf(report)
  if (four.length < 100_000 || six.length < 30_000 || !/^\d{8}$/.test(day)) throw new Error(`the report is not whole: ${four.length} and ${six.length} ranges, of the day "${day}"`)
  const bytes = gzipSync(packCountries(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`, four, six), { level: 9 })
  await writeFile(COUNTRIES_FILE, bytes)
  console.log(`${four.length} ranges of version 4 and ${six.length} of version 6, of ${day}, in ${bytes.length} bytes`)
}
