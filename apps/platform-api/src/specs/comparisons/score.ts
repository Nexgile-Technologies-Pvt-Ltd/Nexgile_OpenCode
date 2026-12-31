/**
 * RPO-16: which features of different systems may be the same capability, so that a person can say which are. Pure:
 * `features.ts` and `look.ts` read the features, and the tests score made-up systems.
 *
 * A pair is judged by what its two features say, never by a name they share: "Orders" and "Order of steps" have a word in
 * common and nothing else. Three things count:
 *
 * - **Meaning**: how near the vectors of their texts are (LNG-1's model, `meaning.ts`), in any language. The numbers of two
 *   texts are all near to each other, so what counts is how much nearer the pair is than its two features are to the other
 *   system on average.
 * - **Code**: tables and routes with the same names in the lines their rules rest on (`code-names.ts`).
 * - **Words** of their rules, and the numbers in them.
 *
 * What many of the features have counts little. A feature is offered with the one that fits best in each other system, and
 * with one that fits nearly as well, since one system may have two features for what is one in the other. Two features of
 * the same name are always offered.
 */
import { ruleNumbers } from '@nexgile/spec-model/rule-numbers'
import { nameWordsOf, wordsOf } from '../parity/alike.ts'
import { namesInCode } from './code-names.ts'

export interface ScoredFeature {
  id: string
  title: string
  overview: string
  rules: readonly string[]
  /** The lines of code its rules rest on. */
  code: readonly string[]
  /** The vector of its text; null while it is not read, or without the model. */
  vector: Float32Array | null
}
export interface ScoredSystem {
  id: string
  features: readonly ScoredFeature[]
}

/** What speaks for a pair. */
export const PAIR_REASONS = ['name', 'meaning', 'code', 'words'] as const
export type PairReason = (typeof PAIR_REASONS)[number]
export interface CandidatePair {
  a: { system: string; feature: string }
  b: { system: string; feature: string }
  /** 0 to 1. */
  score: number
  why: PairReason[]
  /** Tables and routes that both have, as the first one writes them. */
  shared: string[]
}

/**
 * Measured with the real model on 23 made-up features of five systems (`__tests__/made-up-systems.ts` keeps its numbers).
 * The seven pairs that are the same are 0.854 to 0.919 near, and 0.049 to 0.101 nearer than their features are to the rest
 * of the other system; "Orders" and "Order of steps" are 0.845 near, and 0.049 nearer. One other pair passes both.
 */
const NEARER = { least: 0.02, most: 0.08 } as const
const LEAST_SIMILARITY = 0.85
/** How near two texts about different things are in the middle. */
const USUAL = 0.8
/** From here on a pair is offered. */
export const LEAST_SCORE = 0.35
/** A second partner in the same system is offered when it is this near to the best one. */
const NEARLY = 0.08
/** What about five rare words say: two features with one word each, the same one, are not the same feature. */
const FEW_WORDS = 6
/** Shared names listed with a pair. */
const NAMES_SHOWN = 5

interface Bag {
  id: string
  name: string
  words: Set<string>
  /** Its names in the code, by their words, as written. */
  names: Map<string, string>
  nameWords: Set<string>
  vector: Float32Array | null
}
function bagOf(f: ScoredFeature): Bag {
  const title = new Set(nameWordsOf(f.title))
  const names = new Map<string, string>()
  for (const name of f.code.flatMap(namesInCode)) {
    const key = nameWordsOf(name).join(' ')
    if (!names.has(key)) names.set(key, name)
  }
  const numbers = f.rules.flatMap((r) => ruleNumbers(r).filter((n) => !n.article && !n.word).map((n) => `#${n.key}`))
  // a word of the title says nothing here: its text has it as well
  const words = [f.overview, ...f.rules].flatMap(wordsOf).filter((w) => !title.has(w))
  return { id: f.id, name: [...title].toSorted().join(' '), words: new Set([...words, ...numbers]), names, nameWords: new Set([...names.keys()].flatMap((n) => n.split(' '))), vector: f.vector }
}

const dot = (a: Float32Array, b: Float32Array): number => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!
  return sum
}
const between = (value: number, least: number, most: number) => Math.min(1, Math.max(0, (value - least) / (most - least)))

/** The words of each system's features (`of`), with what each says: one that many features have says little. */
interface Weighed {
  words: Array<Array<[word: string, weight: number]>>
  /** What all words of a feature say together. */
  sizes: number[]
  /** Which features have a word. */
  having: Map<string, number[]>
}
function weigh(systems: ReadonlyArray<readonly Bag[]>, of: (f: Bag) => ReadonlySet<string>): Weighed[] {
  const all = systems.flat()
  const seen = new Map<string, number>()
  for (const f of all) for (const w of of(f)) seen.set(w, (seen.get(w) ?? 0) + 1)
  const weights = new Map([...seen].map(([w, n]) => [w, Math.log(1 + all.length / n) - Math.log(2) + 0.05]))
  return systems.map((features) => {
    const words = features.map((f) => [...of(f)].map((w): [string, number] => [w, weights.get(w)!]))
    const having = new Map<string, number[]>()
    words.forEach((list, at) => {
      for (const [w] of list) {
        const has = having.get(w)
        if (has) has.push(at)
        else having.set(w, [at])
      }
    })
    return { words, having, sizes: words.map((list) => list.reduce((n, [, weight]) => n + weight, 0)) }
  })
}
/** Rows of a table that are worked out in one go; then other requests of this process have their turn: 1,000 features beside 1,000 are a million pairs. */
const AT_ONCE = 25
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
/** `row` for each of `list`, with room for others in between. */
async function rowsOf<T, R>(list: readonly T[], row: (item: T, x: number) => R): Promise<R[]> {
  const out: R[] = []
  for (const [x, item] of list.entries()) {
    out.push(row(item, x))
    if (out.length % AT_ONCE === 0) await breathe()
  }
  return out
}

