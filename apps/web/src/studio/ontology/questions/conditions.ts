/**
 * A condition over the rows of a table, as parts that a person chooses (DAT-4): `region == "DE" and state != "cancelled"` is two lines with a
 * column, a comparison and a value. Null: it says more than such lines can, and stays a text.
 */
import { parseExpression, writeReference, type CompareOp, type Expr } from '@nexgile/agent-spec/expr'

export const PERSON_FIELDS = ['email', 'id'] as const
export type PersonField = (typeof PERSON_FIELDS)[number]
export type ConditionValue = { kind: 'text' | 'whole' | 'boolean'; text: string } | { kind: 'person'; field: PersonField }
export interface ConditionPart {
  column: string
  op: CompareOp
  value: ConditionValue
}

/** Nothing is a condition without a part. */
export function partsOf(where: string): ConditionPart[] | null {
  if (where.trim() === '') return []
  const read = parseExpression(where, { inRows: true })
  return read.ok ? partsIn(read.expr) : null
}

function partsIn(expr: Expr): ConditionPart[] | null {
  if (expr.kind === 'logic' && expr.op === 'and') {
    const [left, right] = [partsIn(expr.left), partsIn(expr.right)]
    return left && right && [...left, ...right]
  }
  if (expr.kind !== 'compare' || expr.left.kind !== 'reference' || expr.left.reference.root !== 'row' || expr.left.reference.path.length !== 1) return null
  const value = valueOf(expr.right)
  return value && [{ column: expr.left.reference.path[0]!, op: expr.op, value }]
}

function valueOf(expr: Expr): ConditionValue | null {
  if (expr.kind === 'reference') return expr.reference.root === 'person' ? { kind: 'person', field: expr.reference.field } : null
  if (expr.kind !== 'literal') return null
  if (expr.type === 'boolean') return { kind: 'boolean', text: String(expr.value) }
  return expr.type === 'text' || expr.type === 'whole' ? { kind: expr.type, text: expr.value } : null
}

const quoted = (text: string): string => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
const valueText = (value: ConditionValue): string => (value.kind === 'person' ? `\${person.${value.field}}` : value.kind === 'text' ? quoted(value.text) : value.text)

export const textOfParts = (parts: readonly ConditionPart[]): string =>
  parts.map(({ column, op, value }) => `${writeReference({ root: 'row', path: [column] })} ${op} ${valueText(value)}`).join(' and ')

// --- Formulas ---------------------------------------------------------------------------------------------------------------------------------

export const SIMPLE_FORMULAS = ['sum', 'average', 'median', 'percentile', 'count', 'count_different', 'min', 'max'] as const
export type SimpleFormula = (typeof SIMPLE_FORMULAS)[number]

/** What nine of ten lie below. Another share is written as a text. */
const NINE_OF_TEN = '0.9'
/** `sum(net_amount)` as what is done with which column. Its column is empty until somebody chooses one, and null for a number of rows. Null: more than that, and it stays a text. */
export function simpleFormula(formula: string): { how: SimpleFormula; column: string | null } | null {
  const [, how, column, share] = /^\s*([a-z_]+)\(\s*([A-Za-z_][A-Za-z0-9_]*)?\s*(?:,\s*(0?\.\d+)\s*)?\)\s*$/.exec(formula) ?? []
  const one = SIMPLE_FORMULAS.find((name) => name === how)
  if (!one || (one === 'count' && column !== undefined) || (one === 'percentile' ? Number(share) !== Number(NINE_OF_TEN) : share !== undefined)) return null
  return { how: one, column: one === 'count' ? null : column ?? '' }
}
export const formulaText = (how: SimpleFormula, column: string | null): string => (how === 'count' ? 'count()' : `${how}(${column ?? ''}${how === 'percentile' ? `, ${NINE_OF_TEN}` : ''})`)
/** Whether a column can stand in it. A price has no sum, and whoever may see each price may have the average price. */
export const fitsFormula = (how: SimpleFormula, { isAmount, may }: { isAmount: boolean; may: readonly unknown[] }): boolean =>
  how === 'sum' ? isAmount && may.includes('add_up') : how === 'average' || how === 'median' || how === 'percentile' ? isAmount && (may.includes('add_up') || may.includes('show')) : may.length > 0

// --- Amounts ----------------------------------------------------------------------------------------------------------------------------------

/** `4,812,330.10`, `4.812.330,10`, `4 812 330.10` and `4'812'330` as the plain number of the file. Null: it is none. One comma with three digits behind it stands between thousands. */
export function amountOf(typed: string): string | null {
  const [, sign, body] = /^([-−+]?)\s*(.+)$/.exec(typed.trim().replace(/[\u00A0\u202F\u2009]/g, ' ')) ?? []
  if (body === undefined) return null
  const plain = /^\d+(?:\.\d+)?$/.test(body) ? body
    : /^\d{1,3}(?:([, '’])\d{3})(?:\1\d{3})*(?:\.\d+)?$/.test(body) ? body.replace(/[, '’]/g, '')
    : /^\d{1,3}(?:([. '’])\d{3})(?:\1\d{3})*,\d+$/.test(body) || /^\d{1,3}(?:\.\d{3}){2,}$/.test(body) ? body.replace(/[. '’]/g, '').replace(',', '.')
    : /^\d+,\d+$/.test(body) ? body.replace(',', '.') : null
  return plain && `${sign === '' || sign === '+' ? '' : '-'}${plain}`
}
