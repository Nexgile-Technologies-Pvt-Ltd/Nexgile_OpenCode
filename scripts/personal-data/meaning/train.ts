/**
 * Trains the small model that finds names, addresses and user names (`packages/agent-runtime/src/content-checks/meaning`), SAF-3.
 *
 *   bun scripts/personal-data/meaning/train.ts <folder> [--rounds 6]
 *
 * The folder holds `lists.json`, `sources.json` and the texts as JSON lines, `{ "lang": "de", "text": "…", "spans": [[0, 4, "PER"]] }`, that `prepare.py`
 * makes from public sources (see its head for them and their licences). Files with `train` in their name are learned, files with `test`
 * are only measured. It writes `model.bin`.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { featuresOf, type Lists, plainOf, ROWS } from '../../../packages/agent-runtime/src/content-checks/meaning/features.ts'
import { KnownWords } from '../../../packages/agent-runtime/src/content-checks/meaning/known-words.ts'
import { LABELS, mayFollow, meaningsIn, type Sure, type Weights, writeWeights } from '../../../packages/agent-runtime/src/content-checks/meaning/model.ts'
import { madeUpTexts, someName, type Sources } from './made-up-texts.ts'
import { type Word, wordsOf } from '../../../packages/agent-runtime/src/content-checks/meaning/words.ts'

const COUNT = LABELS.length
const folder = process.argv[2]!
const option = (name: string, otherwise: number) => {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? otherwise : Number(process.argv[at + 1])
}
const ROUNDS = option('rounds', 6)
/** Texts of one file at most: the sources differ in length and in worth. */
const MOST: ReadonlyArray<readonly [part: string, most: number]> = [['wiki_train_de', 26_000], ['wiki_train_en', 26_000], ['wiki_train_fr', 26_000], ['wiki_train_es', 26_000], ['gretel_train_en', 4_000], ['gretel', 3_000], ['nemo', 9_000], ['nym', 60_000], ['wiki', 8_000]]
const MADE_UP = option('made-up', 60_000)
const SMALLER = option('smaller', 1)
const RATE = option('rate', 0.12)
const PULL = option('pull', 2e-7)

export interface Text {
  lang: string
  text: string
  spans: Array<[start: number, end: number, what: string]>
}

let state = 20_35
const random = () => {
  state = (state + 0x6d2b79f5) >>> 0
  let t = state
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function readTexts(name: string, most = Number.POSITIVE_INFINITY): Text[] {
  const lines = readFileSync(join(folder, name), 'utf8').split('\n')
  const out: Text[] = []
  for (const line of lines) {
    if (out.length >= most) break
    if (line) out.push(JSON.parse(line) as Text)
  }
  return out
}

const WHAT = new Set(['PER', 'ADR', 'LOC', 'ORG', 'USR'])

/** The label of each word. Parts of one thing with nothing but a space between them, and parts of an address with a comma, are one. */
export function labelsFor(words: readonly Word[], { text, spans }: Text): Uint8Array {
  const labels = new Uint8Array(words.length)
  const wanted = spans.filter(([, , what]) => WHAT.has(what)).sort((a, b) => a[0] - b[0])
  let w = 0
  let before: { what: string; end: number; word: number } | null = null
  for (const [start, end, what] of wanted) {
    while (w < words.length && words[w]!.end <= start) w++
    const joined = before !== null && before.what === what && (what === 'ADR' ? /^[\s,]*$/ : /^[^\S\n]+$/).test(text.slice(before.end, start))
    if (joined) for (let i = before!.word; i < w; i++) labels[i] = LABELS.indexOf(`I-${what}` as 'I-PER')
    let isFirst = !joined
    for (; w < words.length && words[w]!.start < end; w++) {
      if (words[w]!.text === '\n' && what !== 'ADR') {
        isFirst = true
        continue
      }
      labels[w] = LABELS.indexOf(`${isFirst ? 'B' : 'I'}-${what}` as 'B-PER')
      isFirst = false
    }
    before = { what, end, word: w }
  }
  return labels
}

const sources = JSON.parse(readFileSync(join(folder, 'sources.json'), 'utf8')) as Sources

/**
 * Other names in the place of some: the model has to learn a name from what stands around it and not by heart. A name of one word stays of its
 * kind, as far as the lists say it.
 */
function renamed(one: Text): Text {
  if (random() > 0.5) return one
  let [text, moved] = ['', 0]
  let at = 0
  const spans: Text['spans'] = []
  for (const [start, end, what] of [...one.spans].sort((a, b) => a[0] - b[0])) {
    if (start < at) return one
    text += one.text.slice(at, start)
    at = end
    let value = one.text.slice(start, end)
    if (what === 'PER' && /^\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)?$/u.test(value) && random() < 0.7) {
      const { first, family } = someName(random, sources)
      value = value.includes(' ') ? `${first} ${family}` : lists.firstOften.has(plainOf(value)) ? first : family
    }
    spans.push([start + moved, start + moved + value.length, what])
    moved += value.length - (end - start)
    text += value
  }
  return { ...one, text: text + one.text.slice(at), spans }
}

