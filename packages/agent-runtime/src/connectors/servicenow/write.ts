/**
 * A new record, or a change of one. ServiceNow takes no key against repeats, says yes to a write whose fields it left out or changed back, and
 * compares no versions. So a new record gets the number of its attempt, a change reads the version right before, and each write is read back and
 * compared. (docs/agents/servicenow.md)
 */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { type DataSchema, type Json as SpecJson, type KeySentAs, KeySentAsSchema, RecordActionCallSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Json, JsonObject, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure, VERSION_CHANGED } from '../failure.ts'
import type { NamedColumn } from './columns.ts'
import { type GivenAt, RECORD_ID, type Shape } from './instance.ts'
import { VERSION_COLUMN } from './read.ts'
import { type FieldColumn, type GivenRecord, shaped } from './records.ts'
import { type Place, RECORD_KEY } from './rights.ts'
import { toStored } from './values.ts'

export type WriteOperation = z.infer<typeof RecordActionCallSchema> & { key_sent_as?: KeySentAs | undefined }

/** What an action writes, with its input filled in. Nothing was asked for this. */
export interface Wanted {
  table: string
  /** The record that is changed, or null for a new one. */
  id: string | null
  values: ReadonlyArray<readonly [column: string, value: Json]>
}

/** One value on its way into a column, as it will be stored. */
interface Sent {
  path: string
  named: NamedColumn
  stored: string
}

/** ServiceNow fills these alone. */
const OWN_COLUMNS = new Set(['sys_id', VERSION_COLUMN, 'sys_created_on', 'sys_created_by', 'sys_updated_on', 'sys_updated_by'])
/** The number of an attempt stands in a query, so it has none of the signs that mean something there. */
const ATTEMPT = /^[\w.:-]{1,100}$/
/** More records than this with one number are not counted. */
const MOST_FOUND = 10

const refused = (code: string, message: string) => new CallFailure('refused', code, message)

/** The gateway puts beside the call of an action how the system gets the key. */
const OperationSchema = z.object({ key_sent_as: KeySentAsSchema.optional() }).loose().transform(({ key_sent_as, ...call }) => ({ key_sent_as, call }))

/** What an action says about its write, or null when it is not one for this kind of connection. */
export function operationIn(given: JsonObject): WriteOperation | null {
  const { data } = OperationSchema.safeParse(given)
  const call = RecordActionCallSchema.safeParse(data?.call)
  return call.success ? { ...call.data, key_sent_as: data!.key_sent_as } : null
}

export function writeOperationOf(given: JsonObject): WriteOperation {
  const operation = operationIn(given)
  if (!operation) throw new TypeError('The operation is no change in ServiceNow. It has "table", "change", "values" and, for an update, "record".')
  return operation
}

export function wantedOf({ table, record, values, key_sent_as = 'none' }: WriteOperation, { input, person }: Pick<ToolCall, 'input' | 'person'>): Wanted {
  // the gateway would send a call again whose answer is lost, and trust that the system knows the key
  if (key_sent_as !== 'none') throw refused('bad_operation', 'ServiceNow does not look at a key against repeats, so a second call would make a second record. Write "key_sent_as: none". A record whose answer is lost is found by the number of its attempt.')
  const fill = (value: Json, what: string): Json => {
    const filled = fillFromInput(value as SpecJson, input as SpecJson, { person })
    if (!filled.ok) throw refused('bad_input', `${what} cannot be made: ${filled.message}`)
    return filled.value as Json
  }
  // a column that is only a reference to something missing is left out, and so stays as it is
  const all = Object.entries(fill(values as Json, 'What is written') as JsonObject)
  if (all.length === 0) throw refused('bad_input', 'Nothing is written, because the input has no value for any column.')
  if (record === undefined) return { table, id: null, values: all }
  const id = fill(record, 'The id of the record')
  if (typeof id !== 'string' || !RECORD_ID.test(id)) throw refused('bad_input', 'The id of the record is none. It has 32 signs, 0 to 9 and a to f, and a read gives it as "sys_id". A number such as "INC0010001" is not the id.')
  return { table, id, values: all }
}

/** The version of a record, which each change counts up. */
const versionOf = ({ stored }: GivenRecord): string | null => stored[VERSION_COLUMN] || null

export async function createRecord(at: Place, wanted: Wanted, attempt: { column: string; id: string | null }, schema: DataSchema | null): Promise<ToolOutcome> {
  const { instance } = at
  const { sent, fields, shape, numbered } = await beforehand(async () => ({ ...(await prepared(at, wanted, schema)), numbered: await numberOf(at, wanted, attempt) }))
  const { id, made, at: when } = await instance.create(wanted.table, { ...bodyOf(sent), ...numbered }, shape)
  return doneWith(await readBack(() => instance.record(wanted.table, id, shape), made), { sent, fields, schema, when, before: null, system: instance.name })
}

