/**
 * The same slice of two large tables. Ten thousand keys by chance of a million on each side have a hundred customers in common, and nobody sees a rule in that. So both
 * sides are asked for the keys that end in the same few ways: `…4711` ends the same with `C-` in front of it and with zeros. What stands behind a number is left out first.
 */
import type { KeyEnds } from './keys.ts'
import { chance, isSign } from './shape.ts'

/** How the end of a key is looked at: as it stands, or without what stands behind its number. */
export type EndWay = NonNullable<KeyEnds['without']> | null

/** Texts that are different enough at their end, so that a few ends are a fair part of them. */
function varies(texts: readonly string[]): boolean {
  const counts = new Map<string, number>()
  for (const text of texts) if (text !== '') counts.set(text.at(-1)!, (counts.get(text.at(-1)!) ?? 0) + 1)
  return counts.size >= 4 && Math.max(...counts.values()) < 0.5 * texts.length
}

/** The ways to look at the ends of these keys that leave something to tell them apart, the plainest one first. */
export function waysOf(keys: readonly string[]): EndWay[] {
  const ways: EndWay[] = varies(keys) ? [null] : []
  const signs = [...new Set(keys.flatMap((key) => [...key].filter(isSign)))]
  for (const sign of signs.slice(0, 5)) if (keys.filter((key) => key.includes(sign)).length >= keys.length / 2 && varies(keys.map((key) => key.split(sign)[0]!))) ways.push({ from: sign })
  const length = Math.min(...keys.map((key) => key.length))
  for (let letters = 1; letters < length && letters <= 12; letters++) {
    const texts = keys.map((key) => key.slice(0, key.length - letters))
    if (varies(texts)) { if (ways.length === 0) ways.push({ letters }); break }
  }
  return ways
}

/** A key without what stands behind its number. */
export const baseOf = (key: string, way: EndWay): string => (way === null ? key : 'from' in way ? key.split(way.from)[0]! : key.slice(0, key.length - way.letters))

/** Many ends and not a few: customers that were deleted can all have been the ones with a zero at the end. */
const ENDS = 50
const MOST_ENDS = 200
/** So much of what may be read is asked for, because ends do not come equally often. */
const FILLED = 0.7

/** How many different letters the keys end in, by which the length of an end is worked out. */
function lettersOf(keys: readonly string[], way: EndWay): { texts: string[]; inNumbers: boolean; size: number } {
  const texts = keys.map((key) => baseOf(key, way).toUpperCase())
  const inNumbers = texts.filter((text) => /[0-9]$/.test(text)).length >= 0.8 * texts.length
  return { texts, inNumbers, size: inNumbers ? 10 : new Set(texts.map((text) => text.at(-1) ?? '').filter((letter) => /^[0-9A-Z]$/.test(letter))).size }
}

/**
 * Ends of one length, so that about `most` of `count` keys have one of them. None begins with a zero: `42` and `00042` are one number, and only one of them has five digits.
 * Null when the keys are too short for it.
 */
export function endsFor(keys: readonly string[], way: EndWay, count: number, most: number): string[] | null {
  const { texts, inNumbers, size } = lettersOf(keys, way)
  if (size < 4) return null
  let length = 1
  while (count / size ** length > (most * FILLED) / ENDS && length < 12) length++
  const wanted = Math.max(1, Math.min(MOST_ENDS, Math.floor((most * FILLED) / Math.max(1, count / size ** length))))
  const next = chance(count + length)
  const ends = new Set<string>()
  const seen = inNumbers ? [] : texts.filter((text) => text.length >= length).map((text) => text.slice(-length)).filter((end) => /^[1-9A-Z][0-9A-Z]*$/.test(end))
  for (let tries = 0; ends.size < wanted && tries < 20 * wanted; tries++) {
    const made = inNumbers ? String(10 ** (length - 1) + next(9 * 10 ** (length - 1))) : seen[next(Math.max(1, seen.length))]
    if (made !== undefined) ends.add(made)
  }
  return ends.size === 0 ? null : [...ends].sort()
}

/**
 * The ends of these keys themselves, for a side that is small beside the other one, which has `count`: of 1,800 claims, ends by chance leave one or two when there are 430,000 orders. They are
 * long enough that the large side has at most about `most` keys with one of `MOST_ENDS` of them. Null when too few of the keys have an end that can be asked for.
 */
export function endsOfOwn(keys: readonly string[], way: EndWay, count: number, most: number): string[] | null {
  const { texts, size } = lettersOf(keys, way)
  if (size < 4) return null
  let length = 1
  while ((MOST_ENDS * count) / size ** length > most * FILLED && length < 12) length++
  // one that begins with a zero can be asked for when the number goes on before it: `9100042` has five digits everywhere, and `00042` has not
  const own = texts.flatMap((text) => {
    const [before, end] = [text.slice(0, -length), text.slice(-length)]
    return end.length === length && /^[0-9A-Z]+$/.test(end) && (!end.startsWith('0') || /[1-9][0-9]*$/.test(before)) ? [end] : []
  })
  return own.length < 0.5 * texts.length ? null : [...new Set(own)].slice(0, MOST_ENDS).sort()
}
