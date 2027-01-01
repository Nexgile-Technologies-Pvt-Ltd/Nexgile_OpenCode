/** The rules that are worth a try for the keys of one side, the plainest ones first. */
import { keyMaker } from '@nexgile/agent-spec/key-rules'
import { rulesIn, type FieldRule, type SideRule } from './rule.ts'
import { shapesOf, type Shapes } from './shape.ts'
import type { KeySide } from './tried.ts'

/** What each part of a rule costs when two rules find nearly the same partners. A rule that says more than it has to is harder to read, and fits less of what comes next year. */
const COST = { capitals: 1, strip: 1, strip_end: 1, after: 1.1, before: 1.1, letters_and_digits: 1.2, digits: 1.3, zeros: 1, longer: 1.2 }
/** A text that ends in the middle of a number: `E-001` of `E-001047`. Customers 1000 to 1999 all begin so, and next year's do not. */
const CUTS_A_NUMBER = 1.5
function costOfRule({ capitals, strip, strip_end, after, before, only, zeros }: FieldRule): number {
  const cuts = Number(strip !== undefined && /[0-9]$/.test(strip)) + Number(strip_end !== undefined && /^[0-9]/.test(strip_end))
  return (capitals ? COST.capitals : 0) + (strip === undefined ? 0 : COST.strip) + (strip_end === undefined ? 0 : COST.strip_end) + (after === undefined ? 0 : COST.after) + (before === undefined ? 0 : COST.before)
    + (only === undefined ? 0 : COST[only]) + (zeros === undefined ? 0 : zeros === 'none' ? COST.zeros : COST.longer) + cuts * CUTS_A_NUMBER
}
export const costOf = (rule: SideRule): number => rulesIn(rule).reduce((sum, one) => sum + costOfRule(one), 0) + (rule.columns ? 0.1 * rule.columns.length : 0)

/** A file of the map takes one sign there, and no blank. */
const canDivide = (sign: string): boolean => sign.length === 1 && sign !== ' '

/** What takes something away: a text in front, a text behind, a sign with what stands on one side of it. */
function cuts({ starts, ends, signs, hasDigits, hasCapitals, hasSmallLetters }: Shapes): FieldRule[] {
  const dividing = signs.filter(canDivide)
  const front: FieldRule[] = [...starts.map((strip) => ({ strip })), ...dividing.map((after) => ({ after }))]
  const behind: FieldRule[] = [...ends.map((strip_end) => ({ strip_end })), ...dividing.map((before) => ({ before }))]
  return [
    {}, ...front, ...behind,
    ...(signs.length > 0 ? [{ only: 'letters_and_digits' } as const] : []),
    ...(hasDigits && (signs.length > 0 || hasCapitals || hasSmallLetters) ? [{ only: 'digits' } as const] : []),
    ...front.flatMap((one) => behind.map((other) => ({ ...one, ...other }))),
    // a number with signs in the middle of it, behind a text: "DE-4711/12"
    ...front.flatMap((one) => (signs.length > 1 || (signs.length > 0 && starts.length > 0) ? [{ ...one, only: 'letters_and_digits' } as const] : [])),
  ]
}

/** The plainest ones, so many for each side. Real keys have less than a hundred; a column in which everything stands has thousands, and no rule. */
const MOST_RULES = 150
/** So many keys tell whether a rule leaves zeros in front. */
const LOOKED_AT = 1_000
/** Of a key of several fields each one has a few, or together they are too many. */
const MOST_FOR_A_FIELD = 8

/** What stands between two fields when the other side does not say it. */
const USUAL_JOIN = '-'

const capitalsOf = keyMaker({ capitals: true })
/** After capitals, a text that is taken off has capitals too. */
const inCapitals = ({ strip, strip_end, ...rule }: FieldRule): FieldRule => ({ capitals: true, ...(strip === undefined ? {} : { strip: bigger(strip) }), ...(strip_end === undefined ? {} : { strip_end: bigger(strip_end) }), ...rule })
/** Blanks at its end stay. */
const bigger = (text: string): string => text.replace(/\S+/g, (word) => capitalsOf(word) ?? word)