/** Names in capitals, as in a form or a passport: the sources hold few. */
function louder(one: Text): Text {
  if (random() > 0.06 || !one.spans.some(([, , what]) => what === 'PER')) return one
  const whole = random() < 0.4
  let { text } = one
  if (whole) {
    const loud = text.toUpperCase()
    return loud.length === text.length ? { ...one, text: loud } : one
  }
  for (const [start, end, what] of one.spans) {
    const loud = text.slice(start, end).toUpperCase()
    if (what === 'PER' && loud.length === end - start) text = text.slice(0, start) + loud + text.slice(end)
  }
  return { ...one, text }
}

const lists = Object.fromEntries(
  Object.entries(JSON.parse(readFileSync(join(folder, 'lists.json'), 'utf8')) as Record<string, string[]>).map(([name, words]) => [name, KnownWords.of(words.map(plainOf), words.length)]),
) as unknown as Lists

const files = readdirSync(folder).filter((name) => name.endsWith('.jsonl'))
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1]!.split(',') : null
const learned = [...files.filter((name) => name.includes('train') && (!only || only.some((part) => name.includes(part)))), 'made-up']

// ── the texts as rows ───────────────────────────────────────────────────────

/** Longer ones are cut: a word needs no more around it. */
const LONGEST = 220
const starts: number[] = [0]
let rowCount = 0
let wordCount = 0
let rows = new Uint32Array(1 << 28)
let ends = new Uint32Array(1 << 22)
let labels = new Uint8Array(1 << 22)
function grown<T extends Uint32Array | Uint8Array>(array: T, need: number): T {
  if (array.length >= need) return array
  const next = new (array.constructor as new (n: number) => T)(Math.ceil(need * 1.4))
  next.set(array)
  return next
}
const began = performance.now()
for (const name of learned) {
  const texts = name === 'made-up' ? madeUpTexts(MADE_UP / SMALLER, random, sources) : readTexts(name, MOST.find(([part]) => name.includes(part))![1] / SMALLER)
  for (const plain of texts) {
    const one = louder(name === 'made-up' ? plain : renamed(plain))
    const all = wordsOf(one.text)
    const allLabels = labelsFor(all, one)
    for (let at = 0; at < all.length; at += LONGEST) {
      const words = all.slice(at, at + LONGEST)
      const made = featuresOf(words, lists)
      rows = grown(rows, rowCount + made.rows.length)
      ends = grown(ends, wordCount + words.length)
      labels = grown(labels, wordCount + words.length)
      rows.set(made.rows, rowCount)
      made.ends.forEach((end, i) => (ends[wordCount + i] = rowCount + end))
      labels.set(allLabels.subarray(at, at + words.length), wordCount)
      rowCount += made.rows.length
      wordCount += words.length
      starts.push(wordCount)
    }
  }
  console.log(`${name}: ${texts.length} texts, ${wordCount} words and ${rowCount} features so far, ${((performance.now() - began) / 1000).toFixed(0)} s`)
}

// ── learning ────────────────────────────────────────────────────────────────

const weights = new Float32Array(ROWS * COUNT)
const squares = new Float32Array(ROWS * COUNT).fill(0.1)
const steps = new Float32Array(COUNT * COUNT)
const stepSquares = new Float32Array(COUNT * COUNT).fill(1)
const allowed = Array.from({ length: COUNT * COUNT }, (_, i) => mayFollow(Math.floor(i / COUNT), i % COUNT))

