/**
 * The input of a workflow as a form: what a person has written, and what the Runtime gets of it. Unlike the form of a question, an input
 * can have groups of fields and lists, so what is written has the same shape as the input.
 */
import { answerOf, clearOf, fieldsOf, type FormField } from '@nexgile/agent-spec/answers'
import { NUMBER_EXAMPLES } from '@nexgile/agent-spec/checked-numbers/plain'
import type { ListData, ObjectData } from '@nexgile/agent-spec/schema'

type FieldSchema = ObjectData['properties'][string]

/** A text, the chosen ones of many, the rows of a list, or the fields of a group. Nothing: nobody has written there yet. */
export type Draft = string | readonly (Draft | undefined)[] | { readonly [name: string]: Draft | undefined }
export type GroupDraft = Extract<Draft, { readonly [name: string]: Draft | undefined }>

/** A list whose rows a person writes. One of texts to choose from is a field like the others. */
export const listOf = (schema: FieldSchema): ListData | null => (schema.type === 'array' && !(schema.items.type === 'string' && schema.items.enum) ? schema : null)

/** One field of a form, with what the workflow says about it. A field that may be null can stay empty, also when it has to be there. */
export const fieldOf = (name: string, schema: FieldSchema, isRequired: boolean): FormField => fieldsOf({ properties: { [name]: schema }, required: isRequired && schema.nullable !== true ? [name] : [] })[0]!

/** The files of one place, with the most that fit there: a field for one, or a list of them. Null: it takes none. */
export function filesIn(schema: FieldSchema): { file: FieldSchema; count: number } | null {
  if (schema.type === 'string' && schema.format === 'file') return { file: schema, count: 1 }
  return schema.type === 'array' && schema.items.type === 'string' && schema.items.format === 'file' ? { file: schema.items, count: schema.maxItems ?? Infinity } : null
}

/** Whether the workflow takes a file anywhere, however deep. */
export function takesFiles(schema: FieldSchema): boolean {
  if (filesIn(schema)) return true
  return schema.type === 'object' ? Object.values(schema.properties).some(takesFiles) : schema.type === 'array' && takesFiles(schema.items)
}

/** The files that a draft has at one place, by the names that the page gives them. */
export const keysOf = (draft: Draft | undefined): readonly string[] => (typeof draft === 'string' ? [draft] : Array.isArray(draft) ? draft : []).filter((one): one is string => typeof one === 'string' && one !== '')

/** The files of a draft and of everything in it: those of a row that is taken out go with it. */
export function keysBelow(schema: FieldSchema, draft: Draft | undefined): readonly string[] {
  if (filesIn(schema)) return keysOf(draft)
  if (schema.type === 'object') return Object.entries(schema.properties).flatMap(([name, one]) => keysBelow(one, ownOf(draft, name)))
  return schema.type === 'array' && Array.isArray(draft) ? draft.flatMap((row: Draft | undefined) => keysBelow(schema.items, row)) : []
}

/** The number that the Runtime has given a file of the page. Null: the file is not taken. */
export type NumberOf = (key: string) => string | null

export const needs = (group: ObjectData, name: string): boolean => group.required?.includes(name) ?? false

/** So many empty rows a page draws by itself, however many a list needs. */
const MOST_EMPTY_ROWS = 10

/** The rows that the page shows. A list that has to be there begins with an empty one, so that a person sees what is asked. */
export function rowsOf(schema: ListData, isRequired: boolean, draft: Draft | undefined): readonly (Draft | undefined)[] {
  if (Array.isArray(draft)) return draft
  return isRequired ? Array.from({ length: Math.min(Math.max(1, schema.minItems ?? 1), schema.maxItems ?? MOST_EMPTY_ROWS, MOST_EMPTY_ROWS) }, () => undefined) : []
}

const isGroup = (draft: Draft | undefined): draft is GroupDraft => typeof draft === 'object' && !Array.isArray(draft)
export const groupOf = (draft: Draft | undefined): GroupDraft => (isGroup(draft) ? draft : {})

/**
 * What the Runtime gets. An empty field is left out, and the Runtime says when it is needed. A group that has to be there is there, also
 * when nothing in it is written: then the Runtime names what is missing in it. `unclear`: the places of the numbers that could be read
 * in two ways; nothing is sent then. `files`: which file stands at which place, `papers.1`. Without `numberOf`, the area takes no files,
 * and a field for one is a text.
 */
export function inputOf(schema: ObjectData, draft: Draft | undefined, numberOf: NumberOf | null = null): { input: Record<string, unknown>; unclear: string[]; files: Map<string, string> } {
  const unclear: string[] = []
  const files = new Map<string, string>()
  const read = (one: FieldSchema, isRequired: boolean, written: Draft | undefined, place: string): unknown => {
    if (one.nullable === true && isRequired && !isWritten(written)) return null
    const taken = numberOf && filesIn(one)
    if (taken) {
      const sent = keysOf(written).flatMap((key) => ({ key, id: numberOf(key) })).filter(({ id }) => id !== null)
      const isOne = one.type !== 'array'
      sent.forEach(({ key }, index) => files.set(isOne ? place : `${place}.${index}`, key))
      // a list that has to be there and has no file is left out, so that the Runtime says it
      return sent.length > 0 ? (isOne ? sent[0]!.id : sent.map(({ id }) => id)) : empty(one, isRequired, undefined)
    }
    if (one.type === 'object') {
      // what has to be there inside of a group brings none that can stay empty
      const fields = isRequired || isWritten(written) ? readGroup(one, written, place) : {}
      return Object.keys(fields).length > 0 ? fields : empty(one, isRequired, {})
    }
    const list = listOf(one)
    if (list) {
      // what is missing in a row goes as null, so that the others keep their numbers
      const rows = rowsOf(list, isRequired, written).map((row, index) => read(list.items, true, row, `${place}.${index}`) ?? null)
      return rows.length > 0 ? rows : empty(one, isRequired, [])
    }
    const { answer, unclear: found } = answerOf([fieldOf('value', one, false)], { value: (written ?? '') as string | readonly string[] })
    if (found.length > 0) unclear.push(place)
    return answer.value ?? empty(one, isRequired, one.type === 'array' ? [] : undefined)
  }
  const readGroup = (group: ObjectData, written: Draft | undefined, place: string): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(group.properties)
        .map(([name, one]) => [name, read(one, needs(group, name), ownOf(written, name), place === '' ? name : `${place}.${name}`)] as const)
        .filter(([, value]) => value !== undefined),
    )
  return { input: readGroup(schema, draft, ''), unclear, files }
}

