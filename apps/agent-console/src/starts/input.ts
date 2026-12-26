/**
 * The input of a workflow as a form: what a person has written, and what the Runtime gets of it. Unlike the form of a question, an input
 * can have groups of fields and lists, so what is written has the same shape as the input.
 */
import { answerOf, fieldsOf, type FormField } from '@nexgile/agent-spec/answers'
import type { ListData, ObjectData } from '@nexgile/agent-spec/schema'

type FieldSchema = ObjectData['properties'][string]

/** A text, the chosen ones of many, the rows of a list, or the fields of a group. Nothing: nobody has written there yet. */
export type Draft = string | readonly (Draft | undefined)[] | { readonly [name: string]: Draft | undefined }
export type GroupDraft = Extract<Draft, { readonly [name: string]: Draft | undefined }>

/** A list whose rows a person writes. One of texts to choose from is a field like the others. */
export const listOf = (schema: FieldSchema): ListData | null => (schema.type === 'array' && !(schema.items.type === 'string' && schema.items.enum) ? schema : null)

/**
 * One field of a form, with what the workflow says about it. A field that may be null can stay empty, also when it has to be there. The
 * start of a run takes no files, so one of the format `file` is a text: the id of a file that is there already.
 */
export function fieldOf(name: string, schema: FieldSchema, isRequired: boolean): FormField {
  const field = fieldsOf({ properties: { [name]: schema }, required: isRequired && schema.nullable !== true ? [name] : [] })[0]!
  return field.kind === 'file' ? { ...field, kind: 'text' } : field
}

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
 * in two ways; nothing is sent then.
 */
export function inputOf(schema: ObjectData, draft: Draft | undefined): { input: Record<string, unknown>; unclear: string[] } {
  const unclear: string[] = []
  const read = (one: FieldSchema, isRequired: boolean, written: Draft | undefined, place: string): unknown => {
    if (one.nullable === true && isRequired && !isWritten(written)) return null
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
  return { input: readGroup(schema, draft, ''), unclear }
}

/** Whether somebody has written anything here, however deep. A row that only waits to be filled in says nothing yet. */
const isWritten = (draft: Draft | undefined): boolean => (typeof draft === 'string' ? draft.trim() !== '' : draft !== undefined && Object.values(draft).some(isWritten))

const empty = (schema: FieldSchema, isRequired: boolean, value: unknown): unknown => (!isRequired ? undefined : schema.nullable === true ? null : value)

/** Only what somebody has written: a field can have a name that every object knows, such as `constructor`. */
export function ownOf(draft: Draft | undefined, name: string): Draft | undefined {
  const group = groupOf(draft)
  return Object.hasOwn(group, name) ? group[name] : undefined
}

/** Every place that the page shows for this draft: `letters.0.customerId`, with its field. */
export function placesOf(schema: ObjectData, draft: Draft | undefined): Map<string, FormField> {
  const places = new Map<string, FormField>()
  const add = (name: string, one: FieldSchema, isRequired: boolean, written: Draft | undefined, place: string): void => {
    places.set(place, fieldOf(name, one, isRequired))
    if (one.type === 'object') addGroup(one, written, `${place}.`)
    const list = listOf(one)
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
