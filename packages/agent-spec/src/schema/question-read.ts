/**
 * What a read of the kind `question` takes and gives (docs/agents/questions.md). Both are the same in every package, and stand in the file all the same: whoever
 * reads the package sees what a model may ask with, and what an agent gets.
 */
import type { DataSchema, ObjectData } from './data.ts'

/** Characters of a query that a model writes. Nobody needs so many for one question. */
export const QUERY_CHARACTERS = 10_000

export const QUESTION_INPUT = {
  type: 'object',
  properties: { query: { type: 'string', minLength: 1, maxLength: QUERY_CHARACTERS } },
  required: ['query'],
} as const satisfies ObjectData

/** The lines of an answer, each with one text for each column. `facts` are sums and differences that a program has worked out, so that no model does. */
export const QUESTION_OUTPUT = {
  type: 'object',
  properties: {
    columns: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, kind: { type: 'string' }, unit: { type: 'string' }, number: { type: 'string' }, how: { type: 'string' } }, required: ['title', 'kind'] } },
    rows: { type: 'array', items: { type: 'array', items: { type: 'string', nullable: true } } },
    more: { type: 'boolean' },
    facts: { type: 'array', items: { type: 'string' } },
  },
  required: ['columns', 'rows'],
} as const satisfies ObjectData

/** An answer, as an agent and the pages get it. */
export interface QuestionAnswer {
  columns: Array<{ title: string; kind: string; unit?: string; number?: string; how?: string }>
  rows: Array<Array<string | null>>
  more?: boolean
  facts?: string[]
}

interface ShapeProblem {
  path: Array<string | number>
  message: string
}

/** Why the input or the output of a question has another form. A package can leave fields of the output out, and does not know those of a later version. */
export function questionShapeProblems({ input, output }: { input: ObjectData; output: DataSchema }): ShapeProblem[] {
  const problems: ShapeProblem[] = []
  for (const name of Object.keys(input.properties)) if (name !== 'query') problems.push({ path: ['input', 'properties', name], message: 'A question gets one field: "query", which the model writes. What it is about does not stand in the input.' })
  const query = Object.hasOwn(input.properties, 'query') ? input.properties.query! : undefined
  if (query?.type !== 'string' || query.format !== undefined || query.enum !== undefined || !input.required?.includes('query')) {
    problems.push({ path: ['input'], message: 'The input of a question is: { type: object, properties: { query: { type: string } }, required: [query] }.' })
  }
  if (output.type !== 'object') return [...problems, { path: ['output', 'type'], message: 'A question gives an object with "columns" and "rows".' }]
  const isOptional = (name: string): boolean => name !== 'columns' && name !== 'rows'
  for (const [name, field] of Object.entries(output.properties)) {
    const own = Object.hasOwn(QUESTION_OUTPUT.properties, name) ? (QUESTION_OUTPUT.properties as Record<string, DataSchema>)[name]! : null
    if (own === null) problems.push({ path: ['output', 'properties', name], message: `A question gives ${Object.keys(QUESTION_OUTPUT.properties).map((one) => `"${one}"`).join(', ')}, and no "${name}".` })
    else if (!holds(field, own)) problems.push({ path: ['output', 'properties', name], message: `"${name}" of a question is ${WRITTEN[name as keyof typeof WRITTEN]}` })
    else if (isOptional(name) && output.required?.includes(name)) problems.push({ path: ['output', 'required'], message: `"${name}" is not there in each answer. Take it out of "required".` })
  }
  for (const name of ['columns', 'rows']) if (!Object.hasOwn(output.properties, name) || !output.required?.includes(name)) problems.push({ path: ['output'], message: `The output of a question has "${name}", also in "required".` })
  return problems
}

const WRITTEN = {
  columns: 'a list of { type: object, properties: { title: { type: string }, kind: { type: string }, unit: { type: string }, number: { type: string }, how: { type: string } }, required: [title, kind] }.',
  rows: 'a list of lists: { type: array, items: { type: array, items: { type: string, nullable: true } } }.',
  more: '{ type: boolean }.',
  facts: 'a list of texts: { type: array, items: { type: string } }.',
} as const

/** Whether every answer fits this field, which can say more in words and leave fields of an object out. */
function holds(field: DataSchema, own: DataSchema): boolean {
  if (field.type !== own.type) return false
  if (field.type === 'string') return field.format === undefined && field.enum === undefined && field.minLength === undefined && field.maxLength === undefined && (own.nullable !== true || field.nullable === true)
  if (field.type === 'array' && own.type === 'array') return field.minItems === undefined && field.maxItems === undefined && holds(field.items, own.items)
  if (field.type !== 'object' || own.type !== 'object') return true
  return (
    Object.entries(field.properties).every(([name, inside]) => Object.hasOwn(own.properties, name) && holds(inside, own.properties[name]!)) &&
    (field.required ?? []).every((name) => own.required?.includes(name)) &&
    (own.required ?? []).every((name) => Object.hasOwn(field.properties, name))
  )
}
