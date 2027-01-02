/**
 * How a question to documents was answered (KNW-6), for a person: the pipeline as they would type it, its steps in one short line, and what it did in words. The words
 * are not made here: a step says what it is about by the names of the map, and the page says it in the language of whoever looks.
 */
import type { CheckedKey, CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnOf } from '@nexgile/agent-spec/meanings'
import type { NamedWayStep } from '@nexgile/agent-spec/studio-link'
import { partsOf } from './document-rows.ts'
import { Beside, type Part } from './documents.ts'
import type { Stage } from './pipeline.ts'
import { FLIPPED } from './write.ts'

/** What a condition asks of a field. */
export const WAY_ONLY = ['is', 'is_not', 'less', 'at_most', 'more', 'at_least', 'holds', 'begins', 'missing', 'there', 'yes', 'no'] as const
/** A field by the id of its business object and its own name. */
export type FieldOfMap = [table: string, field: string]
/** `text`: the place of the text among the values of the question, as the area can hide it. A number and a day stand here as they are. */
export interface WayValue { text?: number; value?: string }
export type WayStep =
  /** It begins with the rows of this table, or puts those of another one beside each of them. */
  | { is: 'rows' | 'beside' | 'perhaps_beside'; table: string }
  | ({ is: 'only'; field: FieldOfMap; how: (typeof WAY_ONLY)[number] } & Partial<WayValue>)
  | { is: 'one_of'; field: FieldOfMap; values: WayValue[] }
  /** One of these spans of days, each with its first and its last one. */
  | { is: 'times'; field: FieldOfMap; spans: Array<[from: string, to: string]> }
  /** Conditions that need more words than a comparison. */
  | { is: 'conditions'; count: number }
  /** One line for each value of a field, or of a part of a day: `month`. `level_1`: of the main group in which a row lies. Without `by` it is one line about all rows. */
  | { is: 'lines'; by: Array<{ field: FieldOfMap; part?: string } | { is: 'choice' | 'number' }> }
  /** `column`: the place of the column in the answer. */
  | { is: 'order'; column: number; isDescending: boolean }
  | { is: 'first'; count: number }

type Titles = Readonly<Record<string, { title: string; fields: Readonly<Record<string, { title?: string | undefined }>> }>>
/** The same steps with the titles of the map, and with each text, or the sign that stands in its place where the area hides it. */
export function namedWay(steps: readonly WayStep[], objects: Titles, values: readonly string[]): NamedWayStep[] {
  const objectOf = (id: string) => (Object.hasOwn(objects, id) ? objects[id]! : null)
  const isOne = steps.filter((step) => 'table' in step).length < 2
  const named = ([table, field]: FieldOfMap) => {
    const own = objectOf(table)
    return { field: (own && Object.hasOwn(own.fields, field) && own.fields[field]!.title) || field, ...(!isOne && { table: own?.title ?? table }) }
  }
  const valueOf = ({ text, value }: WayValue) => (text === undefined ? { text: value ?? '', isText: false } : { text: values[text] ?? '', isText: true })
  return steps.map((step): NamedWayStep => {
    switch (step.is) {
      case 'rows':
      case 'beside':
      case 'perhaps_beside': return { is: step.is, table: objectOf(step.table)?.title ?? step.table }
      case 'only': return { is: 'only', of: named(step.field), how: step.how, ...((step.text !== undefined || step.value !== undefined) && { value: valueOf(step) }) }
      case 'one_of': return { is: 'one_of', of: named(step.field), values: step.values.map(valueOf) }
      case 'times': return { is: 'times', of: named(step.field), spans: step.spans.map(([from, to]) => ({ from, to })) }
      case 'lines': return { is: 'lines', by: step.by.map((one) => ('is' in one ? one : { of: named(one.field), ...(one.part !== undefined && { part: one.part }) })) }
      default: return step
    }
  })
}

const HOW = { '==': 'is', '!=': 'is_not', '<': 'less', '<=': 'at_most', '>': 'more', '>=': 'at_least' } as const

