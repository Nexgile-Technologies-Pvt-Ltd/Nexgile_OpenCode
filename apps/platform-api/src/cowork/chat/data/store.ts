/** USE-4 (#2468): the questions for a number among the messages of the bot (`cowork_chat_messages` of the kind `data`). Nothing of an answer is in them. */
import type { OrgTx } from '@nexgile/db'
import { CHAT_DATA_LIMITS } from '@nexgile/platform-client'
import type { MessageRow } from '../store.ts'
import type { DataContent } from './words.ts'

const DAY_MS = 24 * 60 * 60_000
export interface DataMessage extends Pick<MessageRow, 'id' | 'programId' | 'place' | 'accountId' | 'createdAt' | 'sent' | 'version'> {
  content: DataContent
}
const COLUMNS = (tx: OrgTx) => tx.fragment`m.id, m.program_id as "programId", m.place, m.account_id as "accountId", m.created_at as "createdAt", m.sent, m.version, m.content`

/** The newest one of a place. `since`: not an older one. */
export async function lastDataIn(tx: OrgTx, programId: string, places: readonly string[], since: Date | null): Promise<DataMessage | null> {
  const [row] = await tx.named('cowork_chat.data_last')<DataMessage>`
    select ${COLUMNS(tx)} from cowork_chat_messages m
    where m.org_id = ${tx.orgId} and m.program_id = ${programId} and m.kind = 'data' and m.content is not null and m.place in (select jsonb_array_elements_text(${JSON.stringify(places)}::text::jsonb))
      and (${since}::timestamptz is null or m.created_at >= ${since}) order by m.position desc limit 1`
  return row ? { ...row } : null
}

/** Whether this question was asked with somebody's own rights a moment ago: a button that is pressed twice asks once. */
export async function askedAlone(tx: OrgTx, { of, personId, since }: { of: string; personId: string; since: Date }): Promise<boolean> {
  const rows = await tx.named('cowork_chat.data_alone')`
    select 1 from cowork_chat_messages m where m.org_id = ${tx.orgId} and m.kind = 'data' and m.created_at >= ${since} and m.content->>'of' = ${of} and m.content->>'personId' = ${personId} limit 1`
  return rows.length > 0
}

/**
 * Whether one more may be asked: so many of a channel and of a person in 24 hours, whoever of them is first. Two at the same moment are counted one after the other. A question that
 * goes on to the person alone is no second one of the channel.
 */
export async function dataFull(tx: OrgTx, { roomId, personId, at }: { roomId: string | null; personId: string; at: Date }): Promise<'room' | 'person' | null> {
  await tx.named('cowork_chat.data_lock')`select pg_advisory_xact_lock(hashtextextended(${`cowork_chat.data:${tx.orgId}`}, 0))`
  const [row] = await tx.named('cowork_chat.data_count')<{ room: number; person: number }>`
    select count(*) filter (where m.content->>'to' = 'all' and m.content->>'roomId' = ${roomId})::int as room, count(*) filter (where m.content->>'personId' = ${personId})::int as person
    from cowork_chat_messages m where m.org_id = ${tx.orgId} and m.kind = 'data' and m.created_at > ${new Date(at.getTime() - DAY_MS)}`
  return roomId !== null && row!.room >= CHAT_DATA_LIMITS.roomDay ? 'room' : row!.person >= CHAT_DATA_LIMITS.personDay ? 'person' : null
}

/** A process answers it. `held`: another one does. Null: nobody has to. */
export async function takeData(tx: OrgTx, id: string, worker: string, now: Date, until: Date): Promise<DataMessage | 'held' | null> {
  const [row] = await tx.named('cowork_chat.data_take')<DataMessage & { heldBy: string | null; heldUntil: Date | null; isDue: boolean }>`
    select ${COLUMNS(tx)}, m.held_by as "heldBy", m.held_until as "heldUntil", m.due_at is not null as "isDue" from cowork_chat_messages m where m.org_id = ${tx.orgId} and m.id = ${id} and m.kind = 'data' and m.content is not null for update`
  if (!row || row.content.end !== null || row.sent.length === 0) return null
  // it is being sent, and whoever sends it asks for it again
  if (row.isDue) return null
  if (row.heldBy !== null && row.heldBy !== worker && row.heldUntil !== null && row.heldUntil > now) return 'held'
  await tx.named('cowork_chat.data_hold')`update cowork_chat_messages set held_by = ${worker}, held_until = ${until} where org_id = ${tx.orgId} and id = ${id}`
  return { ...row }
}

/** What became of it. `isSent`: it stands in the chat already, and nobody makes it again: the message keeps the mark of something that nobody can make. False: another process has it. */
export async function endData(tx: OrgTx, id: string, worker: string, content: DataContent, o: { isSent: boolean; sentId?: string; at: Date }): Promise<boolean> {
  const sent = o.isSent && o.sentId !== undefined ? JSON.stringify([{ id: o.sentId, digest: crypto.randomUUID() }]) : null
  const rows = await tx.named('cowork_chat.data_end')`
    update cowork_chat_messages set content = ${JSON.stringify(content).replaceAll('\\u0000', '')}::text::jsonb, held_by = null, held_until = null, tries = 0, version = version + 1, sent = coalesce(${sent}::text::jsonb, sent),
      sent_version = case when ${o.isSent} then version + 1 else sent_version end, sent_at = ${o.at}, due_at = case when ${o.isSent} then null else ${o.at}::timestamptz end
    where org_id = ${tx.orgId} and id = ${id} and held_by = ${worker} returning id`
  return rows.length > 0
}
