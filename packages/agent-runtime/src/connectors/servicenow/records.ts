/** From the records of an instance to the output of a read. A column that the account may not read is missing, and that is not the same as empty. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { fitted, NOTHING_FOUND } from '../output.ts'
import type { NamedColumn } from './columns.ts'
import { fromStored } from './values.ts'

/** One record of an answer: `stored` as it is kept, `shown` as a person sees it, when that was asked for. A column that is missing in it may not be read. */
export interface GivenRecord {
  stored: Record<string, string>
  shown: Record<string, string>
}

/** `field` of the output and the column that gives it. */
export type FieldColumn = readonly [field: string, column: NamedColumn]

export function recordOf(value: Json, system: string): GivenRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new CallFailure('unusable', 'bad_answer', `${system} gave a record in another form than the Table API of ServiceNow.`)
  const given: GivenRecord = { stored: {}, shown: {} }
  for (const [name, one] of Object.entries(value)) {
    if (typeof one === 'object' && one !== null && !Array.isArray(one)) {
      if (one['value'] !== undefined) given.stored[name] = textIn(one['value'])
      if (one['display_value'] !== undefined) given.shown[name] = textIn(one['display_value'])
    } else given.stored[name] = textIn(one)
  }
  return given
}

const textIn = (value: Json): string => (value === null || typeof value === 'object' ? '' : String(value))

/** The output of a read or of an action, with a note for each column that the account may not read. */
export function shaped(records: readonly GivenRecord[], fields: readonly FieldColumn[], schema: DataSchema | null, system: string): { output: Json; notes: string[] } {
  const isList = schema === null || schema.type === 'array'
  const row = schema?.type === 'array' ? schema.items : schema
  const wanted = row?.type === 'object' ? fields.filter(([field]) => Object.hasOwn(row.properties, field)) : fields
  const unseen = new Map<string, number>()
  const made = records.map((record): Json => {
    const one: Record<string, Json> = {}
    for (const [field, { path, isDisplay, column }] of wanted) {
      const stored = (isDisplay ? record.shown : record.stored)[path]
      const as = row?.type === 'object' ? row.properties[field] : undefined
      if (stored === undefined) {
        if (row?.type === 'object' && row.required?.includes(field)) throw new CallFailure('refused', 'not_allowed', `The account may not read "${path}" in ${system}, and "${field}" is needed.`)
        unseen.set(path, (unseen.get(path) ?? 0) + 1)
        continue
      }
      const value = fromStored(stored, isDisplay ? 'text' : column.kind, as)
      if (value !== undefined) one[field] = value
    }
    return one
  })
  const notes = [...unseen].map(([path, count]) => `The account may not read "${path}"${count === records.length ? '' : ` in ${count} of ${records.length} records`}. It is left out there, which does not mean that it is empty.`)
  if (!isList && made.length === 0) return { output: null, notes: [...notes, NOTHING_FOUND] }
  return { output: fitted(schema, isList ? made : made[0]!, system), notes }
}
