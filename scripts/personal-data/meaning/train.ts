/**
 * Trains the small model that finds names, addresses and user names (`packages/agent-runtime/src/content-checks/meaning`), SAF-3.
 *
 *   bun scripts/personal-data/meaning/train.ts <folder> [--rounds 6]
 *
 * The folder holds `lists.json`, `sources.json` and the texts as JSON lines, `{ "lang": "de", "text": "…", "spans": [[0, 4, "PER"]] }`, that `prepare.py`
 * makes from public sources (see its head for them and their licences). Files with `train` in their name are learned, files with `test`
 * are only measured. It writes `model.bin`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { featuresOf, type Lists, plainOf, ROWS } from '../../../packages/agent-runtime/src/content-checks/meaning/features.ts'
import { KnownWords } from '../../../packages/agent-runtime/src/content-checks/meaning/known-words.ts'
import { MEANINGS, meaningsIn, type Sure, type Weights, writeWeights } from '../../../packages/agent-runtime/src/content-checks/meaning/model.ts'
import { filesOf, Learner, LONGEST, option, randomFrom, readTexts, type Text } from '../learner.ts'
import { madeUpTexts, someName, type Sources } from './made-up-texts.ts'
import { type Word, wordsOf } from '../../../packages/agent-runtime/src/content-checks/meaning/words.ts'

const LABELS = MEANINGS.labels
const folder = process.argv[2]!
const ROUNDS = option('rounds', 6)
/** Texts of one file at most: the sources differ in length and in worth. */
const MOST: ReadonlyArray<readonly [part: string, most: number]> = [['wiki_train_de', 26_000], ['wiki_train_en', 26_000], ['wiki_train_fr', 26_000], ['wiki_train_es', 26_000], ['gretel_train_en', 4_000], ['gretel', 3_000], ['nemo', 9_000], ['nym', 60_000], ['wiki', 8_000]]
const MADE_UP = option('made-up', 60_000)
const SMALLER = option('smaller', 1)
const RATE = option('rate', 0.12)
const PULL = option('pull', 2e-7)

const random = randomFrom(20_35)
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

const files = filesOf(folder)
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1]!.split(',') : null
const learned = [...files.filter((name) => name.includes('train') && (!only || only.some((part) => name.includes(part)))), 'made-up']

// ── learning ────────────────────────────────────────────────────────────────

const learner = new Learner(MEANINGS, ROWS, { eachTime: PULL })
const began = performance.now()
const since = () => `${((performance.now() - began) / 1000).toFixed(0)} s`
for (const name of learned) {
  const texts = name === 'made-up' ? madeUpTexts(MADE_UP / SMALLER, random, sources) : readTexts(folder, name, MOST.find(([part]) => name.includes(part))![1] / SMALLER)
  for (const plain of texts) {
    const one = louder(name === 'made-up' ? plain : renamed(plain))
    const all = wordsOf(one.text)
    const labels = labelsFor(all, one)
    for (let at = 0; at < all.length; at += LONGEST) {
      const sets = Uint16Array.from(labels.subarray(at, at + LONGEST), (label) => 1 << label)
      // what goes on from the part before begins here
      if (LABELS[labels[at]!]!.startsWith('I-')) sets[0] = 1 << (labels[at]! - 1)
      learner.add(featuresOf(all.slice(at, at + LONGEST), lists), sets)
    }
  }
  console.log(`${name}: ${texts.length} texts, ${learner.wordCount} words and ${learner.rowCount} features so far, ${since()}`)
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

const tests = files.filter((name) => name.includes('test')).map((name) => [name, readTexts(folder, name, 400)] as const)
for (let round = 1; round <= ROUNDS; round++) console.log(`round ${round}: loss ${learner.round(RATE / Math.sqrt(round), random).toFixed(4)}, ${since()}`)

const model: Weights & { rows: Int8Array } = { ...learner.packed(option('least', 0.12), option('top', 5)), lists }
const file = gzipSync(writeWeights(model), { level: 9 })
writeFileSync(join(folder, 'model.bin'), file)
console.log(`model.bin: ${(file.length / 1e6).toFixed(2)} MB`)
for (const [name, texts] of tests) for (const chance of [0.5, 0.25]) console.log(name, chance, JSON.stringify(measure(texts, model, { PER: chance, ADR: chance, USR: chance, LOC: 0.5, ORG: 0.5 })))
