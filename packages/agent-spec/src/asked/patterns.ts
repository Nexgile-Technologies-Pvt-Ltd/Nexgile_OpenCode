/**
 * Examples of right answers (DAT-6): a question with the query that somebody approved for it. A question like it gets the query as a pattern, so the tenth
 * person who asks for the best customers gets the answer that the first one had corrected. An example whose query no longer fits the map is told to nobody:
 * its column may never be asked any more, its number is not in use, or this agent cannot ask its table.
 */
import type { Expr, LogicOp } from '../expr/tree.ts'
import type { Askable, AskableExample } from './askable.ts'
import { checkQuestion, type CheckedKey, type CheckedQuestion, type QuestionOptions } from './check.ts'
import { wordsOf, type Question, type Term } from './words.ts'

/** So many examples go to a model at once, and so many letters of them. */
const MOST_EXAMPLES = 4
const MOST_EXAMPLE_TEXT = 6_000
/** What fits so much less than the best one only shares a common word with the question. */
const LEAST_FIT = 0.3
/** So many are held against the map until enough of them can be asked. */
const MOST_CHECKED = 40
/** Whether a query can be asked does not hang on the day. */
const ANY_DAY = '2000-01-01'

export interface FittingExample extends AskableExample {
  tables: string[]
}

/** The examples that are most like the question and can still be asked, the best one first. */
export function fittingExamples(askable: Askable, question: Question): FittingExample[] {
  const { examples } = askable
  if (examples.length === 0) return []
  const names = namesOf(askable)
  const fits = question.fits(examples.map((one) => termsOf(one, names)), true)
  const best = examples.map((one, index) => ({ one, fit: fits[index]! })).sort((a, b) => b.fit - a.fit)
  const least = best[0]!.fit * LEAST_FIT
  const found: FittingExample[] = []
  let left = MOST_EXAMPLE_TEXT
  for (const { one, fit } of best.slice(0, MOST_CHECKED)) {
    if (found.length === MOST_EXAMPLES || fit <= 0 || fit < least) break
    const size = one.question.length + one.query.length
    if (size > left && found.length > 0) continue
    const checked = checkQuestion(one.query, askable, { today: ANY_DAY, limit: 1, overLines: 1 })
    if (!checked.ok) continue
    left -= size
    // a number over several sources brings its tables itself, and the one that tells of it is that of its thing
    const ofNumbers = (askable.overThings?.numbers ?? []).flatMap(({ id, table }) => (table !== null && checked.question.used.numbers.includes(id) ? [table] : []))
    found.push({ ...one, tables: [...new Set([...checked.question.tables.map(({ id }) => id), ...ofNumbers])] })
  }
  return found
}

export const examplesText = (examples: readonly FittingExample[]): string =>
  `# Questions that were answered right before\nWhen the question is like one of these, take its query as the pattern: keep its form, and change only the values, the days and the limit to what is asked now. When it asks for something else, write a query of your own.\n${examples
    .map(({ question, query }) => `- ${oneLine(question)}\n  ${oneLine(query)}`)
    .join('\n')}`
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Other words for the things of the map, by their names in a query: a question in German finds an example that somebody wrote in English. */
function namesOf({ tables, numbers, overThings }: Askable): Map<string, string[]> {
  const names = new Map<string, string[]>()
  const add = (name: string, words: ReadonlyArray<string | null | undefined>): void => void names.set(name, [...(names.get(name) ?? []), ...words.flatMap((word) => word ?? [])])
  for (const { name, title, also } of [...numbers, ...(overThings?.numbers ?? [])]) add(name, [title, ...also])
  for (const { name, title, also, fields } of tables) {
    add(name, [title, ...also])
    for (const [column, field] of Object.entries(fields)) add(column.toLowerCase(), [field.title, ...(field.also ?? [])])
  }
  return names
}
const termsOf = ({ title, question, also, query }: AskableExample, names: ReadonlyMap<string, string[]>): Term[] => [
  ...[title, question, ...also].map((text) => ({ words: wordsOf(text), weight: 6 })),
  ...[...namedIn(query)].flatMap((name) => names.get(name) ?? []).map((text) => ({ words: wordsOf(text), weight: 2 })),
]
/** The words of a query outside of its texts. */
export const namedIn = (query: string): Set<string> => new Set(query.replace(/'(?:[^']|'')*'/g, ' ').toLowerCase().match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [])

/**
 * The example that a question follows: the same tables, groups, columns, conditions and order, with other values, days and another limit. Null: none of them.
 */
