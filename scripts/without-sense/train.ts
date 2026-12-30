/**
 * Makes `packages/agent-runtime/src/content-checks/sense/model.bin` out of the open texts and out of made-up nonsense (`README.md`).
 *
 *   bun scripts/without-sense/train.ts <folder with the texts>
 */
import { LETTERS_MOST, ROWS, ROWS_MOST, rowsOf, WORDS } from '../../packages/agent-runtime/src/content-checks/sense/features.ts'
import { manyOf, SenseModel, type SenseWeights, writeSenseWeights } from '../../packages/agent-runtime/src/content-checks/sense/model.ts'
import { type Letters, nonsense, randomFrom, WITHOUT_SPACES } from './nonsense.ts'
import { isKeptBack, NEVER_SEEN, readPlaces, readShortWords, readTexts, type Real } from './texts.ts'

const folder = process.argv[2]
if (!folder) throw new Error('Which folder has the texts? See README.md.')
const random = randomFrom(2183)
const below = (n: number): number => Math.floor(random() * n)

const read = await readTexts(folder, Number(process.env.MOST ?? 9_000))
const all = read.filter(({ of }) => !(NEVER_SEEN as readonly string[]).includes(of))
const places = readPlaces(folder, 60_000)
const short = await readShortWords()
/** Each short word as often as it needs until the model knows it. */
const SHORT_TIMES = 60
const real = [...[...all, ...places].filter(({ text }) => !isKeptBack(text)), ...Array.from({ length: SHORT_TIMES }, () => short).flat()]
console.log(`${real.length} real texts in ${new Set(real.map(({ of }) => of)).size} languages`)

/** As people write in a hurry: small letters, no marks, one wrong letter. */
function asTyped(text: string): string {
  if (text.length < 5) return random() < 0.7 ? text : text.toUpperCase()
  const way = random()
  if (way < 0.5) return text
  if (way < 0.72) return text.toLowerCase()
  if (way < 0.8) return text.normalize('NFD').replaceAll(/\p{M}/gu, '')
  if (way < 0.84) return text.toUpperCase()
  const at = below(text.length - 1)
  const next = way < 0.89 ? text[at + 1]! + text[at]! : way < 0.94 ? text[at]! : text[at]! + text[at]! + text[at + 1]!
  return text.slice(0, at) + next + text.slice(at + 2)
}

const byLanguage = Map.groupBy(all.filter(({ text }) => !isKeptBack(text)), ({ of }) => of)
const lettersOf = [...byLanguage.values()].filter((list) => !WITHOUT_SPACES.test(list[0]!.text)).map((list) => list.slice(0, 2_000).map(({ text }) => [...text.toLowerCase().matchAll(WORDS)].join('')).join(''))
const letters: Letters = { of: () => lettersOf[below(lettersOf.length)]! }
const realWords = (): string[] => [...real[below(all.length)]!.text.matchAll(WORDS)].map(([word]) => word)

// ── words ───────────────────────────────────────────────────────────────────

const weights = new Float32Array(ROWS)
const pace = new Float32Array(ROWS).fill(1e-6)
let plus = 0
const found = new Uint32Array(ROWS_MOST)
const [SPEED, HOLD] = [0.25, 2e-7]

function learn(word: string, is: 0 | 1, weight: number): number {
  const count = rowsOf(word, found)
  const size = 1 / Math.sqrt(Math.max(count, 1))
  let z = plus
  for (let i = 0; i < count; i++) z += weights[found[i]!]! * size
  const chance = 1 / (1 + Math.exp(-z))
  const step = (chance - is) * weight
  plus -= 0.0005 * step
  for (let i = 0; i < count; i++) {
    const row = found[i]!
    const by = step * size + HOLD * weights[row]!
    pace[row]! += by * by
    weights[row]! -= (SPEED * by) / Math.sqrt(pace[row]!)
  }
  return -Math.log(is ? Math.max(chance, 1e-9) : Math.max(1 - chance, 1e-9))
}

/** Languages that write two words as one. */
const JOINS: ReadonlySet<string> = new Set(['deu', 'de', 'nld', 'nl', 'fin', 'fi', 'swe', 'sv', 'dan', 'da', 'nob', 'nb', 'isl', 'is', 'est', 'hun', 'hu', 'tur', 'tr'])
const ROUNDS = Number(process.env.ROUNDS ?? 5)
for (let round = 0; round < ROUNDS; round++) {
  let [lost, seen] = [0, 0]
  for (let i = 0; i < real.length; i++) {
    const { text, of } = real[below(real.length)]!
    if (JOINS.has(of) && random() < 0.12) {
      // `Rindfleischetikettierung`: words that are written as one
      const parts = [...text.matchAll(WORDS)].map(([word]) => word).filter((word) => word.length > 3)
      if (parts.length > 1) learn(parts.slice(0, 2 + below(4)).join('').toLowerCase(), 0, 1)
    }
    for (const [word] of asTyped(text).matchAll(WORDS)) {
      if (word.length < 2) continue
      lost += learn(word, 0, of === 'place' ? 1.5 : 1)
      seen++
    }
    for (const [word] of nonsense(random, letters, realWords).matchAll(WORDS)) {
      if (word.length < 3) continue
      lost += learn(word, 1, 1)
      seen++
    }
  }
  console.log(`round ${round + 1}: ${(lost / seen).toFixed(4)} over ${seen} words`)
}