/** The places in a value that have to be filled in and hold nothing: `order`, `letters.0.customer`. The Runtime finds them too, but only when somebody has sent it. */
export function missingIn(schema: FieldSchema, value: unknown, place: string): string[] {
  if (value === undefined || value === null) return value === null && schema.nullable === true ? [] : [place]
  if (schema.type === 'object') return Object.entries(schema.properties).flatMap(([name, one]) => (Object.hasOwn(value, name) ? missingIn(one, (value as Record<string, unknown>)[name], `${place}.${name}`) : needs(schema, name) ? [`${place}.${name}`] : []))
  const list = listOf(schema)
  return list && Array.isArray(value) ? value.flatMap((row, index) => missingIn(list.items, row, `${place}.${index}`)) : []
}

/** What a person would have written for this input, so that `inputOf` gives it again. Files are no text, and stay out. */
export function draftOf(schema: FieldSchema, value: unknown): Draft | undefined {
  if (value === undefined || value === null) return undefined
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties).map(([name, one]) => [name, draftOf(one, Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined)]))
  if (Array.isArray(value)) return schema.type === 'array' && listOf(schema) ? value.map((row) => draftOf(schema.items, row)) : value.map(String)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  const text = String(value)
  if (schema.type !== 'string') return text
  if (schema.format === 'decimal') return clearOf(text)
  return schema.format === 'date-time' ? localMoment(new Date(text)) : text
}

/** As the field of the browser writes a moment: in the time of the person, without a zone. */
function localMoment(at: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}${at.getSeconds() === 0 ? '' : `:${two(at.getSeconds())}`}`
}

/** Whether somebody has written anything here, however deep. A row that only waits to be filled in says nothing yet. */
const isWritten = (draft: Draft | undefined): boolean => (typeof draft === 'string' ? draft.trim() !== '' : draft !== undefined && Object.values(draft).some(isWritten))

const empty = (schema: FieldSchema, isRequired: boolean, value: unknown): unknown => (!isRequired ? undefined : schema.nullable === true ? null : value)

/** Only what somebody has written: a field can have a name that every object knows, such as `constructor`. */
export function ownOf(draft: Draft | undefined, name: string): Draft | undefined {
  const group = groupOf(draft)
  return Object.hasOwn(group, name) ? group[name] : undefined
}

/** Every place that the page shows for this draft: `letters.0.customerId`, with its field. A list of files is one place when the area takes files (`hasFiles`). */
export function placesOf(schema: ObjectData, draft: Draft | undefined, hasFiles = false): Map<string, FormField> {
  const places = new Map<string, FormField>()
  const add = (name: string, one: FieldSchema, isRequired: boolean, written: Draft | undefined, place: string): void => {
    places.set(place, fieldOf(name, one, isRequired))
    if (one.type === 'object') addGroup(one, written, `${place}.`)
    const list = hasFiles && filesIn(one) ? null : listOf(one)
    if (list) rowsOf(list, isRequired, written).forEach((row, index) => add(name, list.items, true, row, `${place}.${index}`))
  }
  const addGroup = (group: ObjectData, written: Draft | undefined, before: string): void => {
    for (const [name, one] of Object.entries(group.properties)) add(name, one, needs(group, name), ownOf(written, name), before + name)
  }
  addGroup(schema, draft, '')
  return places
}

/** The place on the page to which a problem belongs: itself, or the nearest around it. Null: the page has none, because the form is another one by now. */
export function placeFor(places: ReadonlyMap<string, unknown>, { field, code }: { field: string; code?: string }): string | null {
  if (code === 'unknown_field') return null
  for (let place = field; place !== ''; place = place.slice(0, Math.max(0, place.lastIndexOf('.')))) if (places.has(place)) return place
  return null
}

/** Made-up values for what a workflow needs, and a number for each of its files: how a program writes this input. */
export function exampleOf(schema: ObjectData): Record<string, unknown> {
  const valueOf = (one: FieldSchema): unknown => {
    if (filesIn(one)) return one.type === 'array' ? ['file-…'] : 'file-…'
    if (one.type === 'object') return exampleOf(one)
    if (one.type === 'array') return [valueOf(one.items)]
    if ('enum' in one && one.enum) return one.enum[0]
    if (one.type === 'boolean') return true
    if (one.type === 'integer') return one.minimum ?? 1
    return EXAMPLES[one.format ?? ''] ?? '…'
  }
  return Object.fromEntries(Object.entries(schema.properties).filter(([name, one]) => needs(schema, name) || takesFiles(one)).map(([name, one]) => [name, valueOf(one)]))
}
const EXAMPLES: Readonly<Record<string, string>> = { decimal: '12.50', date: '2027-01-15', 'date-time': '2027-01-15T09:30:00Z', time: '09:30', email: 'mia@example.com', uri: 'https://…', ...NUMBER_EXAMPLES }
