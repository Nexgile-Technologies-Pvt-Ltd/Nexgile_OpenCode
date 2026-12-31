/**
 * The small model that says which words of a text are a person's name, a street, a place, an organisation or a user name. It is a linear
 * chain (a conditional random field): each feature of a word (`features.ts`) speaks for or against each label, and labels that stand beside
 * each other have to fit. It takes a few milliseconds for a page and needs nothing but this file and its weights.
 */
import { gunzipSync } from 'node:zlib'
import { featuresOf, LISTS, type Lists, ROWS } from './features.ts'
import { KnownWords } from './known-words.ts'
import type { Word } from './words.ts'

/** `B-` begins one, `I-` goes on with it. */
export const LABELS = ['O', 'B-PER', 'I-PER', 'B-ADR', 'I-ADR', 'B-LOC', 'I-LOC', 'B-ORG', 'I-ORG', 'B-USR', 'I-USR'] as const
export type Meaning = 'PER' | 'ADR' | 'LOC' | 'ORG' | 'USR'
const COUNT = LABELS.length
/** 1 for each label that a text can begin with. */
const BEGINS = LABELS.map((label) => (label.startsWith('I-') ? 0 : 1))

/** Whether label `b` may follow label `a`: `I-PER` only behind `B-PER` or `I-PER`. */
export const mayFollow = (a: number, b: number): boolean => {
  const name = LABELS[b]!
  return !name.startsWith('I-') || LABELS[a]!.slice(2) === name.slice(2)
}

export interface Weights {
  /** `ROWS` times `COUNT`. */
  rows: Float32Array | Int8Array
  /** What a step of `rows` is worth. */
  scale: number
  /** From label to label. */
  steps: Float32Array
  lists: Lists
}

export interface MeaningHit {
  meaning: Meaning
  /** The words from `first` up to and without `last`. */
  first: number
  last: number
}

/** How sure the model has to be of a meaning, from 0 to 1. A lower number finds more, and more that is none. */
export type Sure = Readonly<Record<Meaning, number>>

/** For each word, how likely each label is, with all the others around it. */
export function chancesOf(words: readonly Word[], { rows, scale, steps, lists }: Weights): Float64Array {
  const { rows: features, ends } = featuresOf(words, lists)
  const n = words.length
  const own = new Float64Array(n * COUNT)
  for (let i = 0, at = 0; i < n; i++) {
    const place = i * COUNT
    for (const end = ends[i]!; at < end; at++) {
      const row = features[at]! * COUNT
      for (let label = 0; label < COUNT; label++) own[place + label]! += rows[row + label]!
    }
    let most = Number.NEGATIVE_INFINITY
    for (let label = 0; label < COUNT; label++) most = Math.max(most, own[place + label]!)
    for (let label = 0; label < COUNT; label++) own[place + label] = Math.exp((own[place + label]! - most) * scale)
  }
  const step = Float64Array.from(steps, Math.exp)
  // once from the left and once from the right, each word made to add up to one
  const left = new Float64Array(n * COUNT)
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let label = 0; label < COUNT; label++) {
      let value = 0
      if (i === 0) value = BEGINS[label]!
      else for (let before = 0; before < COUNT; before++) value += left[(i - 1) * COUNT + before]! * step[before * COUNT + label]!
      sum += left[i * COUNT + label] = value * own[i * COUNT + label]!
    }
    for (let label = 0; label < COUNT; label++) left[i * COUNT + label]! /= sum
  }
  const right = new Float64Array(COUNT).fill(1)
  const next = new Float64Array(COUNT)
  for (let i = n - 1; i >= 0; i--) {
    let sum = 0
    for (let label = 0; label < COUNT; label++) sum += left[i * COUNT + label]! *= right[label]!
    for (let label = 0; label < COUNT; label++) left[i * COUNT + label]! /= sum
    let most = 0
    for (let before = 0; before < COUNT; before++) {
      let value = 0
      for (let label = 0; label < COUNT; label++) value += step[before * COUNT + label]! * own[i * COUNT + label]! * right[label]!
      next[before] = value
      most = Math.max(most, value)
    }
    for (let label = 0; label < COUNT; label++) right[label] = next[label]! / most
  }
  return left
}

/** The place of the label that begins each meaning. The one that goes on with it stands behind it. */
const MEANINGS = LABELS.flatMap((label, at) => (label.startsWith('B-') ? [{ meaning: label.slice(2) as Meaning, at }] : []))

