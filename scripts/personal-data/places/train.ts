/**
 * Trains the second small model, the one that finds towns, countries, regions, organisations and jobs (`packages/agent-runtime/src/content-checks/places`), GRD-7.
 *
 *   bun scripts/personal-data/places/train.ts <folder> [--members 4]
 *
 * The folder holds `lists.json`, `sources.json` and the texts as JSON lines that `prepare.py` makes from public sources (see its head for them and their
 * licences). Files with `train` in their name are learned, files with `test` are only measured. It writes `model.bin`.
 *
 * The model is the mean of several members. Each reads all texts once, with other made-up ones and with other gaps in the lists: one that read the same texts
 * three times knew them by heart, and found fewer of the names that it had never seen.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { KnownWords, mixed } from '../../../packages/agent-runtime/src/content-checks/meaning/known-words.ts'
import { readWeights } from '../../../packages/agent-runtime/src/content-checks/meaning/model.ts'
import { type Word, wordsOf } from '../../../packages/agent-runtime/src/content-checks/meaning/words.ts'
import { featuresOf, ROWS } from '../../../packages/agent-runtime/src/content-checks/places/features.ts'
import { type Place, placeChances, PLACES, type PlaceWeights, writePlaceWeights } from '../../../packages/agent-runtime/src/content-checks/places/model.ts'
import { marksOf, PHRASES, type Phrases, plainWord } from '../../../packages/agent-runtime/src/content-checks/places/phrases.ts'
import { filesOf, type Learned, Learner, LONGEST, option, packed, randomFrom, readTexts, type Text } from '../learner.ts'
import { MadeUp } from './made-up-texts.ts'
import { type Language, type Sources, Values } from './made-up-values.ts'

const folder = process.argv[2]!
const SMALLER = option('smaller', 1)
/** Texts of one file at most: the sources differ in length and in worth. */
const MOST: ReadonlyArray<readonly [part: string, most: number]> = [['wiki_train_it', 6_000], ['wiki_train_nl', 6_000], ['wiki_train_p', 6_000], ['wiki', 40_000], ['nym', 70_000], ['nemo', 14_000], ['tat', 28_000]]
let random = randomFrom(22_35)
const sources = JSON.parse(readFileSync(join(folder, 'sources.json'), 'utf8')) as Sources
const names = readWeights(readFileSync(join(import.meta.dir, '../../../packages/agent-runtime/src/content-checks/meaning/model.bin'))).lists
const words = JSON.parse(readFileSync(join(folder, 'lists.json'), 'utf8')) as Record<string, string[]>
const lists = Object.fromEntries(PHRASES.map((name) => [name, KnownWords.of(words[name]!, words[name]!.length, 16)])) as unknown as Phrases

const bit = (label: string): number => 1 << PLACES.labels.indexOf(label as 'O')
const NOTHING = bit('O')
const either = (what: string, isFirst: boolean): number => what.split('|').reduce((set, one) => set | (one === 'O' ? NOTHING : isFirst ? bit(`B-${one}`) : bit(`I-${one}`)), 0)
/** What a word may be where a source does not speak of jobs. */
const PERHAPS_JOB = NOTHING | bit('B-JOB') | bit('I-JOB')
const PERHAPS_PLACE = NOTHING | bit('B-TWN') | bit('I-TWN') | bit('B-CTY') | bit('I-CTY') | bit('B-REG') | bit('I-REG') | bit('B-ORG') | bit('I-ORG')

