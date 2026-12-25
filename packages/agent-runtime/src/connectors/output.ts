/** What a system answered, in the form that the package names: other fields are left out, and an amount that came as a number is a text. */
import { DataSchemaSchema, fitData, pathText, type DataSchema } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { CallFailure } from './failure.ts'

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
  const what = { missing: 'is missing', unknown_field: 'is not named', wrong_type: 'is of another kind', wrong_value: 'has a value that is not possible there' }[code]
  throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} does not fit the output that the package names: ${path.length === 0 ? 'it' : `"${pathText(path)}"`} ${what}.`)
}
