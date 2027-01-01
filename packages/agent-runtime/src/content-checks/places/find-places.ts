/**
 * Towns, countries, regions, organisations and jobs in a text (GRD-7): what the second small model says of each word, what a field or the head of a column
 * says of its value, and the rest of the text: what is a town in one sentence is hidden in the next one too.
 */
import { atOnce } from '../../clock/index.ts'
import { plainOf, type Lists as Names } from '../meaning/features.ts'
import { withPlainFields } from '../meaning/plain-fields.ts'
import { type Word, wordsOf } from '../meaning/words.ts'
import { windowEnd } from '../meaning/windows.ts'
import { housesIn } from './houses.ts'
import { type LabelledPlace, labelledPlacesIn } from './labels.ts'
import { type Place, placeChances, PLACES, type PlaceWeights } from './model.ts'
import { ALONE, FIRST, marksOf, PHRASES, type Phrases, plainWord } from './phrases.ts'

export const PLACE_KINDS = ['town', 'country', 'region', 'organisation', 'job'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]
/** One for each kind that it can be, the likeliest first: `Kent` is a county and a town. */
export interface FoundPlace {
  kind: PlaceKind
  start: number
  end: number
  /** How sure the model is that it is this kind, from 0 to 1. What stands under the head of a column, or in a sentence that names it, is 1. */
  sure: number
}

const KIND_OF = { TWN: 'town', CTY: 'country', REG: 'region', ORG: 'organisation', JOB: 'job' } as const satisfies Record<Exclude<Place, 'PER'>, PlaceKind>
type Found = keyof typeof KIND_OF
/** What can stand for each other: whether `New York` is the town or the state, a sentence often does not say. */
const AS_PLACE: readonly Found[] = ['TWN', 'CTY', 'REG']
const GROUPS: ReadonlyArray<{ of: readonly Found[]; sure: number }> = [
  { of: AS_PLACE, sure: 0.4 },
  { of: ['ORG'], sure: 0.15 },
  { of: ['JOB'], sure: 0.3 },
]
/** So likely has the name of a house to be one where a word of it says what it is. */
const SURE_OF_A_HOUSE = 0.03
/** And so likely a place that a list knows, when its name is nothing else. */
const SURE_IN_A_LIST = 0.25
/** So likely is a word somebody that it has to be a place for sure: more than this, and `OVER_A_NAME` times. */
const SOMEBODY = 0.25
const OVER_A_NAME = 1.5
/** So likely has a word to be that was found elsewhere in the text. */
const SURE_AGAIN = 0.12
/** So many of the same words one after the other are the same thing, whatever the sentence says: it would be hidden here, and read there. */
const SAME_WORDS = 3
/** So likely has a second kind to be, beside the first one. */
const ALSO = 0.15

const PER = PLACES.labels.indexOf('B-PER')
const LETTER = /^[\p{L}\p{N}]/u
const IS = /^(?:am|is|are|was|were|be|been|became|becomes?|as)$/i
const LEADS = /^(?:head|director|manager|leader)$/i
/** `ist Einkaufsleitung bei`: German names somebody by what they lead. A Wasserleitung is nobody, so the first part has to be one that people lead. */
const IS_DE = /^(?:bin|ist|war|wird|wurde|als|unsere|deren|neue|stellvertretende)$/i
const LEADS_DE =
  /^(?:(?:ein|ver)kaufs|vertriebs|personal|projekt|team|gruppen|abteilungs|bereichs|filial|markt|objekt|bau|betriebs|b[üu]ro|praxis|pflege(?:dienst)?|stations|wohn(?:bereichs|gruppen)|schul|kita|k[üu]chen|werkstatt|lager|logistik|produktions|marketing|redaktions|gesch[äa]fts|schicht|standort|regional|hotel|haus|klinik|labor|kanzlei|finanz|serviceteam)-?(?:leitung|f[üu]hrung|assistenz|anleitung)$/i
/** What stands behind the job, and what begins no department: `head of the queue`. */
const ENDS_JOB = /^(?:at|for|in|on|with|until|till|since|from|by|here|there|now|again|who|which|that|because|but|or|the|an?|this|these|all|our|my|your|his|her|their|us|them|it|is|was|has)$/i
/** `GmbH & Co. KG`, `Smith Ltd.`: a full stop at the end belongs to a short word before it. */
const SHORT_FORM = /^(?:co|inc|ltd|corp|st|dr|e|v|s|a|l|u|bros|gebr|dipl|ing|kfm|verw|mbh|plc)$/

