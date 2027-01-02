/**
 * What a half-written file says, in the shape that the list of places (`../places`) needs. A field with a wrong value is left out, so that
 * the rest of the file still says which steps and which fields there are.
 */
import { PROTECT_DOES } from '../protect/index.ts'
import type { DataOfAgent, TemplateOfAgent } from '../schema/agents.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { Json } from '../schema/values.ts'
import { COLUMN_TYPES, type ColumnType, type DataResult, type KeptValue, type Step, type TableColumn, type Workflow } from '../schema/workflows.ts'
import { isFields } from './json-schema.ts'

type Fields = Readonly<Record<string, unknown>>
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {})
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const texts = (value: unknown): string[] => listOf(value).filter((one) => typeof one === 'string')

/** The templates that an agent fills. */
export const templatesOf = (value: unknown): TemplateOfAgent[] =>
  listOf(fieldsOf(value).templates).map(fieldsOf).map(({ name, with: given }) => ({ template: '', name: textOf(name), with: fieldsOf(given) as Record<string, Json> }))

/** The same for the files of JSON. */
export const dataFilesOf = (value: unknown): DataOfAgent[] =>
  listOf(fieldsOf(value).data).map(fieldsOf).map(({ id, name, shape, with: given }) => ({ id: textOf(id), name: textOf(name), shape: dataOf(shape) ?? objectOf(null), ...(isFields(given) && { with: given as Record<string, Json> }) }))

/** What a test expects in single variants of a table. */
export const variantsInTest = (value: unknown): { but: Record<string, { output: string[] }> } =>
  ({ but: Object.fromEntries(Object.entries(fieldsOf(fieldsOf(value).but)).map(([id, one]) => [id, { output: listOf(fieldsOf(one).output).map(textOf) }])) })

/** The fields of these names that are texts. */
const onlyTexts = (value: Fields, ...names: string[]): Record<string, string> => Object.fromEntries(names.flatMap((name) => (typeof value[name] === 'string' ? [[name, value[name]]] : [])))

/** Null for a value that has no known shape. */
export function dataOf(value: unknown): DataSchema | null {
  if (!isFields(value)) return null
  const about = { ...onlyTexts(value, 'title', 'description'), ...(value.nullable === true && { nullable: true }) }
  switch (value.type) {
    case 'object': return { ...about, ...objectOf(value) }
    case 'array': {
      const items = dataOf(value.items)
      return items && { ...about, type: 'array', items }
    }
    case 'string': return { ...about, type: 'string', ...onlyTexts(value, 'format', 'currency', 'currency_field', 'database', 'from_person'), ...(Array.isArray(value.enum) && { enum: texts(value.enum) }) } as DataSchema
    case 'integer':
    case 'boolean': return { ...about, type: value.type }
    default: return null
  }
}
/** The input of an agent, a read, a workflow… Without a known shape it has no fields. */
export function objectOf(value: unknown): ObjectData {
  const { properties, required } = fieldsOf(value)
  return { type: 'object', properties: Object.fromEntries(Object.entries(fieldsOf(properties)).flatMap(([name, inner]) => { const data = dataOf(inner); return data ? [[name, data]] : [] })), required: texts(required) }
}

/** A step without a name gets one that nobody can write, because the steps of a list wait for each other by their names. */
const UNNAMED = '?'
export const isNamed = (id: string): boolean => !id.startsWith(UNNAMED)
/** Each one keeps its place in the list, because the place is what is asked for. */
const stepsOf = (value: unknown): Step[] => listOf(value).map((step, index) => stepOf(fieldsOf(step), `${UNNAMED}${index}`))

/** The email and the people outside, with the texts that are there. A question and an approval have the same. */
export function askingOf({ mail, outside }: Fields): { mail: unknown; outside: unknown } {
  const { people, files } = fieldsOf(outside)
  const factsIn = (value: unknown) => (Array.isArray(value) ? { facts: value.map((one) => ({ label: '', value: textOf(fieldsOf(one).value) })) } : {})
  const textsIn = (value: unknown) => Object.fromEntries(Object.entries(fieldsOf(value)).filter(([, text]) => typeof text === 'string'))
  return {
    mail: isFields(mail) ? { texts: Object.fromEntries(Object.entries(fieldsOf(mail.texts)).map(([language, words]) => [language, { ...textsIn(words), ...factsIn(fieldsOf(words).facts) }])) } : undefined,
    // each keeps its place, as a step does
    outside: isFields(outside) ? { people: listOf(people).map(textsIn), files: listOf(files).map(textOf) } : undefined,
  }
}

