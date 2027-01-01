/**
 * Compares the fingerprints of new code with a set made from open projects (SCN-7, docs/cloud/public-code-check.md).
 *
 * A single number that two files share says little. A copy is a chain: many numbers of one file of the set, in the same order, close to each other.
 */
import { PRINTS_VERSION, GRAM, type Prints } from './fingerprints.ts'
import { byKind } from './licences.ts'

export interface OpenProject {
  /** `lodash`, `org.hibernate:hibernate-core`. */
  name: string
  version: string
  /** Where it was fetched from: `npm`, `pypi`, `go`, `maven`, `crates`. */
  from: string
  /** As the project says it, in SPDX words where it does (`MIT OR GPL-2.0-only`). */
  licence: string
  url: string
}

export interface SetHeader {
  version: number
  /** When it was made, as a date. */
  made: string
  projects: OpenProject[]
  /** Each file: the project's place in the list above, and its path there. */
  files: Array<[project: number, path: string]>
  /** How many numbers follow. */
  count: number
}

export interface PublicCodeSet extends SetHeader {
  hash: Float64Array
  file: Uint32Array
  from: Uint32Array
  /** How many lines a passage goes over, beside its first one. */
  more: Uint8Array
}

const MAGIC = 0x4350584e // "NXPC"

export class NotASet extends Error {
  override name = 'NotASet'
}

/** The bytes of a set: a head of 16, the words as JSON, then the numbers, sorted. */
export function writeSet(header: Omit<SetHeader, 'version' | 'count'>, rows: Pick<PublicCodeSet, 'hash' | 'file' | 'from' | 'more'>): Uint8Array {
  const count = rows.hash.length
  const words = new TextEncoder().encode(JSON.stringify({ version: PRINTS_VERSION, made: header.made, projects: header.projects, files: header.files, count } satisfies SetHeader))
  const pad = (n: number) => (n + 7) & ~7
  const start = 16 + pad(words.length)
  const out = new Uint8Array(start + count * 17)
  new Uint32Array(out.buffer, 0, 4).set([MAGIC, PRINTS_VERSION, words.length, count])
  out.set(words, 16)
  out.set(new Uint8Array(rows.hash.buffer, rows.hash.byteOffset, count * 8), start)
  out.set(new Uint8Array(rows.file.buffer, rows.file.byteOffset, count * 4), start + count * 8)
  out.set(new Uint8Array(rows.from.buffer, rows.from.byteOffset, count * 4), start + count * 12)
  out.set(rows.more.subarray(0, count), start + count * 16)
  return out
}

/** Reads a set, or throws `NotASet` in words. The numbers stay where they are: nothing is copied. */
export function readSet(bytes: Uint8Array): PublicCodeSet {
  const at = bytes.byteOffset % 8 === 0 ? bytes : bytes.slice()
  if (at.length < 16) throw new NotASet('The file is too short to be a set of fingerprints.')
  const [magic, version, length, count] = new Uint32Array(at.buffer, at.byteOffset, 4) as unknown as [number, number, number, number]
  if (magic !== MAGIC) throw new NotASet('The file is no set of fingerprints.')
  if (version !== PRINTS_VERSION) throw new NotASet(`The set was made in way ${version}, and this program compares in way ${PRINTS_VERSION}. Make the set anew with the script of this version.`)
  const start = 16 + ((length + 7) & ~7)
  if (at.length !== start + count * 17) throw new NotASet('The set is cut off or changed.')
  let header: SetHeader
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(at.subarray(16, 16 + length))) as SetHeader
  } catch {
    throw new NotASet('The list of projects in the set cannot be read.')
  }
  if (!Array.isArray(header.projects) || !Array.isArray(header.files) || header.count !== count) throw new NotASet('The list of projects in the set is not complete.')
  const b = at.byteOffset + start
  return {
    ...header,
    hash: new Float64Array(at.buffer, b, count),
    file: new Uint32Array(at.buffer, b + count * 8, count),
    from: new Uint32Array(at.buffer, b + count * 12, count),
    more: new Uint8Array(at.buffer, b + count * 16, count),
  }
}

/** The first place of the sorted list that is not below `value`. */
function lowerBound(sorted: Float64Array, value: number): number {
  let [low, high] = [0, sorted.length]
  while (low < high) {
    const middle = (low + high) >>> 1
    if (sorted[middle]! < value) low = middle + 1
    else high = middle
  }
  return low
}

export interface CodeHit {
  /** The lines of the new code. */
  from: number
  to: number
  /** 0 to 100: how much of the passage stands there too. */
  alike: number
  project: OpenProject
  path: string
  /** The lines in the file of the project. */
  theirFrom: number
  theirTo: number
  /** Other projects in which the same passage stands, equally alike. */
  also: Array<{ project: OpenProject; path: string }>
}

