/** The rules that are worth a try for the keys of one side, the plainest ones first. */
import { keyBy, type KeyRule, type KeyStep } from './rule.ts'
import { shapesOf, type Shapes } from './shape.ts'

/** What a step costs when two rules find nearly the same partners. A rule that says more than it has to is harder to read, and fits less of what comes next year. */
const COST: Record<KeyStep['do'], number> = { capitals: 1, zeros_off: 1, start_off: 1, end_off: 1, before: 1.1, after: 1.1, letters_and_digits: 1.2, digits: 1.3 }
/** A text that ends in the middle of a number: `E-001` of `E-001047`. Customers 1000 to 1999 all begin so, and next year's do not. */
const CUTS_A_NUMBER = 1.5
const cutsANumber = (step: KeyStep): boolean => (step.do === 'start_off' && /[0-9]$/.test(step.text)) || (step.do === 'end_off' && /^[0-9]/.test(step.text))
export const costOf = ({ steps, columns }: KeyRule): number => steps.reduce((sum, step) => sum + COST[step.do] + (cutsANumber(step) ? CUTS_A_NUMBER : 0), 0) + (columns ? 0.1 * columns.length : 0)

const step = (name: 'capitals' | 'digits' | 'letters_and_digits' | 'zeros_off'): KeyStep => ({ do: name })
const withText = (name: 'start_off' | 'end_off' | 'before' | 'after', text: string): KeyStep => ({ do: name, text })

/** What takes something away: a text in front, a text behind, a sign with what stands on one side of it. */
function cuts({ starts, ends, signs, hasDigits, hasCapitals, hasSmallLetters }: Shapes): KeyStep[][] {
  const front = [...starts.map((text) => withText('start_off', text)), ...signs.map((sign) => withText('after', sign))]
  const behind = [...ends.map((text) => withText('end_off', text)), ...signs.map((sign) => withText('before', sign))]
  const twoStarts = starts.flatMap((first, at) => starts.slice(at + 1).filter((second) => !second.startsWith(first) && !first.startsWith(second)).map((second) => [withText('start_off', first), withText('start_off', second)]))
  return [
    [], ...front.map((one) => [one]), ...behind.map((one) => [one]),
    ...(signs.length > 0 ? [[step('letters_and_digits')]] : []),
    ...(hasDigits && (signs.length > 0 || hasCapitals || hasSmallLetters) ? [[step('digits')]] : []),
    ...front.flatMap((one) => behind.map((other) => [one, other])),
    ...twoStarts,
    // a number with signs in the middle of it, behind a text: "DE-4711/12"
    ...front.flatMap((one) => (signs.length > 1 || (signs.length > 0 && starts.length > 0) ? [[one, step('letters_and_digits')]] : [])),
  ]
}

/** The plainest ones, so many for each side. Real keys have less than a hundred; a column in which everything stands has thousands, and no rule. */
const MOST_RULES = 150
/** So many keys tell whether a rule leaves zeros in front. */
const LOOKED_AT = 1_000

/** `between`: signs of the other side, one of which may stand between two columns of this one. */
export function candidatesOf(keys: readonly (readonly (string | null)[])[], between: readonly string[]): KeyRule[] {
  const width = keys[0]?.length ?? 0
  const joins: Omit<KeyRule, 'steps'>[] = width < 2 ? [{}] : [...Array.from({ length: width }, (_, at) => ({ columns: [at] })), ...orders(width).flatMap((columns) => ['', ...between].map((sign) => ({ columns, ...(sign === '' ? {} : { between: sign }) })))]
  return joins.flatMap((join) => {
    const texts = keys.map((key) => keyBy({ ...join, steps: [] }, key)).filter((key) => key !== null)
    if (texts.length === 0) return []
    const shapes = shapesOf(texts)
    const some = texts.filter((_, at) => at % Math.ceil(texts.length / LOOKED_AT) === 0)
    return cuts(shapes).flatMap((cut) => (shapes.hasSmallLetters ? [cut, [step('capitals'), ...inCapitals(cut)]] : [cut]).flatMap((steps) => (some.some((text) => keyBy({ steps }, [text])?.startsWith('0')) ? [steps, [...steps, step('zeros_off')]] : [steps]).map((all): KeyRule => ({ ...join, steps: all }))))
  }).map((rule) => ({ rule, cost: costOf(rule) })).sort((left, right) => left.cost - right.cost).slice(0, MOST_RULES).map(({ rule }) => rule)
}

/** After capitals, a text that is taken off has capitals too. */
const inCapitals = (steps: KeyStep[]): KeyStep[] => steps.map((one) => ('text' in one ? { ...one, text: one.text.toUpperCase() } : one))

/** All columns, in each order. A key has few of them. */
function orders(width: number): number[][] {
  const all = Array.from({ length: width }, (_, at) => at)
  return width > 2 ? [all] : [all, all.toReversed()]
}
