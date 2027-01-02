/**
 * The value of a number of the company map, asked now in its source for some days (CMP-7 #2439, USE-9 #2473; docs/cloud/company-map-versions.md).
 *
 * The program writes the query out of the texts of the map, and no model is in it. It goes the one way to a database, `ask` (data-connections/ask.ts), in the name of one person: their right
 * to the connection, closed tables, hidden columns, their rows, the limits and the record of questions count as if they had typed it. Nothing of the answer is kept.
 *
 * Where a part is missing there is no number, and the reason in its place.
 */
import type { OrgTx } from '@nexgile/db'
import { withoutPapers } from '@nexgile/agent-ontology/checks'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { CHECKED_SQL, NotWritten, written, writeNumber, type NumberQuery } from '@nexgile/agent-ontology/questions'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { NoLastTime, numberAtLastDays } from '@nexgile/agent-spec/asked'
import { checkNumber, type CheckedNumber } from '@nexgile/agent-spec/meanings'
import { NumberSchema, ObjectSchema, type PackageNumber } from '@nexgile/agent-spec/schema'
import type { SaidDays } from '@nexgile/agent-spec/working-days'
import { DATA_LIMITS, type CompanyMapNoValue, type DataReason } from '@nexgile/platform-client'
import type { z } from 'zod'
import { whyNoAnswer } from '../../data-connections/answers.ts'
import { ask, notReady } from '../../data-connections/ask.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { clockOf } from '../../data-connections/place.ts'
import { seesWhole } from '../../data-connections/rows-of-person.ts'
import { withValues } from '../../data-connections/statement/values.ts'
import { connectionFor, type ConnectionRow } from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import { describeTable, type Reader } from '../across/source.ts'
import { tableOf } from '../matches/lists.ts'
import type { SourcesEnv } from '../sources/env.ts'
import { waysTo } from '../sources/ways.ts'
import { titleOf } from '../store.ts'

export interface NumberEnv extends DataEnv {
  isDataOn: SourcesEnv['isDataOn']
}
/** The texts that are counted by. Null: this one is not there. */
export interface NumberTexts {
  number: EntryContent | null
  /** The object that the number names. One over a thing names none, and is asked as a question over several sources (versions/side.ts). */
  object: EntryContent | null
  /** What the words of the map say of working days (days.ts). */
  days?: readonly SaidDays[]
}
/** The first and the last day, by the clock of the object. */
export interface NumberDays {
  from: string
  to: string
}
/** There is no number, and why. */
export class NoNumber extends Error {
  constructor(readonly why: CompanyMapNoValue, message: string) {
    super(message)
  }
}

/** Digits behind the point of a number that nobody has rounded. */
const DIGITS = 6
/** So long a question waits for a place while others of this person run. */
const PLACE_MS = 30_000
export const TOO_LONG = 'It took too long, so there is no number. Ask it over fewer days, or ask once more later.'

export const NOT_THERE = 'This number did not count then.'
export const OFF = 'Questions to databases are switched off in this organisation, so no number can be counted here.'
export const NO_TABLE = (source: string, table: string): string => `"${source}" shows no table "${table}" that this number can be counted over. It was renamed or taken out, or it is not open.`

/** What is counted, out of two texts without a mistake. */
export interface ReadNumber {
  title: string
  number: PackageNumber
  object: z.infer<typeof ObjectSchema>
  /** The source by its key in the map. */
  lies: { table: string; source: string }
  checked: CheckedNumber
  /** By which clock a day of it begins. */
  timeZone: string
}

const first = (problems: readonly { path: readonly PropertyKey[]; message: string }[]): string => problems.slice(0, 2).map(({ message }) => message).join(' ')

/** Throws `NoNumber` where something is missing in the texts. Nothing is asked. */
export function readNumber({ number: content, object: table, days = [] }: NumberTexts): ReadNumber {
  if (content === null) throw new NoNumber('not_there', NOT_THERE)
  const number = NumberSchema.safeParse(withoutPapers(content))
  if (!number.success) throw new NoNumber('not_complete', `Something is missing in this number. ${first(number.error.issues)}`)
  if (table === null) throw new NoNumber('not_complete', `The object "${number.data.object ?? ''}", over whose rows it is counted, does not count.`)
  const object = ObjectSchema.safeParse(withoutPapers(table))
  if (!object.success) throw new NoNumber('not_complete', `Something is missing in the object "${titleOf(table)}", over whose rows it is counted. ${first(object.error.issues)}`)
  const { table: name, questions } = object.data
  if (!questions || name === undefined) throw new NoNumber('not_complete', `The object "${titleOf(table)}" does not say in which table of which source its rows lie.`)
  const checked = checkNumber(number.data, { fields: object.data.fields }, days)
  const errors = checked.problems.filter(({ severity }) => severity === 'error')
  if (errors.length > 0) throw new NoNumber('not_complete', `The formula does not fit the object "${titleOf(table)}". ${first(errors)}`)
  return { title: titleOf(content), number: number.data, object: object.data, lies: { table: name, source: questions.connection }, checked, timeZone: questions.time_zone ?? 'UTC' }
}

/** Where its rows lie, as this person may ask for them. */
export interface NumberPlace {
  connection: Pick<ConnectionRow, 'id' | 'system' | 'name' | 'settings'>
  table: TableDescription
  /** The source shows this person only some of the rows, so what comes out is theirs and not that of the company. */
  isOwnRows: boolean
}

