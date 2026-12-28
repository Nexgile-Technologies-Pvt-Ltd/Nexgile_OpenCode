/** The values that a step got before, in a form in which a person writes others, and what the Runtime gets of it. */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { type Draft, fieldOf, type GroupDraft, inputOf, listOf, ownOf, takesFiles } from '../../starts/input.ts'

type Values = Readonly<Record<string, unknown>>
type FieldSchema = ObjectData['properties'][string]

/** The fields that a person can write. A file stays the one that it is: a step gets only files that it had before. */
export function writable(form: ObjectData): ObjectData {
  const properties = Object.fromEntries(Object.entries(form.properties).filter(([, one]) => !takesFiles(one)))
  return { ...form, properties, ...(form.required && { required: form.required.filter((name) => Object.hasOwn(properties, name)) }) }
}

/** What stands in the fields before anybody writes. */
export const firstDraft = (form: ObjectData, values: Values): GroupDraft => Object.fromEntries(Object.entries(form.properties).map(([name, one]) => [name, draftOf(one, values[name])]))

function draftOf(schema: FieldSchema, value: unknown): Draft | undefined {
  if (value === null || value === undefined) return undefined
  if (schema.type === 'object') return typeof value === 'object' && !Array.isArray(value) ? firstDraft(schema, value as Values) : undefined
  const list = listOf(schema)
  if (list) return Array.isArray(value) ? value.map((one) => draftOf(list.items, one)) : undefined
  if (Array.isArray(value)) return value.map(String)
  const { kind } = fieldOf('value', schema, false)
  if (kind === 'yes_no') return value === true ? 'yes' : 'no'
  // the field of the browser wants the time of the person, without a zone
  if (kind === 'date-time') {
    const at = new Date(String(value))
    return Number.isNaN(at.getTime()) ? String(value) : new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  }
  return typeof value === 'object' ? undefined : String(value)
}

/**
 * All values of the step, with those that a person has written. A field in which nobody wrote keeps its value as it was, also one that a form
 * cannot say exactly, such as a time with its seconds. `changed`: null when nobody has written anything.
 */
export function valuesOf(form: ObjectData, before: Values, first: GroupDraft, draft: GroupDraft): { changed: Record<string, unknown> | null; unclear: string[] } {
  const touched = Object.keys(form.properties).filter((name) => !sameDraft(ownOf(first, name), ownOf(draft, name)))
  if (touched.length === 0) return { changed: null, unclear: [] }
  const part: ObjectData = { ...form, properties: Object.fromEntries(touched.map((name) => [name, form.properties[name]!])) }
  const { input, unclear } = inputOf(part, draft)
  return { changed: { ...Object.fromEntries(Object.entries(before).filter(([name]) => !touched.includes(name))), ...input }, unclear }
}

/** An empty field is the same as one in which nobody wrote. */
function sameDraft(one: Draft | undefined, other: Draft | undefined): boolean {
  if (one === other || (isEmpty(one) && isEmpty(other))) return true
  if (typeof one !== 'object' || typeof other !== 'object' || Array.isArray(one) !== Array.isArray(other)) return false
  if (Array.isArray(one) && Array.isArray(other) && one.length !== other.length) return false
  const names = new Set([...Object.keys(one), ...Object.keys(other)])
  return [...names].every((name) => sameDraft((one as GroupDraft)[name], (other as GroupDraft)[name]))
}
const isEmpty = (draft: Draft | undefined): boolean => draft === undefined || draft === ''
