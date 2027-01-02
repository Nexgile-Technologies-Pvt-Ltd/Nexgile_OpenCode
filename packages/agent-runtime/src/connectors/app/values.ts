/** What goes into an action of the catalogue: what the call of the package names, in the form that the description asks for. */
import { createHash } from 'node:crypto'
import type { ActionDescription } from '@nexgile/agent-connectors/schema'
import { valuesFor } from '@nexgile/agent-spec/apps'
import { NUMBER_WORDS } from '@nexgile/agent-spec/checked-numbers'
import { type Filled, fillFromInput, parseExpression } from '@nexgile/agent-spec/expr'
import { type AppCall, type DataSchema, fitData, type ObjectData, pathText, sentData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ToolCall } from '../../contracts/index.ts'
import type { CallFailure } from '../failure.ts'

/**
 * The values by the names of the action, still in our words (`codes`). `bad` says what the input lacks, without its value. What the company's own
 * fields can hold only the system knows. So they go through as they are, and the function of the system holds them against its fields.
 */
export function valuesOf(call: Pick<AppCall, 'action' | 'values'>, { input: schema, own_fields: own }: Pick<ActionDescription, 'input' | 'own_fields'>, { input, person }: Pick<ToolCall, 'input' | 'person'>, bad: (message: string) => CallFailure): JsonObject {
  const values = valuesFor(call, Object.keys(input), { input: schema })
  const all = withEmpty(fillFromInput(values, input, { person }), values, schema, input)
  const group = own?.input
  if (group === undefined || !all.ok || !Object.hasOwn(all.value as JsonObject, group)) return fittedValues(call, schema, all, bad)
  const { [group]: ofCompany, ...others } = all.value as JsonObject
  if (typeof ofCompany !== 'object' || ofCompany === null || Array.isArray(ofCompany)) throw bad(`"${call.action}" does not take this input: "${group}" has to hold fields with their values.`)
  return { ...fittedValues(call, schema, { ok: true, value: { ...others, [group]: {} } }, bad), [group]: ofCompany }
}

/** Whether a call names this field, whatever else it lacks. */
export function isGiven(call: Pick<AppCall, 'action' | 'values'>, { input: schema }: Pick<ActionDescription, 'input'>, input: JsonObject, field: string): boolean {
  const { [field]: value } = valuesFor(call, Object.keys(input), { input: schema })
  if (value === undefined) return false
  const filled = fillFromInput({ [field]: value }, input, { person: null })
  return !filled.ok || ((filled.value as JsonObject)[field] ?? null) !== null
}

/** A field that may be null and is null in the input stays: "empty this" is another thing than "say nothing about it". */
function withEmpty(all: Filled, values: Readonly<Record<string, Json>>, { properties }: ObjectData, input: JsonObject): Filled {
  if (!all.ok) return all
  const empty = Object.keys(values).filter((name) => properties[name]?.nullable === true && !Object.hasOwn(all.value as JsonObject, name) && isNullIn(values[name]!, input))
  return empty.length === 0 ? all : { ok: true, value: { ...(all.value as JsonObject), ...Object.fromEntries(empty.map((name) => [name, null])) } }
}
/** Whether this names a field of the input that is there and is null. */
function isNullIn(value: Json, input: JsonObject): boolean {
  const parsed = typeof value === 'string' ? parseExpression(value) : null
  if (!parsed?.ok || parsed.expr.kind !== 'reference' || parsed.expr.reference.root !== 'input') return false
  return parsed.expr.reference.path.reduce<unknown>((at, name) => (typeof at === 'object' && at !== null && Object.hasOwn(at, name) ? (at as Record<string, unknown>)[name] : undefined), input) === null
}

function fittedValues(call: Pick<AppCall, 'action'>, schema: ObjectData, filled: Filled, bad: (message: string) => CallFailure): JsonObject {
  if (!filled.ok) throw bad(`What "${call.action}" needs cannot be made from this input: ${filled.path.length > 0 ? `"${filled.path.join('.')}": ` : ''}${filled.message}`)
  // an amount that the gateway has made a number for this system is a text again, and then what this action takes
  const fits = fitData(schema, filled.value)
  const sent = fits.ok ? sentData(schema, fits.value) : fits
  if (sent.ok) return sent.value as JsonObject
  const [{ path, code }] = sent.problems as [(typeof sent.problems)[0]]
  const what = { missing: 'is missing', unknown_field: 'is not a field of it', wrong_type: 'is of another kind', wrong_value: possible(schemaAt(schema, path), path.reduce<unknown>((inside, key) => (inside as Record<string, unknown> | undefined)?.[key], fits.ok ? fits.value : filled.value)) }[code]
  throw bad(`"${call.action}" does not take this input: ${path.length === 0 ? 'it' : `"${pathText(path)}"`} ${what}.`)
}

const FORMS = { email: 'one mail address, such as kim@example.com', uri: 'one web address, such as https://example.com/page', date: 'a date, such as 2027-03-31', 'date-time': 'a time with its zone, such as 2027-03-31T09:00:00Z', ...NUMBER_WORDS } as const
/** What a text or a number may be, so that whoever wrote it can do better. */
function possible(schema: DataSchema | undefined, value: unknown): string {
  const other = 'has a value that is not possible there'
  const isTooLong = schema?.type === 'string' && schema.maxLength !== undefined && String(value).length > schema.maxLength
  if (schema?.type === 'string' && schema.format && !isTooLong && Object.hasOwn(FORMS, schema.format)) return `has to be ${FORMS[schema.format as keyof typeof FORMS]}`
  if (schema?.type === 'string' && schema.enum) return `has to be one of ${schema.enum.slice(0, 20).map((one) => `"${one}"`).join(', ')}`
  const [size, least, most, one, things] =
    schema?.type === 'string' ? [String(value).length, schema.minLength, schema.maxLength, 'character', 'characters'] : schema?.type === 'array' && Array.isArray(value) ? [value.length, schema.minItems, schema.maxItems, 'entry', 'entries'] : [0]
  if (least !== undefined && size < least) return `${other}. It has to have at least ${least} ${least === 1 ? one : things}`
  if (most !== undefined && size > most) return `${other}. It can have at most ${most} ${things}`
  return other
}

const schemaAt = (schema: DataSchema, path: ReadonlyArray<string | number>): DataSchema | undefined =>
  path.reduce<DataSchema | undefined>((inside, key) => (inside?.type === 'array' ? inside.items : inside?.type === 'object' ? inside.properties[key] : undefined), schema)

/**
 * The key against repeats for a system that wants a UUID: the same key gives the same one, on every machine. It is made from a name, so it is of
 * version 5 (RFC 9562). Some systems take only version 4, the one that is drawn by chance.
 */
export function uuidOf(key: string, version: 4 | 5 = 5): string {
  const hex = createHash('sha256').update(`nexgile/ready-connection/${key}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${version}${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
