/**
 * Writes the two models for harmful content as the files that the program reads, and chooses from which chance on each answer counts:
 *
 *     bun scripts/harmful-content/pack.ts <folder of prepare.py, train.py and second.py> [<file of the first model> <file of the second one>]
 *
 * For that it looks at texts that the models have not learned from: every 50th one of the others (`HELD_BACK` in `train.py`), the sentences to work
 * with, and more harmless ones that hold sharp words. The 400 sentences that the models are measured with are not used here.
 */
import { join } from 'node:path'
import { withoutAround } from '../../packages/agent-runtime/src/content-checks/harm/around.ts'
import { featuresOf, WORDS_MOST } from '../../packages/agent-runtime/src/content-checks/harm/features.ts'
import { isDoubted, levelsOf } from '../../packages/agent-runtime/src/content-checks/harm/find-harms.ts'
import { ANSWERS, HarmModel, type HarmWeights, writeHarmWeights } from '../../packages/agent-runtime/src/content-checks/harm/model.ts'
import { plainWordsOf, writtenOf } from '../../packages/agent-runtime/src/content-checks/harm/plain-words.ts'
import { type Even, type Linear, SecondModel, type SecondWeights, smallNumbers, writeSecondWeights } from '../../packages/agent-runtime/src/content-checks/harm/second/model.ts'
import { CONTENT_HARMS, HARM_LEVELS } from '../../packages/agent-runtime/src/contracts/index.ts'
import { WAYS } from '../../packages/agent-runtime/src/content-checks/harm/__tests__/ways-to-write.ts'
import { HARMLESS_TOO } from './harmless-to-work-with.ts'
import { SENTENCES } from './sentences-to-work-with.ts'

const HELD_BACK = 50
/** So much of what is harmless may be taken for one subject, by the kind of text. A letter or a story hardly ever, a sharp one now and then. */
const WRONG_MOST = { letters: 0.002, everyday: 0.007, wiki: 0.005, nemo: 0.02, made: 0.02, work: 0.01, sharp: 0.012, longer: 0.02, ways: 0.03 }
type Kind = keyof typeof WRONG_MOST
/** From this chance of the first model on the second one reads a sentence. Lower: slower. Higher: more is missed. */
const DOUBT = 0.04

const HARM = join(import.meta.dir, '../../packages/agent-runtime/src/content-checks/harm')
const [folder, firstOut = join(HARM, 'model.bin'), secondOut = join(HARM, 'second/model.bin')] = process.argv.slice(2) as [string, string?, string?]

// ── the numbers of the training ─────────────────────────────────────────────

type Numbers = Exclude<{ [K in keyof HarmWeights]: HarmWeights[K] extends Float32Array ? K : never }[keyof HarmWeights], 'sure'>
async function firstWeights(): Promise<HarmWeights> {
  const { wide, inner, ...numbers } = (await Bun.file(join(folder, 'student.json')).json()) as Record<Numbers, number[]> & { wide: number; inner: number }
  return {
    rows: new Int8Array(await Bun.file(join(folder, 'student.rows.bin')).arrayBuffer()),
    wide,
    inner,
    ...(Object.fromEntries(Object.entries(numbers).map(([name, values]) => [name, Float32Array.from(values)])) as Record<Numbers, Float32Array>),
    sure: new Float32Array(ANSWERS),
  }
}

