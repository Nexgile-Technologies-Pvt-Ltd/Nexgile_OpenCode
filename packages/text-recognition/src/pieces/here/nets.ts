/** The models whose files `models.ts` names, each opened when it is first needed. They run on the processor, in the process that reads one page. */
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as ort from 'onnxruntime-node'
import { type Colours, cutOut } from '../dots.ts'
import type { Cut } from '../dots.ts'
import { boxesIn, type LineBox } from './boxes.ts'
import { PAGE_FILES } from './models.ts'
import type { Box } from './shapes.ts'

export type PartKind =
  | 'abstract' | 'algorithm' | 'aside_text' | 'chart' | 'content' | 'display_formula' | 'doc_title' | 'figure_title' | 'footer' | 'footer_image' | 'footnote' | 'formula_number' | 'header'
  | 'header_image' | 'image' | 'inline_formula' | 'number' | 'paragraph_title' | 'reference' | 'reference_content' | 'seal' | 'table' | 'text' | 'vertical_text' | 'vision_footnote'
/** In the order of the model. */
const PART_KINDS: readonly PartKind[] = [
  'abstract', 'algorithm', 'aside_text', 'chart', 'content', 'display_formula', 'doc_title', 'figure_title', 'footer', 'footer_image', 'footnote', 'formula_number', 'header',
  'header_image', 'image', 'inline_formula', 'number', 'paragraph_title', 'reference', 'reference_content', 'seal', 'table', 'text', 'vertical_text', 'vision_footnote',
]

/** An upright box in the dots of the picture that was looked at. */
export interface PartFound {
  kind: PartKind
  /** 0 to 1. */
  certainty: number
  left: number
  top: number
  right: number
  bottom: number
}

export interface LineRead {
  text: string
  /** 0 to 1, of all letters together. */
  certainty: number
  /** The words with where they begin and end, from 0 at the left to 1 at the right. */
  words: Array<{ text: string; from: number; to: number; certainty: number }>
}

/** Our own: `bench/hand-or-print` has drawn its lines and taught it. */
const HAND = fileURLToPath(new URL('./hand.onnx', import.meta.url))
const HAND_HEIGHT = 32
/** A shorter line is repeated until it is so long, and of a longer one its middle is enough. */
const [LEAST_HAND, MOST_HAND] = [160, 640]

const PARTS_SIDE = 800
const LINE_HEIGHT = 48
/** A longer line is cut in the training of the model too. */
const MOST_LINE_WIDTH = 3_200
const FORMULA_SIDE = 384
const MOST_SIGNS = 400
/** The longer side of the page when lines are looked for. */
const LINES_SIDE = 1_600

export interface Nets {
  /** What the picture has on it, the surest first. */
  parts(picture: Colours): Promise<PartFound[]>
  /** The lines of text in a part of the picture. */
  lines(picture: Colours, part: Box): Promise<LineBox[]>
  read(picture: Colours, line: Cut): Promise<LineRead>
  /** More than 0: the line looks as if it was written by hand. Less: it is print. */
  hand(picture: Colours, line: Cut): Promise<number>
  /** As LaTeX, with how certain its signs are. */
  formula(picture: Colours, part: Cut): Promise<{ latex: string; certainty: number }>
}

