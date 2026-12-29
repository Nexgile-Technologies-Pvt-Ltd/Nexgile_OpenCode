/**
 * The answer of the model to a question about runs (OBS-6), as a person may read it. In a sentence stand marks such as `{f4}` for what a tool has found, and
 * no number of the model's own: one that no tool gave is sent back once, and a sentence that still has one is left out.
 */
import { FACT_MARK, type Fact, type Facts, type FilterWords } from './facts.ts'

/** What no question about runs can be answered with: what is still to come, runs of another area, how somebody works, and anything that is not a run. */
export const CANNOT = ['future', 'other_area', 'person', 'not_runs'] as const
export type Cannot = (typeof CANNOT)[number]

export const MOST_SENTENCES = 6
export const LONGEST_SENTENCE = 500

export interface RunAnswer {
  /** Of its sentences: `de`. */
  language: string
  /** With marks. One without any mark rests on no number, and whoever reads it is told so. */
  sentences: string[]
  cannot: Cannot | null
  /** Those that found the numbers in it, the most important one first. */
  filters: FilterWords[]
  /** The marks of what a person opens next: the runs, some examples, the release. */
  shown: string[]
  /** So many sentences had a number that no tool gave, also after they were sent back. */
  leftOut: number
}

export interface SaidByModel {
  language: string
  sentences: string[]
  cannot: Cannot | null
}

/** What the model gave to the tool `answer`. A text: what is wrong with it, for the model. */
export function readAnswer(input: Record<string, unknown>): SaidByModel | string {
  const { language, sentences, cannot } = input
  const list = typeof sentences === 'string' ? [sentences] : sentences ?? []
  if (!Array.isArray(list) || list.some((one) => typeof one !== 'string')) return '"sentences" is a list of texts.'
  if (cannot !== undefined && cannot !== null && !CANNOT.includes(cannot as Cannot)) return `"cannot" is one of ${CANNOT.join(', ')}, or left out.`
  const texts = (list as string[]).map((one) => one.replaceAll(/\s+/g, ' ').trim()).filter((one) => one !== '')
  if (texts.length === 0 && !cannot) return 'The answer has no sentence.'
  if (texts.length > MOST_SENTENCES) return `The answer has ${texts.length} sentences. Give the ${MOST_SENTENCES} most important ones at most.`
  if (texts.some((one) => one.length > LONGEST_SENTENCE)) return `A sentence has more than ${LONGEST_SENTENCE} characters. Write shorter ones.`
  return { language: languageOf(language), sentences: texts, cannot: (cannot as Cannot | undefined) ?? null }
}

function languageOf(name: unknown): string {
  try {
    return new Intl.Locale(String(name)).language
  } catch {
    return 'en'
  }
}

const NUMBER = /\p{Nd}+(?:[.,:/-]\p{Nd}+)*/gu
/** Numbers in words, in the languages of the Console. "One" is left out: in both languages it is mostly no number. */
const WORDS = new Set([
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'fifteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'hundreds', 'thousand', 'thousands', 'million', 'millions', 'dozen', 'dozens',
  'twice', 'double', 'doubled', 'triple', 'tripled', 'tenfold', 'halved',
  'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'fünfzehn', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig', 'hundert', 'hunderte', 'tausend', 'tausende', 'million', 'millionen', 'dutzend',
  'doppelt', 'doppelte', 'doppelten', 'verdoppelt', 'dreifach', 'dreifache', 'verdreifacht', 'zehnfach', 'zehnfache', 'halbiert',
])
export const numbersIn = (text: string): string[] => [...(text.match(NUMBER) ?? []), ...text.toLowerCase().split(/[^\p{L}]+/u).filter((word) => WORDS.has(word))]

/** What stands behind a mark that has its unit already. */
const UNITS: Partial<Record<Fact['kind'], RegExp>> = {
  ms: /^\s?(?:ms|s|secs?|seconds?|min|minutes?|h|hours?|days?|Sek\.?|Sekunden?|Min\.|Minuten?|Std\.|Stunden?|Tagen?)(?![\p{L}\p{N}])/u,
  usd: /^\s?(?:USD|US\$|\$|(?:US )?dollars?|US-Dollar|Dollar)(?![\p{L}\p{N}])/iu,
  share: /^\s?(?:%|percent|per cent|Prozent)(?![\p{L}\p{N}])/iu,
}

/** Marks as they should have been: without the number that the model copied behind it, and with a mark in place of a number that only one fact has. */
function repaired(sentence: string, facts: Facts): string {
  const known = facts.all()
  let text = sentence
  for (const fact of known) text = text.replaceAll(`{${fact.id}}=${facts.words(fact)}`, `{${fact.id}}`)
  // `{f4} seconds` and `USD {f5}`: the unit comes with the number
  text = text.split(/(\{f\d{1,4}\})/).map((piece, at, pieces) => {
    if (at % 2 === 1) return piece
    const kindAt = (place: number): Fact['kind'] | undefined => (pieces[place] === undefined ? undefined : facts.get(pieces[place].slice(1, -1))?.kind)
    const [before, after] = [kindAt(at - 1), kindAt(at + 1)]
    const rest = before === undefined ? piece : piece.replace(UNITS[before] ?? '', '')
    return after === 'usd' ? rest.replace(/(?:USD|US\$|\$)\s?$/i, '') : rest
  }).join('')
  for (const fact of known) {
    // a plain number alone does not say which of the facts it is
    if (fact.kind === 'count' || fact.kind === 'calls' || fact.kind === 'times' || fact.kind === 'run' || fact.kind === 'release') continue
    const words = facts.words(fact)
    if (!text.includes(words) || known.some((other) => other !== fact && facts.words(other) === words)) continue
    text = text.split(words).reduce((before, after) => `${before}${/[\p{N}][.,]?$/u.test(before) || /^[.,]?\p{N}/u.test(after) ? words : `{${fact.id}}`}${after}`)
  }
  return text
}

export interface CheckedSentences {
  sentences: string[]
  /** What the model has to write in another way, with the reason. */
  wrong: Array<{ sentence: string; why: string }>
}

/** `known`: the texts that may bring a number of their own: the question, and the names of releases, tools and models. */
export function checkSentences(said: readonly string[], facts: Facts, known: readonly string[]): CheckedSentences {
  const allowed = new Set(known.flatMap(numbersIn))
  const sentences: string[] = []
  const wrong: CheckedSentences['wrong'] = []
  for (const sentence of said) {
    const text = repaired(sentence, facts)
    const missing = [...text.matchAll(FACT_MARK)].map(([, id]) => id!).filter((id) => !facts.get(id))
    const own = numbersIn(text.replaceAll(FACT_MARK, ' ')).filter((number) => !allowed.has(number))
    const isBroken = /[{}]/.test(text.replaceAll(FACT_MARK, ''))
    if (missing.length > 0) wrong.push({ sentence, why: `no tool gave ${missing.map((id) => `{${id}}`).join(', ')}` })
    else if (isBroken) wrong.push({ sentence, why: 'a mark is written as {f4}, and nothing else stands in such brackets' })
    else if (own.length > 0) wrong.push({ sentence, why: `"${own.join('", "')}" is a number of your own. Write the mark of a number that a tool gave, or leave it out` })
    else sentences.push(text)
  }
  return { sentences, wrong }
}

/** The marks in these sentences, each once, in their order. */
export const marksIn = (sentences: readonly string[]): string[] => [...new Set(sentences.flatMap((sentence) => [...sentence.matchAll(FACT_MARK)].map(([, id]) => id!)))]
