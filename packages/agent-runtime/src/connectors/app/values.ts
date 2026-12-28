/** What goes into an action of the catalogue: what the call of the package names, in the form that the description asks for. */
import { createHash } from 'node:crypto'
import type { ActionDescription } from '@nexgile/agent-connectors/schema'
import { valuesFor } from '@nexgile/agent-spec/apps'
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { type AppCall, type DataSchema, fitData, pathText, sentData } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import type { CallFailure } from '../failure.ts'

/** The values by the names of the action, still in our words (`codes`). `bad` says what the input lacks, without its value. */
export function valuesOf(call: Pick<AppCall, 'action' | 'values'>, { input: schema }: Pick<ActionDescription, 'input'>, input: JsonObject, bad: (message: string) => CallFailure): JsonObject {
  const filled = fillFromInput(valuesFor(call, Object.keys(input), { input: schema }), input)
  if (!filled.ok) throw bad(`What "${call.action}" needs cannot be made from this input: ${filled.path.length > 0 ? `"${filled.path.join('.')}": ` : ''}${filled.message}`)
  // an amount that the gateway has made a number for this system is a text again, and then what this action takes
  const fits = fitData(schema, filled.value)
  const sent = fits.ok ? sentData(schema, fits.value) : fits
  if (sent.ok) return sent.value as JsonObject
  const [{ path, code }] = sent.problems as [(typeof sent.problems)[0]]
  const what = { missing: 'is missing', unknown_field: 'is not a field of it', wrong_type: 'is of another kind', wrong_value: possible(schemaAt(schema, path)) }[code]
  throw bad(`"${call.action}" does not take this input: ${path.length === 0 ? 'it' : `"${pathText(path)}"`} ${what}.`)
}

/** What a text or a number may be, so that whoever wrote it can do better. */
function possible(schema: DataSchema | undefined): string {
  const other = 'has a value that is not possible there'
  if (schema?.type === 'string' && schema.enum) return `has to be one of ${schema.enum.slice(0, 20).map((one) => `"${one}"`).join(', ')}`
  if (schema?.type === 'string' && schema.maxLength !== undefined) return `${other}. It can have at most ${schema.maxLength} characters`
  if (schema?.type === 'array' && schema.maxItems !== undefined) return `${other}. It can have at most ${schema.maxItems} entries`
  return other
}

const schemaAt = (schema: DataSchema, path: ReadonlyArray<string | number>): DataSchema | undefined =>
  path.reduce<DataSchema | undefined>((inside, key) => (inside?.type === 'array' ? inside.items : inside?.type === 'object' ? inside.properties[key] : undefined), schema)

/** The key against repeats for a system that wants a UUID: the same key gives the same one, on every machine. */
export function uuidOf(key: string): string {
  const hex = createHash('sha256').update(`nexgile/ready-connection/${key}`).digest('hex')
  // a UUID made from a name: version 5 and the variant of RFC 9562
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