export async function changeRecord(at: Place, { table, values, id }: Wanted & { id: string }, expectVersion: string | null, schema: DataSchema | null): Promise<ToolOutcome> {
  const { instance } = at
  const { sent, fields, shape, before } = await beforehand(async () => {
    const all = await prepared(at, { table, values }, schema)
    return { ...all, before: (await instance.record(table, id, all.shape)).record }
  })
  if (expectVersion !== null && versionOf(before) !== expectVersion) throw refused(VERSION_CHANGED, `The record in ${instance.name} has changed since it was read. Nothing was written.`)
  const { at: when } = await instance.change(table, id, bodyOf(sent), shape)
  return doneWith(await readBack(() => instance.record(table, id, shape), null), { sent, fields, schema, when, before, system: instance.name })
}

/** The records that an attempt has made, or null when such a record has no number. */
export async function findRecords(at: Place, wanted: Wanted, attempt: { column: string; id: string | null }, schema: DataSchema | null): Promise<{ times: number; output: Json; notes: string[]; at: Date } | null> {
  const { instance } = at
  const { sent, fields, shape } = await prepared(at, wanted, schema)
  const numbered = await numberOf(at, wanted, attempt)
  const [entry] = Object.entries(numbered)
  if (!entry) return null
  const [column, number] = entry
  const page = await instance.page(wanted.table, `${column}=${number}^ORDERBYsys_created_on^ORDERBYsys_id`, { ...shape, columns: [...new Set([...shape.columns, column])] }, { limit: MOST_FOUND, offset: 0 })
  if (page.records.some(({ stored }) => stored[column] !== number)) throw new CallFailure('unusable', 'query_ignored', `${instance.name} gave a record of another attempt, so nothing of its answer is used.`)
  const [first] = page.records
  if (!first) {
    // "not there" lets the write be sent again
    if (page.isFound) throw new CallFailure('unusable', 'not_readable', `${instance.name} has a record with the number of this attempt, and the account may not read it.`)
    await at.rights.checkEmpty(at, wanted.table, [[{ path: column, kind: 'text' }, 'query_match'], [{ path: 'sys_created_on', kind: 'moment' }, 'query_range'], RECORD_KEY])
    return { times: 0, output: null, notes: [], at: page.at }
  }
  const { output, notes } = shaped([first], fields, schema, instance.name)
  return { times: page.records.length, output, notes: [...differences(sent, first, null), ...notes], at: page.at }
}

/** What fails before the write has left is no open question. */
async function beforehand<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof CallFailure && (error.kind === 'not_known' || error.kind === 'unusable')) throw new CallFailure('not_sent', error.code, `${error.message} Nothing was written.`)
    throw error
  }
}

/** The columns of a write are looked up, and its values are put into the form in which they are stored. */
async function prepared({ instance, dictionary, place }: Place, { table, values }: Pick<Wanted, 'table' | 'values'>, schema: DataSchema | null): Promise<{ sent: Sent[]; fields: FieldColumn[]; shape: Shape }> {
  const named = await dictionary.find(place, table, values.map(([name]) => name), instance.rows)
  const sent = values.map(([, value], index) => sentTo(named[index]!, value))
  if (schema !== null && schema.type !== 'object') throw refused('bad_operation', 'The output of this action is one record, so it has to be an object whose fields have the names of columns.')
  const outputs = schema === null ? ['sys_id'] : Object.keys(schema.properties)
  const columns = await dictionary.find(place, table, outputs, instance.rows)
  const fields = outputs.map((field, index): FieldColumn => [field, columns[index]!])
  return { sent, fields, shape: { columns: [...new Set(['sys_id', VERSION_COLUMN, ...sent.map(({ path }) => path), ...outputs])], isShown: sent.some(({ named: { column } }) => column.kind === 'journal') } }
}

function sentTo(named: NamedColumn, value: Json): Sent {
  const { path, isDisplay, column: { kind, most } } = named
  if (isDisplay || path.includes('.')) throw refused('bad_operation', `"${path}${isDisplay ? '.display_value' : ''}" cannot be written. Name a column of the table itself, and write what is stored in it.`)
  if (OWN_COLUMNS.has(path)) throw refused('bad_operation', `ServiceNow fills "${path}" itself and would leave this value out without a word.`)
  if (value === null || value === '') {
    if (kind === 'journal') throw refused('bad_input', `The text for "${path}" is empty, and nothing can be taken out of this column.`)
    return { path, named, stored: '' }
  }
  const stored = toStored(value, kind)
  if ('problem' in stored) throw refused('bad_input', `The value for "${path}" ${stored.problem}.`)
  const { text } = stored
  // behind this sign a journal shows a text as a page, with its links
  if (kind === 'journal' && /\[\/?code\]/i.test(text)) throw refused('bad_input', `The text for "${path}" has "[code]" in it. ServiceNow would show what stands behind it as a page and not as text.`)
  if (kind === 'text' && most !== null && text.length > most) throw refused('bad_input', `The text for "${path}" has ${text.length.toLocaleString('en-US')} characters, and the column takes ${most.toLocaleString('en-US')}. ServiceNow would cut it without a word.`)
  return { path, named, stored: text }
}

