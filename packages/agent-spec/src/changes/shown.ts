/**
 * The two values of a change as a page needs them: the words of a long text that are different, everything else short enough to send, and the
 * quotes of a source by themselves. Whether a person may read a source is asked later, and a quote inside of a value would not be found there.
 */
import type { Json } from '../schema/values.ts'
import { shorten, wordsBetween, type ShownPiece } from './shorten.ts'
import type { Change } from './types.ts'

export interface ShownQuote {
  kind: string
  ref: string
  place?: string
  text: string
}
export interface ShownValues {
  before?: Json
  after?: Json
  words?: ShownPiece[]
  quotes?: { before: ShownQuote[]; after: ShownQuote[] }
  cut?: true
}
export interface ShownLimits {
  /** Characters of one value. */
  valueChars: number
  /** Of a text up to this length both sides are shown, and of a longer one the words that are different. */
  shortText: number
}

export function shownValues({ key, before, after }: Pick<Change, 'key' | 'before' | 'after'>, { valueChars, shortText }: ShownLimits): ShownValues {
  if (typeof before === 'string' && typeof after === 'string' && Math.max(before.length, after.length) > shortText) {
    const { words, cut } = wordsBetween(before, after, valueChars)
    return { words, ...(cut && { cut }) }
  }
  const side = (value: Json | undefined) => (value === undefined ? undefined : shorten(withoutQuotes(key, value), valueChars))
  const [b, a] = [side(before), side(after)]
  const quotes = key === 'entry.source' ? { before: quotesOf(before), after: quotesOf(after) } : undefined
  return { ...(b && { before: b.value }), ...(a && { after: a.value }), ...(quotes && (quotes.before.length > 0 || quotes.after.length > 0) && { quotes }), ...((b?.cut || a?.cut) && { cut: true as const }) }
}

type Fields = { [key: string]: Json }
const listOf = (value: Json | undefined): Json[] => (value === undefined ? [] : Array.isArray(value) ? value : [value])
const quotesOf = (sources: Json | undefined): ShownQuote[] =>
  (listOf(sources) as Fields[]).flatMap(({ kind, ref, place, quote }) => (typeof quote === 'string' ? [{ kind: String(kind), ref: String(ref), ...(typeof place === 'string' && { place }), text: quote }] : []))
function withoutQuotes(key: string, value: Json): Json {
  const plain = (source: Json): Json => {
    const { quote: _quote, ...rest } = source as Fields
    return rest
  }
  if (key === 'entry.source') return listOf(value).map(plain)
  if (key.includes('.') || typeof value !== 'object' || value === null || Array.isArray(value) || typeof value.source !== 'object') return value
  return { ...value, source: listOf(value.source).map(plain) }
}
