/**
 * The map says: "AN: an offer, no contract yet. ST: cancelled, the machine never went out." A query leaves the offers out and keeps the cancelled ones (#2530). It looks at the column, so nothing says that it
 * looks past the explanation (looks-past.ts), and the number is wrong all the same. And "G: a credit note, its amount is taken off": whoever adds up the invoices alone leaves the credit notes out, and a
 * turnover without them is too high. So an answer repeats what the map says of these values, with how many rows have them, and the model that asks hears it once before.
 */
import type { Expr } from '../expr/tree.ts'
import { partsOf, rightsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { clip, isDecided, type LooksPast, mapSays, rowsIn, saysAgainst, type Table, valuesOf } from './looks-past.ts'
import { countedTables, MOST_COLUMNS, titleOf, word } from './unexplained.ts'

/** In the note of values that count although the map says that they do not, while the query leaves out others of the same column. */
export const COUNT_TOO = 'Such rows count here too'
/** In the note of values that are left out, and that the map wants taken off. */
export const NOT_TAKEN_OFF = 'Such rows are left out here, and nothing is taken off for them'
const TAKEN_OFF = word(
  'taken off', 'subtracted', 'deducted', 'credit (?:notes?|memos?)', 'credited', 'refund(?:ed|s)?', 'abgezogen', 'abziehen', 'gutschrift(?:en)?', 'avoirs?', 'd(?:e|é)duit\\p{L}*', 'abonos?', 'nota de cr(?:e|é)dito', 'nota di credito',
)
const TAKEN_OFF_TOO = /赤伝|返金|환불|退款|红字/

/** "N: it is not cancelled" says of its rows that they count. What stands after the "not" is looked at by itself: "it does not count" says that they do not. */
const DENIED = /(?<!\p{L})(?:not|never|(?:is|was)n['’]t|nicht|nie|keine?|n['’]est pas|pas|jamais|non|no|nunca|mai|n(?:a|ã)o)\s+(?:(?:been|yet|an?|ein|une?|es|est|è|é|ha|sido|foi)\s+)*(\p{L}+)/giu
const DENIED_TOO = /[未没](?:有)?(?:被)?(?:取消|删除|作废|撤销|驳回)|(?:取消|取り消|キャンセル|削除|却下)[^、。，,.;；\s]*(?:ない|ません)|(?:취소|삭제|반려)(?:되|하)지\s*않[^.,;]*/gu
const unlessDenied = (said: string, table: Table): string => said.replace(DENIED_TOO, '').replace(DENIED, (all, of: string) => (saysAgainst(of, table) ? '' : all))

/** What a person wrote of one value of a column. */
interface Code { value: string; says: string }
/** "ST: cancelled", "1 = open", and "X is one of our own branches", which only a short code can begin: "It is still there" is none. */
const BEGINS = /(?:^|[.;,!?。；，、\n]\s*)(?:"([^"]{1,40})"|([\p{L}\p{N}_/-]{1,24}))(?:\s*[:：=]\s*|\s+(?:is|are|means|stands for|ist|sind|heißt|bedeutet|steht für|est|sont|signifie|es|son|significa|è|sono|é|são)\s+)/gu
const SHORT = /^[\p{Lu}\p{N}]{1,4}$/u
export function codesOf(field: ObjectField): Code[] {
  const text = field.description ?? ''
  const begins = [...text.matchAll(BEGINS)].filter(([all, quoted, plain]) => /[:：=]\s*$/.test(all) || quoted !== undefined || SHORT.test(plain!))
  const written = begins.map((one, at): Code => ({ value: one[1] ?? one[2]!, says: text.slice(one.index + one[0].length, begins[at + 1]?.index).replace(/[\s.;,。；，、]+$/u, '').trim() }))
  const words = ('value_words' in field ? field.value_words ?? [] : []).flatMap(({ word: says, values }) => values.map((value): Code => ({ value: String(value), says })))
  const known = 'enum' in field && field.enum ? new Set(field.enum.map(String)) : null
  return [...Map.groupBy([...written, ...words].filter(({ value, says }) => says !== '' && (known === null || known.has(value))), ({ value }) => value)].map(([value, all]) => ({ value, says: [...new Set(all.map(({ says }) => says))].join(', ') }))
}

