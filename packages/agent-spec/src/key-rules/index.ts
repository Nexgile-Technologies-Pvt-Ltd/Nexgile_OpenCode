/**
 * How the key of a source becomes the common key of a thing (#2434): `C-004711` of the CRM and `0000004711` of the ERP are both `4711`.
 *
 * It is worked out in two places: here, and in each database as SQL (`packages/agent-ontology/src/questions/key-sql.ts`). Both give the same,
 * byte for byte, for every key. So nothing here asks the language of a machine, a library of letters or the order of letters of a database: each
 * sign that is changed stands in a list of this file, and the SQL is made of the same lists.
 *
 * The order is always the same one, whatever the order in the file of the thing:
 *
 *  1. The key is read (`read`): a number has no zeros behind its point, signs that nobody sees go, each kind of blank is a blank, blanks at both
 *     ends go, and the digits of Arabic, Persian and full-width writing are 0 to 9. This holds without any rule too. A text of more than
 *     `LONGEST_KEY` characters is no key, and neither is a number with a floating point that is no whole one: each system writes it in its own way.
 *  2. `capitals`, 3. `strip`, 4. `strip_end`, 5. `after`, 6. `before`, 7. `only`, 8. `zeros`, 9. `values`.
 *
 * A key of which nothing is left is no key (null), and a row without a key belongs to no thing. Nothing here throws.
 */
import type { KeyReading, KeyRule } from '../schema/key-rules.ts'
import { lookIn } from './lists.ts'

export type { KeyReading, KeyRule } from '../schema/key-rules.ts'
export { BLANKS, CAPITAL_LETTERS, OTHER_DIGITS, SIGNS, SMALL_LETTERS, UNSEEN } from './lists.ts'

/** What a source gives as a key. A number can also come as a text: then say `isNumber`, because `4711.00` of a number is `4711`, and of a text it is not. */
export type KeyValue = string | number | bigint | null | undefined

/** One thing that is done with a key, in the order in which it is done. */
export type KeyStep = 'read' | 'capitals' | 'strip' | 'strip_end' | 'after' | 'before' | 'only' | 'zeros' | 'values'
export const KEY_STEPS = ['read', 'capitals', 'strip', 'strip_end', 'after', 'before', 'only', 'zeros', 'values'] as const satisfies readonly KeyStep[]

/** Nobody writes a longer key. What is longer is a note or a document in the wrong column. */
export const LONGEST_KEY = 200

/** A number as its digits: `4711.00` and `4711` are one, and so are `-0` and `0`. Null for what is no number. */
export function numberAsKey(value: string | number | bigint): string | null {
  // it has a floating point, and is exact up to 2 to the power of 53
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : null
  const text = String(value).trim()
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text)
  if (!match || !/\d/.test(text)) return null
  const [, sign, before, behind = ''] = match as unknown as [string, string, string, string?]
  let [from, to] = [0, behind.length]
  while (from < before.length && before[from] === '0') from++
  while (to > 0 && behind[to - 1] === '0') to--
  // some systems write a half as ".5"
  const digits = `${before.slice(from) || '0'}${to === 0 ? '' : `.${behind.slice(0, to)}`}`
  return digits === '0' ? '0' : `${sign}${digits}`
}

/** What is there before any rule, or null when it is no key. */
export function readKey(value: KeyValue, isNumber = false): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || isNumber) return numberAsKey(value)
  if (value.length > LONGEST_KEY && isLong(value)) return null
  const text = lookIn.plain.test(value) ? value : trimmed(value.replace(lookIn.unusual, (sign) => lookIn.instead.get(sign)!))
  return text === '' ? null : text
}
/** Blanks at the end do not count, because a column of a fixed length has them in some systems and not in others. */
function isLong(text: string): boolean {
  let to = text.length
  while (to > 0 && text[to - 1] === ' ') to--
  return to > 2 * LONGEST_KEY || (to > LONGEST_KEY && [...text.slice(0, to)].length > LONGEST_KEY)
}

/** Blanks alone: everything else that looks like one has become one. */
function trimmed(text: string): string {
  let [from, to] = [0, text.length]
  while (from < to && text[from] === ' ') from++
  while (to > from && text[to - 1] === ' ') to--
  return text.slice(from, to)
}

/** What a step makes of a text that is not empty. The text can be empty after it. */
type Does = (text: string) => string
function doesOf(rule: KeyRule): { step: KeyStep; does: Does }[] {
  const all: { step: KeyStep; does: Does }[] = []
  const { strip, strip_end, after, before, only, zeros, values } = rule
  if (rule.capitals) all.push({ step: 'capitals', does: (text) => text.replace(lookIn.small, (letter) => lookIn.capitalOf.get(letter)!) })
  if (strip !== undefined) all.push({ step: 'strip', does: (text) => (text.startsWith(strip) ? trimmed(text.slice(strip.length)) : text) })
  if (strip_end !== undefined) all.push({ step: 'strip_end', does: (text) => (text.endsWith(strip_end) ? trimmed(text.slice(0, text.length - strip_end.length)) : text) })
  if (after !== undefined) all.push({ step: 'after', does: (text) => { const at = text.indexOf(after); return at === -1 ? text : trimmed(text.slice(at + after.length)) } })
  if (before !== undefined) all.push({ step: 'before', does: (text) => { const at = text.indexOf(before); return at === -1 ? text : trimmed(text.slice(0, at)) } })
  if (only !== undefined) all.push({ step: 'only', does: (text) => text.replace(only === 'digits' ? lookIn.noDigit : lookIn.sign, '') })
  if (zeros === 'none') all.push({ step: 'zeros', does: (text) => { const at = text.search(lookIn.noZero); return at === -1 ? '0' : text.slice(at) } })
  else if (zeros !== undefined) all.push({ step: 'zeros', does: (text) => lengthened(text, zeros) })
  if (values !== undefined) {
    const table = new Map(values.map(({ from, to }) => [from, to]))
    all.push({ step: 'values', does: (text) => table.get(text) ?? text })
  }
  return all
}

