/**
 * WIS-5 (#2367): an answer of two questions, asked now with the rights of one person: for a card in a chat that is asked again, for a page that somebody opens, and for
 * a question that is asked by the clock. It goes the one way to a database (ask.ts), and the card is made by the same function as in a chat
 * (`@nexgile/shared/databases/answer`), so every number is one that the database gave.
 */
import type { OrgTx } from '@nexgile/db'
import { DATA_LIMITS, type DataAnswerCard, type DataAnswerLook, type DataNoAnswer, type DataReason, type DataRowRules } from '@nexgile/platform-client'
import { type AnswerNote, type AnswerSource, makeAnswer } from '@nexgile/shared/databases/answer'
import { ask, type Asked, type RowsPart } from './ask.ts'
import type { DataEnv } from './env.ts'
import { mapFor, meaningsOn } from '../company-map/notes/meanings.ts'
import type { KeptNote } from './notes.ts'
import { costOf } from './steps.ts'

export interface AskingAnswer {
  orgId: string
  connectionId: string
  userId: string
  manages: boolean
  /** ACR-5: it goes to others than this person, such as a channel. */
  isForOthers?: boolean
  /** USE-4: everybody who will read it, this person too (ask.ts). */
  readers?: readonly string[] | undefined
  title: string
  statement: string
  checkStatement: string | null
  look: DataAnswerLook
  noteIds: readonly string[]
  /** What was said of the numbers of before is not said of these. */
  isAgain: boolean
  /** ACR-9: nobody waits for it (turns.ts). */
  isProgram?: boolean
  /** The company has a map, and this is not out of it: the card says so. */
  isOutsideMap?: boolean
  /** The ids of both questions, when whoever asks has written them down before. */
  ids?: { asked: string; checked: string }
}
/** `hasChanged`: something that the question names is gone from the database since it was read last. `part`: of which tables only a part was read for the number. */
export type Answered = { card: DataAnswerCard; part: RowsPart[] } | { no: DataNoAnswer; reason: DataReason | null; hasChanged?: boolean }

/** So long a question waits for a place: the same page in several tabs is asked one after the other. */
const PLACE_MS = 25_000

const AWAY: ReadonlySet<DataReason> = new Set(['not_reachable', 'connection_lost', 'not_ready', 'time', 'too_many_at_once', 'stopped', 'hour', 'people_only'])
const LIMIT: ReadonlySet<DataReason> = new Set(['bytes', 'day', 'no_estimate', 'too_large'])
const CLOSED: ReadonlySet<DataReason> = new Set(['hidden_column', 'no_table', 'no_column', 'look_at_view', 'lost_rule', 'no_right', 'rows_not_set', 'rows_no_value', 'rows_nobody', 'rows_others_read', 'rows_own_account'])
export const whyNoAnswer = (reason: DataReason | null): DataNoAnswer['why'] => (reason === null ? 'other' : AWAY.has(reason) ? 'away' : LIMIT.has(reason) ? 'limit' : CLOSED.has(reason) ? 'closed' : 'other')

export const NO_NUMBER = { no_rows: 'The database was asked and gave no row this time, so there is no number.', no_value: 'The database was asked and has no value for this now: for example there is nothing to add up, or nothing to divide by.' } as const
const LOST = 'The question was asked, and its answer was lost on the way. Ask once more.'

const sourceOf = ({ question, answer, behind }: Asked, manages: boolean, isOutsideMap = false): AnswerSource | null => {
  const { statedBytes, readBytes, usd } = costOf(question, manages)
  return answer && {
    id: question.id, connection: question.connectionName, statement: question.statement, at: question.at.toISOString(), tables: question.tables, bytes: readBytes ?? statedBytes, usd, rows: answer, ...(isOutsideMap && { outsideMap: true }), ...(behind !== undefined && { behind }),
  }
}

/** Why what the company map says about this gives no answer now. */
export const noAnswerNow = (note: KeptNote | undefined): DataNoAnswer | null =>
  note?.stopped === undefined ? null : { why: 'stopped', message: `“${note.term ?? `${note.schema}.${note.table}`}”: ${note.stopped}`.slice(0, 2_000) }

/**
 * The notes that an answer went by, in the words and with the writers of today. One that is gone, or that is about a table that may not be seen any more, is left out. `stopped` (CMP-8): why one of
 * them gives no answer now, such as a number of the company map whose column is gone. Then there is no number to show.
 */
