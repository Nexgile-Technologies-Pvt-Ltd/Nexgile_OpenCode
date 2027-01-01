/**
 * What stands in the answer to a question about runs (docs/agents/run-questions.md): sentences with marks such as `{f4}`, and for each mark a value that the Runtime has read. The
 * page puts the value into the sentence, written as the language of the answer writes it, and it opens the runs behind it.
 */
import type { Answer } from '../../api/client.ts'
import { FIELDS, type Filter } from '../filter.ts'
import { clearly } from '../../ui/time.ts'
import { amountIn, lengthIn } from '../lengths.ts'

export type AskedQuestion = Answer<'run_questions.list'>['questions'][number]
export type GivenAnswer = NonNullable<AskedQuestion['answer']>
export type AnswerFact = GivenAnswer['facts'][number]

export type Piece = { text: string } | { fact: AnswerFact }

/** The sentence in its parts. A mark that nothing stands behind is left as a word that says nothing, never as a number. */
export function piecesOf(sentence: string, { facts }: Pick<GivenAnswer, 'facts'>): Piece[] {
  return sentence.split(/\{(f\d{1,4})\}/).flatMap((part, at): Piece[] => {
    if (at % 2 === 0) return part === '' ? [] : [{ text: part }]
    const fact = facts.find(({ id }) => id === part)
    return [fact ? { fact } : { text: '…' }]
  })
}

/** The filter behind a value, as the page has it. Null when it has a field that this Console does not know: without it, the page would open other runs. */
export function filterOfFact(filter: Readonly<Record<string, string>>): Filter | null {
  const isKnown = Object.keys(filter).every((field) => (FIELDS as readonly string[]).includes(field))
  return isKnown ? (filter as Filter) : null
}

const known = new Map<string, string>()
/** The language of an answer for `Intl`, else English. The two of the Console are written as everywhere in it. */
export function tagOfAnswer(language: string): string {
  if (language === 'en' || language === 'de') return language === 'en' ? 'en-GB' : 'de-DE'
  const tag = known.get(language) ?? (() => {
    try {
      return Intl.NumberFormat.supportedLocalesOf(language)[0] ?? 'en-GB'
    } catch {
      return 'en-GB'
    }
  })()
  known.set(language, tag)
  return tag
}

const UNITS = [[86_400_000, 'day'], [3_600_000, 'hour'], [60_000, 'minute'], [1000, 'second'], [1, 'millisecond']] as const
/** `3,1 s`, `4 min 30 s` in a language that the Console has no texts in: the two largest parts. */
function lengthOf(tag: string, ms: number): string {
  const part = (value: number, unit: string, digits = 0): string => new Intl.NumberFormat(tag, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(value)
  const at = Math.max(0, UNITS.findIndex(([size]) => ms >= size))
  const [size, unit] = ms < 1 ? UNITS[4] : UNITS[at]!
  if (size <= 1000) return part(ms / size, unit, size === 1000 ? 1 : 0)
  const [nextSize, next] = UNITS[at + 1]!
  const rest = Math.floor((ms % size) / nextSize)
  return part(Math.floor(ms / size), unit) + (rest > 0 ? ` ${part(rest, next)}` : '')
}

export interface FactSetting {
  /** Of the answer. */
  language: string
  timeZone: string
  /** When it was asked: a day of the same year is written without the year. */
  askedAt: string
}

/** The value in words: `38`, `14.2 s`, `25 Dec`, `Refunds 1.8.0`. Null: the id of a run, which has a name of its own. */
export function factWords({ kind, value, name }: Pick<AnswerFact, 'kind' | 'value' | 'name'>, { language, timeZone, askedAt }: FactSetting): string | null {
  const tag = tagOfAnswer(language)
  const number = (more: Intl.NumberFormatOptions = {}): string => new Intl.NumberFormat(tag, more).format(Number(value))
  const isOurs = language === 'en' || language === 'de'
  switch (kind) {
    case 'count': case 'calls': return number()
    case 'share': return number({ style: 'percent', maximumFractionDigits: Number(value) < 0.1 ? 1 : 0 })
    case 'times': return number({ maximumFractionDigits: 1 })
    case 'ms': return isOurs ? lengthIn(language, Number(value)) : lengthOf(tag, Number(value))
    case 'usd': return isOurs ? amountIn(language, String(value)) : number({ style: 'currency', currency: 'USD', currencyDisplay: 'code', maximumFractionDigits: Number(value) < 1 ? 4 : 2 })
    case 'day': case 'moment': {
      const at = Date.parse(String(value))
      const zone = kind === 'day' ? 'UTC' : timeZone
      const yearOf = (moment: number, of: string): string => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: of }).format(moment)
      const isThisYear = yearOf(at, zone) === yearOf(Date.parse(askedAt), timeZone)
      const format = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', ...(!isThisYear && { year: 'numeric' }), ...(kind === 'moment' && { hour: '2-digit', minute: '2-digit' }), timeZone: zone })
      return kind === 'moment' ? clearly(format, at) : format.format(at)
    }
    case 'release': return name ?? String(value)
    case 'run': return null
    default: return name ?? String(value)
  }
}

/** Whether a number of the runs stands behind the sentence. One without is the word of the model alone. */
export const isProven = (sentence: string): boolean => /\{f\d{1,4}\}/.test(sentence)