/** For each word the labels that it may have. */
function setsFor(all: readonly Word[], { src, text, spans }: Text): Uint16Array {
  const sets = new Uint16Array(all.length).fill(NOTHING)
  const said = new Uint8Array(all.length)
  let w = 0
  let before: { what: string; end: number } | null = null
  for (const [start, end, what] of [...spans].sort((a, b) => a[0] - b[0])) {
    while (w < all.length && all[w]!.end <= start) w++
    // `Anna` and `Falke` with a space between them are one person
    const goesOn = before !== null && what === 'PER' && before.what === what && /^[^\S\n]+$/.test(text.slice(before.end, start))
    let isFirst = !goesOn
    for (; w < all.length && all[w]!.start < end; w++) {
      said[w] = 1
      if (all[w]!.text === '\n') {
        isFirst = true
        continue
      }
      sets[w] = either(what, isFirst)
      isFirst = false
    }
    before = { what, end }
  }
  if (src === 'made-up') return sets
  const marks = marksOf(all.map(({ text }) => plainWord(text)), lists).of
  for (let i = 0; i < all.length; i++) {
    if (said[i] || !marks[i]) continue
    if ((marks[i]! >> (2 * PHRASES.indexOf('job'))) & 3) sets[i]! |= PERHAPS_JOB
    if (src !== 'wiki' && /^\p{Lu}/u.test(all[i]!.text) && marks[i]! & 0x33) sets[i]! |= PERHAPS_PLACE
  }
  // a word that goes on with a phrase can only do so behind its first one
  for (let i = 0; i < sets.length; i++) if (!PLACES.labels.some((label, l) => (sets[i]! >> l) & 1 && !label.startsWith('I-')) && (i === 0 || all[i - 1]!.text === '\n')) sets[i]! |= NOTHING
  return sets
}

let values = new Values(random, sources)
const isLanguage = (lang: string): lang is Language => lang === 'de' || lang === 'en' || lang === 'fr' || lang === 'es'

/** Others in the place of some: the model has to learn a town from what stands around it and not by heart. */
function renamed(one: Text): Text {
  // in the sentences of every day the same few jobs come again and again
  if (random() > (one.src === 'tat' ? 0.9 : 0.4) || !isLanguage(one.lang)) return one
  let [text, at] = ['', 0]
  const spans: Text['spans'] = []
  for (const [start, end, what] of [...one.spans].sort((a, b) => a[0] - b[0])) {
    if (start < at) return one
    text += one.text.slice(at, start)
    at = end
    let value = one.text.slice(start, end)
    if (random() < 0.6 && /^[\p{Lu}]/u.test(value)) {
      if (what === 'TWN') value = values.town(one.lang)
      else if (what === 'CTY') value = values.country(one.lang).replace(/^(?:the|die|der|les|los) /, '')
      else if (what === 'ORG' && one.src !== 'wiki') value = values.organisation(one.lang)
      else if (what === 'JOB' && one.src === 'nemo') value = values.job(one.lang)
    }
    if (what === 'JOB' && one.src === 'tat' && random() < 0.85) value = values.jobLike(value, one.lang)
    spans.push([text.length, text.length + value.length, what])
    text += value
  }
  return { ...one, text: text + one.text.slice(at), spans }
}

/**
 * The lists without some of their names, others for each text. Every made-up town comes out of the lists, so without this the model would learn that a word
 * they do not hold is none, and the world has more firms and jobs than any list.
 */
class Forgetful extends KnownWords {
  static salt = 0
  static share = 0
  override hasHashed(first: number, step: number): boolean {
    return super.hasHashed(first, step) && (mixed(first ^ Forgetful.salt) >>> 0) / 2 ** 32 >= Forgetful.share
  }
}
const someOfTheLists = Object.fromEntries(PHRASES.map((name) => [name, new Forgetful(lists[name].bits)])) as unknown as Phrases

const files = filesOf(folder)
const began = performance.now()
const since = () => `${((performance.now() - began) / 1000).toFixed(0)} s`