export function openNets(folder: string, threads: number): Nets {
  type Open = () => Promise<ort.InferenceSession>
  const open = (file: string): Open => {
    let session: Promise<ort.InferenceSession> | null = null
    return () => (session ??= ort.InferenceSession.create(resolve(folder, file), { intraOpNumThreads: threads, interOpNumThreads: 1, enableCpuMemArena: false, enableMemPattern: false, logSeverityLevel: 4 }))
  }
  const [partsNet, linesNet, wordsNet, seenNet, writtenNet, handNet] = [PAGE_FILES.parts, PAGE_FILES.lines, PAGE_FILES.words, PAGE_FILES.formulaSeen, PAGE_FILES.formulaWritten, HAND].map(open) as [Open, Open, Open, Open, Open, Open]
  let letters: Promise<string[]> | null = null
  let signs: Promise<Map<number, string>> | null = null
  return {
    async parts(picture) {
      const net = await partsNet()
      const small = cutOut(picture, whole(picture), PARTS_SIDE, PARTS_SIDE)
      const out = await net.run({
        image: new ort.Tensor('float32', planes(small, [0, 1, 2], (value) => value / 255), [1, 3, PARTS_SIDE, PARTS_SIDE]),
        im_shape: new ort.Tensor('float32', [PARTS_SIDE, PARTS_SIDE], [1, 2]),
        scale_factor: new ort.Tensor('float32', [PARTS_SIDE / picture.height, PARTS_SIDE / picture.width], [1, 2]),
      })
      const { data, dims } = out[net.outputNames[0]!]!
      const values = data as Float32Array
      const step = dims[1]!
      return Array.from({ length: dims[0]! }, (_, i): PartFound => {
        const [kind, certainty, ...at] = values.subarray(i * step, (i + 1) * step)
        const [xs, ys] = [at.filter((_v, k) => k % 2 === 0), at.filter((_v, k) => k % 2 === 1)]
        return { kind: PART_KINDS[kind!]!, certainty: certainty!, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
      }).filter(({ kind, certainty }) => kind !== undefined && certainty >= 0.25).sort((a, b) => b.certainty - a.certainty)
    },
    async lines(picture, { left, top, right, bottom }) {
      const net = await linesNet()
      const scale = Math.min(1, LINES_SIDE / Math.max(picture.width, picture.height))
      const [wide, high] = [right - left, bottom - top]
      const [w, h] = [Math.max(64, Math.ceil((wide * scale) / 32) * 32), Math.max(64, Math.ceil((high * scale) / 32) * 32)]
      const small = cutOut(picture, { x: (left + right) / 2, y: (top + bottom) / 2, w: wide, h: high, angle: 0 }, w, h)
      const mean = [0.485, 0.456, 0.406]
      const spread = [0.229, 0.224, 0.225]
      const out = await net.run({ [net.inputNames[0]!]: new ort.Tensor('float32', planes(small, [2, 1, 0], (value, plane) => (value / 255 - mean[plane]!) / spread[plane]!), [1, 3, h, w]) })
      const map = out[net.outputNames[0]!]!
      return boxesIn(map.data as Float32Array, map.dims[3]!, map.dims[2]!).map(({ x, y, w: long, h: thick, angle, certainty }) => ({
        x: left + (x * wide) / w, y: top + (y * high) / h, w: (long * wide) / w, h: (thick * high) / h, angle, certainty,
      }))
    },
    async read(picture, line) {
      const net = await wordsNet()
      const known = await (letters ??= lettersOf(join(folder, PAGE_FILES.letters)))
      const width = Math.max(LINE_HEIGHT, Math.min(MOST_LINE_WIDTH, Math.round((LINE_HEIGHT * line.w) / line.h)))
      const strip = cutOut(picture, line, width, LINE_HEIGHT)
      const out = await net.run({ [net.inputNames[0]!]: new ort.Tensor('float32', planes(strip, [2, 1, 0], (value) => (value / 255 - 0.5) / 0.5), [1, 3, LINE_HEIGHT, width]) })
      const { data, dims } = out[net.outputNames[0]!]!
      return lineOf(data as Float32Array, dims[1]!, dims[2]!, known)
    },
    async hand(picture, line) {
      const net = await handNet()
      const wide = Math.max(16, Math.min(MOST_HAND, Math.round((HAND_HEIGHT * line.w) / line.h)))
      const strip = inkOfStrip(cutOut(picture, line, wide, HAND_HEIGHT))
      const width = Math.max(LEAST_HAND, wide)
      const given = Float32Array.from({ length: width * HAND_HEIGHT }, (_, at) => strip[Math.floor(at / width) * wide + ((at % width) % wide)]!)
      const out = await net.run({ line: new ort.Tensor('float32', given, [1, 1, HAND_HEIGHT, width]) })
      return (out.hand!.data as Float32Array)[0]!
    },
    async formula(picture, part) {
      const known = await (signs ??= signsOf(join(folder, PAGE_FILES.formulaSigns)))
      const [see, write] = [await seenNet(), await writtenNet()]
      const small = cutOut(picture, part, FORMULA_SIDE, FORMULA_SIDE)
      const seen = (await see.run({ [see.inputNames[0]!]: new ort.Tensor('float32', planes(small, [0, 1, 2], (value) => (value / 255 - 0.5) / 0.5), [1, 3, FORMULA_SIDE, FORMULA_SIDE]) }))[see.outputNames[0]!]!
      const written = [1]
      let sure = 0
      while (written.length < MOST_SIGNS) {
        const out = (await write.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from(written, BigInt), [1, written.length]), encoder_hidden_states: seen }))[write.outputNames[0]!]!
        const size = out.dims[2]!
        const last = (out.data as Float32Array).subarray((written.length - 1) * size, written.length * size)
        const { at, part: share } = mostOf(last)
        sure += Math.log(share)
        if (at === 2) break
        written.push(at)
      }
      const latex = written.slice(1).map((sign) => known.get(sign) ?? '').join('').replaceAll('Ġ', ' ').replaceAll('Ċ', ' ').trim()
      return { latex, certainty: Math.exp(sure / written.length) }
    },
  }
}