export function exampleOf(askable: Askable, question: CheckedQuestion, options: QuestionOptions): string | null {
  if (askable.examples.length === 0) return null
  const shape = shapeOf(question)
  // most of them are about something else, and need not be read as a query
  const names = [...question.tables.map(({ id }) => askable.tables.find((one) => one.id === id)?.name), ...question.used.numbers.map((id) => [...askable.numbers, ...(askable.overThings?.numbers ?? [])].find((one) => one.id === id)?.name)].flatMap((name) => name?.toLowerCase() ?? [])
  for (const { id, query } of askable.examples) {
    const written = namedIn(query)
    if (!names.every((name) => written.has(name) || written.has(name.replaceAll('_', '-')))) continue
    const found = checkQuestion(query, askable, { ...options, isForShape: true })
    if (found.ok && shapeOf(found.question) === shape) return id
  }
  return null
}

/** `share > 5` and `share > 10` choose among the lines in the same way. */
const withoutValues = (over: unknown): unknown => JSON.parse(JSON.stringify(over, (key, value: unknown) => (key === 'value' || key === 'values' ? undefined : value)))
/** What is left of a question without its values. */
export const shapeOf = ({ tables, where, keys, isGrouped, columns, having, order, across, over }: CheckedQuestion): string =>
  JSON.stringify([
    tables.map(({ id, isOptional, on }) => [id, isOptional, on && [on.pairs, on.only && ofExpr(on.only)]]),
    where && ofExpr(where),
    keys.map(ofKey),
    isGrouped,
    columns.map(({ from }) => ('key' in from ? from.key : ofExpr(from.formula))),
    having && ofExpr(having),
    order.map(({ by, isDescending }) => ['key' in by ? by.key : ofExpr(by.formula), isDescending]),
    // in a formula a number over several sources stands by its place alone
    ...(across ? [across.asked.map(({ number: { id }, wanted }) => [id, wanted.days !== null, wanted.where && ofExpr(wanted.where.expr)])] : []),
    // what is worked out of the lines, and not how many of them are shown
    ...(over ? [withoutValues([over.isOfAll, over.each && [over.each.columns.map(({ from }) => from), over.each.order.map(({ by, isDescending }) => [by, isDescending]), ...(over.each.kept ? [over.each.kept] : [])], over.one?.map(({ from }) => from)])] : []),
  ])
function ofKey(key: CheckedKey): unknown {
  switch (key.kind) {
    case 'field': return key.field
    case 'part': return [key.part, key.field]
    case 'choice': return ['choice', [...new Set(key.cases.map(({ when }) => ofExpr(when)))]]
    case 'number': return ofExpr(key.expr)
    case 'level': return ['level', key.level, key.fields[0]]
  }
}
/** Several values of one column count as one: `region IN ('DE', 'AT')` and `region = 'DE'` differ by their values alone. */
function ofExpr(expr: Expr): string {
  switch (expr.kind) {
    case 'literal': return '?'
    case 'reference': return JSON.stringify(expr.reference)
    case 'not':
    case 'minus': return `${expr.kind}(${ofExpr(expr.of)})`
    case 'compare':
    case 'math': return `(${ofExpr(expr.left)}${expr.op}${ofExpr(expr.right)})`
    case 'logic': return joined('and', sidesOf(expr, 'and'))
    // the one in the middle and what nine of ten lie below are two answers
    case 'call': return `${expr.name}${expr.share ? JSON.stringify(expr.share) : ''}(${expr.args.map(ofExpr).join(',')})`
  }
}
/** The conditions of an "and" or an "or", each once. "This month or that month" is one of them, like "this month". */
function sidesOf(expr: Expr, op: LogicOp): string[] {
  if (expr.kind !== 'logic') return [ofExpr(expr)]
  const branches = branchesOf(expr, expr.op)
  if (expr.op === op) return branches.flatMap((one) => sidesOf(one, op))
  const shapes = branches.map(ofExpr)
  return new Set(shapes).size === 1 ? sidesOf(branches[0]!, op) : [joined(expr.op, shapes)]
}
const branchesOf = (expr: Expr, op: LogicOp): Expr[] => (expr.kind === 'logic' && expr.op === op ? [...branchesOf(expr.left, op), ...branchesOf(expr.right, op)] : [expr])
function joined(op: LogicOp, shapes: readonly string[]): string {
  const parts = [...new Set(shapes)].sort()
  return parts.length === 1 ? parts[0]! : `${op}(${parts.join(',')})`
}