export async function notesNow(tx: OrgTx, env: Pick<DataEnv, 'mapIsOn' | 'now'>, { connectionId, userId, readers }: { /** Of an answer over several sources all that this person may ask. */ connectionId: string | readonly string[]; userId: string; readers?: readonly string[] | undefined }, ids: readonly string[]): Promise<{ notes: Array<AnswerNote & { id: string }>; stopped: DataNoAnswer | null }> {
  if (ids.length === 0) return { notes: [], stopped: null }
  // CMP-6: what stands in the company map is said as it stands there, also where the answer went by the note that became it
  const map = await mapFor(tx, env.mapIsOn(tx.orgId), userId, env.now(), readers)
  const said = (await Promise.all([connectionId].flat().map((id) => meaningsOn(tx, map, id)))).flat()
  const now = new Map(said.flatMap((note) => [note.id, ...(note.of ?? [])].map((id) => [id, note] as const)))
  const notes = [...new Map(ids.flatMap((id) => now.get(id) ?? []).map((note) => [note.id, note])).values()]
  return {
    notes: notes.map(({ id, term, schema, table, note, person, entry }) => ({ id, about: term ?? `${schema}.${table}`, note, by: person, ...(entry !== undefined && { entry }) })),
    stopped: noAnswerNow(notes.find((note) => note.stopped !== undefined)),
  }
}

/**
 * ACR-5: what the agent said about the numbers of whoever kept a page (where a change comes from, why two ways differ, until when there is data) is about their rows. Whoever gets other rows
 * gets the question without it. `rules`, `keptRules`: the digests of `rulesOf` (ask.ts) for whoever looks, and for whoever kept the numbers.
 */
export const lookFor = (look: DataAnswerLook, { rowRules, rules, keptRules }: { /** Not there: of several sources. */ rowRules?: DataRowRules; rules: string | null; keptRules: string }): DataAnswerLook =>
  rowRules?.by === 'everyone' || rules === keptRules ? look : { ...look, why: null, because: null, dataUntil: null }

/** Throws `not_found` when the connection is not open for the person. */
export async function askForAnswer(env: DataEnv, asking: AskingAnswer, signal: AbortSignal): Promise<Answered> {
  const { orgId, connectionId, userId, manages, isForOthers = false, readers, look } = asking
  const { asked = Bun.randomUUIDv7(), checked = Bun.randomUUIDv7() } = asking.ids ?? {}
  const notesOf = () => env.db.withOrg(orgId, (tx) => notesNow(tx, env, { connectionId, userId, readers }, asking.noteIds), { name: 'data.answer_notes' })
  // CMP-8: the source is not asked for a number that nobody gets
  const { stopped } = await notesOf()
  if (stopped) return { no: stopped, reason: null }
  const one = (questionId: string, statement: string, title: string) => ask(env, { orgId, connectionId, questionId, userId, manages, isForOthers, ...(readers && { readers }), workspaceId: null, sessionId: null, title: title.slice(0, DATA_LIMITS.titleChars), statement, waitsForPlaceMs: PLACE_MS, isProgram: asking.isProgram }, signal)
  // both end before anything is thrown: a question that goes on alone would be waited for by nobody
  const [first, second] = await Promise.allSettled([one(asked, asking.statement, asking.title), asking.checkStatement === null ? null : one(checked, asking.checkStatement, `${asking.title.slice(0, DATA_LIMITS.titleChars - 14)} (second way)`)])
  if (first.status === 'rejected') throw first.reason
  if (second.status === 'rejected') throw second.reason
  // what the source itself said comes first. That the other one was not asked any more is only what follows from it
  for (const answered of first.value.hadNoTurn ? [second.value, first.value] : [first.value, second.value]) {
    if (!answered || answered.question.state === 'ok') continue
    const { reason, message } = answered.question
    // a column was there when somebody kept this question. A table can also be one that nobody may ask any more
    const why = answered.hasChanged || reason === 'no_column' ? 'changed' : whyNoAnswer(reason)
    return { no: { why, message: message ?? '' }, reason, ...(answered.hasChanged && { hasChanged: true }) }
  }
  const [source, check] = [sourceOf(first.value, manages && !readers, asking.isOutsideMap), second.value === null ? null : sourceOf(second.value, manages && !readers)]
  if (source === null || (second.value !== null && check === null)) return { no: { why: 'away', message: LOST }, reason: 'connection_lost' }
  const { notes, stopped: isStoppedNow } = await notesOf()
  if (isStoppedNow) return { no: isStoppedNow, reason: null }
  const made = makeAnswer({ look, asked: source, checked: check, notes, isAgain: asking.isAgain })
  if ('problem' in made) return { no: made.code ? { why: made.code, message: NO_NUMBER[made.code] } : { why: 'other', message: made.problem.slice(0, 2_000) }, reason: null }
  return { card: made.card as DataAnswerCard, part: first.value.part ?? [] }
}
