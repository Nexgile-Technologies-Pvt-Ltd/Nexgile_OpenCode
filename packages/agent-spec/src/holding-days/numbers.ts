/** "14 days", "4.90 EUR", "20 %": the numbers of a text that say what somebody gets or has to do. The same one is the same in each way in which it is written. */
import { factsIn, isCurrency, sameIn } from '../claims/facts.ts'

export interface SaidNumber {
  /** As it stands there. */
  words: string
  /** In each way in which it can be read: `14 day`, `2 week`. */
  keys: string[]
}
const UNITS = new Set(['%', 'day', 'week', 'month', 'year', 'hour'])

/** Only with what it counts: "14" alone can be anything. */
export const saidNumbersIn = (text: string): SaidNumber[] =>
  factsIn(text, { hasNames: false }).flatMap(({ kind, readings, unit, text: words, start, end }) => {
    if (kind !== 'number' || unit === null || !(UNITS.has(unit) || isCurrency(unit))) return []
    // the fact can end at its digits, with the unit in front of it or behind it
    const hasUnit = /[\p{L}€$£¥%]/u.test(words)
    const before = hasUnit || !isCurrency(unit) ? '' : (/(?:[€$£¥]|(?<![\p{L}\p{N}])[A-Z]{3})\s?$/u.exec(text.slice(Math.max(0, start - 5), start))?.[0] ?? '')
    const behind = hasUnit || before !== '' ? '' : (/^[\s\u00a0-]?(?:[€$£¥%]|\p{L}+)/u.exec(text.slice(end, end + 24))?.[0] ?? '')
    const written = before + words + behind
    return [{ words: written.replace(/\s+/gu, ' ').trim(), keys: [...new Set(readings.flatMap((one) => sameIn(one, unit).map(([value, its]) => `${value} ${its}`)))] }]
  })
