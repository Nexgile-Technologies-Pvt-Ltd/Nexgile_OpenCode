/**
 * What a database hides from the account of a connection (docs/agents/databases.md). It shows fewer rows than there are, or something else in the place of a value, and says neither in its answer: the sum
 * of hidden amounts is a plain 0. So a question that would count with such a value is not asked, and what is asked says whose rows it is about.
 */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { columnOf as columnIn, type ColumnDescription } from '../from-sql/describe.ts'
import type { CheckedNumber, Columns } from '@nexgile/agent-spec/meanings'
import type { QuestionTable } from './question.ts'

export interface Hidden {
  /** Why nobody can ask this, or null. */
  refused: string | null
  /** For whoever reads the answer. */
  notes: string[]
}

/** What the question does with a field. `shown`: it stands in the answer as it is, one line for each row. `made`: the answer is made of it. `compared`: it only says which rows count, and in which order. */
type Use = 'shown' | 'made' | 'compared'

/**
 * `said`: what the system has said after the question, of one that does (BigQuery). Then a mask that can be there was there, or was not, and so were the rules for rows. It does not say which value it
 * was: a view does not name the masks of its tables. Then each field of the question can be the one.
 */
export function hiddenIn(question: CheckedQuestion, tables: ReadonlyMap<string, QuestionTable>, said?: { rows: boolean; values: boolean }): Hidden {
  const ids = new Map([...question.tables, ...(question.chosen ?? []).flatMap((one) => one.tables)].map(({ as, id }) => [as, id]))
  const used = new Map<string, { as: string; field: string; isText: boolean; masked: ColumnDescription['masked']; use: Set<Use> }>()
  const note = (part: unknown, use: Use): void => {
    for (const name of namesIn(part)) {
      const [as, ...rest] = name.split('.')
      const table = tables.get(as!)
      const column = table && columnIn(table.table, realName(table.fields, rest.join('.')))
      if (!column) continue
      if (!used.has(name)) used.set(name, { as: as!, field: rest.join('.'), isText: column.kind === 'text', masked: column.masked, use: new Set() })
      used.get(name)!.use.add(use)
    }
  }
  const isShown = (at: number): boolean => question.columns.some(({ from }) => 'key' in from && from.key === at)
  question.keys.forEach((key, at) => note(key, key.kind === 'field' && !question.isGrouped && !question.isPart ? (isShown(at) ? 'shown' : 'compared') : 'made'))
  for (const { from } of question.columns) if ('formula' in from) note(from.formula, 'made')
  for (const { by } of question.order) if ('formula' in by) note(by.formula, 'made')
  note(question.having, 'made')
  for (const part of [question.where, question.chosen, question.tables.map(({ on, once }) => [on, once])]) note(part, 'compared')
  for (const [as, { seen }] of tables) note(namesIn(seen).map((name) => `${as}.${name}`), 'compared')

  const isAny = said?.values === true && ![...used.values()].some(({ masked }) => masked !== undefined)
  const all = [...used.values()].flatMap((one) => {
    const masked = isAny ? 'everywhere' : one.masked === 'maybe' && said ? (said.values ? 'everywhere' : undefined) : one.masked
    return masked === undefined ? [] : [{ ...one, masked }]
  })
  const named = (some: typeof all): string[] => [...new Set(some.map(({ as, field }) => `"${ids.get(as) ?? as}.${field}"`))]
  const wrong = named(all.filter(isWrong))
  const some = [...new Set([...tables].filter(([, { table }]) => said?.rows ?? table.someRowsOnly).map(([as]) => `"${ids.get(as) ?? as}"`))]
  const [shown, maybe] = [named(all.filter(({ masked }) => masked !== 'maybe')), named(all.filter(({ masked }) => masked === 'maybe'))]
  return {
    refused: wrong.length === 0 ? null : refusedBy(wrong, isAny),
    notes: [
      ...(some.length === 0 ? [] : [`The database has rules for the rows of ${listed(some)}, and shows this connection only those that they let through. This answer is about those rows alone. Say so in a few words, so that nobody takes it for all of ${listed(some)}.`]),
      ...(shown.length === 0 ? [] : [`The database hides what stands in ${listed(shown, isAny)} from this connection, and gives something else in its place, such as "xxxx". Say so when you name it.`]),
      ...(maybe.length === 0 ? [] : [`The database has a rule (a mask) that can put something else in the place of what stands in ${listed(maybe)}, and does not say whether it did so for this connection. Say so when you name a value or a number of it.`]),
    ],
  }
}

/** The same for a number with one meaning, which counts the rows of one table. */
export function refusedForNumber({ formula, where, knownWhere }: Pick<CheckedNumber, 'formula' | 'where' | 'knownWhere'>, { fields, table }: Pick<QuestionTable, 'fields' | 'table'>, day?: string): string | null {
  const use = new Map<string, Set<Use>>()
  const note = (names: readonly string[], one: Use): void => { for (const name of names) use.set(name, (use.get(name) ?? new Set()).add(one)) }
  note(namesIn(formula), 'made')
  note([...namesIn([where, knownWhere]), ...(day === undefined ? [] : [day])], 'compared')
  const wrong = [...use].filter(([field, uses]) => {
    const column = columnIn(table, realName(fields, field))
    return column?.masked !== undefined && isWrong({ masked: column.masked, isText: column.kind === 'text', use: uses })
  })
  return wrong.length === 0 ? null : refusedBy(wrong.map(([field]) => `"${field}"`))
}

const isWrong = ({ masked, isText, use }: { masked: NonNullable<ColumnDescription['masked']>; isText: boolean; use: ReadonlySet<Use> }): boolean =>
  masked !== 'maybe' && (use.has('made') || (use.has('shown') && !isText) || (use.has('compared') && masked === 'everywhere'))
const refusedBy = (names: readonly string[], isAny = false): string =>
  `The database does not show this connection what stands in ${listed(names, isAny)}: it gives something else in its place, such as 0 or "xxxx" (a mask). An answer that is made of it would be wrong. Ask without it, and say that the database hides it.`

/** Every field that a part of a question names: `t0.total`, or `total` where the names of one table stand alone. */
function namesIn(part: unknown): string[] {
  if (typeof part === 'string') return /^t\d+\./.test(part) ? [part] : []
  if (typeof part !== 'object' || part === null) return []
  const { root, path } = part as { root?: unknown; path?: readonly string[] }
  return root === 'row' && Array.isArray(path) ? [path.join('.')] : Object.values(part).flatMap(namesIn)
}
const realName = (fields: Columns, field: string): string => fields[field]?.column ?? field
const listed = (names: readonly string[], isAny = false): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${isAny ? 'or' : 'and'} ${names.at(-1)}`)
