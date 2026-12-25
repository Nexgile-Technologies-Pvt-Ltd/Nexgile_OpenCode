/** What a system answered, in the form that the package names: other fields are left out, and an amount that came as a number is a text. */
import { DataSchemaSchema, fitData, pathText, type DataSchema } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { CallFailure } from './failure.ts'
import { hasTooManyDigits } from './numbers.ts'

/** Beside a "null" of a read of one row, for whoever reads the answer. */
export const NOTHING_FOUND = 'Nothing was found.'

/** The output schema of a call. A schema of another kind is a mistake of our code. */
export function outputSchemaOf(schema: JsonObject | null): DataSchema | null {
  if (schema === null) return null
  const result = DataSchemaSchema.safeParse(schema)
  if (!result.success) throw new TypeError(`This is no output schema: ${result.error.issues[0]!.message}`)
  return result.data
}

export function fitted(schema: DataSchema | null, value: Json, system: string): Json {
  if (schema === null) return value
  const result = fitData(schema, value)
  if (result.ok) return result.value
  // the message of a problem can hold a value, and this text goes where no content check looks
  const [{ path, code }] = result.problems as [(typeof result.problems)[0]]
  const place = path.length === 0 ? 'it' : `"${pathText(path)}"`
  const help = helpWith(schemaAt(schema, path), at(value, path))
  if (help !== null) throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} does not fit the output that the package names: ${place} ${help}`)
  const what = { missing: 'is missing', unknown_field: 'is not named', wrong_type: 'is of another kind', wrong_value: 'has a value that is not possible there' }[code]
  throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} does not fit the output that the package names: ${place} ${what}.`)
}

type Path = ReadonlyArray<string | number>
const at = (value: unknown, path: Path): unknown => path.reduce<unknown>((inside, key) => (inside as Record<string | number, unknown> | null | undefined)?.[key], value)

function schemaAt(schema: DataSchema, path: Path): DataSchema | undefined {
  return path.reduce<DataSchema | undefined>((inside, key) => (inside?.type === 'array' ? inside.items : inside?.type === 'object' ? inside.properties[key] : undefined), schema)
}

/** A right number that the field cannot hold: what the package can say instead. */
function helpWith(field: DataSchema | undefined, value: unknown): string | null {
  if (field?.type === 'string' && field.format === 'decimal' && hasTooManyDigits(value)) return 'has more digits than an amount can have, which are at most 18 before the point and 6 behind it. Leave "format: decimal" out of this field: then it is a text with every digit.'
  if (field?.type === 'string' && field.format === 'decimal' && field.sent_as !== 'number' && typeof value === 'number') return 'came as a number of JSON. Say "sent_as: number" for this field.'
  if (field?.type === 'integer' && typeof value === 'string' && /^-?\d{16,}$/.test(value)) return 'is a whole number with more digits than JSON holds exactly. Make this field a text ("type: string"): then it comes with every digit.'
  return null
}