function stepOf(value: Fields, name: string): Step {
  const { id, kind, after, on_failure, with: input, output, ...rest } = value
  const step: Record<string, unknown> = { ...rest, id: textOf(id) || name, kind }
  if (Array.isArray(after)) step.after = texts(after)
  if (isFields(on_failure)) step.on_failure = { steps: stepsOf(on_failure.steps), then: on_failure.then }
  else if (on_failure === 'continue' || on_failure === 'stop') step.on_failure = on_failure
  if (isFields(input)) step.with = input
  for (const name of ['when', 'until', 'key', 'message']) if (typeof step[name] !== 'string') delete step[name]
  switch (kind) {
    case 'choose':
    case 'parallel':
      step.branches = listOf(value.branches).map(fieldsOf).map((branch) => ({ ...branch, when: textOf(branch.when), steps: stepsOf(branch.steps) }))
      if (isFields(value.otherwise)) step.otherwise = { steps: stepsOf(value.otherwise.steps) }
      else delete step.otherwise
      break
    case 'each':
    case 'repeat':
      Object.assign(step, { steps: stepsOf(value.steps), items: textOf(value.items), until: textOf(value.until) })
      if (isFields(output)) step.output = output
      break
    case 'ask':
      Object.assign(step, { question: textOf(value.question), form: listOf(value.form).filter(isFields).map((field) => ({ ...field, id: textOf(field.id), options: listOf(field.options).filter(isFields) })), ...askingOf(value) })
      break
    case 'data':
      step.results = Object.fromEntries(Object.entries(fieldsOf(value.results)).map(([name, result]) => [name, resultOf(result)]))
      break
    case 'script':
      Object.assign(step, { language: value.language === 'javascript' ? 'javascript' : 'python', script: textOf(value.script), output: dataOf(output) ?? objectOf(null) })
      if (isFields(value.input)) step.input = objectOf(value.input)
      else delete step.input
      break
    case 'write-file':
      // whether it is a PDF says what it gives
      step.name = textOf(value.name)
      for (const name of ['template', 'content', 'rows', 'as']) if (typeof step[name] !== 'string') delete step[name]
      if (dataOf(value.shape)) step.shape = dataOf(value.shape)
      else delete step.shape
      break
    case 'remember':
      step.name = textOf(value.name)
      break
    case 'keep-in-knowledge':
      step.key = textOf(value.key)
      for (const name of ['items', 'name', 'file', 'text']) if (typeof step[name] !== 'string') delete step[name]
      if (!isFields(value.fields)) delete step.fields
      break
    case 'protect':
      // what it gives follows from what it does, and of a text from its shape
      Object.assign(step, { do: PROTECT_DOES.find((one) => one === value.do) ?? 'encrypt', way: textOf(value.way), key: textOf(value.key), value: textOf(value.value) })
      for (const name of ['fields', 'agents_may_read']) if (Array.isArray(value[name])) step[name] = texts(value[name])
      for (const name of ['signature', 'signed_by', 'bound_to', 'file_name']) if (typeof step[name] !== 'string') delete step[name]
      if (dataOf(value.output)) step.output = dataOf(value.output)
      else delete step.output
      break
    case 'classify': {
      step.classes = listOf(value.classes).map(fieldsOf).map((one) => ({ ...one, id: textOf(one.id), title: textOf(one.title), description: textOf(one.description), examples: texts(one.examples) }))
      if (!isFields(value.set_right)) delete step.set_right
      break
    }
    case 'rank':
      Object.assign(step, { items: textOf(value.items), max: typeof value.max === 'number' ? value.max : PACKAGE_LIMITS.ranked })
      break
    case 'improve': {
      const { judges, rule, with: given, field } = fieldsOf(value.score)
      step.score = typeof rule === 'string' ? { rule, field: textOf(field), ...(isFields(given) && { with: given }) } : { judges: texts(judges) }
      step.max = typeof value.max === 'number' ? value.max : PACKAGE_LIMITS.candidates
      break
    }
    case 'plan':
      if (Array.isArray(value.tools)) step.tools = texts(value.tools)
      break
    case 'computer':
      step.browser = { ...fieldsOf(value.browser), start: textOf(fieldsOf(value.browser).start), sites: texts(fieldsOf(value.browser).sites) }
      break
    case 'workbench':
      step.workbench = fieldsOf(value.workbench)
      break
    case 'workflow': {
      // one of another package: its shapes stand in the step itself
      const { input: takes, output: gives } = fieldsOf(value.expects)
      if (typeof value.package === 'string') step.expects = { input: objectOf(takes), output: objectOf(gives) }
      else delete step.package
      step.workflow = textOf(value.workflow)
      if (isFields(value.connections)) step.connections = Object.fromEntries(Object.entries(value.connections).filter(([, key]) => typeof key === 'string'))
      else delete step.connections
      break
    }
    case 'code':
      step.output = dataOf(output) ?? objectOf(null)
      break
    case 'wait': {
      const shape = dataOf(output)
      if (shape) step.output = shape
    }
  }
  return step as unknown as Step
}

