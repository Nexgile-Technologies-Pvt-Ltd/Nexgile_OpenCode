/** From what the package says about a read, and the input, to a question with every value beside its text. */
import { partsOfRead } from '@nexgile/agent-ontology/evidence'
import { PACKAGE_LIMITS, PERSON_PARAMETER, QueryReadCallSchema, TableReadCallSchema, durationMs, readQuery, type Json as SpecJson } from '@nexgile/agent-spec/schema'
import { fillFromInput } from '@nexgile/agent-spec/expr'
import type { z } from 'zod'
import type { JsonObject, ToolCall } from '../../contracts/index.ts'
import type { Condition, Question, ReadRequest, Scalar } from './driver.ts'
import { SqlFailure } from './failure.ts'
import type { AskedOperation } from './operation.ts'

type TableCall = z.infer<typeof TableReadCallSchema>
type QueryCall = z.infer<typeof QueryReadCallSchema>
export type Operation = TableCall | QueryCall

/** More characters than a value that a person or a system looks for. */
const MAX_VALUE = 10_000

/** The operation of a read, or an exception: another connector's operation is a mistake of our code. */
export function operationOf(operation: JsonObject): Operation {
  const schema = 'columns' in operation ? TableReadCallSchema : 'query' in operation && 'limit' in operation ? QueryReadCallSchema : null
  if (!schema) throw new TypeError('The operation is no read of a database: it needs "table" with "columns", or "query" with "limit".')
  const result = schema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no read of a database: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

export function tableParts(name: string): string[] {
  // the look at the map takes a name apart in the same way
  const parts = partsOfRead(name)
  if (parts === null) throw refused('no_table', `"${name}" is no name of a table. Write "schema.table", and put a name with a point in it into quotes.`)
  return parts
}

/** A value that goes to the database beside the query. */
function scalar(value: unknown, what: string): Scalar {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'boolean') return value
  if (typeof value !== 'string') throw refused('bad_input', `${what} has to be one value: a text, a number, true or false.`)
  if (value.includes('\0')) throw refused('bad_input', `${what} has a sign in it (0) that no text has.`)
  if (value.length > MAX_VALUE) throw refused('bad_input', `${what} has more than ${MAX_VALUE.toLocaleString('en-US')} characters.`)
  // a surrogate without its other half is no text either; the database would get another sign
  if (!value.isWellFormed()) throw refused('bad_input', `${what} has a broken sign in it.`)
  return value
}

function scalars(values: unknown[], what: string): Scalar[] {
  if (values.length > PACKAGE_LIMITS.choices) throw refused('bad_input', `${what} has ${values.length} items. At most ${PACKAGE_LIMITS.choices} are possible.`)
  return values.map((value) => scalar(value, `An item of ${what}`))
}

export function questionOf(operation: Operation, { input, forPerson, person: named }: Pick<ToolCall, 'input' | 'forPerson' | 'person'>): Pick<ReadRequest, 'question' | 'person' | 'limit'> {
  const person = personOf(operation, forPerson)
  const { limit } = operation
  if ('query' in operation) return { question: queryQuestion(operation, input, person?.id ?? null), person, limit }

  const where = (operation.where ?? []).map((condition): Condition => {
    const { column, is } = condition
    if (is === 'is_empty' || is === 'is_not_empty') return { column, is }
    const what = `The value for "${column}"`
    const filled = fillFromInput(condition.value as SpecJson, input as SpecJson, { person: named })
    // a condition without a value is never left out: that would give every row
    if (!filled.ok) throw refused('bad_input', `${what} is missing or no single value. ${filled.message}`)
    if (is === 'one_of') {
      if (!Array.isArray(filled.value)) throw refused('bad_input', `${what} has to be a list.`)
      return { column, is, values: scalars(filled.value, what) }
    }
    const value = scalar(filled.value, what)
    if (value === '') throw refused('bad_input', `${what} is empty. Ask for empty columns with "is_empty".`)
    return { column, is, value }
  })
  // the second time, a column sorts nothing any more, and SQL Server refuses it
  const order = (operation.order ?? []).filter(({ column }, at, all) => all.findIndex((one) => one.column === column) === at).map(({ column, direction }) => ({ column, down: direction === 'down' }))
  if (typeof operation.person === 'object') where.push({ column: operation.person.column, is: 'equals', value: scalar(person!.id, 'The person') })
  return {
    question: { kind: 'table', table: tableParts(operation.table), columns: Object.entries(operation.columns), where, order, ...(operation.whole_table && { wholeTable: true }) },
    person,
    limit,
  }
}

export function personOf(operation: Operation | Pick<AskedOperation, 'person'>, forPerson: string | null): ReadRequest['person'] {
  if (forPerson === null) {
    if (operation.person !== undefined) throw refused('no_person', 'This read gives only the rows of a person, and nobody is named.')
    return null
  }
  if (operation.person === undefined) throw refused('no_person_rule', 'This read is in the name of a person, and its file does not say what gives them only their own rows. Write "person" into the call.')
  return { id: forPerson, hasRowRules: operation.person === 'row_rules' }
}

/**
 * For whom a question in plain language is asked. The map says which rows they see, and that is a part of the query already, so a call without "person" is complete (docs/agents/questions.md). The
 * database hears of the person all the same: where it has rules of its own, they hold beside those of the map.
 */
export const personOfAsked = (operation: Pick<AskedOperation, 'person'>, forPerson: string | null): ReadRequest['person'] =>
  forPerson !== null && operation.person === undefined ? { id: forPerson, hasRowRules: false } : personOf(operation, forPerson)

function queryQuestion(operation: QueryCall, input: JsonObject, person: string | null): Question {
  const { parts, parameters } = readQuery(operation.query)
  const values = new Map<string, Scalar | Scalar[] | null>()
  for (const name of parameters.keys()) {
    if (name === PERSON_PARAMETER) {
      if (Object.hasOwn(input, name)) throw refused('bad_input', `"${PERSON_PARAMETER}" is no field of an input. It is the person in whose name it is read.`)
      values.set(name, scalar(person, 'The person'))
      continue
    }
    const value = Object.hasOwn(input, name) ? input[name] : null
    const what = `The value for ":${name}"`
    values.set(name, value === null || value === undefined ? null : Array.isArray(value) ? scalars(value, what) : scalar(value, what))
  }
  return { kind: 'query', parts, values }
}

/** How old the package says that the data can be, in words. */
export function behindInWords(behind: string): string {
  const seconds = durationMs(behind)! / 1000
  return secondsInWords(seconds)
}

const UNITS = [['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1]] as const

export function secondsInWords(seconds: number): string {
  const [name, size] = UNITS.find(([, size]) => seconds >= size) ?? UNITS[3]
  const count = Math.round(seconds / size)
  return `${count} ${name}${count === 1 ? '' : 's'}`
}