/** `most`: the limit of an answer that nobody asked for, so it is not worth a word. */
export function wayOf(question: CheckedQuestion, values: readonly string[], most = Infinity): WayStep[] {
  const ids = new Map(question.tables.map(({ as, id }) => [as, id]))
  const fieldOf = (path: string): FieldOfMap => { const at = path.indexOf('.'); return [ids.get(path.slice(0, at)) ?? '', path.slice(at + 1)] }
  const steps: WayStep[] = question.tables.filter(({ isAbove }) => isAbove !== true).map(({ id, on, isOptional }) => ({ is: on === null ? 'rows' as const : isOptional ? 'perhaps_beside' as const : 'beside' as const, table: id }))
  let others = 0
  for (const expr of withSpans(question.where ? partsOf(question.where, 'and') : [])) {
    const step = onlyOf(expr, fieldOf, values)
    if (step) steps.push(step)
    else others++
  }
  if (others > 0) steps.push({ is: 'conditions', count: others })
  if (question.isGrouped) steps.push({ is: 'lines', by: question.keys.map((key) => keyOf(key, fieldOf)) })
  for (const { by, isDescending } of question.order.slice(0, 1)) {
    const column = question.columns.findIndex(({ from }) => JSON.stringify(from) === JSON.stringify(by))
    if (column >= 0) steps.push({ is: 'order', column, isDescending })
  }
  if (question.limit < most) steps.push({ is: 'first', count: question.limit })
  return steps
}

function keyOf(key: CheckedKey, fieldOf: (path: string) => FieldOfMap): Extract<WayStep, { is: 'lines' }>['by'][number] {
  if (key.kind === 'field') return { field: fieldOf(key.field) }
  return key.kind === 'part' ? { field: fieldOf(key.field), part: key.part } : key.kind === 'level' ? { field: fieldOf(key.fields[0]!), part: `level_${key.level}` } : { is: key.kind }
}

/** `column >= first and column <= last` of a day, or one day. Null: it is something else. */
function spanOf(expr: Expr): { path: string; span: [from: string, to: string] } | null {
  const [one, two, ...more] = partsOf(expr, 'and')
  const [from, to] = [one && dayCompared(one), two && dayCompared(two)]
  if (!from || more.length > 0) return null
  if (two === undefined) return from.op === '==' ? { path: from.path, span: [from.day, from.day] } : null
  return to && from.path === to.path && from.op === '>=' && to.op === '<=' ? { path: from.path, span: [from.day, to.day] } : null
}
const dayCompared = (expr: Expr): { path: string; op: string; day: string } | null => {
  if (expr.kind !== 'compare' || expr.left.kind !== 'reference' || expr.right.kind !== 'literal' || expr.right.type !== 'date') return null
  const path = columnOf(expr.left)
  return path === null ? null : { path, op: expr.op, day: expr.right.value }
}
/** The two ends of a span are one condition for a person. */
function withSpans(parts: readonly Expr[]): Expr[] {
  const joined: Expr[] = []
  for (const part of parts) {
    const both: Expr | null = joined.length === 0 ? null : { kind: 'logic', op: 'and', left: joined.at(-1)!, right: part, from: part.from, to: part.to }
    if (both && spanOf(both)) joined.splice(-1, 1, both)
    else joined.push(part)
  }
  return joined
}

/** More values of one field than this are no words any more. They stand in the query. */
const MOST_SAID = 20
/** One of several: spans of days, or values of one field. */
function anyOf(parts: readonly Expr[], fieldOf: (path: string) => FieldOfMap, values: readonly string[]): WayStep | null {
  if (parts.length > MOST_SAID) return null
  const spans = parts.map(spanOf)
  const [first] = spans
  if (first && spans.every((one) => one?.path === first.path)) return { is: 'times', field: fieldOf(first.path), spans: spans.map((one) => one!.span) }
  const each = parts.map((part) => (part.kind === 'compare' && part.op === '==' && part.left.kind === 'reference' && part.right.kind === 'literal' ? { path: columnOf(part.left), value: valueOf(part.right, values) } : null))
  const path = each[0]?.path
  return path && each.every((one) => one?.path === path) ? { is: 'one_of', field: fieldOf(path), values: each.map((one) => one!.value) } : null
}