function resultOf(value: unknown): DataResult {
  if (!isFields(value)) return textOf(value)
  if ('each' in value || 'fields' in value) return { each: textOf(value.each), fields: onlyTexts(fieldsOf(value.fields), ...Object.keys(fieldsOf(value.fields))), ...(value.only === true && { only: true }) }
  if ('rows_of' in value || 'columns' in value) return fileRowsOf(value)
  const schema = dataOf(value.schema)
  // without a shape its type is unknown, as for the text alone
  return schema ? { value: textOf(value.value), schema } : textOf(value.value)
}

/** Of the columns, those that are written well enough to say what their field will be. */
function fileRowsOf({ rows_of, columns, sheet, header, language, where }: Fields): DataResult {
  const known = Object.entries(fieldsOf(columns)).map(([field, column]): [string, TableColumn] => {
    const { heading, column: letter, type, optional } = fieldsOf(column)
    return [field, {
      ...(typeof letter === 'string' && /^[A-Z]{1,3}$/.test(letter) ? { column: letter } : typeof heading === 'string' && { heading }),
      ...((COLUMN_TYPES as readonly unknown[]).includes(type) && { type: type as ColumnType }), ...(optional === true && { optional }),
    }]
  })
  return {
    rows_of: textOf(rows_of), columns: Object.fromEntries(known), ...((typeof sheet === 'string' || typeof sheet === 'number') && { sheet }), ...(typeof header === 'number' && { header }),
    ...(typeof language === 'string' && { language }), ...(isFields(where) && { where: onlyTexts(where, ...known.map(([field]) => field)) }),
  }
}

/** What it keeps, as far as its shape is known. */
function keptOf(value: unknown): Record<string, KeptValue> {
  return Object.fromEntries(Object.entries(fieldsOf(value)).filter(([, one]) => isFields(one)).map(([name, one]) => {
    const { schema, entries, begin, key, keep } = one as Fields
    const [shape, items] = [dataOf(schema), dataOf(entries)]
    return [name, { ...(items ? { entries: items } : shape && { schema: shape }), ...(begin !== undefined && begin !== null && { begin: begin as KeptValue['begin'] }), ...(typeof key === 'string' && { key }), keep: textOf(keep) }]
  }))
}

export function workflowOf(value: unknown): Workflow {
  const { case: found, triggers, kept, input, output, steps, on_failure, ...rest } = fieldsOf(value)
  return {
    ...rest,
    case: { key: textOf(fieldsOf(found).key) },
    triggers: listOf(triggers).map(fieldsOf).map((trigger) => ({ ...trigger, ...(typeof trigger.case_key !== 'string' && { case_key: undefined }), ...(typeof trigger.about !== 'string' && { about: undefined }), ...(typeof trigger.from !== 'string' && { from: undefined }), ...(!isFields(trigger.input) && { input: undefined }) })),
    input: objectOf(input),
    ...(isFields(kept) && { kept: keptOf(kept) }),
    ...(isFields(output) && { output }),
    steps: stepsOf(steps),
    ...(isFields(on_failure) && { on_failure: { steps: stepsOf(on_failure.steps) } }),
  } as unknown as Workflow
}