/** Reads all texts once. `member` counts from 0. */
function member(number: number): Learned {
  random = randomFrom(22_35 + number)
  values = new Values(random, sources)
  Forgetful.share = [0, 0.1, 0.2, 0.3][number % 4]!
  const madeUp = new MadeUp(random, sources)
  const learner = new Learner(PLACES, ROWS, { eachRound: option('pull', 0.5) })
  for (const name of [...files.filter((name) => name.includes('train')), 'made-up']) {
    const texts = name === 'made-up' ? Array.from({ length: option('made-up', 150_000) / SMALLER }, () => madeUp.one()) : readTexts(folder, name, MOST.find(([part]) => name.includes(part))![1] / SMALLER).map(renamed)
    for (const one of texts) {
      const all = wordsOf(one.text)
      const sets = setsFor(all, one)
      Forgetful.salt = Math.floor(random() * 2 ** 32) | 0
      for (let at = 0; at < all.length; at += LONGEST) {
        const part = sets.slice(at, at + LONGEST)
        if (at > 0 && !PLACES.labels.some((label, l) => (part[0]! >> l) & 1 && !label.startsWith('I-'))) part[0] = NOTHING
        learner.add(featuresOf(all.slice(at, at + LONGEST), someOfTheLists, names), part)
      }
    }
  }
  console.log(`member ${number + 1}: ${learner.wordCount} words and ${learner.rowCount} features, ${since()}`)
  const loss = learner.round(option('rate', 0.12), random)
  console.log(`member ${number + 1}: loss ${loss.toFixed(4)}, ${since()}`)
  return learner.learned()
}

// ── measuring ────────────────────────────────────────────────────────────────

const KINDS = ['TWN', 'CTY', 'REG', 'ORG', 'JOB'] as const
/** Of the values that a source is sure of, how many are found as what they are; and of all words that are none, how many are taken for one. */
function measure(texts: readonly Text[], model: PlaceWeights, sure: number): string {
  const count = Object.fromEntries(KINDS.map((kind) => [kind, [0, 0, 0]])) as Record<string, [there: number, found: number, wrong: number]>
  let others = 0
  const least = Object.fromEntries([...KINDS, 'PER'].map((kind) => [kind, sure])) as Record<Place, number>
  for (const one of texts) {
    const all = wordsOf(one.text)
    const kinds: Array<Place | undefined> = Array.from({ length: all.length })
    for (const { meaning, first, last } of PLACES.hitsOf(placeChances(all, model, names), least)) kinds.fill(meaning, first, last)
    const sets = setsFor(all, one)
    for (const [start, end, what] of one.spans) {
      if (!(what in count)) continue
      count[what]![0]++
      if (all.every((word, i) => word.end <= start || word.start >= end || kinds[i] === what || !/[\p{L}\p{N}]/u.test(word.text))) count[what]![1]++
    }
    all.forEach((_, i) => {
      if (sets[i] !== NOTHING) return
      others++
      const kind = kinds[i]
      if (kind && kind in count) count[kind]![2]++
    })
  }
  return KINDS.filter((kind) => count[kind]![0]).map((kind) => `${kind} ${((100 * count[kind]![1]) / count[kind]![0]).toFixed(1)} % of ${count[kind]![0]}, ${((1000 * count[kind]![2]) / others).toFixed(2)} ‰`).join(' | ')
}

const madeUpToMeasure = new MadeUp(randomFrom(7), sources)
const tests = [...files.filter((name) => name.includes('test')).map((name) => [name, readTexts(folder, name, 500)] as const), ['made-up', Array.from({ length: 2_000 }, () => madeUpToMeasure.one())] as const]
const members: Learned[] = []
while (members.length < option('members', 4)) {
  members.push(member(members.length))
  const model: PlaceWeights & { rows: Int8Array } = { ...packed(members, option('least', 0.1), option('top', 5)), lists }
  const file = gzipSync(writePlaceWeights(model), { level: 9 })
  writeFileSync(join(folder, 'model.bin'), file)
  if (process.argv.includes('--each')) writeFileSync(join(folder, `members-${members.length}.bin`), file)
  console.log(`model.bin: ${(file.length / 1e6).toFixed(2)} MB, the mean of ${members.length}`)
  for (const [name, texts] of tests) console.log(`${name}: ${measure(texts, model, 0.5)}`)
}
