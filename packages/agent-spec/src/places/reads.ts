/**
 * What a read of a database says about its input and its output: the parameters of a query, the fields that the columns fill, the values
 * that a condition compares with, and what gives a person only their own rows.
 */
import { checkValue, sayType, typeOfData } from '../expr/index.ts'
import type { ExprProblem } from '../expr/index.ts'
import type { DataSchema } from '../schema/data.ts'
import type { AgentPackage } from '../schema/package.ts'
import { PERSON_PARAMETER, readQuery } from '../schema/query.ts'
import { connectionsOfRead, type Read } from '../schema/reads.ts'
import type { PlacePath } from './index.ts'

type Problem = ExprProblem & { path: PlacePath }

export interface ReadProblems {
  errors: Problem[]
  warnings: Problem[]
}

/** Problems in the call of a read that goes to a database, and in how many rows a read asks for. */
export function checkDatabaseRead(read: Read, all: AgentPackage['connections']): ReadProblems {
  return { errors: errorsOf(read, all), warnings: warningsOf(read) }
}

/** What works for a while, or nobody notices. */
function warningsOf({ call, output }: Read): Problem[] {
  const problems: Problem[] = []
  const warn = (code: ExprProblem['code'], path: PlacePath, message: string) => problems.push({ code, message, from: 0, to: 0, path })
  if ('limit' in call && call.limit !== undefined && output.type === 'array' && output.maxItems !== undefined && call.limit > output.maxItems) {
    warn('may_be_too_long', ['call', 'limit'], `Up to ${call.limit} come from this read, and its output takes only ${output.maxItems}. When there are more, the whole read is refused. Write "limit: ${output.maxItems}", or "maxItems: ${call.limit}" in the output.`)
  }
  if ('columns' in call) {
    for (const { name, isRequired } of withoutColumn(call.columns, output)) if (!isRequired) warn('never_filled', ['call', 'columns'], `No column gives the field "${name}" of the output, so it is never there, and nobody hears why.`)
  }
  return problems
}

/** The fields of a row that nothing fills. */
function withoutColumn(columns: Readonly<Record<string, string>>, output: DataSchema): Array<{ name: string; isRequired: boolean }> {
  const row = output.type === 'array' ? output.items : output
  if (row.type !== 'object') return []
  return Object.keys(row.properties).flatMap((name) => (Object.hasOwn(columns, name) ? [] : [{ name, isRequired: row.required?.includes(name) ?? false }]))
}

const WITHOUT_PERSON = (connection: string): string => `The connection "${connection}" works with an account of the agent, so there is no person. Take "person" out, or write "access: person" in connections.yaml.`

function errorsOf(read: Read, all: AgentPackage['connections']): Problem[] {
  const connections = all?.connections ?? {}
  const { call, input, output } = read
  const problems: Problem[] = []
  const add = (code: ExprProblem['code'], path: PlacePath, message: string, { from, to } = { from: 0, to: 0 }) => problems.push({ code, message, from, to, path: ['call', ...path] })
  const connection = Object.hasOwn(connections, read.connection) ? connections[read.connection] : undefined
  if ('question' in call) {
    // the map says which rows a person sees, so nothing is missing with the rights of the person
    const asked = connectionsOfRead(read).flatMap((name) => (Object.hasOwn(connections, name) ? [connections[name]!] : []))
    // of several sources, the rules hold in those that work with the rights of the person
    if (connection?.kind === 'sql' && call.person !== undefined && !asked.some(({ access }) => access === 'person')) add('wrong_value', ['person'], call.across === undefined ? WITHOUT_PERSON(read.connection) : 'No connection of this read works with the rights of the person. Take "person" out, or write "access: person" beside one of them in connections.yaml.')
    return problems
  }
  if (!('query' in call && 'limit' in call) && !('columns' in call)) return []

  if (connection?.kind === 'sql') {
    if (connection.access === 'person' && call.person === undefined) {
      add('missing', ['person'], `The connection "${read.connection}" works with the rights of the person. Say what gives them only their own rows: "row_rules" when the database has rules about rows, ${'query' in call ? `or "in_query" when the query compares with ":${PERSON_PARAMETER}"` : 'or { column: "..." } with the column that holds the person'}.`)
    }
    if (connection.access === 'itself' && call.person !== undefined) add('wrong_value', ['person'], WITHOUT_PERSON(read.connection))
  }

  if ('query' in call) {
    const { parameters, problems: inText } = readQuery(call.query as string)
    // the schema of the file has said them already
    if (inText.length > 0) return problems
    for (const [name, places] of parameters) {
      const field = Object.hasOwn(input.properties, name) ? input.properties[name] : undefined
      if (name === PERSON_PARAMETER) {
        if (field) add('wrong_value', ['query'], `The input cannot have a field "${PERSON_PARAMETER}": this parameter is the person in whose name it is read, and only the Runtime fills it in.`, places[0])
      } else if (!field) add('unknown_reference', ['query'], `There is no field "${name}" in the input of this read.`, places[0])
      else if (field.type === 'object' || (field.type === 'array' && (field.items.type === 'object' || field.items.type === 'array'))) add('wrong_type', ['query'], `":${name}" has to be one value or a list of values, and it is ${sayType(typeOfData(field))}.`, places[0])
    }
    return problems
  }

  const row = output.type === 'array' ? output.items : output
  if (row.type !== 'object') add('wrong_type', ['columns'], 'A read of columns gives rows. The output has to be an object, or a list of objects.')
  else for (const name of Object.keys(call.columns)) if (!Object.hasOwn(row.properties, name)) add('unknown_field', ['columns', name], `There is no field "${name}" in the output of this read.`)
  for (const { name, isRequired } of withoutColumn(call.columns, output)) if (isRequired) add('missing', ['columns'], `No column gives the field "${name}" of the output, and it is required there. So every answer is refused.`)
  call.where?.forEach(({ is, value }, index) => {
    if (value === undefined) return
    const { type, errors } = checkValue(value, { input: typeOfData(input) })
    if (errors.length > 0 || type.kind === 'unknown') return
    const isList = type.kind === 'list'
    if (is === 'one_of' ? !isList : isList || type.kind === 'object') add('wrong_type', ['where', index, 'value'], is === 'one_of' ? `"one_of" compares with a list of values, and this is ${sayType(type)}.` : `This has to be one value, and it is ${sayType(type)}.${isList ? ' Use "one_of" for a list.' : ''}`)
  })
  return problems
}
