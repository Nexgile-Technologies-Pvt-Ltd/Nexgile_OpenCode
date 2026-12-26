/** Which two types can be compared, and what is said when they cannot. */
import { written } from '../signs/index.ts'
import type { ExprCode } from './problem.ts'
import type { CompareOp, Expr } from './tree.ts'
import { DECIMAL, WHOLE, isNumber, sayType } from './types.ts'
import type { ExprType } from './types.ts'
import { normal } from './values.ts'

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Why two types can never be compared, or null when they can. The sentence says what to write instead. */
export function whyNotComparable(a: ExprType, b: ExprType): { code: ExprCode; message: string } | null {
  const wrong = (message: string) => ({ code: 'wrong_type' as const, message })
  for (const type of [a, b]) {
    if (type.kind === 'unknown') return wrong('No schema says what this value is, so it cannot be compared. Describe it in the schema.')
    if (type.kind === 'object') return wrong('Two objects cannot be compared. Compare their fields.')
    if (type.kind === 'list') return wrong('A list cannot be compared. Ask with contains(list, value) whether it holds a value.')
  }
  if (a.kind === 'money' && b.kind === 'money') {
    return a.currency !== null && b.currency !== null && a.currency !== b.currency
      ? { code: 'wrong_currency', message: `An amount in ${a.currency} and one in ${b.currency} cannot be compared or added.` }
      : null
  }
  for (const [money, other] of [[a, b], [b, a]] as const) {
    if (money.kind !== 'money' || !isNumber(other)) continue
    return money.currency !== null
      ? null
      : { code: 'wrong_currency', message: `The currency of this amount is only known in the run. Compare ${money.currencyField ? `the field "${money.currencyField}"` : 'its currency'} with a text first, and write decimal(…) around the amount.` }
  }
  if (a.kind === b.kind || (isNumber(a) && isNumber(b))) return null
  for (const [text, other] of [[a, b], [b, a]] as const) {
    if (text.kind !== 'text') continue
    if (isNumber(other)) return wrong('A text and a number cannot be compared. Write decimal(…) around the text, and numbers without quotes.')
    if (other.kind === 'date') return wrong('A text and a date cannot be compared. Write a date without quotes: 2027-03-31.')
    if (other.kind === 'time') return wrong('A text and a time cannot be compared. Write a time without quotes: 2027-03-31T09:30:00Z.')
    if (other.kind === 'boolean') return wrong('A text and true or false cannot be compared. Write true and false without quotes.')
    if (other.kind === 'money') return wrong('A text and an amount cannot be compared. Write numbers without quotes.')
  }
  if ((a.kind === 'date' && b.kind === 'time') || (a.kind === 'time' && b.kind === 'date')) {
    return wrong('A date and a time cannot be compared, because the day depends on the place. Use days_between(…), which knows the time zone of the workflow.')
  }
  return wrong(`${capital(sayType(a))} and ${sayType(b)} cannot be compared.`)
}

/** A text in quotes that the other side can never be, because its schema names the possible texts. */
export function whyNeverEqual(type: ExprType, other: Expr): string | null {
  if (type.kind !== 'text' || !type.oneOf || other.kind !== 'literal' || other.type !== 'text') return null
  const text = other.value as string
  if (type.oneOf.some((one) => normal(one) === text)) return null
  const few = type.oneOf.slice(0, 8).map((one) => `"${written(one)}"`).join(', ')
  return `This value is never "${written(text)}". It is one of ${few}${type.oneOf.length > 8 ? ` and ${type.oneOf.length - 8} more` : ''}.`
}

/** Why `left op right` can never be asked, or null. `leftExpr` and `rightExpr`: the sides as they are written, when they are. */
export function whyNotAsked(op: CompareOp, left: ExprType, right: ExprType, leftExpr: Expr | null, rightExpr: Expr | null): { code: ExprCode; message: string } | null {
  const problem = whyNotComparable(left, right)
  if (problem) return problem
  if (op === '==' || op === '!=') {
    const never = (rightExpr && whyNeverEqual(left, rightExpr)) ?? (leftExpr && whyNeverEqual(right, leftExpr))
    return never ? { code: 'never_equal', message: never } : null
  }
  if (left.kind !== 'text' && left.kind !== 'boolean') return null
  return { code: 'wrong_type', message: `${left.kind === 'text' ? 'Texts have' : 'True and false have'} no order. Compare with "==" or "!="${left.kind === 'text' ? ', or write decimal(…) around a text that holds a number' : ''}.` }
}

/** The type of a result that can be the one or the other. */
export function wider(a: ExprType, b: ExprType): ExprType {
  if (a.kind === 'money' || b.kind === 'money') {
    const [currencyA, currencyB] = [a, b].map((type) => (type.kind === 'money' ? type.currency : null))
    return { kind: 'money', currency: currencyA ?? currencyB ?? null }
  }
  return a.kind === 'whole' && b.kind === 'whole' ? WHOLE : isNumber(a) ? DECIMAL : a
}
