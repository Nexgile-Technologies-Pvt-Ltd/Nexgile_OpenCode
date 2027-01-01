/**
 * The closed process that matches two lists (`index.ts` starts it). Its environment is empty and it opens no file and no line. The rows come over the standard input and live as long as
 * the process, a few seconds. What it says holds keys and numbers; an error says nothing of a row, because nobody reads the error output.
 */
import { cleanRecord, type CleanRecord } from '../record.ts'
import { decide } from '../decide.ts'
import type { MatchRow } from '../fields.ts'
import { type GivenHead, linesOf, type MatchNumbers, pairLine } from './lines.ts'

const begun = performance.now()
const lines = linesOf(new Uint8Array(await Bun.stdin.arrayBuffer()))
const { lefts, rights, borders, learned: known, lessons, said } = lines.next().value as GivenHead

interface Side {
  keys: string[]
  records: CleanRecord[]
  without: number
}
function read(count: number): Side {
  const [keys, records]: [string[], CleanRecord[]] = [[], []]
  const places = new Map<string, number>()
  const double = new Set<number>()
  let without = 0
  for (let at = 0; at < count; at++) {
    const row = lines.next().value as MatchRow
    const key = row[0] as string | null
    if (key === null || key === '') {
      without++
      continue
    }
    const before = places.get(key)
    if (before !== undefined) double.add(before)
    else {
      places.set(key, keys.length)
      keys.push(key)
      records.push(cleanRecord(row))
    }
    if (before !== undefined) without++
  }
  if (double.size === 0) return { keys, records, without }
  // two records with one key: nobody could say which of them is meant
  const isAlone = (_: unknown, at: number): boolean => !double.has(at)
  return { keys: keys.filter(isAlone), records: records.filter(isAlone), without: without + double.size }
}

const left = read(lefts)
const right = read(rights)
const placesOf = ({ keys }: Side): ReadonlyMap<string, number> => (said.length === 0 ? new Map() : new Map(keys.map((key, at) => [key, at])))
const places = { left: placesOf(left), right: placesOf(right) }
const same = new Map<number, number>()
const apart = new Map<number, Set<number>>()
for (const [from, to, what] of said) {
  const [l, r] = [places.left.get(from), places.right.get(to)]
  if (l === undefined || r === undefined) continue
  if (what === 'same') same.set(l, r)
  else apart.set(l, (apart.get(l) ?? new Set()).add(r))
}
const { pairs, compared, learned, answered } = decide(left.records, right.records, { borders, lessons, said: { same, apart }, ...(known && { learned: known }) })
const sure = pairs.filter(({ result }) => result === 'same').length
const numbers: MatchNumbers = {
  lefts: left.keys.length, rights: right.keys.length, without: { lefts: left.without, rights: right.without },
  same: sure, look: pairs.length - sure, none: left.keys.length - pairs.length, compared, ms: Math.round(performance.now() - begun),
}
const out = Bun.stdout.writer()
out.write(JSON.stringify({ numbers, learned, answered: answered.map((pair) => ({ ...pair, left: left.keys[pair.left]!, right: right.keys[pair.right]! })) }))
for (const pair of pairs) out.write(`\n${pairLine({ ...pair, left: left.keys[pair.left]!, right: right.keys[pair.right]! })}`)
await out.end()