const isColumn = (expr: Expr | undefined, path: string): boolean => expr?.kind === 'reference' && expr.reference.root === 'row' && expr.reference.path.length === 1 && expr.reference.path[0] === path
const textOf = (expr: Expr | undefined): string | null => (expr?.kind === 'literal' ? String(expr.value) : null)
/** Whether a condition lets the rows through that have this value in the column. Null: it depends on something else of the row. */
function lets(expr: Expr, path: string, value: string): boolean | null {
  switch (expr.kind) {
    case 'literal': return expr.type === 'boolean' ? expr.value : null
    case 'logic': {
      const both = [lets(expr.left, path, value), lets(expr.right, path, value)]
      const decides = expr.op === 'or'
      return both.includes(decides) ? decides : both.includes(null) ? null : !decides
    }
    case 'not': { const of = lets(expr.of, path, value); return of === null ? null : !of }
    case 'compare': {
      const other = isColumn(expr.left, path) ? textOf(expr.right) : isColumn(expr.right, path) ? textOf(expr.left) : null
      if (other === null) return null
      if (expr.op === '==' || expr.op === '!=') return (other === value) === (expr.op === '==')
      const [left, right] = (isColumn(expr.left, path) ? [value, other] : [other, value]).map((one) => (Number.isNaN(Number(one)) ? one : Number(one))) as [number, number]
      return expr.op === '<' ? left < right : expr.op === '<=' ? left <= right : expr.op === '>' ? left > right : left >= right
    }
    case 'call': {
      if (!isColumn(expr.args[0], path)) return null
      if (expr.name === 'is_missing') return false
      const others = expr.args.slice(1).map(textOf)
      return expr.name !== 'one_of' || others.includes(null) ? null : others.includes(value)
    }
    default: return null
  }
}
/** What a condition compares the column with. */
const namedIn = (expr: Expr, path: string): string[] => [...partsOf(expr)].flatMap((part) =>
  (part.kind === 'compare' ? [part.left, part.right] : part.kind === 'call' ? part.args : []).some((one) => isColumn(one, path)) ? (part.kind === 'compare' ? [part.left, part.right] : part.kind === 'call' ? part.args : []).flatMap((one) => textOf(one) ?? []) : [])
/** The conditions of which every one has to hold. */
export const conditionsIn = (expr: Expr): Expr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...conditionsIn(expr.left), ...conditionsIn(expr.right)] : [expr])
const both = (left: Expr | null, right: Expr): Expr => (left === null ? right : { kind: 'logic', op: 'and', left, right, from: left.from, to: right.to })

/** The values at which a question did not look, although it looks at their column. */
export function forgottenCodes(text: string, question: CheckedQuestion, askable: Askable): LooksPast[] {
  const rows = rowsIn(question)
  if (rows === null) return []
  const { tables, adds } = countedTables(text, question, askable)
  const decided = isDecided(question, askable)
  return tables.flatMap((table) =>
    question.tables.filter(({ id }) => id === table.id).flatMap(({ as }) => Object.entries(table.fields).flatMap(([name, field]): LooksPast[] => {
      const path = `${as}.${name}`
      const named = namedIn(rows, path)
      // what is made of the column first, such as its first letter, nobody works out here
      const isClear = [...partsOf(rows)].filter((part) => isColumn(part, path)).length === [...partsOf(rows)].filter((part) => (part.kind === 'compare' || part.kind === 'call') && lets(part, path, '') !== null).length
      // a column by which the lines are grouped says by itself what each of them counts
      const isGrouped = question.keys.some((key) => key.kind === 'field' && key.field === path)
      if (named.length === 0 || !isClear || isGrouped || field.personal === true || !rightsOf(field).includes('show') || decided(name, field)) return []
      const codes = codesOf(field)
      const some = (which: readonly Code[], says: string, where: Expr | null): LooksPast[] => (which.length === 0 ? [] : [{
        note: `${mapSays(titleOf(name, field), table.title, `${which.map(({ value, says: words }) => `${value}: ${words}`).join('. ')}.`)} ${says}.`,
        values: !rightsOf(field).includes('group') ? null : valuesOf(question, path, both(where, oneOf(path, which, field))),
      }])
      const isNamed = ({ value }: Code): boolean => named.some((one) => one.toLowerCase() === value.toLowerCase())
      const off = codes.filter(({ says }) => TAKEN_OFF.test(says) || TAKEN_OFF_TOO.test(says))
      return [
        ...some(codes.filter((code) => !isNamed(code) && saysAgainst(unlessDenied(code.says, table), table) && lets(rows, path, code.value) !== false), COUNT_TOO, rows),
        ...(adds.has(table.id) ? some(off.filter(({ value }) => lets(rows, path, value) === false), NOT_TAKEN_OFF, conditionsIn(rows).filter((one) => ![...partsOf(one)].some((part) => isColumn(part, path))).reduce<Expr | null>(both, null)) : []),
      ]
    })).slice(0, MOST_COLUMNS))
}
function oneOf(path: string, codes: readonly Code[], field: ObjectField): Expr {
  const at = { from: 0, to: 0 }
  const column: Expr = { kind: 'reference', reference: { root: 'row', path: [path] }, ...at }
  return { kind: 'call', name: 'one_of', args: [column, ...codes.map(({ value }): Expr => ({ kind: 'literal', type: field.type === 'integer' ? 'whole' : 'text', value, ...at }))], ...at }
}
