/**
 * Learns the weights of a linear chain (`packages/agent-runtime/src/content-checks/meaning/chain.ts`) from texts in which it is said what each word is. Where
 * a source does not say it, a word may be one of several things, and only what it cannot be is learned: an encyclopedia says that `Georgia` is a place,
 * and not whether it means the country.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Chain, ChainWeights, Features } from '../../packages/agent-runtime/src/content-checks/meaning/chain.ts'

export interface Text {
  /** Which source it comes from. */
  src?: string
  lang: string
  text: string
  /** In characters of JavaScript. */
  spans: Array<[start: number, end: number, what: string]>
}

/** `--rounds 6` */
export function option(name: string, otherwise: number): number {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? otherwise : Number(process.argv[at + 1])
}

/** The same row of numbers in each run. */
export function randomFrom(state: number): () => number {
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const filesOf = (folder: string): string[] => readdirSync(folder).filter((name) => name.endsWith('.jsonl')).sort()

export function readTexts(folder: string, name: string, most = Number.POSITIVE_INFINITY): Text[] {
  const out: Text[] = []
  for (const line of readFileSync(join(folder, name), 'utf8').split('\n')) {
    if (out.length >= most) break
    if (line) out.push(JSON.parse(line) as Text)
  }
  return out
}

function grown<T extends Uint32Array | Uint16Array>(array: T, need: number): T {
  if (array.length >= need) return array
  const next = new (array.constructor as new (n: number) => T)(Math.ceil(need * 1.25))
  next.set(array)
  return next
}

/** So many words of a text are looked at together; a word needs no more around it. */
export const LONGEST = 220

/**
 * What pulls each weight back to nothing. `eachTime`: with every word that has the feature, so the most frequent features are held the most. `eachRound`: once
 * in a round, however often the feature comes; so what was seen once stays small, and what a hundred thousand words say counts.
 */
export type Pull = { eachTime: number } | { eachRound: number }

export class Learner<Meaning extends string> {
  wordCount = 0
  rowCount = 0
  private rows = new Uint32Array(1 << 28)
  private ends = new Uint32Array(1 << 22)
  private sets = new Uint16Array(1 << 22)
  private readonly starts: number[] = [0]
  private readonly weights: Float32Array
  private readonly squares: Float32Array
  private readonly steps: Float32Array
  private readonly stepSquares: Float32Array
  private readonly allowed: readonly boolean[]
  /** How strongly each row is pulled when it comes. For `eachRound` nothing, until all texts are there. */
  private readonly pulls: Float32Array
  private readonly eachRound: number | null
  // room for one text, used again and again
  private readonly score: Float64Array
  private readonly alpha: Float64Array
  private readonly beta: Float64Array
  private readonly scale = new Float64Array(LONGEST)
  private readonly gold: Float64Array
  private readonly free: Float64Array
  private readonly step: Float64Array
  private readonly stepGradient: Float64Array

  constructor(private readonly chain: Chain<Meaning>, rowsInAll: number, pull: Pull) {
    const { count } = chain
    this.weights = new Float32Array(rowsInAll * count)
    this.squares = new Float32Array(rowsInAll * count).fill(0.1)
    this.steps = new Float32Array(count * count)
    this.stepSquares = new Float32Array(count * count).fill(1)
    this.allowed = Array.from({ length: count * count }, (_, i) => chain.mayFollow(Math.floor(i / count), i % count))
    this.eachRound = 'eachRound' in pull ? pull.eachRound : null
    this.pulls = new Float32Array(rowsInAll).fill('eachTime' in pull ? pull.eachTime : 0)
    const room = () => new Float64Array(LONGEST * count)
    ;[this.score, this.alpha, this.beta, this.gold, this.free] = [room(), room(), room(), room(), room()]
    ;[this.step, this.stepGradient] = [new Float64Array(count * count), new Float64Array(count * count)]
  }

  /** `sets`: for each word a bit for each label that it may have. At most `LONGEST` words. */
  add({ rows, ends }: Features, sets: Uint16Array): void {
    this.rows = grown(this.rows, this.rowCount + rows.length)
    this.ends = grown(this.ends, this.wordCount + ends.length)
    this.sets = grown(this.sets, this.wordCount + ends.length)
    this.rows.set(rows, this.rowCount)
    ends.forEach((end, i) => (this.ends[this.wordCount + i] = this.rowCount + end))
    this.sets.set(sets, this.wordCount)
    this.rowCount += rows.length
    this.wordCount += ends.length
    this.starts.push(this.wordCount)
  }

  /** All texts once, in another order each time. Returns how far the model is off, for each word. */
  round(rate: number, random: () => number): number {
    const order = Uint32Array.from({ length: this.starts.length - 1 }, (_, i) => i)
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[order[i], order[j]] = [order[j]!, order[i]!]
    }
    if (this.eachRound !== null && this.pulls.every((pull) => pull === 0)) {
      for (let i = 0; i < this.rowCount; i++) this.pulls[this.rows[i]!]!++
      for (let i = 0; i < this.pulls.length; i++) if (this.pulls[i]) this.pulls[i] = this.eachRound / this.pulls[i]!
    }
    let loss = 0
    for (const one of order) loss += this.learn(this.starts[one]!, this.starts[one + 1]!, rate)
    return loss / this.wordCount
  }

  /**
   * Once from the left and once from the right over the words from `first`, for the labels that each word may have (`isFree`: for all). Writes how likely each
   * label is into `into`, adds the steps from label to label times `sign` to the gradient, and returns the logarithm of the sum.
   */
  private pass(first: number, n: number, isFree: boolean, into: Float64Array, sign: number): number {
    const { count: COUNT, begins } = this.chain
    const { score, alpha, beta, scale, step, sets, stepGradient } = this
    let sumOfLogs = 0
    for (let i = 0; i < n; i++) {
      const set = isFree ? 0xffff : sets[first + i]!
      let sum = 0
      for (let l = 0; l < COUNT; l++) {
        let value = 0
        if ((set >> l) & 1) {
          if (i === 0) value = begins[l]!
          else for (let k = 0; k < COUNT; k++) value += alpha[(i - 1) * COUNT + k]! * step[k * COUNT + l]!
          value *= score[i * COUNT + l]!
        }
        alpha[i * COUNT + l] = value
        sum += value
      }
      if (!(sum > 0)) return Number.NaN
      scale[i] = sum
      sumOfLogs += Math.log(sum)
      for (let l = 0; l < COUNT; l++) alpha[i * COUNT + l]! /= sum
    }
    beta.fill(1, (n - 1) * COUNT, n * COUNT)
    for (let i = n - 2; i >= 0; i--) {
      const set = isFree ? 0xffff : sets[first + i + 1]!
      for (let k = 0; k < COUNT; k++) {
        let value = 0
        for (let l = 0; l < COUNT; l++) if ((set >> l) & 1) value += step[k * COUNT + l]! * score[(i + 1) * COUNT + l]! * beta[(i + 1) * COUNT + l]!
        beta[i * COUNT + k] = value / scale[i + 1]!
      }
    }
    for (let i = 0; i < n * COUNT; i++) into[i] = alpha[i]! * beta[i]!
    for (let i = 1; i < n; i++) {
      const set = isFree ? 0xffff : sets[first + i]!
      for (let k = 0; k < COUNT; k++) {
        const a = alpha[(i - 1) * COUNT + k]!
        if (a < 1e-9) continue
        for (let l = 0; l < COUNT; l++) if ((set >> l) & 1) stepGradient[k * COUNT + l]! += (sign * a * step[k * COUNT + l]! * score[i * COUNT + l]! * beta[i * COUNT + l]!) / scale[i]!
      }
    }
    return sumOfLogs
  }

  private learn(first: number, last: number, rate: number): number {
    const { count: COUNT } = this.chain
    const { rows, ends, weights, squares, score, free, gold, steps, stepSquares, step, stepGradient, allowed, pulls } = this
    const n = last - first
    score.fill(0, 0, n * COUNT)
    for (let i = 0; i < n; i++) {
      const at = i * COUNT
      for (let f = first + i === 0 ? 0 : ends[first + i - 1]!; f < ends[first + i]!; f++) {
        const row = rows[f]! * COUNT
        for (let l = 0; l < COUNT; l++) score[at + l]! += weights[row + l]!
      }
      let most = -Infinity
      for (let l = 0; l < COUNT; l++) most = Math.max(most, score[at + l]!)
      for (let l = 0; l < COUNT; l++) score[at + l] = Math.exp(score[at + l]! - most)
    }
    for (let i = 0; i < step.length; i++) step[i] = allowed[i] ? Math.exp(steps[i]!) : 0
    stepGradient.fill(0)
    const known = this.pass(first, n, false, gold, -1)
    // a source that contradicts itself teaches nothing
    if (Number.isNaN(known)) return 0
    const loss = this.pass(first, n, true, free, 1) - known
    for (let i = 0; i < n; i++) {
      let any = 0
      for (let l = i * COUNT; l < (i + 1) * COUNT; l++) {
        free[l]! -= gold[l]!
        any = Math.max(any, Math.abs(free[l]!))
      }
      if (any < 0.002) continue
      for (let f = first + i === 0 ? 0 : ends[first + i - 1]!; f < ends[first + i]!; f++) {
        const pull = pulls[rows[f]!]!
        const row = rows[f]! * COUNT
        for (let l = 0; l < COUNT; l++) {
          const g = free[i * COUNT + l]! + pull * weights[row + l]!
          squares[row + l]! += g * g
          weights[row + l]! -= (rate * g) / Math.sqrt(squares[row + l]!)
        }
      }
    }
    for (let i = 0; i < stepGradient.length; i++) {
      if (!allowed[i]) continue
      stepSquares[i]! += stepGradient[i]! ** 2
      steps[i]! -= (rate * stepGradient[i]!) / Math.sqrt(stepSquares[i]!)
    }
    return loss
  }

  /** What it has learned, for `packed`. */
  learned(): Learned {
    return { weights: this.weights, steps: this.steps.map((step, i) => (this.allowed[i] ? step : Number.NEGATIVE_INFINITY)) }
  }

  packed(least: number, top: number): ChainWeights & { rows: Int8Array } {
    return packed([this.learned()], least, top)
  }
}

export interface Learned {
  weights: Float32Array
  steps: Float32Array
}

/**
 * Eight bits for each weight. What is less than `least` is nothing, and none is more than `top`. Of several that learned the same, each from other texts, it is
 * the mean: what only one of them believes counts little.
 */
export function packed(all: readonly Learned[], least: number, top: number): ChainWeights & { rows: Int8Array } {
  const [{ weights, steps }] = all as [Learned]
  const mean = (of: (one: Learned) => number): number => all.reduce((sum, one) => sum + of(one), 0) / all.length
  let most = 0
  for (let i = 0; i < weights.length; i++) most = Math.max(most, Math.abs(mean((one) => one.weights[i]!)))
  const scale = Math.min(most, top) / 127
  const small = new Int8Array(weights.length)
  for (let i = 0; i < weights.length; i++) {
    const weight = mean((one) => one.weights[i]!)
    small[i] = Math.abs(weight) < least ? 0 : Math.max(-127, Math.min(127, Math.round(weight / scale)))
  }
  return { rows: small, scale, steps: steps.map((_, i) => mean((one) => one.steps[i]!)) }
}