/** The meanings that are sure enough, from the chances of `chancesOf`. */
export function hitsOf(chances: Float64Array, sure: Sure): MeaningHit[] {
  const hits: MeaningHit[] = []
  for (let i = 0; i * COUNT < chances.length; i++) {
    let best: { meaning: Meaning; begins: boolean; chance: number } | null = null
    for (const { meaning, at } of MEANINGS) {
      const begins = chances[i * COUNT + at]!
      const goesOn = chances[i * COUNT + at + 1]!
      const chance = begins + goesOn
      if (chance >= sure[meaning] && chance > (best?.chance ?? 0)) best = { meaning, begins: begins > goesOn, chance }
    }
    if (!best) continue
    const last = hits.at(-1)
    if (last?.last === i && last.meaning === best.meaning && !best.begins) last.last = i + 1
    else hits.push({ meaning: best.meaning, first: i, last: i + 1 })
  }
  return hits
}

/** How likely it is that word `i` belongs to a meaning. */
export function chanceOf(chances: Float64Array, i: number, meaning: Meaning): number {
  const label = MEANINGS.find((one) => one.meaning === meaning)!.at
  return chances[i * COUNT + label]! + chances[i * COUNT + label + 1]!
}

export const meaningsIn = (words: readonly Word[], weights: Weights, sure: Sure): MeaningHit[] => hitsOf(chancesOf(words, weights), sure)

// ── the file ────────────────────────────────────────────────────────────────

const MAGIC = 'NXGMEAN1'

/** Written by the training: a head in JSON with the length of each part, and the parts, packed together. */
export function readWeights(file: Uint8Array): Weights {
  const bytes = gunzipSync(file)
  const text = new TextDecoder()
  if (text.decode(bytes.subarray(0, 8)) !== MAGIC) throw new TypeError('This file is not the model of the content checks.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const headLength = view.getUint32(8, true)
  const head = JSON.parse(text.decode(bytes.subarray(12, 12 + headLength))) as { scale: number; steps: number[]; used: number; parts: Record<string, number> }
  let at = 12 + headLength
  const part = (name: string) => bytes.subarray(at, (at += head.parts[name]!))
  // the rows that hold something: how far each one is behind the last, and its weights
  const gaps = part('gaps')
  const values = part('values')
  const rows = new Int8Array(ROWS * COUNT)
  let [row, read] = [-1, 0]
  for (let i = 0; i < head.used; i++) {
    let gap = 0
    while (gaps[read] === 255) [gap, read] = [gap + 255, read + 1]
    row += gap + gaps[read++]! + 1
    for (let label = 0; label < COUNT; label++) rows[row * COUNT + label] = (values[label * head.used + i]! << 24) >> 24
  }
  const lists = Object.fromEntries(LISTS.map((name) => [name, new KnownWords(part(name))])) as unknown as Lists
  return { rows, scale: head.scale, steps: Float32Array.from(head.steps, (step) => step ?? Number.NEGATIVE_INFINITY), lists }
}

export function writeWeights({ rows, scale, steps, lists }: Weights & { rows: Int8Array }): Uint8Array {
  const used: number[] = []
  for (let row = 0; row < ROWS; row++) if (rows.subarray(row * COUNT, (row + 1) * COUNT).some((value) => value !== 0)) used.push(row)
  const gaps: number[] = []
  used.forEach((row, i) => {
    let gap = row - (used[i - 1] ?? -1) - 1
    for (; gap >= 255; gap -= 255) gaps.push(255)
    gaps.push(gap)
  })
  const values = new Uint8Array(used.length * COUNT)
  used.forEach((row, i) => {
    for (let label = 0; label < COUNT; label++) values[label * used.length + i] = rows[row * COUNT + label]! & 255
  })
  const parts: Array<[string, Uint8Array]> = [['gaps', Uint8Array.from(gaps)], ['values', values], ...LISTS.map((name): [string, Uint8Array] => [name, lists[name].bits])]
  const head = new TextEncoder().encode(JSON.stringify({ scale, steps: [...steps].map((step) => (Number.isFinite(step) ? step : null)), used: used.length, parts: Object.fromEntries(parts.map(([name, bytes]) => [name, bytes.length])) }))
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, head.length, true)
  return Buffer.concat([new TextEncoder().encode(MAGIC), length, head, ...parts.map(([, bytes]) => bytes)])
}