const whole = ({ width, height }: Colours): Cut => ({ x: width / 2, y: height / 2, w: width, h: height, angle: 0 })

/** The dots as a model wants them: one plane for each colour. */
function planes({ data, width, height }: Colours, order: readonly number[], value: (shade: number, plane: number) => number): Float32Array {
  const size = width * height
  const out = new Float32Array(size * 3)
  for (const [plane, colour] of order.entries()) {
    const table = Float32Array.from({ length: 256 }, (_, shade) => value(shade, plane))
    for (let i = 0; i < size; i++) out[plane * size + i] = table[data[i * 3 + colour]!]!
  }
  return out
}

/** 0: the paper of this strip. 1: black. Ink of a colour counts by the shade in which it differs most. */
function inkOfStrip({ data, width, height }: Colours): Float32Array {
  const paper = [0, 1, 2].map((c) => Uint8Array.from({ length: width * height }, (_, i) => data[i * 3 + c]!).sort()[Math.floor(width * height * 0.9)] || 1)
  return Float32Array.from({ length: width * height }, (_, i) => 1 - Math.min(1, data[i * 3]! / paper[0]!, data[i * 3 + 1]! / paper[1]!, data[i * 3 + 2]! / paper[2]!))
}

/** The likeliest of all, and how likely it is among them. */
function mostOf(scores: Float32Array): { at: number; part: number } {
  let at = 0
  for (let i = 1; i < scores.length; i++) if (scores[i]! > scores[at]!) at = i
  let sum = 0
  for (const score of scores) sum += Math.exp(score - scores[at]!)
  return { at, part: 1 / sum }
}

/** The model says for each narrow strip of the line which letter it sees, or none. The same letter twice in a row is one. */
function lineOf(data: Float32Array, steps: number, kinds: number, letters: readonly string[]): LineRead {
  const read: Array<{ letter: string; at: number; certainty: number }> = []
  let before = 0
  for (let step = 0; step < steps; step++) {
    let most = 0
    for (let k = 1; k < kinds; k++) if (data[step * kinds + k]! > data[step * kinds + most]!) most = k
    if (most !== 0 && most !== before) read.push({ letter: letters[most] ?? '', at: (step + 0.5) / steps, certainty: data[step * kinds + most]! })
    before = most
  }
  const words: LineRead['words'] = []
  let word: typeof read = []
  const end = () => {
    if (word.length > 0) words.push({ text: word.map(({ letter }) => letter).join(''), from: word[0]!.at, to: word.at(-1)!.at, certainty: word.reduce((sum, { certainty }) => sum + certainty, 0) / word.length })
    word = []
  }
  for (const one of read) if (/^\s*$/.test(one.letter)) end(); else word.push(one)
  end()
  // a letter reaches half its width to each side of where the model has seen it
  const half = read.length > 1 ? (read.at(-1)!.at - read[0]!.at) / (read.length - 1) / 2 : 0.5
  return {
    text: words.map(({ text }) => text).join(' '),
    certainty: read.length === 0 ? 0 : read.reduce((sum, { certainty }) => sum + certainty, 0) / read.length,
    words: words.map((one) => ({ ...one, from: Math.max(0, one.from - half), to: Math.min(1, one.to + half) })),
  }
}

/** The letters of the model, in its order: a list in the file that comes with it. The first is "none", the last one a space. */
async function lettersOf(file: string): Promise<string[]> {
  const lines = (await Bun.file(file).text()).split('\n')
  const from = lines.findIndex((line) => line.trim() === 'character_dict:')
  const letters = ['']
  for (const line of lines.slice(from + 1)) {
    if (!line.startsWith('  - ')) break
    const written = line.slice(4)
    letters.push(/^'.+'$/.test(written) ? written.slice(1, -1).replaceAll("''", "'") : /^".+"$/.test(written) ? (JSON.parse(written) as string) : written)
  }
  return [...letters, ' ']
}
async function signsOf(file: string): Promise<Map<number, string>> {
  const { model, added_tokens } = (await Bun.file(file).json()) as { model: { vocab: Record<string, number> }; added_tokens: Array<{ id: number }> }
  const own = new Set(added_tokens.map(({ id }) => id))
  return new Map(Object.entries(model.vocab).filter(([, id]) => !own.has(id)).map(([sign, id]) => [id, sign]))
}
