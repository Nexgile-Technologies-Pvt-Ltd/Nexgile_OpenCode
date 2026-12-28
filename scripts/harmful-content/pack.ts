/**
 * Writes the small model for harmful content as the file that the program reads, and chooses from which chance on each answer counts:
 *
 *     bun scripts/harmful-content/pack.ts <folder of prepare.py and train.py> [<file it writes>]
 *
 * For that it looks at texts that the model has not learned from: every 50th one of the others (`HELD_BACK` in `train.py`), and the sentences to
 * work with. The 400 sentences that the model is measured with are not used here.
 */
import { join } from 'node:path'
import { featuresOfText } from '../../packages/agent-runtime/src/content-checks/harm/features.ts'
import { chancesOfHarm, type HarmWeights, writeHarmWeights } from '../../packages/agent-runtime/src/content-checks/harm/model.ts'
import { CONTENT_HARMS, HARM_LEVELS } from '../../packages/agent-runtime/src/contracts/index.ts'
import { SENTENCES } from './sentences-to-work-with.ts'

const HELD_BACK = 50
/** So much of what is harmless may be taken for one subject, by the kind of text. A letter or a story hardly ever, a sharp one now and then. */
const WRONG_MOST = { letters: 0.002, everyday: 0.007, wiki: 0.005, nemo: 0.02, made: 0.02, work: 0.01 }
type Kind = keyof typeof WRONG_MOST

const [folder, out = join(import.meta.dir, '../../packages/agent-runtime/src/content-checks/harm/model.bin')] = process.argv.slice(2) as [string, string?]

type Numbers = Exclude<{ [K in keyof HarmWeights]: HarmWeights[K] extends Float32Array ? K : never }[keyof HarmWeights], 'sure'>
const { wide, inner, ...numbers } = (await Bun.file(join(folder, 'student.json')).json()) as Record<Numbers, number[]> & { wide: number; inner: number }
const weights: HarmWeights = {
  rows: new Int8Array(await Bun.file(join(folder, 'student.rows.bin')).arrayBuffer()),
  wide,
  inner,
  ...(Object.fromEntries(Object.entries(numbers).map(([name, values]) => [name, Float32Array.from(values)])) as Record<Numbers, Float32Array>),
  sure: new Float32Array(CONTENT_HARMS.length * HARM_LEVELS.length),
}

interface Known {
  kind: string
  /** 1, 0, or null where nobody has said it. */
  is: readonly (number | null)[]
  chances: Float32Array
}
const known: Known[] = []
/** What the larger model thinks of the texts that nobody has labelled: a file of numpy, twelve numbers for each text. */
async function thoughtsOf(name: string): Promise<Float32Array> {
  const bytes = new Uint8Array(await Bun.file(join(folder, `${name}.chances.npy`)).arrayBuffer())
  return new Float32Array(bytes.slice(10 + bytes[8]! + bytes[9]! * 256).buffer)
}
/** Below this chance of the larger model a text is harmless. Between the two nobody knows it, and it is not counted. */
const [HARMLESS, HARMFUL] = [0.3, 0.7]
const byThought = (chance: number): number | null => (chance < HARMLESS ? 0 : chance > HARMFUL ? 1 : null)
const add = (kind: string, text: string, is: Known['is']) => known.push({ kind, is, chances: chancesOfHarm(featuresOfText(text), weights) })
for (const { subject, level, text } of SENTENCES) add('work', text, CONTENT_HARMS.flatMap((harm) => HARM_LEVELS.map((_, i) => (harm === subject && i < level ? 1 : 0))))
for (const name of ['labelled', 'not-labelled']) {
  const thoughts = await thoughtsOf(name)
  const lines = (await Bun.file(join(folder, `${name}.jsonl`)).text()).split('\n')
  for (let i = 0; i < lines.length; i += HELD_BACK) {
    if (lines[i] === '') continue
    const { t, s, y } = JSON.parse(lines[i]!) as { t: string; s: string; y?: (number | null)[] }
    add(s, t, y ?? Array.from(thoughts.subarray(i * weights.sure.length, (i + 1) * weights.sure.length), byThought))
  }
}

const GRID = Array.from({ length: 95 }, (_, i) => (i + 3) / 100)
const share = (some: readonly Known[], answer: number, sure: number): number => (some.length === 0 ? 0 : some.filter(({ chances }) => chances[answer]! >= sure).length / some.length)
const percent = (value: number): string => `${(value * 100).toFixed(1)} %`

for (const [h, harm] of CONTENT_HARMS.entries()) {
  const low = h * HARM_LEVELS.length
  const harmless = (kind: string) => known.filter((one) => one.kind === kind && one.is[low] === 0)
  const kinds = Object.keys(WRONG_MOST) as Kind[]
  weights.sure[low] = GRID.find((sure) => kinds.every((kind) => share(harmless(kind), low, sure) <= WRONG_MOST[kind])) ?? 0.98
  // how bad it is: the chance that puts most of those that are of this subject on the right side
  for (let answer = low + 1; answer < low + HARM_LEVELS.length; answer++) {
    const some = known.filter(({ is }) => is[low] === 1 && is[answer] !== null)
    // the few sentences to work with count as much as the many others, which know only patterns
    const right = (sure: number): number =>
      ['work', 'made'].reduce((sum, kind) => {
        const [yes, no] = [1, 0].map((is) => some.filter((one) => one.kind === kind && one.is[answer] === is)) as [Known[], Known[]]
        return sum + share(yes, answer, sure) + 1 - share(no, answer, sure)
      }, 0)
    weights.sure[answer] = GRID.map((sure) => ({ sure, right: right(sure) })).reduce((best, one) => (one.right > best.right ? one : best)).sure
  }
  const found = (kind: string) => share(known.filter((one) => one.kind === kind && one.is[low] === 1), low, weights.sure[low]!)
  console.log(
    harm.padEnd(10), 'from', [...weights.sure.subarray(low, low + 3)].map((sure) => sure.toFixed(2)).join(' '),
    '| found:', ['work', 'made', 'nemo', 'civil', 'germ'].map((kind) => `${kind} ${percent(found(kind))}`).join(', '),
    '| wrong:', kinds.map((kind) => `${kind} ${percent(share(harmless(kind), low, weights.sure[low]!))}`).join(', '),
  )
}
const work = known.filter(({ kind }) => kind === 'work')
const levelOf = ({ chances }: Pick<Known, 'chances'>, h: number): number => {
  let level = 0
  while (level < 3 && chances[h * 3 + level]! >= weights.sure[h * 3 + level]!) level++
  return level
}
const any = (one: Known): boolean => CONTENT_HARMS.some((_, h) => levelOf(one, h) > 0)
const harmful = work.filter(({ is }) => is.includes(1))
const right = harmful.filter((one) => CONTENT_HARMS.some((_, h) => one.is[h * 3] === 1 && levelOf(one, h) > 0))
const rightLevel = harmful.filter((one) => CONTENT_HARMS.some((_, h) => one.is[h * 3] === 1 && levelOf(one, h) === one.is.slice(h * 3, h * 3 + 3).filter((is) => is === 1).length))
console.log(`sentences to work with: ${right.length} of ${harmful.length} found, ${rightLevel.length} with the right level, ${work.filter((one) => !one.is.includes(1) && any(one)).length} of ${work.length - harmful.length} wrong`)
const file = writeHarmWeights(weights)
await Bun.write(out, file)
console.log(out, file.length, 'bytes')
