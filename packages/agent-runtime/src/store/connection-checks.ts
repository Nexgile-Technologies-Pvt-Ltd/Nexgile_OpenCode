/**
 * The last check of each ready connection with its account (RDY-3, #2129), and what is still there of the ones before. Whoever works on one says it again
 * and again. When it says nothing any more, another program goes on, and the first one writes nothing after that.
 */
import type { JsonObject } from '../contracts/index.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { saveableJson } from './saveable.ts'

/** `leaving`: it only takes away what it has made. */
export type CheckingState = 'open' | 'leaving' | 'done' | 'stopped' | 'failed'
export type CheckingWhat = 'reads' | 'changes'

export interface ConnectionCheckRow extends Encrypted {
  connection: string
  id: string
  app: string
  /** A digest of the settings. */
  of: string
  what: CheckingWhat
  lasts: boolean
  by: string
  at: Date
  state: CheckingState
  why: string | null
  isStopAsked: boolean
  report: JsonObject | null
  question: JsonObject | null
  answer: JsonObject | null
  endedAt: Date | null
  triedAt: Date | null
  triedOf: string | null
  /** With this one. */
  takes: number
}
interface Raw extends Omit<ConnectionCheckRow, 'report' | 'question' | 'answer'> {
  report: string | null
  question: string | null
  answer: string | null
}
const jsonIn = (text: string | null): JsonObject | null => (text === null ? null : (JSON.parse(text) as JsonObject))
const toRow = ({ report, question, answer, ciphertext, ...row }: Raw): ConnectionCheckRow => ({ ...row, report: jsonIn(report), question: jsonIn(question), answer: jsonIn(answer), ciphertext: new Uint8Array(ciphertext) })
const jsonOf = (value: JsonObject | null): string | null => (value === null ? null : saveableJson(value))

const columnsOf = (tx: AreaTx) => partOf(tx)`
  c.connection, c.id::text as id, c.app, c.checked_what as "of", c.what, c.lasts, c.asked_by as "by", c.asked_at as "at", c.state, c.why, c.is_stop_asked as "isStopAsked", c.report::text as report, c.question::text as question,
  c.answer::text as answer, c.ciphertext, c.key_id as "keyId", c.ended_at as "endedAt", c.tried_at as "triedAt", c.tried_what as "triedOf", c.takes`

export async function getConnectionCheck(tx: AreaTx, connection: string): Promise<ConnectionCheckRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columnsOf(tx)} from connection_checks c where c.area_id = ${tx.area} and c.connection = ${connection}`)
  return row && toRow(row)
}
/** The same for whoever writes it in this transaction: nobody else changes it until then. */
export async function holdConnectionCheck(tx: AreaTx, connection: string): Promise<ConnectionCheckRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columnsOf(tx)} from connection_checks c where c.area_id = ${tx.area} and c.connection = ${connection} for update`)
  return row && toRow(row)
}

/** Takes the place of the last one, whose end stays as long as this one has none. False: one is at work, or the connection is gone. */
export async function beginConnectionCheck(tx: AreaTx, { connection, id, app, of, what, lasts, by, at, ciphertext, keyId }: Pick<ConnectionCheckRow, 'connection' | 'id' | 'app' | 'of' | 'what' | 'lasts' | 'by' | 'at' | 'ciphertext' | 'keyId'>): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into connection_checks as c (area_id, connection, id, app, checked_what, what, lasts, asked_by, asked_at, state, ciphertext, key_id)
    select area_id, name, ${id}::uuid, ${app}, ${of}, ${what}, ${lasts}, ${by}, ${at}, 'open', ${ciphertext}, ${keyId} from connections where area_id = ${tx.area} and name = ${connection}
    on conflict (area_id, connection) do update set
      id = excluded.id, app = excluded.app, checked_what = excluded.checked_what, what = excluded.what, lasts = excluded.lasts, asked_by = excluded.asked_by, asked_at = excluded.asked_at, state = 'open', why = null, is_stop_asked = false,
      report = null, question = null, answer = null, ciphertext = excluded.ciphertext, key_id = excluded.key_id, ended_at = null, held_by = null, held_until = null, takes = 0
    where c.state not in ('open', 'leaving') returning connection`).length > 0
}

/** For `holder` until `until`. Null: it is over, or another program has it. */
export async function takeConnectionCheck(tx: AreaTx, connection: string, holder: string, { now, until }: { now: Date; until: Date }): Promise<ConnectionCheckRow | null> {
  const row = one(await sqlOf(tx)<Raw>`
    update connection_checks c set held_by = ${holder}, held_until = ${until}, takes = c.takes + 1, question = null, answer = null
    where c.area_id = ${tx.area} and c.connection = ${connection} and c.state in ('open', 'leaving') and (c.held_until is null or c.held_until <= ${now}) returning ${columnsOf(tx)}`)
  return row && toRow(row)
}

/** A program works on a check of this connection now. */
export async function isConnectionCheckAtWork(tx: AreaTx, connection: string, now: Date): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from connection_checks where area_id = ${tx.area} and connection = ${connection} and state in ('open', 'leaving') and held_by is not null and held_until > ${now}`).length > 0
}

/** Whoever works on it, and on which one. */
export interface CheckHolder {
  connection: string
  id: string
  holder: string
}
const heldBy = (tx: AreaTx, { connection, id, holder }: CheckHolder) => partOf(tx)`c.area_id = ${tx.area} and c.connection = ${connection} and c.id = ${id}::uuid and c.held_by = ${holder} and c.state in ('open', 'leaving')`