function learn(first: number, last: number, rate: number): number {
  const n = last - first
  const score = new Float64Array(n * COUNT)
  const top = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const at = i * COUNT
    for (let f = first + i === 0 ? 0 : ends[first + i - 1]!; f < ends[first + i]!; f++) {
      const row = rows[f]! * COUNT
      for (let l = 0; l < COUNT; l++) score[at + l]! += weights[row + l]!
    }
    let most = -Infinity
    for (let l = 0; l < COUNT; l++) most = Math.max(most, score[at + l]!)
    top[i] = most
    for (let l = 0; l < COUNT; l++) score[at + l] = Math.exp(score[at + l]! - most)
  }
  const step = new Float64Array(COUNT * COUNT)
  for (let i = 0; i < step.length; i++) step[i] = allowed[i] ? Math.exp(steps[i]!) : 0
  // forward and backward, each word scaled to one
  const alpha = new Float64Array(n * COUNT)
  const beta = new Float64Array(n * COUNT)
  const scale = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let l = 0; l < COUNT; l++) {
      let value = 0
      if (i === 0) value = LABELS[l]!.startsWith('I-') ? 0 : 1
      else for (let k = 0; k < COUNT; k++) value += alpha[(i - 1) * COUNT + k]! * step[k * COUNT + l]!
      value *= score[i * COUNT + l]!
      alpha[i * COUNT + l] = value
      sum += value
    }
    scale[i] = sum
    for (let l = 0; l < COUNT; l++) alpha[i * COUNT + l]! /= sum
  }
  beta.fill(1, (n - 1) * COUNT)
  for (let i = n - 2; i >= 0; i--) {
    for (let k = 0; k < COUNT; k++) {
      let value = 0
      for (let l = 0; l < COUNT; l++) value += step[k * COUNT + l]! * score[(i + 1) * COUNT + l]! * beta[(i + 1) * COUNT + l]!
      beta[i * COUNT + k] = value / scale[i + 1]!
    }
  }
  let loss = 0
  const stepGradient = new Float64Array(COUNT * COUNT)
  const gradient = new Float64Array(COUNT)
  for (let i = 0; i < n; i++) {
    const gold = labels[first + i]!
    loss += Math.log(scale[i]!) - Math.log(score[i * COUNT + gold]!)
    let any = 0
    for (let l = 0; l < COUNT; l++) {
      gradient[l] = alpha[i * COUNT + l]! * beta[i * COUNT + l]! - (l === gold ? 1 : 0)
      any = Math.max(any, Math.abs(gradient[l]!))
    }
    if (i > 0) {
      const before = labels[first + i - 1]!
      if (allowed[before * COUNT + gold]) stepGradient[before * COUNT + gold]! -= 1
      loss -= steps[before * COUNT + gold]!
      for (let k = 0; k < COUNT; k++) {
        const a = alpha[(i - 1) * COUNT + k]!
        if (a < 1e-9) continue
        for (let l = 0; l < COUNT; l++) stepGradient[k * COUNT + l]! += (a * step[k * COUNT + l]! * score[i * COUNT + l]! * beta[i * COUNT + l]!) / scale[i]!
      }
    }
    if (any < 0.002) continue
    for (let f = first + i === 0 ? 0 : ends[first + i - 1]!; f < ends[first + i]!; f++) {
      const row = rows[f]! * COUNT
      for (let l = 0; l < COUNT; l++) {
        const g = gradient[l]! + PULL * weights[row + l]!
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

// ── measuring ───────────────────────────────────────────────────────────────

export function measure(texts: readonly Text[], model: Weights, sure: Sure): Record<string, string> {
  const count = { PER: [0, 0, 0], ADR: [0, 0, 0], USR: [0, 0, 0] } as Record<string, [there: number, found: number, wrong: number]>
  let others = 0
  for (const { text, spans } of texts) {
    const words = wordsOf(text)
    const covered: Record<string, Uint8Array> = {}
    for (const { meaning, first, last } of meaningsIn(words, model, sure)) (covered[meaning] ??= new Uint8Array(text.length)).fill(1, words[first]!.start, words[last - 1]!.end)
    const inside = new Uint8Array(text.length)
    for (const [start, end] of spans) inside.fill(1, start, end)
    for (const [start, end, what] of spans) {
      const one = count[what]
      if (!one) continue
      one[0]++
      const letters = [...Array(end - start).keys()].map((i) => i + start).filter((i) => /[\p{L}\p{N}]/u.test(text[i]!))
      if (letters.filter((i) => covered[what]?.[i]).length >= letters.length * 0.95) one[1]++
    }
    for (const match of text.matchAll(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)) {
      if (inside[match.index] || inside[match.index + match[0].length - 1]) continue
      others++
      for (const what of Object.keys(count)) if (covered[what]?.[match.index]) count[what]![2]++
    }
  }
  return Object.fromEntries(Object.entries(count).filter(([, [there]]) => there > 0).map(([what, [there, found, wrong]]) => [what, `${((100 * found) / there).toFixed(1)} % of ${there}, ${((100 * wrong) / others).toFixed(2)} % wrong`]))
}

const tests = files.filter((name) => name.includes('test')).map((name) => [name, readTexts(name, 400)] as const)
const order = Uint32Array.from({ length: starts.length - 1 }, (_, i) => i)
for (let round = 1; round <= ROUNDS; round++) {
  const at = performance.now()
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  let loss = 0
  for (const one of order) loss += learn(starts[one]!, starts[one + 1]!, RATE / Math.sqrt(round))
  console.log(`round ${round}: loss ${(loss / wordCount).toFixed(4)}, ${((performance.now() - at) / 1000).toFixed(0)} s`)
}

// eight bits for each weight; what is almost nothing is nothing
const LEAST = option('least', 0.12)
let most = 0
for (const weight of weights) most = Math.max(most, Math.abs(weight))
const scale = Math.min(most, option('top', 5)) / 127
const small = new Int8Array(weights.length)
for (let i = 0; i < weights.length; i++) small[i] = Math.abs(weights[i]!) < LEAST ? 0 : Math.max(-127, Math.min(127, Math.round(weights[i]! / scale)))
const model: Weights & { rows: Int8Array } = { rows: small, scale, steps: steps.map((step, i) => (allowed[i] ? step : Number.NEGATIVE_INFINITY)), lists }
const file = gzipSync(writeWeights(model), { level: 9 })
writeFileSync(join(folder, 'model.bin'), file)
console.log(`model.bin: ${(file.length / 1e6).toFixed(2)} MB, largest weight ${most.toFixed(1)}`)
for (const [name, texts] of tests) for (const chance of [0.5, 0.25]) console.log(name, chance, JSON.stringify(measure(texts, model, { PER: chance, ADR: chance, USR: chance, LOC: 0.5, ORG: 0.5 })))