/** As long as a person counts it, and as the databases do: a sign outside of the first 65,536 is one. */
function lengthened(text: string, length: number): string {
  const count = lookIn.pairs.test(text) ? [...text].length : text.length
  return count >= length ? text : '0'.repeat(length - count) + text
}

/** Makes the common key of one field. To be made once for a rule, and called for each row. */
export function keyMaker(rule: KeyRule, isNumber = false): (value: KeyValue) => string | null {
  const all = doesOf(rule).map(({ does }) => does)
  return (value) => {
    let text = readKey(value, isNumber)
    for (const does of all) {
      if (text === null || text === '') return null
      text = does(text)
    }
    return text === '' ? null : text
  }
}

/** The rule for one field of a key. */
export function ruleOfField({ join: _, by_field, ...rule }: KeyReading, field: string): KeyRule {
  return by_field !== undefined && Object.hasOwn(by_field, field) ? by_field[field]! : rule
}

/**
 * Makes the common key of a row, out of its values in the order of `fields`. `numbers`: the fields that hold numbers, of which a driver may give
 * a text. A row in which one of them is missing has no key.
 */
export function commonKeyMaker(fields: readonly string[], reading: KeyReading, numbers: ReadonlySet<string> = new Set()): (values: readonly KeyValue[]) => string | null {
  const makers = fields.map((field) => keyMaker(ruleOfField(onlyRule(reading), field), numbers.has(field)))
  const join = reading.join ?? ''
  return (values) => {
    let key = ''
    for (const [index, make] of makers.entries()) {
      const part = make(values[index])
      if (part === null) return null
      key = index === 0 ? part : key + join + part
    }
    return makers.length === 0 ? null : key
  }
}
/** A part of a thing and a side of a link have other fields beside the rule. */
function onlyRule({ capitals, strip, strip_end, after, before, only, zeros, values, join, by_field }: KeyReading): KeyReading {
  return { capitals, strip, strip_end, after, before, only, zeros, values, join, by_field }
}

export interface KeyStepDone {
  step: KeyStep
  /** What the step says in the file: `C-`, `none`. Nothing for `read`. */
  by?: KeyRule[Exclude<KeyStep, 'read'>]
  /** The key after it, or null when nothing is left. */
  gives: string | null
}
/** What each step makes of one key, for a page that shows how `C-004711` becomes `4711`. A step that finds nothing to do is there too. */
export function stepsOfKey(value: KeyValue, rule: KeyRule, isNumber = false): KeyStepDone[] {
  let text = readKey(value, isNumber)
  const done: KeyStepDone[] = [{ step: 'read', gives: text }]
  for (const { step, does } of doesOf(rule)) {
    if (text === null) break
    text = does(text) || null
    done.push({ step, by: rule[step as Exclude<KeyStep, 'read'>], gives: text })
  }
  return done
}

/** A rule in the words of a person: `take "C-" off, no zeros in front`. */
export function sayKeyRule(rule: KeyRule): string {
  const { capitals, strip, strip_end, after, before, only, zeros, values } = rule
  const said = [
    capitals && 'capital letters',
    strip !== undefined && `take "${strip}" off`,
    strip_end !== undefined && `take "${strip_end}" off the end`,
    after !== undefined && `only what stands behind the first "${after}"`,
    before !== undefined && `only what stands before the first "${before}"`,
    only !== undefined && (only === 'digits' ? 'only digits' : 'only letters and digits'),
    zeros !== undefined && (zeros === 'none' ? 'no zeros in front' : `zeros in front up to ${zeros} characters`),
    values !== undefined && `a table of ${values.length} ${values.length === 1 ? 'value' : 'values'}`,
  ].filter((one) => typeof one === 'string')
  return said.length === 0 ? 'as it is' : said.join(', ')
}
/** The same for a key of one or several fields. */
export function sayKeyReading(fields: readonly string[], reading: KeyReading): string {
  if (fields.length < 2) return sayKeyRule(reading)
  const own = Object.keys(reading.by_field ?? {})
  const rules = own.length === 0 ? [sayKeyRule(reading)] : fields.map((field) => `${field}: ${sayKeyRule(ruleOfField(onlyRule(reading), field))}`)
  return `${rules.join('; ')}; put together with "${reading.join ?? ''}"`
}