/** A passage is a copy from this many tokens on, about eight lines: below that, many people write the same. */
export const MIN_TOKENS = 90
export const MIN_LINES = 6
export const MIN_ALIKE = 60
const MIN_PRINTS = 6
/** The same number so many times in one file, and no more, stands in the set: a table that was written out by hand would fill it. */
export const REPEATED = 3
/** A gap in a chain: what somebody added or left out in a copy. */
const GAP_TOKENS = 90
const GAP_LINES = 40
const ALSO_MAX = 5
/** Of two projects with the same passage none is the more likely one while the smaller has this much of the larger. */
const EQUALLY = 0.9

interface Chain { file: number; prints: number[]; from: number; to: number; last: number; lastLine: number }

export function compare(prints: Prints, set: PublicCodeSet): CodeHit[] {
  const open = new Map<number, Chain[]>()
  const all: Chain[] = []
  // what comes back more often than the set keeps it is not missed there: `counted[p]` is how many of the numbers before `p` could stand in it
  const times = new Map<number, number>()
  const counted = new Uint32Array(prints.hash.length + 1)
  for (let p = 0; p < prints.hash.length; p++) {
    const value = prints.hash[p]!
    const n = times.get(value) ?? 0
    times.set(value, n + 1)
    counted[p + 1] = counted[p]! + (n < REPEATED ? 1 : 0)
    for (let r = lowerBound(set.hash, value); r < set.hash.length && set.hash[r] === value; r++) {
      const file = set.file[r]!
      const line = set.from[r]!
      const end = line + set.more[r]!
      const chains = open.get(file) ?? []
      let best: Chain | undefined
      for (const c of chains) {
        if (c.last === p || line < c.lastLine || line - c.lastLine > GAP_LINES || prints.token[p]! - prints.token[c.last]! > GAP_TOKENS) continue
        if (!best || c.lastLine > best.lastLine) best = c
      }
      if (best) {
        best.prints.push(p); best.last = p; best.lastLine = line; best.to = Math.max(best.to, end)
      } else {
        const c: Chain = { file, prints: [p], from: line, to: end, last: p, lastLine: line }
        chains.push(c); all.push(c)
      }
      // a chain that nothing can join any more is not looked at again
      open.set(file, chains.length > 32 ? chains.filter((c) => prints.token[p]! - prints.token[c.last]! <= GAP_TOKENS) : chains)
    }
  }
  const found = all.flatMap((c) => {
    if (c.prints.length < MIN_PRINTS) return []
    const [first, last] = [c.prints[0]!, c.prints.at(-1)!]
    const [from, to] = [prints.from[first]!, Math.max(...c.prints.map((p) => prints.to[p]!))]
    const tokens = prints.token[last]! + GRAM - prints.token[first]!
    const more = c.prints.filter((p) => counted[p + 1] === counted[p]).length
    const alike = Math.round((100 * c.prints.length) / (counted[last + 1]! - counted[first]! + more))
    return tokens < MIN_TOKENS || to - from + 1 < MIN_LINES || alike < MIN_ALIKE ? [] : [{ ...c, first, final: last, linesFrom: from, linesTo: to, alike }]
  })
  // the largest one first; what lies over it for the most part is the same passage in another project
  found.sort((a, b) => b.prints.length - a.prints.length || b.alike - a.alike || a.file - b.file)
  const passages: Array<Array<(typeof found)[number]>> = []
  for (const f of found) {
    const lines = f.linesTo - f.linesFrom + 1
    const same = passages.find(([h]) => Math.min(h!.linesTo, f.linesTo) - Math.max(h!.linesFrom, f.linesFrom) + 1 > lines / 2)
    if (!same) passages.push([f])
    else if (f.prints.length >= same[0]!.prints.length * EQUALLY && !same.some((o) => projectOf(o) === projectOf(f))) same.push(f)
  }
  function projectOf(f: { file: number }): OpenProject {
    return set.projects[set.files[f.file]![0]]!
  }
  return passages.map((same) => {
    // the same lines in several projects: whoever copies them may take them from the one that asks for least
    const [best, ...others] = same.toSorted((a, b) => byKind(projectOf(a).licence, projectOf(b).licence))
    const place = (f: { file: number }) => ({ project: projectOf(f), path: set.files[f.file]![1] })
    return { from: best!.linesFrom, to: best!.linesTo, alike: best!.alike, ...place(best!), theirFrom: best!.from, theirTo: best!.to, also: others.slice(0, ALSO_MAX).map(place) }
  }).sort((a, b) => a.from - b.from)
}