const bodyOf = (sent: readonly Sent[]): Record<string, string> => Object.fromEntries(sent.map(({ path, stored }) => [path, stored]))

/** The number of the attempt with its column, or nothing for a table that has no such column. */
async function numberOf({ instance, dictionary, place }: Place, { table, values }: Pick<Wanted, 'table' | 'values'>, { column, id }: { column: string; id: string | null }): Promise<Record<string, string>> {
  if (id === null) return {}
  if (!ATTEMPT.test(id)) throw new TypeError('This number of an attempt cannot stand in a query.')
  if (!(await dictionary.has(place, table, column, instance.rows))) return {}
  if (values.some(([name]) => name === column)) throw refused('bad_operation', `"${column}" gets the number of the attempt, by which a record is found again when the answer is lost. Take it out of "values", or name another column in "attempt_column" of the connection.`)
  const [{ column: { most } }] = (await dictionary.find(place, table, [column], instance.rows)) as [NamedColumn]
  if (most !== null && most < id.length) throw new CallFailure('not_sent', 'bad_connection', `The column "${column}" is too short for the number of an attempt, which has ${id.length} characters. Name another one in "attempt_column" of the connection.`)
  return { [column]: id }
}

/** The record as it stands after the write. When it cannot be read, the write is done all the same. */
async function readBack(read: () => Promise<GivenAt>, answered: GivenAt | null): Promise<{ record: GivenRecord | null; isRead: boolean }> {
  try {
    return { record: (await read()).record, isRead: true }
  } catch {
    // also when the time is over or the run was canceled: that it was written must not be lost
    return { record: answered?.record ?? null, isRead: false }
  }
}

function doneWith({ record, isRead }: { record: GivenRecord | null; isRead: boolean }, { sent, fields, schema, when, before, system }: { sent: Sent[]; fields: FieldColumn[]; schema: DataSchema | null; when: Date; before: GivenRecord | null; system: string }): ToolOutcome {
  const said = { kind: 'done', at: when.toISOString(), more: false } as const
  const unread = isRead ? [] : [`It was written, and ${system} did not let it be read afterwards. So nobody has looked whether a rule of the system changed a value.`]
  if (!record) return { ...said, output: null, version: null, notes: unread }
  const { output, notes } = afterWrite(record, fields, schema, system)
  const [old, version] = [before && Number(versionOf(before) ?? NaN), versionOf(record)]
  const others = old !== null && isRead && Number(version) > old + 1 ? ['The record was changed more than once while this was written, by a rule of the system or by somebody else. Read it again before the next step.'] : []
  return { ...said, output, version, notes: [...unread, ...differences(sent, record, before), ...others, ...notes] }
}

/** That it was written must not be lost with an answer that does not fit. */
function afterWrite(record: GivenRecord, fields: FieldColumn[], schema: DataSchema | null, system: string): { output: Json; notes: string[] } {
  try {
    return shaped([record], fields, schema ?? RECORD, system)
  } catch (error) {
    if (!(error instanceof CallFailure)) throw error
    return { output: null, notes: [error.message] }
  }
}
const RECORD: DataSchema = { type: 'object', properties: { sys_id: { type: 'string' } } }

/** What stands in the record in place of what was sent. Only the names of columns are told, never a value. */
function differences(sent: readonly Sent[], after: GivenRecord, before: GivenRecord | null): string[] {
  return sent.flatMap(({ path, named: { column: { kind } }, stored }) => {
    if (kind === 'journal') {
      const [now, then] = [after.shown[path], before?.shown[path] ?? '']
      if (now === undefined) return [`The account may not read "${path}", so nobody has looked whether the text is there.`]
      return timesIn(now, stored) > timesIn(then, stored) ? [] : [`The text for "${path}" is not there. A rule of the system or a missing right of the account can be the reason.`]
    }
    const now = after.stored[path]
    if (now === undefined) return [`The account may not read "${path}", so nobody has looked whether the value was taken.`]
    if (isSame(now, stored, kind)) return []
    if (kind === 'text' && now !== '' && unified(stored).startsWith(unified(now))) return [`The system has cut the text for "${path}" after ${now.length.toLocaleString('en-US')} characters.`]
    return [`"${path}" has another value now than the one that was sent. A rule of the system or a missing right of the account can be the reason.`]
  })
}

/** Lines end in different ways, and spaces at the end say nothing. */
const unified = (text: string): string => text.replaceAll('\r\n', '\n').trim()
const timesIn = (text: string, part: string): number => unified(text).split(unified(part)).length - 1

function isSame(now: string, sent: string, kind: NamedColumn['column']['kind']): boolean {
  if (unified(now) === unified(sent)) return true
  if (kind === 'whole' || kind === 'decimal') return now !== '' && sent !== '' && Number(now) === Number(sent)
  return kind === 'truth' && now === (sent === 'true' ? '1' : '0')
}