/**
 * How much of the words of two features both have, 0 to 1; of a feature that says less than `least`, that much counts as
 * said. Looked up from the words, so that a million pairs do not go through all of theirs.
 */
function sharedWords(a: Weighed, b: Weighed, least = 0): Promise<Float64Array[]> {
  const sizes = Float64Array.from(b.sizes, (size) => Math.max(least, size))
  return rowsOf(a.words, (list, x) => {
    const both = new Float64Array(sizes.length)
    for (const [w, weight] of list) for (const y of b.having.get(w) ?? []) both[y]! += weight
    const size = Math.max(least, a.sizes[x]!)
    for (let y = 0; y < both.length; y++) if (both[y]! > 0) both[y] = both[y]! / Math.sqrt(size * sizes[y]!)
    return both
  })
}

/** How near each pair is (`near`), and how much nearer than its two features are to the rest of the other system (`nearer`); NaN where a vector is missing. */
async function nearness(a: readonly Bag[], b: readonly Bag[]): Promise<{ near: Float64Array[]; nearer: (x: number, y: number) => number }> {
  const near = await rowsOf(a, (f) => Float64Array.from(b, (g) => (f.vector && g.vector ? dot(f.vector, g.vector) : Number.NaN)))
  const rows = near.map(() => ({ sum: 0, count: 0 }))
  const columns = b.map(() => ({ sum: 0, count: 0 }))
  near.forEach((row, x) =>
    row.forEach((n, y) => {
      if (Number.isNaN(n)) return
      for (const of of [rows[x]!, columns[y]!]) {
        of.sum += n
        of.count++
      }
    }),
  )
  // a system with one feature has no rest: then what two texts about different things usually have
  const rest = ({ sum, count }: { sum: number; count: number }, n: number) => (count > 1 ? (sum - n) / (count - 1) : USUAL)
  return { near, nearer: (x, y) => near[x]![y]! - (rest(rows[x]!, near[x]![y]!) + rest(columns[y]!, near[x]![y]!)) / 2 }
}

/** The pairs of features of different systems that may be the same, the most alike first. */
export async function candidatePairs(systems: readonly ScoredSystem[], limit = Number.POSITIVE_INFINITY): Promise<CandidatePair[]> {
  const bags: Array<{ id: string; features: Bag[] }> = []
  for (const s of systems) bags.push({ id: s.id, features: await rowsOf(s.features, bagOf) })
  const words = weigh(bags.map((s) => s.features), (f) => f.words)
  const names = weigh(bags.map((s) => s.features), (f) => f.nameWords)
  const out: CandidatePair[] = []
  for (const [i, s] of bags.entries()) {
    for (let j = i + 1; j < bags.length; j++) {
      const t = bags[j]!
      const { near, nearer } = await nearness(s.features, t.features)
      const inCode = await sharedWords(names[i]!, names[j]!)
      const inWords = await sharedWords(words[i]!, words[j]!, FEW_WORDS)
      const isNamedAlike = (x: number, y: number) => s.features[x]!.name !== '' && s.features[x]!.name === t.features[y]!.name
      const meaningOf = (x: number, y: number) => (near[x]![y]! >= LEAST_SIMILARITY ? between(nearer(x, y), NEARER.least, NEARER.most) : 0)
      const scores = await rowsOf(s.features, (_f, x) => {
        const row = new Float64Array(t.features.length)
        const [read, code, said] = [near[x]!, inCode[x]!, inWords[x]!]
        for (let y = 0; y < row.length; y++) {
          // without vectors, code and words have to say it alone
          const told = Number.isNaN(read[y]!) ? 0.6 * code[y]! + 1.6 * said[y]! : 0.75 * meaningOf(x, y) + 0.25 * code[y]! + 0.25 * said[y]!
          row[y] = Math.min(1, isNamedAlike(x, y) ? Math.max(told + 0.2, LEAST_SCORE + 0.05) : told)
        }
        return row
      })
      const best = scores.map((row) => row.reduce((most, n) => Math.max(most, n), Number.NEGATIVE_INFINITY))
      const bestOf = new Float64Array(t.features.length).fill(Number.NEGATIVE_INFINITY)
      for (const row of scores) for (let y = 0; y < row.length; y++) if (row[y]! > bestOf[y]!) bestOf[y] = row[y]!
      scores.forEach((row, x) =>
        row.forEach((score, y) => {
          if (score < LEAST_SCORE) return
          const p = { name: isNamedAlike(x, y) ? 1 : 0, meaning: meaningOf(x, y), code: inCode[x]![y]!, words: inWords[x]![y]! }
          if (!p.name && (score < best[x]! - NEARLY || score < bestOf[y]! - NEARLY)) return
          const [f, g] = [s.features[x]!, t.features[y]!]
          out.push({
            a: { system: s.id, feature: f.id },
            b: { system: t.id, feature: g.id },
            score: Math.round(score * 100) / 100,
            why: PAIR_REASONS.filter((r) => p[r] > (r === 'code' ? 0.2 : r === 'words' ? 0.12 : 0)),
            shared: [...f.names].filter(([key]) => g.names.has(key)).map(([, name]) => name).slice(0, NAMES_SHOWN),
          })
        }),
      )
    }
  }
  return out.toSorted((p, q) => q.score - p.score).slice(0, limit)
}