function onlyOf(expr: Expr, fieldOf: (path: string) => FieldOfMap, values: readonly string[]): WayStep | null {
  if (expr.kind === 'logic') return anyOf(partsOf(expr, 'or'), fieldOf, values)
  const isNot = expr.kind === 'not'
  const of = isNot ? expr.of : expr
  const pathOf = (one: Expr | undefined): string | null => (one?.kind === 'reference' && one.reference.root !== 'person' ? columnOf(one) : null)
  if (of.kind === 'reference') { const path = pathOf(of); return path === null ? null : { is: 'only', field: fieldOf(path), how: isNot ? 'no' : 'yes' } }
  if (of.kind === 'call' && of.name === 'is_missing') { const path = pathOf(of.args[0]); return path === null ? null : { is: 'only', field: fieldOf(path), how: isNot ? 'there' : 'missing' } }
  if (isNot) return null
  if (of.kind === 'call' && (of.name === 'holds_word' || of.name === 'begins_word' || of.name === 'same_word')) {
    const [path, text] = [pathOf(of.args[0]), of.args[1]]
    if (path === null || text?.kind !== 'literal') return null
    return { is: 'only', field: fieldOf(path), how: of.name === 'holds_word' ? 'holds' : of.name === 'begins_word' ? 'begins' : 'is', ...valueOf(text, values) }
  }
  if (of.kind !== 'compare') return null
  const [left, right, op] = of.left.kind === 'literal' ? [of.right, of.left, FLIPPED[of.op]] : [of.left, of.right, of.op]
  const path = pathOf(left)
  return path === null || right.kind !== 'literal' ? null : { is: 'only', field: fieldOf(path), how: HOW[op], ...valueOf(right, values) }
}
/** A text can be one that the area hides, so only its place among the values is named. */
function valueOf(literal: Extract<Expr, { kind: 'literal' }>, values: readonly string[]): WayValue {
  const at = literal.type === 'text' ? values.indexOf(literal.value) : -1
  return at < 0 ? { value: literal.type === 'text' ? '' : String(literal.value) } : { text: at }
}

/** `$match  $unwind lines  $group sku  $sort  $limit 3` */
export function briefOf(stages: readonly Stage[], limit: number): string {
  const words = stages.flatMap((stage): string[] => {
    const [[name, inside]] = Object.entries(stage) as [[string, Part]]
    switch (name) {
      case '$match':
      case '$sort': return [name]
      case '$lookup': return [`$lookup ${(inside as { from: string }).from}`]
      case '$group': { const { _id: id } = inside as { _id: Part }; return [[name, ...(isNamed(id) ? Object.entries(id).flatMap(([own, of]) => (isNamed(of) ? Object.keys(of) : [own])) : [])].join(' ')] }
      case '$limit': return [`$limit ${limit}`]
      default: return []
    }
  })
  // the lines are limited before a look into another collection, and once more behind it
  return words.filter((word, at) => word !== words[at - 1] && !(word.startsWith('$limit') && words.indexOf(word) < at)).join('  ')
}
/** Names with a value each, and no expression. */
const isNamed = (part: Part): part is { [name: string]: Part } => typeof part === 'object' && part !== null && !Array.isArray(part) && !(part instanceof Beside) && !Object.keys(part).some((name) => name.startsWith('$'))

/** Longer than this, what stands in a pair of brackets gets lines of its own. */
const WIDE = 120

/** As somebody would type it in the shell of the database. `:1` stands for the first text of the question, which stands beside it. */
export function pipelineText(collection: string, stages: readonly Stage[]): string {
  const name = /^[A-Za-z_]\w*$/.test(collection) ? `db.${collection}` : `db.getCollection(${JSON.stringify(collection)})`
  return `${name}.aggregate([\n${stages.map((stage) => `  ${inText(stage, 1)}`).join(',\n')}\n])`
}
function inText(part: Part, depth: number): string {
  if (part instanceof Beside) return besideInText(part)
  if (typeof part !== 'object' || part === null) return JSON.stringify(part)
  const isList = Array.isArray(part)
  const inside = isList ? part.map((one) => inText(one, depth + 1)) : Object.entries(part).map(([name, one]) => `${/^[$A-Za-z_][\w$]*$/.test(name) ? name : JSON.stringify(name)}: ${inText(one, depth + 1)}`)
  if (inside.length === 0) return isList ? '[]' : '{}'
  const [open, close] = isList ? ['[', ']'] : ['{ ', ' }']
  const flat = `${open}${inside.join(', ')}${close}`
  if (flat.length + depth * 2 <= WIDE && !flat.includes('\n')) return flat
  const space = '  '.repeat(depth + 1)
  return `${open.trim()}\n${inside.map((one) => `${space}${one}`).join(',\n')}\n${'  '.repeat(depth)}${close.trim()}`
}
function besideInText({ kind, text, at }: Beside): string {
  if (at !== null) return kind === 'pattern' || kind === 'begins' ? `${kind}(:${at + 1})` : `:${at + 1}`
  switch (kind) {
    case 'moment': return `ISODate(${JSON.stringify(text)})`
    case 'id': return `ObjectId(${JSON.stringify(text)})`
    case 'uuid': return `UUID(${JSON.stringify(text)})`
    case 'number':
    case 'about': return text
    default: return JSON.stringify(text)
  }
}