// ── small numbers ───────────────────────────────────────────────────────────

const sorted = Float32Array.from(weights, Math.abs).sort()
const loudest = sorted[Math.floor(sorted.length * 0.9995)]!
const scale = loudest / 127
const rows = Int8Array.from(weights, (one) => Math.max(-127, Math.min(127, Math.round(one / scale))))
const made: SenseWeights = { rows, scale, plus, text: { mean: 1, many: 0, sense: 0, plus: 0 } }
const model = new SenseModel(made)

// ── texts ───────────────────────────────────────────────────────────────────

const examples: Array<[mean: number, many: number, sense: number, is: 0 | 1]> = []
const add = (text: string, is: 0 | 1) => {
  const of = model.look(text)
  if (of.words > 0) examples.push([of.mean, manyOf(of), of.sense, is])
}
for (let i = 0; i < 150_000; i++) {
  const text = asTyped(real[below(real.length)]!.text)
  const none = nonsense(random, letters, realWords)
  add(text, 0)
  add(none, 1)
  // half a sentence and then the cat on the keys: it still says something
  if (i % 4 === 0 && text.length > none.length) add(random() < 0.5 ? `${text} ${none}` : `${none} ${text}`, 0)
}
const text = [1, 0, 0, 0]
for (let round = 0; round < 30; round++) {
  for (let i = 0; i < examples.length; i++) {
    const [mean, many, sense, is] = examples[below(examples.length)]!
    const z = text[0]! * mean + text[1]! * many + text[2]! * sense + text[3]!
    // a wrong alarm is worse than one that got away
    const step = (1 / (1 + Math.exp(-z)) - is) * (is ? 1 : 3) * (0.02 / (1 + round / 4))
    text[0]! -= step * mean
    text[1]! -= step * many * 0.2
    text[2]! -= step * sense
    text[3]! -= step
  }
}
made.text = { mean: text[0]!, many: text[1]!, sense: text[2]!, plus: text[3]! }
console.log(made.text, { scale, plus, longest: LETTERS_MOST })

const file = writeSenseWeights(made)
const to = process.env.TO ?? new URL('../../packages/agent-runtime/src/content-checks/sense/model.bin', import.meta.url).pathname
await Bun.write(to, file)
console.log(`${to}: ${file.length} bytes`)

// ── what it is worth, on texts that it has not seen ─────────────────────────

const kept: Real[] = [...all, ...places].filter(({ text: t }) => isKeptBack(t))
const others = read.filter(({ of }) => (NEVER_SEEN as readonly string[]).includes(of))
const chances = (list: readonly string[]) => list.map((one) => model.chance(model.look(one)))
const share = (list: readonly number[], least: number) => `${((100 * list.filter((one) => one >= least).length) / list.length).toFixed(2)} %`
const strange = randomFrom(99)
const ways = Object.fromEntries((['keys', 'letters', 'shuffled'] as const).map((way) => [way, Array.from({ length: 10_000 }, () => nonsense(strange, letters, realWords, way))]))
const made2 = Object.values(ways).flat()
const groups: Record<string, number[]> = { sentences: chances(kept.filter(({ of }) => of !== 'place').map(({ text: t }) => t)), places: chances(kept.filter(({ of }) => of === 'place').map(({ text: t }) => t)), 'languages never seen': chances(others.map(({ text: t }) => t)), ...Object.fromEntries(Object.entries(ways).map(([way, list]) => [way, chances(list)])) }
for (const [name, list] of Object.entries(groups)) console.log(`${name} (${list.length}): ${[0.5, 0.7, 0.8, 0.9, 0.95, 0.99].map((least) => `${least}: ${share(list, least)}`).join('  ')}`)
if (process.env.SHOW) {
  const wrong = kept.filter(({ text: t }) => model.chance(model.look(t)) >= 0.8)
  console.log(wrong.slice(0, 80).map(({ text: t, of }) => `${of}: ${t} ${model.chance(model.look(t)).toFixed(2)}`).join('\n'))
  console.log(made2.filter((one) => model.chance(model.look(one)) < 0.5).slice(0, 60).join('\n'))
}
