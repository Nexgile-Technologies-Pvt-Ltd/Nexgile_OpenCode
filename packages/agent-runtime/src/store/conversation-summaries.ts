/**
 * Summaries of the older messages of a conversation (CHT-5). Each goes on from the one before or corrects it, and those before stay. Encrypted with
 * the key of the case before they come here. Every function that writes holds the conversation first, as everywhere.
 */
import { all, one, type AreaTx, partOf, sqlOf } from './internal.ts'

export interface NewSummary {
  conversationId: string
  /** For answers that others read too: a line of its own, in which nothing stands that is for the person alone. */
  isForAll: boolean
  /** The newest one, which it goes on from or corrects. Null: there is none. */
  basedOn: number | null
  upTo: number
  waiting: readonly number[]
  /** How many messages of the person are in it. */
  messages: number
  by: 'agent' | 'person'
  isCorrected: boolean
  /** For whose answer it was made. Of a correction: that of the one that it corrects. Its text is bound to it. */
  runId: string
  body: Uint8Array
  rests: readonly string[]
  at: Date
  oldestAt: Date
}

export interface SummaryRow extends Omit<NewSummary, 'at'> {
  number: number
  madeAt: Date
}

type Raw = Omit<SummaryRow, 'waiting' | 'rests'> & { waiting: string; rests: string }
const toSummary = ({ body, waiting, rests, ...row }: Raw): SummaryRow => ({ ...row, body: new Uint8Array(body), waiting: JSON.parse(waiting) as number[], rests: JSON.parse(rests) as string[] })

const columns = (tx: AreaTx) => partOf(tx)`
  s.conversation_id as "conversationId", s.number, s.is_for_all as "isForAll", s.based_on as "basedOn", s.up_to as "upTo", s.waiting::text as waiting, s.messages, s.made_by as "by", s.is_corrected as "isCorrected", s.run_id as "runId",
  s.body, s.rests::text as rests, s.made_at as "madeAt", s.oldest_at as "oldestAt"`

/** The one that counts now. */
export async function newestSummary(tx: AreaTx, conversationId: string, isForAll: boolean): Promise<SummaryRow | null> {
  const row = one(await sqlOf(tx)<Raw>`
    select ${columns(tx)} from conversation_summaries s where s.area_id = ${tx.area} and s.conversation_id = ${conversationId} and s.is_for_all = ${isForAll} order by s.number desc limit 1`)
  return row && toSummary(row)
}

export async function getSummary(tx: AreaTx, conversationId: string, number: number): Promise<SummaryRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from conversation_summaries s where s.area_id = ${tx.area} and s.conversation_id = ${conversationId} and s.number = ${number}`)
  return row && toSummary(row)
}

/** All that are still there, the oldest first. */
export async function listSummaries(tx: AreaTx, conversationId: string): Promise<SummaryRow[]> {
  return all(await sqlOf(tx)<Raw>`select ${columns(tx)} from conversation_summaries s where s.area_id = ${tx.area} and s.conversation_id = ${conversationId} order by s.number`).map(toSummary)
}

/** Those that are bound to this run, for whoever copies or looks for what is kept of a person. */
export async function listSummariesOfRun(tx: AreaTx, runId: string): Promise<Array<SummaryRow & { personId: string }>> {
  const rows = await sqlOf(tx)<Raw & { personId: string }>`
    select ${columns(tx)}, c.person_id as "personId" from conversation_summaries s join conversations c on c.area_id = s.area_id and c.id = s.conversation_id where s.area_id = ${tx.area} and s.run_id = ${runId} order by s.number`
  return all(rows).map(({ personId, ...row }) => ({ ...toSummary(row), personId }))
}

/**
 * Keeps a summary, when the one that it goes on from is still the newest. Gives the row that counts: a run keeps one, so the second time it gets the
 * first. Null: another one is newer, or the conversation takes nothing any more.
 */
export async function addSummary(tx: AreaTx, summary: NewSummary): Promise<SummaryRow | null> {
  const sql = sqlOf(tx)
  const { conversationId, isForAll, basedOn, upTo, waiting, messages, by, isCorrected, runId, body, rests, at, oldestAt } = summary
  const [held] = await sql<{ state: string }>`select state from conversations where area_id = ${tx.area} and id = ${conversationId} for update`
  if (!held || held.state === 'deleting') return null
  if (by === 'agent') {
    const [kept] = await sql<{ number: number }>`select number from conversation_summaries where area_id = ${tx.area} and run_id = ${runId} and made_by = 'agent'`
    if (kept) return getSummary(tx, conversationId, kept.number)
  }
  const [last] = await sql<{ number: number | null; newest: number | null }>`
    select max(number) as number, max(number) filter (where is_for_all = ${isForAll}) as newest from conversation_summaries where area_id = ${tx.area} and conversation_id = ${conversationId}`
  if (last!.newest !== basedOn) return null
  const number = (last!.number ?? 0) + 1
  await sql`
    insert into conversation_summaries (area_id, conversation_id, number, is_for_all, based_on, up_to, waiting, messages, made_by, is_corrected, run_id, body, rests, made_at, oldest_at)
    values (${tx.area}, ${conversationId}, ${number}, ${isForAll}, ${basedOn}, ${upTo}, ${JSON.stringify(waiting)}::text::jsonb, ${messages}, ${by}, ${isCorrected}, ${runId}, ${body}, ${JSON.stringify(rests)}::text::jsonb, ${at}, ${oldestAt})`
  return getSummary(tx, conversationId, number)
}

/** Those in which something stands that was written before this moment, of conversations in which nobody works on an answer. `isNewest`: it counts, and what is newer in it stays. */
export async function listOldSummaries(tx: AreaTx, before: Date, limit = 100): Promise<Array<Pick<SummaryRow, 'conversationId' | 'number' | 'isForAll'> & { isNewest: boolean }>> {
  return all(await sqlOf(tx)<Pick<SummaryRow, 'conversationId' | 'number' | 'isForAll'> & { isNewest: boolean }>`
    select s.conversation_id as "conversationId", s.number, s.is_for_all as "isForAll",
      not exists (select 1 from conversation_summaries n where n.area_id = s.area_id and n.conversation_id = s.conversation_id and n.is_for_all = s.is_for_all and n.number > s.number) as "isNewest"
    from conversation_summaries s join conversations c on c.area_id = s.area_id and c.id = s.conversation_id
    where s.area_id = ${tx.area} and s.oldest_at < ${before} and c.state <> 'deleting' and not case_is_held(c.area_id, c.case_id) and not exists (select 1 from runs r where r.area_id = c.area_id and r.case_id = c.case_id and r.ended_at is null) order by s.oldest_at, s.conversation_id, s.number limit ${limit}`)
}

/** Writes the same summary without what is too old. The caller holds the conversation. */
export async function shortenSummary(tx: AreaTx, { conversationId, number }: Pick<SummaryRow, 'conversationId' | 'number'>, { body, oldestAt }: Pick<SummaryRow, 'body' | 'oldestAt'>): Promise<void> {
  await sqlOf(tx)`update conversation_summaries set body = ${body}, oldest_at = ${oldestAt} where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${number}`
}

export async function deleteSummary(tx: AreaTx, { conversationId, number }: Pick<SummaryRow, 'conversationId' | 'number'>): Promise<void> {
  await sqlOf(tx)`delete from conversation_summaries where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${number}`
}