export function* findPlacesInWindows(text: string, weights: PlaceWeights, names: Names): Generator<void, FoundPlace[]> {
  const labels = [...labelledPlacesIn(text)]
  const found: FoundPlace[] = []
  for (let from = 0; from < text.length; ) {
    const to = windowEnd(text, from)
    const inside = labels.filter(({ start, end }) => start >= from && end <= to).map((one) => ({ ...one, start: one.start - from, end: one.end - from }))
    for (const one of findIn(from === 0 && to === text.length ? text : text.slice(from, to), weights, names, inside)) found.push({ ...one, start: one.start + from, end: one.end + from })
    from = to
    if (from < text.length) yield
  }
  return found
}
export const findPlaces = (text: string, weights: PlaceWeights, names: Names): FoundPlace[] => atOnce(findPlacesInWindows(text, weights, names))

/** What a word is taken for already. */
const [A_PLACE, ANOTHER] = [1, 2]
interface Span {
  first: number
  last: number
  kinds: PlaceKind[]
  /** Of each kind how sure the model is. */
  sure: number[]
}

function findIn(text: string, weights: PlaceWeights, names: Names, labels: readonly LabelledPlace[]): FoundPlace[] {
  const words = wordsOf(withPlainFields(text))
  if (words.length === 0) return []
  const chances = placeChances(words, weights, names)
  const at = Object.fromEntries((Object.keys(KIND_OF) as Found[]).map((one) => [one, PLACES.labels.indexOf(`B-${one}`)])) as Record<Found, number>
  const begins = (i: number, one: Found) => chances[i * PLACES.count + at[one]]!
  const chance = (i: number, one: Found) => begins(i, one) + chances[i * PLACES.count + at[one] + 1]!
  const ofGroup = (i: number, of: readonly Found[]) => of.reduce((sum, one) => sum + chance(i, one), 0)

  const spans: Span[] = []
  const taken = new Uint8Array(words.length)
  /** Whether each of these words is a town, a country or a region already. */
  const areAPlace = (first: number, last: number) => taken.subarray(first, last).every((one) => one === A_PLACE)
  const add = (first: number, last: number, of: readonly Found[]) => {
    const [from, to] = trimmed(words, first, last)
    if (from >= to || areAPlace(from, to)) return
    const likely = of
      .map((one) => ({ one, chance: mean(from, to, (i) => chance(i, one)) }))
      .sort((a, b) => b.chance - a.chance)
      .filter(({ one, chance }, i) => i === 0 || chance >= ALSO || isKnownAs(one, words, from, to, weights.lists))
    spans.push({ first: from, last: to, kinds: likely.map(({ one }) => KIND_OF[one]), sure: likely.map(({ chance }) => Math.min(1, chance)) })
    taken.fill(of === AS_PLACE ? A_PLACE : ANOTHER, from, to)
  }
  /** Whether one of a group begins here. */
  const isOne = (i: number, of: readonly Found[], sure: number): boolean => {
    const sum = ofGroup(i, of)
    if (of !== AS_PLACE) return sum >= sure
    if (sum < SURE_IN_A_LIST) return false
    // `Florence was a wonderful hostess`: as likely somebody as a town, and then it is none
    const somebody = chances[i * PLACES.count + PER]! + chances[i * PLACES.count + PER + 1]!
    if (somebody > SOMEBODY && sum < somebody * OVER_A_NAME) return false
    return sum >= sure || (isNothingElse(words[i]!.text, names) && of.some((one) => isKnownAs(one, words, i, i + 1, weights.lists)))
  }
  for (let i = 1; i < words.length; i++) {
    if (!IS_DE.test(words[i - 1]!.text) || !LEADS_DE.test(words[i]!.text)) continue
    spans.push({ first: i, last: i + 1, kinds: ['job'], sure: [1] })
    taken[i] = ANOTHER
  }
  for (const { of, sure } of GROUPS) {
    // `Heimatverein Wöhrden`: the town stays one, and is a part of the name as well
    const isFree = (i: number) => !taken[i] || (taken[i] === A_PLACE && of.includes('ORG'))
    for (let i = 0; i < words.length; i++) {
      if (!isFree(i) || !isOne(i, of, sure)) continue
      const first = i
      const goesOn = (k: number) => isFree(k) && ofGroup(k, of) >= sure && of.reduce((sum, one) => sum + begins(k, one), 0) < ofGroup(k, of) / 2
      while (i + 1 < words.length && goesOn(i + 1)) i++
      add(first, i + 1, of)
    }
    if (!of.includes('ORG')) continue
    for (const [first, last] of housesIn(words, names)) {
      const asHouse = mean(first, last, (i) => chance(i, 'ORG'))
      if (asHouse < SURE_OF_A_HOUSE || asHouse < mean(first, last, (i) => chance(i, 'JOB')) || taken.subarray(first, last).includes(ANOTHER)) continue
      add(first, last, of)
    }
  }

  // `is head of buying`: with an article before it the model knows it, and seldom without one
  for (let i = 0; i + 3 < words.length; i++) {
    if (!IS.test(words[i]!.text) || !LEADS.test(words[i + 1]!.text) || words[i + 2]!.text !== 'of' || ENDS_JOB.test(words[i + 3]!.text)) continue
    let last = i + 3
    while (last < Math.min(words.length, i + 6) && LETTER.test(words[last]!.text) && !ENDS_JOB.test(words[last]!.text)) last++
    if (last === i + 3 || taken.subarray(i + 1, last).some((one) => one !== 0)) continue
    spans.push({ first: i + 1, last, kinds: ['job'], sure: [1] })
    taken.fill(ANOTHER, i + 1, last)
  }

  // what is found once is hidden wherever the same words stand. Against one or two of them the sentence can speak, as in `the Essen office` and `das Essen`
  const known = new Map<string, Span>()
  for (const span of spans) if (words[span.first]!.text.length > 2 || span.last - span.first > 1) known.set(wordsAt(text, words, span), span)
  const firstWords = new Map<string, Span[]>()
  for (const span of known.values()) firstWords.set(words[span.first]!.text, [...(firstWords.get(words[span.first]!.text) ?? []), span])
  for (let i = 0; i < words.length; i++) {
    if (taken[i]) continue
    for (const span of firstWords.get(words[i]!.text) ?? []) {
      const last = i + span.last - span.first
      if (last > words.length || wordsAt(text, words, { first: i, last }) !== wordsAt(text, words, span)) continue
      const of = GROUPS.find(({ of }) => of.some((one) => KIND_OF[one] === span.kinds[0]))!.of
      if (last - i < SAME_WORDS && mean(i, last, (k) => ofGroup(k, of)) < SURE_AGAIN) continue
      spans.push({ first: i, last, kinds: span.kinds, sure: span.sure })
      taken.fill(ANOTHER, i, last)
      break
    }
  }

  const found = spans.flatMap(({ first, last, kinds, sure }): FoundPlace[] => {
    const [start, end] = [words[first]!.start, words[last - 1]!.end - (/(?<=\p{L}{2})['’][sS]$/u.exec(words[last - 1]!.text)?.[0].length ?? 0)]
    return kinds.map((kind, k) => ({ kind, start, end, sure: sure[k]! }))
  })
  // the head of the column says it, whatever the word looks like
  for (const { kind, start, end } of labels) {
    if (found.some((one) => one.kind === kind && one.start <= start && one.end >= end)) continue
    for (let i = found.length - 1; i >= 0; i--) if (found[i]!.start < end && start < found[i]!.end) found.splice(i, 1)
    found.push({ kind, start, end, sure: 1 })
  }
  // a stable sort: of those in one place the likeliest stays the first
  return found.sort((a, b) => a.start - b.start)
}

/** Written large, and neither a first name nor a word that is mostly written small. */
function isNothingElse(word: string, names: Names): boolean {
  const plain = plainOf(word)
  return /^\p{Lu}/u.test(word) && ![names.first, names.firstOften, names.small].some((list) => list.has(plain))
}
const mean = (from: number, to: number, of: (i: number) => number): number => {
  let sum = 0
  for (let i = from; i < to; i++) sum += of(i)
  return sum / (to - from)
}
const wordsAt = (text: string, words: readonly Word[], { first, last }: Pick<Span, 'first' | 'last'>): string => text.slice(words[first]!.start, words[last - 1]!.end)

/** Without signs at either end. */
function trimmed(words: readonly Word[], first: number, last: number): [number, number] {
  while (first < last && !LETTER.test(words[first]!.text)) first++
  while (last > first && !LETTER.test(words[last - 1]!.text)) {
    if (words[last - 1]!.text === '.' && words[last - 1]!.start === words[last - 2]?.end && SHORT_FORM.test(plainOf(words[last - 2]!.text))) break
    last--
  }
  return [first, last]
}

const LIST_OF: Partial<Record<Found, (typeof PHRASES)[number]>> = { TWN: 'town', CTY: 'country', REG: 'region' }
/** Whether the lists know these words, all of them together, as this kind: a town only if it is a large one. */
function isKnownAs(one: Found, words: readonly Word[], first: number, last: number, lists: Phrases): boolean {
  const list = LIST_OF[one]
  if (!list) return false
  const { of, begins, ends } = marksOf(words.slice(first, last).map(({ text }) => plainWord(text)), lists)
  const mark = (of[0]! >> (2 * PHRASES.indexOf(list))) & 3
  return begins[0] === 0 && ends[0] === last - first && (mark === ALONE ? last - first === 1 : mark === FIRST)
}
