/**
 * A linear chain (a conditional random field) over the words of a text: each feature of a word speaks for or against each label, and labels that stand beside
 * each other have to fit. Two small models are such a chain: the one for names and addresses (`model.ts`) and the one for towns, countries, regions,
 * organisations and jobs (`../places/model.ts`). Each has its own labels, its own features and its own file.
 */
import { gunzipSync } from 'node:zlib'
import { KnownWords } from './known-words.ts'

/** The rows of each word, one word after the other; `ends[i]` is where those of word `i` end. */
export interface Features {
  rows: Uint32Array
  ends: Uint32Array
}

export interface ChainWeights {
  /** One for each label, for each row. */
  rows: Float32Array | Int8Array
  /** What a step of `rows` is worth. */
  scale: number
  /** From label to label. */
  steps: Float32Array
}

export interface Hit<Meaning extends string> {
  meaning: Meaning
  /** The words from `first` up to and without `last`. */
  first: number
  last: number
}

/** The label `O` for nothing, and for each meaning one that begins it (`B-`) and behind it the one that goes on with it (`I-`). */
type LabelOf<Meaning extends string> = 'O' | `B-${Meaning}` | `I-${Meaning}`

const MAGIC = 'NXGMEAN1'

export class Chain<Meaning extends string> {
  readonly count: number
  /** 1 for each label that a text can begin with. */
  readonly begins: readonly number[]
  /** The place of the label that begins each meaning. The one that goes on with it stands behind it. */
  private readonly meanings: ReadonlyArray<{ meaning: Meaning; at: number }>

  constructor(readonly labels: ReadonlyArray<LabelOf<Meaning>>) {
    this.count = labels.length
    this.begins = labels.map((label) => (label.startsWith('I-') ? 0 : 1))
    this.meanings = labels.flatMap((label, at) => (label.startsWith('B-') ? [{ meaning: label.slice(2) as Meaning, at }] : []))
  }

  /** Whether label `b` may follow label `a`: `I-PER` only behind `B-PER` or `I-PER`. */
  mayFollow(a: number, b: number): boolean {
    const name = this.labels[b]!
    return !name.startsWith('I-') || this.labels[a]!.slice(2) === name.slice(2)
  }

  /** For each word, how likely each label is, with all the others around it. */
  chancesOf({ rows: features, ends }: Features, weights: ChainWeights): Float64Array {
    const { count: COUNT } = this
    const { rows } = weights
    const own = new Float64Array(ends.length * COUNT)
    for (let i = 0, at = 0; i < ends.length; i++) {
      const place = i * COUNT
      for (const end = ends[i]!; at < end; at++) {
        const row = features[at]! * COUNT
        for (let label = 0; label < COUNT; label++) own[place + label]! += rows[row + label]!
      }
    }
    return this.chancesOfSums(own, weights)
  }

  /** The same from the sums of the rows of each word. It works in the place of `own`. */
  chancesOfSums(own: Float64Array, { scale, steps }: ChainWeights): Float64Array {
    const { count: COUNT, begins } = this
    const n = own.length / COUNT
    for (let i = 0; i < n; i++) {
      const place = i * COUNT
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
        if (i === 0) value = begins[label]!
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

  /** The meanings that are sure enough, from the chances of `chancesOf`. */
  hitsOf(chances: Float64Array, sure: Readonly<Record<Meaning, number>>): Array<Hit<Meaning>> {
    const { count: COUNT, meanings } = this
    const hits: Array<Hit<Meaning>> = []
    for (let i = 0; i * COUNT < chances.length; i++) {
      let best: { meaning: Meaning; begins: boolean; chance: number } | null = null
      for (const { meaning, at } of meanings) {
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
  chanceOf(chances: Float64Array, i: number, meaning: Meaning): number {
    const label = i * this.count + this.meanings.find((one) => one.meaning === meaning)!.at
    return chances[label]! + chances[label + 1]!
  }

  /** Written by the training: a head in JSON with the length of each part, and the parts, packed together. */
  read<List extends string>(file: Uint8Array, rowsInAll: number, names: readonly List[]): ChainWeights & { lists: Record<List, KnownWords> } {
    const { count: COUNT } = this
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
    const rows = new Int8Array(rowsInAll * COUNT)
    let [row, read] = [-1, 0]
    for (let i = 0; i < head.used; i++) {
      let gap = 0
      while (gaps[read] === 255) [gap, read] = [gap + 255, read + 1]
      row += gap + gaps[read++]! + 1
      for (let label = 0; label < COUNT; label++) rows[row * COUNT + label] = (values[label * head.used + i]! << 24) >> 24
    }
    const lists = Object.fromEntries(names.map((name) => [name, new KnownWords(part(name))])) as Record<List, KnownWords>
    return { rows, scale: head.scale, steps: Float32Array.from(head.steps, (step) => step ?? Number.NEGATIVE_INFINITY), lists }
  }

  write({ rows, scale, steps, lists }: ChainWeights & { rows: Int8Array; lists: Readonly<Record<string, KnownWords>> }): Uint8Array {
    const { count: COUNT } = this
    const used: number[] = []
    for (let row = 0; row * COUNT < rows.length; row++) if (rows.subarray(row * COUNT, (row + 1) * COUNT).some((value) => value !== 0)) used.push(row)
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
    const parts: Array<[string, Uint8Array]> = [['gaps', Uint8Array.from(gaps)], ['values', values], ...Object.entries(lists).map(([name, { bits }]): [string, Uint8Array] => [name, bits])]
    const head = new TextEncoder().encode(JSON.stringify({ scale, steps: [...steps].map((step) => (Number.isFinite(step) ? step : null)), used: used.length, parts: Object.fromEntries(parts.map(([name, bytes]) => [name, bytes.length])) }))
    const length = new Uint8Array(4)
    new DataView(length.buffer).setUint32(0, head.length, true)
    return Buffer.concat([new TextEncoder().encode(MAGIC), length, head, ...parts.map(([, bytes]) => bytes)])
  }
}