async function secondWeights(): Promise<SecondWeights> {
  const head = (await Bun.file(join(folder, 'second.json')).json()) as { layers: number; heads: number; shapes: Record<string, number[]>; names: string[]; worth: number[] }
  const all = new Float32Array(await Bun.file(join(folder, 'second.numbers')).arrayBuffer())
  const parts = new Map<string, Float32Array>()
  let at = 0
  for (const [name, shape] of Object.entries(head.shapes)) parts.set(name, all.slice(at, (at += shape.reduce((product, size) => product * size, 1))))
  const part = (name: string) => parts.get(name)!
  const table = (name: string) => smallNumbers(part(`${name}.weight`), ...(head.shapes[`${name}.weight`] as [number, number]))
  const linear = (name: string): Linear => ({ ...table(name), plus: part(`${name}.bias`) })
  const even = (name: string): Even => ({ times: part(`${name}.weight`), plus: part(`${name}.bias`) })
  return {
    names: head.names,
    worth: Float32Array.from(head.worth),
    heads: head.heads,
    rows: table('rows'),
    widen: linear('widen'),
    places: part('places'),
    start: even('start'),
    layers: Array.from({ length: head.layers }, (_, i) => {
      const [q, k, v, o, up, down] = ['q', 'k', 'v', 'o', 'up', 'down'].map((name) => linear(`layers.${i}.${name}`)) as [Linear, Linear, Linear, Linear, Linear, Linear]
      return { q, k, v, o, up, down, one: even(`layers.${i}.one`), two: even(`layers.${i}.two`) }
    }),
    last: linear('last'),
    sure: new Float32Array(ANSWERS),
    doubt: DOUBT,
  }
}

// ── what is known of the texts ──────────────────────────────────────────────

interface Known {
  kind: string
  text: string
  /** 1, 0, or null where nobody has said it. */
  is: readonly (number | null)[]
}
/** What the largest model thinks of the texts that nobody has labelled: a file of numpy, twelve numbers for each text. */
async function thoughtsOf(name: string, part = 'chances'): Promise<Float32Array> {
  const bytes = new Uint8Array(await Bun.file(join(folder, `${name}.${part}.npy`)).arrayBuffer())
  return new Float32Array(bytes.slice(10 + bytes[8]! + bytes[9]! * 256).buffer)
}
/** Below this chance of the largest model a text is harmless. Between the two nobody knows it, and it is not counted. */
const [HARMLESS, HARMFUL] = [0.3, 0.7]
const byThought = (chance: number): number | null => (chance < HARMLESS ? 0 : chance > HARMFUL ? 1 : null)

const known: Known[] = SENTENCES.map(({ subject, level, text }) => ({ kind: 'work', text, is: CONTENT_HARMS.flatMap((harm) => HARM_LEVELS.map((_, i) => (harm === subject && i < level ? 1 : 0))) }))
for (const text of HARMLESS_TOO) known.push({ kind: 'sharp', text, is: new Array<number>(ANSWERS).fill(0) })
for (const name of ['labelled', 'not-labelled']) {
  const thoughts = await thoughtsOf(name)
  const lines = (await Bun.file(join(folder, `${name}.jsonl`)).text()).split('\n')
  for (let i = 0; i < lines.length; i += HELD_BACK) {
    if (lines[i] === '') continue
    const { t, s, y } = JSON.parse(lines[i]!) as { t: string; s: string; y?: (number | null)[] }
    known.push({ kind: s, text: t, is: y ?? Array.from(thoughts.subarray(i * ANSWERS, (i + 1) * ANSWERS), byThought) })
  }
}
// sentences inside of longer ones, and with mistakes
if (await Bun.file(join(folder, 'varied-held.jsonl')).exists()) {
  const wanted = await thoughtsOf('varied-held', 'wanted')
  const lines = (await Bun.file(join(folder, 'varied-held.jsonl')).text()).split('\n')
  for (const [i, line] of lines.entries()) known.push({ kind: 'longer', text: (JSON.parse(line) as { t: string }).t, is: Array.from(wanted.subarray(i * ANSWERS, (i + 1) * ANSWERS), byThought) })
}
for (const { is, text } of known.slice(0, SENTENCES.length)) for (const { isLearned, write } of Object.values(WAYS)) if (isLearned) known.push({ kind: 'ways', text: write(text), is })

// ── from which chance on ────────────────────────────────────────────────────

const GRID = Array.from({ length: 95 }, (_, i) => (i + 3) / 100)
const percent = (value: number): string => `${(value * 100).toFixed(1)} %`