const CLOSED = 'You may not ask the source of this number. Whoever looks after the databases can open it for you.'

/** Throws `NoNumber` where no way leads to the source for this person. */
export async function placeOfNumber(env: Pick<NumberEnv, 'isDataOn' | 'now'>, tx: OrgTx, reader: Reader, { lies }: Pick<ReadNumber, 'lies'>): Promise<NumberPlace> {
  if (!env.isDataOn(tx.orgId)) throw new NoNumber('other', OFF)
  const found = await waysTo(env, tx, lies.source, reader)
  if (!found || found.ways.length === 0) throw new NoNumber('closed', CLOSED)
  const ways = found.ways.flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null ? [{ id: way.connectionId, state: way.state }] : []))
  const id = (ways.find(({ state }) => state === 'ready') ?? ways[0])?.id
  const row = id === undefined ? null : await connectionFor(tx, id, reader)
  if (!row) throw new NoNumber('other', `Only a Runtime of your agents reaches "${found.source.name}". Connect it under Settings, Databases, and it can be asked from here.`)
  const table = await tableOf(tx, row, lies)
  // the description has hidden columns too, so that the question is refused with the name of the column, and not with a fault of the map
  const described = table && describeTable({ ...table, hidden: {} }, row.system)
  if (!described) throw new NoNumber('not_complete', notReady(row) ?? NO_TABLE(row.name, lies.table))
  return { connection: row, table: described, isOwnRows: !seesWhole(row.rowRules, table, reader) }
}

export interface WrittenNumber extends Pick<NumberQuery, 'read'> {
  connection: NumberPlace['connection']
  statement: string
}
/** `today`: for a condition such as "older than 30 days", by the clock of the object. */
export function numberStatement({ number, object, checked, timeZone }: Pick<ReadNumber, 'object' | 'timeZone'> & { number?: Pick<PackageNumber, 'day'>; checked: Pick<CheckedNumber, 'formula' | 'where' | 'knownWhere'> }, { connection, table }: NumberPlace, days: NumberDays | null, today: string): WrittenNumber {
  const { system } = connection
  const over = { alias: 'f', fields: object.fields, table, clocks: { from: clockOf(connection) ?? 'UTC', to: timeZone } }
  try {
    const which = days === null ? {} : { days: { of: number!.day!, ...days } }
    const last = numberAtLastDays(checked, { key: object.key ?? [], fields: object.fields, title: object.title }, { today, ...which })
    const { text, values, read } = writeNumber(CHECKED_SQL[system], over, last, { today }, which)
    return { connection, statement: withValues(system, text, values), read }
  } catch (error) {
    if (error instanceof NotWritten || error instanceof NoLastTime) throw new NoNumber('not_complete', error.message)
    throw error
  }
}

const TOO_LATE: ReadonlySet<DataReason> = new Set(['time', 'too_large', 'too_many_at_once'])
/** As the source has it by now, and not as the map was written: a table or a column is gone. */
const GONE: ReadonlySet<DataReason> = new Set(['no_table', 'no_column'])
export const whyNoValue = (reason: DataReason | null): CompanyMapNoValue => {
  if (reason === null) return 'away'
  if (TOO_LATE.has(reason)) return 'too_long'
  if (GONE.has(reason)) return 'not_complete'
  const why = whyNoAnswer(reason)
  return why === 'limit' || why === 'away' || why === 'closed' ? why : 'other'
}

interface HowAsked { title: string; signal: AbortSignal; /** Whoever asks has only so much time, and it is over. */ isLate?: () => boolean; isForOthers?: boolean }
/** Asks it. The value as a text with all its digits, or null where no row counts. Throws `NoNumber` where the source gave no answer. */
export async function askNumber(env: DataEnv, reader: Reader, number: WrittenNumber, how: HowAsked): Promise<string | null> {
  const value = number.read(await askRow(env, reader, number, how))
  return value && written(value, DIGITS)
}
/** The one row that its statement gives: a value for each function of the formula, in their order. */
export async function askRow(env: DataEnv, reader: Reader, { connection, statement }: Pick<WrittenNumber, 'connection' | 'statement'>, { title, signal, isLate = () => false, isForOthers = false }: HowAsked): Promise<Array<string | null>> {
  const asked = await ask(env, {
    ...reader, connectionId: connection.id, questionId: Bun.randomUUIDv7(), workspaceId: null, sessionId: null, title: title.slice(0, DATA_LIMITS.titleChars), statement, isForOthers, waitsForPlaceMs: PLACE_MS,
  }, signal).catch((error: unknown) => {
    if (isLate()) throw new NoNumber('too_long', TOO_LONG)
    // it was closed for them a moment ago
    if (error instanceof ApiError && error.code === 'not_found') throw new NoNumber('closed', CLOSED)
    throw error
  })
  if (isLate()) throw new NoNumber('too_long', TOO_LONG)
  const { question: { reason, message }, answer } = asked
  const row = answer?.rows[0]
  if (!answer || !row) throw new NoNumber(whyNoValue(reason), message ?? 'The question was asked, and its answer was lost on the way. Ask once more.')
  return row.map((one) => (one === null ? null : String(one)))
}