/** Somebody works on it still, and `now` is what stands: null when nothing is new. Gives what people have said meanwhile. Null: it belongs to another program, or it is over or gone. */
export async function saveConnectionCheck(tx: AreaTx, by: CheckHolder, now: Pick<ConnectionCheckRow, 'report' | 'question' | 'ciphertext' | 'keyId'> | null, until: Date): Promise<Pick<ConnectionCheckRow, 'isStopAsked' | 'answer'> | null> {
  const news = now === null ? partOf(tx)`` : partOf(tx)`report = ${jsonOf(now.report)}::text::json, question = ${jsonOf(now.question)}::text::json, ciphertext = ${now.ciphertext}, key_id = ${now.keyId},`
  const row = one(await sqlOf(tx)<{ isStopAsked: boolean; answer: string | null }>`
    update connection_checks c set ${news} held_until = ${until} where ${heldBy(tx, by)} returning c.is_stop_asked as "isStopAsked", c.answer::text as answer`)
  return row && { isStopAsked: row.isStopAsked, answer: jsonIn(row.answer) }
}

/** This program does nothing with it any more. Nobody takes it before `until`. `isLate`: it had trouble with it, and that counts as one try. */
export async function letGoConnectionCheck(tx: AreaTx, by: CheckHolder, until: Date | null, isLate = false): Promise<void> {
  await sqlOf(tx)`update connection_checks c set held_by = null, held_until = ${until}, takes = greatest(0, c.takes - ${isLate ? 0 : 1}::int), question = null where ${heldBy(tx, by)}`
}

/** `leaving`: what it has made is taken away as soon as that is possible. `isTried`: it came to its end with this account. False: it belongs to another program. */
export async function endConnectionCheck(tx: AreaTx, by: CheckHolder, { state, why, report, ciphertext, keyId, isTried }: Pick<ConnectionCheckRow, 'why' | 'report' | 'ciphertext' | 'keyId'> & { state: Exclude<CheckingState, 'open'>; isTried: boolean }, at: Date, until: Date | null = null): Promise<boolean> {
  return (await sqlOf(tx)`
    update connection_checks c set state = ${state}, why = ${why}, report = ${jsonOf(report)}::text::json, question = null, answer = null, ciphertext = ${ciphertext}, key_id = ${keyId}, held_by = null, held_until = ${until}, takes = 0,
      ended_at = case when ${state}::text <> 'leaving' then ${at}::timestamptz end, tried_at = case when ${isTried}::boolean then ${at}::timestamptz else c.tried_at end, tried_what = case when ${isTried}::boolean then c.checked_what else c.tried_what end
    where ${heldBy(tx, by)} returning c.connection`).length > 0
}

/** False: it is over already, or it is another one. */
export async function stopConnectionCheck(tx: AreaTx, connection: string, id: string): Promise<boolean> {
  return (await sqlOf(tx)`update connection_checks set is_stop_asked = true where area_id = ${tx.area} and connection = ${connection} and id = ${id}::uuid and state = 'open' returning connection`).length > 0
}

/** Tries once more to take away what the last check has left. Its report stays. False: it is not over, or it is another one. */
export async function cleanUpConnectionCheck(tx: AreaTx, connection: string, id: string): Promise<boolean> {
  return (await sqlOf(tx)`
    update connection_checks set state = 'leaving', ended_at = null, is_stop_asked = false, held_until = null, takes = 0
    where area_id = ${tx.area} and connection = ${connection} and id = ${id}::uuid and state in ('done', 'stopped', 'failed') returning connection`).length > 0
}

/** What somebody says to the question with this number. The first answer counts. False: it is not open any more. */
export async function answerConnectionCheck(tx: AreaTx, connection: string, id: string, { question, does }: { question: number; does: boolean }): Promise<boolean> {
  return (await sqlOf(tx)`
    update connection_checks set answer = ${JSON.stringify({ question, does })}::text::json
    where area_id = ${tx.area} and connection = ${connection} and id = ${id}::uuid and state = 'open' and (question ->> 'number')::int = ${question} and (answer ->> 'question')::int is distinct from ${question} returning connection`).length > 0
}

/** When the last check of each connection came to its end, and with which settings. */
export async function listConnectionsTried(tx: AreaTx): Promise<Array<{ connection: string; of: string; at: Date }>> {
  return all(await sqlOf(tx)<{ connection: string; of: string; at: Date }>`select connection, tried_what as "of", tried_at as at from connection_checks where area_id = ${tx.area} and tried_at is not null order by connection`)
}

// --- Another key ----------------------------------------------------------------------------------------------------------------------------

export type EncryptedCheck = Encrypted & Pick<ConnectionCheckRow, 'connection'>

export async function takeEncryptedChecks(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: string | null }): Promise<EncryptedCheck[]> {
  const rows = await sqlOf(tx)<EncryptedCheck>`
    select connection, ciphertext, key_id as "keyId" from connection_checks
    where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and connection > ${after ?? ''} order by connection limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putCheckKey(tx: AreaTx, { connection, ciphertext, keyId }: EncryptedCheck): Promise<void> {
  await sqlOf(tx)`update connection_checks set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and connection = ${connection}`
}