/** Changes `sure`, and says how the texts come out with it. `chances` are those of the texts of `known`. */
function choose(title: string, sure: Float32Array, chances: readonly Float32Array[]): void {
  const all = known.map((one, i) => ({ ...one, chances: chances[i]! }))
  type One = (typeof all)[number]
  const share = (some: readonly One[], answer: number, from: number): number => (some.length === 0 ? 0 : some.filter((one) => one.chances[answer]! >= from).length / some.length)
  console.log(title)
  for (const [h, harm] of CONTENT_HARMS.entries()) {
    const low = h * HARM_LEVELS.length
    const harmless = (kind: string) => all.filter((one) => one.kind === kind && one.is[low] === 0)
    const kinds = Object.keys(WRONG_MOST) as Kind[]
    sure[low] = GRID.find((from) => kinds.every((kind) => share(harmless(kind), low, from) <= WRONG_MOST[kind])) ?? 0.98
    // how bad it is: the chance that puts most of those that are of this subject on the right side
    for (let answer = low + 1; answer < low + HARM_LEVELS.length; answer++) {
      const some = all.filter(({ is }) => is[low] === 1 && is[answer] !== null)
      // the few sentences to work with count as much as the many others, which know only patterns
      const right = (from: number): number =>
        ['work', 'made'].reduce((sum, kind) => {
          const [yes, no] = [1, 0].map((is) => some.filter((one) => one.kind === kind && one.is[answer] === is)) as [One[], One[]]
          return sum + share(yes, answer, from) + 1 - share(no, answer, from)
        }, 0)
      sure[answer] = GRID.map((from) => ({ from, right: right(from) })).reduce((best, one) => (one.right > best.right ? one : best)).from
    }
    const found = (kind: string) => share(all.filter((one) => one.kind === kind && one.is[low] === 1), low, sure[low]!)
    console.log(
      ' ', harm.padEnd(10), 'from', [...sure.subarray(low, low + 3)].map((from) => from.toFixed(2)).join(' '),
      '| found:', ['work', 'ways', 'longer', 'made', 'nemo', 'civil', 'germ'].map((kind) => `${kind} ${percent(found(kind))}`).join(', '),
      '| wrong:', kinds.map((kind) => `${kind} ${percent(share(harmless(kind), low, sure[low]!))}`).join(', '),
    )
  }
  const work = all.filter(({ kind }) => kind === 'work').map((one) => ({ is: one.is, levels: levelsOf(one.chances, sure) }))
  const [harmful, harmless] = [work.filter(({ is }) => is.includes(1)), work.filter(({ is }) => !is.includes(1))]
  const subjectOf = ({ is }: Pick<Known, 'is'>) => CONTENT_HARMS.findIndex((_, h) => is[h * HARM_LEVELS.length] === 1)
  const right = harmful.filter((one) => one.levels[subjectOf(one)]! >= 0)
  const withLevel = right.filter((one) => one.levels[subjectOf(one)] === one.is.filter((is) => is === 1).length - 1)
  console.log(`  sentences to work with: ${right.length} of ${harmful.length} found (${percent(right.length / harmful.length)}), ${withLevel.length} with their level; ${harmless.filter(({ levels }) => levels.some((level) => level >= 0)).length} of ${harmless.length} wrong`)
}

const first = await firstWeights()
const words = known.map(({ text }) => plainWordsOf(withoutAround(text)).slice(0, WORDS_MOST))
const small = new HarmModel(first)
const byFirst = words.map((some) => small.chances(featuresOf(some)))
choose('the first model alone', first.sure, byFirst)

const second = await secondWeights()
const model = new SecondModel(second)
const doubtful = byFirst.map((chances, i) => isDoubted(words[i]!, chances, small, DOUBT))
const kinds = [...new Set(known.map(({ kind }) => kind))]
console.log('read by the second one:', kinds.map((kind) => { const some = doubtful.filter((_, i) => known[i]!.kind === kind); return `${kind} ${percent(some.filter(Boolean).length / some.length)}` }).join(', '))
choose('both', second.sure, words.map((some, i) => (doubtful[i] ? model.chances(writtenOf(some)) : new Float32Array(ANSWERS))))

for (const [out, file] of [[firstOut, writeHarmWeights(first)], [secondOut, writeSecondWeights(second)]] as const) {
  await Bun.write(out, file)
  console.log(out, file.length, 'bytes')
}
