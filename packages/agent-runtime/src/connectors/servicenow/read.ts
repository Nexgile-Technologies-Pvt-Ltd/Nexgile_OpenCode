/** A read of a table: its names are looked up, its query is made from checked parts, and its pages are read until the rows are there. */
import { TableReadCallSchema } from '@nexgile/agent-spec/schema'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import type { JsonObject, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { behindInWords } from '../sql/question.ts'
import type { NamedColumn } from './columns.ts'
import { conditionsOf, queryOf } from './query.ts'
import { type FieldColumn, type GivenRecord, shaped } from './records.ts'
import type { Place } from './rights.ts'

export type ReadOperation = z.infer<typeof TableReadCallSchema>

/** The columns of every table that say which version of a record this is. */
export const VERSION_COLUMN = 'sys_mod_count'

/** Pages of one read. Behind them there can be more, and the answer says so. */
const MOST_PAGES = 10
const LARGEST_PAGE = 1_000

export function readOperationOf(operation: JsonObject): ReadOperation {
  const result = TableReadCallSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no read of ServiceNow: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

/** What can be told about a read before anything is asked. */
export function checkRead(operation: ReadOperation, call: Pick<ToolCall, 'input' | 'person'>): ReturnType<typeof conditionsOf> {
  if (operation.whole_table !== undefined) throw new CallFailure('refused', 'bad_operation', '"whole_table" in the call is for DynamoDB. Take it out.')
  if (operation.person !== undefined) throw new CallFailure('refused', 'bad_operation', '"person" in the call is for databases. ServiceNow gives a person their own records when the connection says "access: person" and each person signs in with their own account.')
  return conditionsOf(operation, call)
}

export async function readTable(where: Place, operation: ReadOperation, conditions: ReturnType<typeof conditionsOf>, schema: DataSchema | null): Promise<ToolOutcome> {
  const { instance, dictionary, place, rights } = where
  const { table, columns, order = [], limit, behind } = operation
  const find = (names: string[]): Promise<NamedColumn[]> => dictionary.find(place, table, names, instance.rows)
  const wanted = await find(Object.values(columns))
  const fields: FieldColumn[] = Object.keys(columns).map((field, index) => [field, readable(wanted[index]!)])
  const compared = await find(conditions.map(({ column }) => column))
  const sorted = await find(order.map(({ column }) => column))
  const query = queryOf(conditions.map((condition, index) => ({ condition, column: compared[index]! })), order.map(({ direction }, index) => ({ column: sorted[index]!, down: direction === 'down' })))
  const shape = { columns: [...new Set(['sys_id', VERSION_COLUMN, ...fields.map(([, { path }]) => path), ...query.columns])], isShown: fields.some(([, { isDisplay }]) => isDisplay) }

  const records: GivenRecord[] = []
  const ids = new Set<string>()
  const isAgain = ({ stored: { sys_id: id } }: GivenRecord): boolean => id !== undefined && ids.size === ids.add(id).size
  const notes: string[] = []
  let [at, unseen, isFound, isCut, isOver] = [null as Date | null, 0, false, false, false]
  // one more than wanted, which tells whether there are more
  for (let pages = 0, offset = 0, size = Math.min(limit + 1, LARGEST_PAGE); !isOver; pages++) {
    if (pages === MOST_PAGES) {
      notes.push(`The first ${offset.toLocaleString('en-US')} records that ${instance.name} looked at are read. Behind them there are more, and which of them belong to this answer is open.`)
      isCut = true
      break
    }
    const page = await instance.page(table, query.text, shape, { limit: size, offset })
    at ??= page.at
    isFound ||= page.isFound
    for (const record of page.records) {
      // a record that is made between two pages moves the others to the next one
      if (isAgain(record)) continue
      const fits = query.fits(record.stored)
      if (fits === 'ignored') throw new CallFailure('unusable', 'query_ignored', `${instance.name} gave a record for which the conditions of this read are not true. It seems to have ignored one of them, so nothing of its answer is used. The account may lack the right to search by this column (query_match or query_range).`)
      if (fits === 'unseen') unseen++
      if (fits === 'yes') records.push(record)
    }
    offset += size
    // the next page is larger, because of this one little may be readable
    size = Math.min(Math.max(size * 4, 100), LARGEST_PAGE)
    isOver = !page.hasNext || records.length > limit
  }
  if (!isFound) await rights.checkEmpty(where, table, query.searched)
  const unsorted = records.length > 1 ? await rights.unsorted(where, table, sorted.map(({ path, column }) => ({ path, kind: column.kind }))) : null
  if (records.length > limit) {
    records.length = limit
    isCut = true
  }
  const isList = schema === null || schema.type === 'array'
  if (!isList && records.length > 1) throw new CallFailure('refused', 'several_rows', `This read gives one record, and ${instance.name} has several. Name the record with its key, or make the output a list.`)

  const { output, notes: about } = shaped(records, fields, schema, instance.name)
  if (behind !== undefined) notes.push(`The instance is a copy, and what stands in it can be ${behindInWords(behind)} old.`)
  if (unsorted !== null) notes.push(`The records are not sorted by "${unsorted}", because the account has no right to that (query_range). ${isCut ? 'There are more records than these, and these are any of them.' : 'All of them are here, in any order.'}`)
  if (isCut && order.length === 0) notes.push(`There are more records than the ${limit} that are asked for. The read names no order, so these are any of them.`)
  if (unseen > 0) notes.push(`${unseen === 1 ? 'One record is' : `${unseen} records are`} left out, because the account may not read a column that the conditions compare.`)
  const version = isList || records.length === 0 ? null : (records[0]!.stored[VERSION_COLUMN] ?? null)
  return { kind: 'done', output, at: at!.toISOString(), version: version === '' ? null : version, more: isCut, notes: [...notes, ...about] }
}

/** A column whose value can be given at all. */
function readable(named: NamedColumn): NamedColumn {
  const { path, isDisplay, column: { kind } } = named
  if (kind === 'journal' && !isDisplay) throw new CallFailure('refused', 'bad_operation', `"${path}" collects texts, and ServiceNow gives an empty one for it. Read "${path}.display_value" for all of them in one text, or the table "sys_journal_field" for each with its time.`)
  if (isDisplay && (kind === 'moment' || kind === 'day')) throw new CallFailure('refused', 'bad_operation', `"${path}.display_value" is a time in the form and the zone of whoever asks, and nobody can tell which. Read "${path}", which is in UTC.`)
  return named
}