/** Rules for one field. `lengths`: with zeros in front numbers are so long on the other side. */
function rulesOf(texts: readonly string[], lengths: readonly number[]): FieldRule[] {
  const shapes = shapesOf(texts)
  const some = texts.filter((_, at) => at % Math.ceil(texts.length / LOOKED_AT) === 0)
  const shorter = lengths.filter((length) => some.some((text) => text.length < length))
  return cuts(shapes).flatMap((cut) => (shapes.hasSmallLetters ? [cut, inCapitals(cut)] : [cut]))
    .flatMap((rule): FieldRule[] => { const make = keyMaker(rule); return [rule, ...(some.some((text) => make(text)?.startsWith('0')) ? [{ ...rule, zeros: 'none' } as const] : []), ...shorter.map((zeros) => ({ ...rule, zeros }))] })
}

/** What the other side says about this one: signs of which one may stand between two columns, and how long its numbers are with their zeros. */
export interface Hints { between: readonly string[]; lengths: readonly number[] }

export function candidatesOf({ keys, numbers }: Pick<KeySide, 'keys' | 'numbers'>, { between, lengths }: Hints = { between: [], lengths: [] }): SideRule[] {
  const width = keys[0]?.length ?? 0
  const own = (at: number) => (numbers?.includes(at) ? [at] : [])
  const textsOf = (at: number): string[] => { const read = keyMaker({}, numbers?.includes(at)); return keys.flatMap((key) => read(key[at]) ?? []) }
  const columns = Array.from({ length: width }, (_, at) => ({ at, texts: textsOf(at) }))
  if (columns.some(({ texts }) => texts.length === 0)) return []
  const single = columns.flatMap(({ at, texts }) => rulesOf(texts, []).map((rule): SideRule => ({ ...rule, ...(width > 1 ? { columns: [at] } : {}), ...(own(at).length > 0 ? { numbers: own(at) } : {}) })))
  const signs = [...new Set([...between.filter((sign) => sign !== ' '), USUAL_JOIN])]
  const all = columns.flatMap(({ at }) => own(at))
  const together = width < 2 ? [] : combined(columns.map(({ texts }) => plainest(rulesOf(texts, lengths), costOfRule, MOST_FOR_A_FIELD)))
    .flatMap((rules) => signs.flatMap((join) => orders(width).map((order): SideRule => ({ ...togetherAs(rules), join, columns: order, ...(all.length > 0 ? { numbers: all } : {}) }))))
  return plainest([...single, ...together], costOf, MOST_RULES)
}

const plainest = <Rule>(rules: readonly Rule[], cost: (rule: Rule) => number, most: number): Rule[] => rules.map((rule) => ({ rule, cost: cost(rule) })).sort((left, right) => left.cost - right.cost).slice(0, most).map(({ rule }) => rule)

/** One rule for each field: each of the first with each of the second. Of three fields and more only the plainest ones, or nobody gets to an end. */
function combined(fields: readonly (readonly FieldRule[])[]): FieldRule[][] {
  const few = fields.length > 2 ? 3 : MOST_FOR_A_FIELD
  return fields.slice(0, 4).reduce<FieldRule[][]>((all, rules) => all.flatMap((before) => rules.slice(0, few).map((rule) => [...before, rule])), [[]]).map((rules) => [...rules, ...fields.slice(4).map((): FieldRule => ({}))])
}
/** The same rule for each of the fields stands there once. */
function togetherAs(rules: readonly FieldRule[]): KeyReadingOfFields {
  const [first] = rules
  if (rules.every((rule) => JSON.stringify(rule) === JSON.stringify(first))) return first!
  return { by_field: Object.fromEntries(rules.flatMap((rule, at) => (Object.keys(rule).length === 0 ? [] : [[String(at), rule]]))) }
}
type KeyReadingOfFields = Pick<SideRule, 'by_field'> & FieldRule

/** All columns, in each order. A key has few of them. */
function orders(width: number): number[][] {
  const all = Array.from({ length: width }, (_, at) => at)
  return width > 2 ? [all] : [all, all.toReversed()]
}
