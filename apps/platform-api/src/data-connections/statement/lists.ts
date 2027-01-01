/**
 * #2430: the long lists of a statement, taken out before the parser reads it. A part of a question over several sources is asked for thousands of keys, in several portions, and each time
 * they were nearly all that the parser had to read: 30 ms for a list, and 120 ms as SQL Server gets it, in which the service did nothing else for anybody.
 *
 * Only what every kind of SQL reads in the same way is taken out: a run of plain texts or plain numbers, which is all that stands behind "in (" or "values ". In its place stands
 * one text, or one number, that says which run it is. The signs are read from the beginning of the statement, and at the first one about which the kinds of SQL disagree (a comment,
 * `\`, `$$`, `#`, two quotes behind each other) this ends: whatever stands behind it the parser reads as it is.
 */
import { createHash } from 'node:crypto'

/** Values that stand behind each other, as texts are or as they were written, and what stands between two of them. */
export interface Run {
  values: readonly string[]
  between: ', ' | '), ('
  isNumbers: boolean
}
export interface WithoutLists {
  text: string
  /** By what stands in their place: the text without its quotes, or the number. */
  runs: ReadonlyMap<string, Run>
  /** It was read to its end, so no long list is left in it. */
  isClear: boolean
}

/** A shorter one the parser reads in a moment. */
export const FEWEST_VALUES = 30
/**
 * What stands in the place of a run, as a text and as a number. `by_place`: which one it is in this statement, so the same statement with other keys is the same one. `by_content`: the same
 * values have the same sign, in whatever statement they stand.
 */
export type Naming = 'by_place' | 'by_content'
const SIGNS: Readonly<Record<Naming, { text: string; number: string }>> = { by_place: { text: 'nx_run_', number: '83501746290' }, by_content: { text: 'nx_list_', number: '71609243850' } }
const NUMBER_DIGITS: Readonly<Record<Naming, number>> = { by_place: 6, by_content: 39 }
/** Where the runs of a statement stand that was written from one without them. In front of a text can stand an N of ours. */
export const PLACES = new RegExp(String.raw`(?:(?<!\w)(N))?'(${SIGNS.by_place.text}\d+)'|(?<![\w.])${SIGNS.by_place.number}\d{${NUMBER_DIGITS.by_place}}(?![\w.])`, 'g')

/**
 * What is the same in each kind of SQL: words and signs, a text and a name in quotes with no second quote and no `\` in it, and what stands between brackets, be it a name or a place. Not a text
 * behind a `q`, as Oracle writes one.
 */
const SURE = /(?:[^'"`[\]\\#$/(-]+|-(?!-)|\/(?![/*])|(?<!(?<![\p{L}\p{N}_])n?q)'[^'\\]*'(?!')|"[^"\\]*"(?!")|`[^`\\]*`(?!`)|\[(?:[^'"`[\]\\#$/-]|-(?!-))*\])+/iuy
const BEFORE = /(?<![\w$.@"`\]])(in|values)\s*$/i
const SPACE = /\s*/y
const NUMBER = /-?\d+(?:\.\d+)?/y

const behindSpace = (text: string, at: number): number => { SPACE.lastIndex = at; return at + SPACE.exec(text)![0].length }

/** One value, and where it ends. `isWide`: with an N in front, as SQL Server writes a text in all letters. */
function valueAt(text: string, at: number, isWide: boolean): { value: string; end: number; isNumber: boolean } | null {
  const quote = isWide && text[at] === 'N' ? at + 1 : at
  if (text[quote] === "'") {
    const end = text.indexOf("'", quote + 1)
    return end < 0 ? null : { value: text.slice(quote + 1, end), end: end + 1, isNumber: false }
  }
  NUMBER.lastIndex = at
  const number = NUMBER.exec(text)?.[0]
  return number === undefined ? null : { value: number, end: at + number.length, isNumber: true }
}

/** The run that begins behind the bracket at `open`, and where its last value ends. Null: something else stands there too, or it is short. */
function runAt(text: string, open: number, isRows: boolean, isWide: boolean): { run: Run; from: number; to: number } | null {
  const values: string[] = []
  const from = behindSpace(text, open + 1)
  let isNumbers = false
  for (let at = from; ;) {
    const one = valueAt(text, at, isWide)
    if (one === null || (values.length > 0 && one.isNumber !== isNumbers)) return null
    isNumbers = one.isNumber
    values.push(one.value)
    at = behindSpace(text, one.end)
    if (isRows) {
      if (text[at] !== ')') return null
      at = behindSpace(text, at + 1)
    }
    if (text[at] === ',') {
      at = behindSpace(text, at + 1)
      if (!isRows) continue
      if (text[at] !== '(') return null
      at = behindSpace(text, at + 1)
      continue
    }
    if (text[at] !== ')' || values.length < FEWEST_VALUES || (!isNumbers && text.slice(from, one.end).includes('\\'))) return null
    return { run: { values, between: isRows ? '), (' : ', ', isNumbers }, from, to: one.end }
  }
}

export function signOf({ values, between, isNumbers }: Run, naming: Naming, at: number): string {
  const { text, number } = SIGNS[naming]
  const digits = (value: bigint): string => number + value.toString().padStart(NUMBER_DIGITS[naming], '0')
  if (naming === 'by_place') return isNumbers ? digits(BigInt(at)) : text + at
  const digest = createHash('sha256').update(JSON.stringify([between, values])).digest('hex').slice(0, 32)
  return isNumbers ? digits(BigInt(`0x${digest}`)) : text + digest
}

/** `isWide`: a text with an N in front is a text there. */
export function withoutLists(text: string, { isWide = false, naming = 'by_content' }: { isWide?: boolean; naming?: Naming } = {}): WithoutLists {
  const runs = new Map<string, Run>()
  // somebody wrote one of our signs
  if (Object.values(SIGNS[naming]).some((sign) => text.includes(sign))) return { text, runs, isClear: false }
  const parts: string[] = []
  let done = 0
  let at = 0
  while (at < text.length) {
    SURE.lastIndex = at
    at += SURE.exec(text)?.[0].length ?? 0
    if (text[at] !== '(') break
    const before = BEFORE.exec(text.slice(Math.max(0, at - 20), at))?.[1]?.toLowerCase()
    const found = before === undefined ? null : runAt(text, at, before === 'values', isWide)
    if (found === null) { at++; continue }
    const sign = signOf(found.run, naming, runs.size)
    runs.set(sign, found.run)
    parts.push(text.slice(done, found.from), found.run.isNumbers ? sign : `'${sign}'`)
    done = at = found.to
  }
  return { text: parts.join('') + text.slice(done), runs, isClear: at >= text.length }
}
