/**
 * Keys that somebody made up in the shape of the real ones, so that a person sees what a rule does: `C-003852` and `0000003852` are both `3852`.
 *
 * Each digit and each letter of two keys that belong together is changed in the same way, and what stands in front of most keys stays. A key that is there is never shown.
 */
import type { RawKey } from './tried.ts'
import { keyBy, rulesIn, type SideRule } from './rule.ts'
import { chance } from './shape.ts'

export interface ExamplePair {
  lead: RawKey
  other: RawKey
  common: string
}
export interface ExampleSide {
  keys: readonly RawKey[]
  rule: SideRule
}

const DIGITS = '123456789'
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const SHOWN = 3

function mixed(text: string, next: (below: number) => number): Map<string, string> {
  const left = [...text]
  return new Map([...text].map((letter) => [letter, left.splice(next(left.length), 1)[0]!]))
}

/** The pieces of letters and of digits in a key: `DE`, `004711`, `01`. */
const piecesOf = (key: string): string[] => key.toUpperCase().match(/[0-9]+|\p{L}+/gu) ?? []
/** Short pieces that come again and again are a part of the shape and no key: a country, a location, the year in front. */
const KEPT = 0.05
/** A longer text can be the name of somebody who has several rows, so it stays only where most keys have it: `KUNDE-`, `acme.test`. */
const SHORT = /^(?:\p{L}{1,2}|[0-9]{1,4})$/u
const KEPT_LONG = 0.5
function keptIn(keys: readonly RawKey[]): Set<string> {
  const counts = new Map<string, number>()
  for (const key of keys) for (const piece of new Set(key.flatMap((text) => piecesOf(text ?? '')))) counts.set(piece, (counts.get(piece) ?? 0) + 1)
  return new Set([...counts].filter(([piece, count]) => count >= 3 && count >= (SHORT.test(piece) ? KEPT : KEPT_LONG) * keys.length).map(([piece]) => piece))
}

const startsOf = (rule: SideRule): string[] => rulesIn(rule).flatMap(({ strip }) => (strip === undefined ? [] : [strip.toUpperCase()]))

/** What a rule takes off in front stays, also where it is the beginning of a number. A zero stays a zero, because zeros in front are what a rule is about. */
function changed(key: string, starts: readonly string[], kept: ReadonlySet<string>, digits: ReadonlyMap<string, string>, letters: ReadonlyMap<string, string>): string {
  const first = Math.max(0, ...starts.filter((text) => key.toUpperCase().startsWith(text)).map((text) => text.length))
  const change = (piece: string) => [...piece].map((letter) => { const capital = letters.get(letter.toUpperCase()); return digits.get(letter) ?? (capital === undefined ? letter : letter === letter.toUpperCase() ? capital : capital.toLowerCase()) }).join('')
  return key.slice(0, first) + key.slice(first).replace(/[0-9]+|\p{L}+/gu, (piece) => (kept.has(piece.toUpperCase()) ? piece : change(piece)))
}

/** `2026-03-31` and `20260331` stay days: nobody understands a rule by the 46th of January. */
const asDay = (text: string): boolean | null => { const found = /^(\d{4})-?(\d\d)-?(\d\d)$/.exec(text); return found && !Number.isNaN(Date.parse(`${found[1]}-${found[2]}-${found[3]}T00:00:00Z`)) }

export function examplesOf(lead: ExampleSide, other: ExampleSide): ExamplePair[] {
  const sides = [lead, other]
  const isThere = sides.map(({ keys }) => new Set(keys.map((key) => key.join('\0'))))
  const kept = new Set(sides.flatMap(({ keys }) => [...keptIn(keys)]))
  const isHex = sides.every(({ keys }) => keys.every((key) => key.every((text) => /^[^g-z]*$/i.test(text ?? ''))))
  const there = new Map(other.keys.map((key) => [keyBy(other.rule, key), key]))
  const pairs = lead.keys.flatMap((key) => { const common = keyBy(lead.rule, key); const partner = common === null ? undefined : there.get(common); return partner ? [[key, partner] as const] : [] })
  const found: ExamplePair[] = []
  const next = chance(pairs.length + lead.keys.length)
  for (let tries = 0; pairs.length > 0 && found.length < SHOWN && tries < 200; tries++) {
    const pair = pairs[next(pairs.length)]!
    const [digits, letters] = [mixed(DIGITS, next), mixed(isHex ? LETTERS.slice(0, 6) : LETTERS, next)]
    const madeOf = (side: 0 | 1): RawKey => pair[side].map((text) => (text === null ? null : changed(text.trim(), startsOf(sides[side]!.rule), kept, digits, letters)))
    const made = [madeOf(0), madeOf(1)] as const
    const isDay = pair.every((key, side) => key.every((text, column) => asDay(text?.trim() ?? '') !== true || asDay(made[side]![column]!) === true))
    const common = keyBy(lead.rule, made[0])
    if (!isDay || common === null || common !== keyBy(other.rule, made[1]) || found.some((one) => one.common === common)) continue
    if (made.every((key, side) => !isThere[side]!.has(key.join('\0')))) found.push({ lead: made[0], other: made[1], common })
  }
  return found
}
