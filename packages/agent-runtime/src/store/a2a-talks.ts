/**
 * The tasks that agents of other platforms have taken from our runs (OPN-3), and the runs that wait for them, so that a run finds its task again after
 * days and after a restart. Never what was said: that is asked for again.
 */
import type { A2aBinding, A2aVersion, CardAddress } from '@nexgile/agent-spec/a2a'
import { all, partOf, sqlOf, type AdminTx, type AreaTx } from './internal.ts'

/**
 * - `sending`: a text of ours is on its way, and nobody knows yet whether it arrived
 * - `at_work`: the other agent works on it
 * - `asks`: it wants to know something first
 * - `over`: it is done, or it will not do it
 */
export type TalkState = 'sending' | 'at_work' | 'asks' | 'over'

export interface TalkAddress extends Pick<CardAddress, 'url' | 'tenant'> {
  binding: A2aBinding
  version: A2aVersion
}

export interface Talk {
  id: string
  connection: string
  skill: string
  /** The name on the card. */
  agent: string
  runId: string
  /** What waits for it: `workOf` a read, or the number of an attempt. */
  work: string
  state: TalkState
  /** Which of our texts was the last one: 1 is the first. */
  turn: number
  messageId: string
  taskId: string | null
  contextId: string | null
  /** The mark of the last question that it has asked: `Task.mark` of the connector. */
  question: string | null
  address: TalkAddress
  /** After this the task is given up. */
  endsAt: Date
  /** We do not wait for it any more: it took too long, or its run is over. */
  isGivenUp: boolean
}
export type NewTalk = Pick<Talk, 'id' | 'connection' | 'skill' | 'agent' | 'runId' | 'work' | 'messageId' | 'address' | 'endsAt'> & {
  /** By which a call of the other agent is known. Null: it does not call. */
  callBackDigest: string | null
  isWrite: boolean
}

/** For what a run waits: another text of ours in the same talk is waited for anew. Also the number of a question, for whoever answers it. */
export const waitOf = ({ id, turn }: Pick<Talk, 'id' | 'turn'>): string => `${id}.${turn}`
export const talkOf = (wait: string): { id: string; turn: number } | null => {
  const [, id, turn] = /^([\w-]{1,100})\.(\d{1,4})$/.exec(wait) ?? []
  return id === undefined ? null : { id, turn: Number(turn) }
}

type Named = Pick<Talk, 'id' | 'turn'>
export type TalkRow = Omit<Talk, 'address'> & { address: string }

/** The names stand with their table, because one of the queries holds two that have an `id`. */
export const talkColumns = (tx: AreaTx | AdminTx) => partOf(tx)`
  t.id, t.connection, t.skill, t.agent, t.run_id as "runId", t.work, t.state, t.turn, t.message_id as "messageId", t.task_id as "taskId", t.context_id as "contextId", t.question, t.address::text as address, t.ends_at as "endsAt",
  t.is_given_up as "isGivenUp"`
export const toTalk = (row: TalkRow): Talk => ({ ...row, address: JSON.parse(row.address) as Talk['address'] })
const first = (rows: readonly TalkRow[]): Talk | null => (rows[0] ? toTalk(rows[0]) : null)

/** A question may stay open for days. So often somebody looks whether its run still wants the task. */
const LOOK_AT_OPEN_MS = 3_600_000

export async function getTalk(tx: AreaTx, id: string): Promise<Talk | null> {
  return first(await sqlOf(tx)<TalkRow>`select ${talkColumns(tx)} from a2a_talks t where area_id = ${tx.area} and id = ${id}`)
}

export async function getTalkOfWork(tx: AreaTx, work: string): Promise<Talk | null> {
  return first(await sqlOf(tx)<TalkRow>`select ${talkColumns(tx)} from a2a_talks t where area_id = ${tx.area} and work = ${work}`)
}

/** When the same work has one already, that one comes back. */
export async function beginTalk(tx: AreaTx, talk: NewTalk, at: Date): Promise<{ talk: Talk; isNew: boolean }> {
  const { id, connection, skill, agent, runId, work, messageId, address, endsAt, callBackDigest, isWrite } = talk
  const made = first(
    await sqlOf(tx)<TalkRow>`
      insert into a2a_talks as t (area_id, id, connection, skill, agent, run_id, work, is_write, state, message_id, address, call_back_digest, begun_at, changed_at, ends_at, look_at)
      values (${tx.area}, ${id}, ${connection}, ${skill}, ${agent}, ${runId}, ${work}, ${isWrite}, 'sending', ${messageId}, ${JSON.stringify(address)}::text::json, ${callBackDigest}, ${at}, ${at}, ${endsAt},
        ${new Date(at.getTime() + LOOK_AT_OPEN_MS)})
      on conflict (area_id, work) do nothing returning ${talkColumns(tx)}`,
  )
  return made ? { talk: made, isNew: true } : { talk: (await getTalkOfWork(tx, work))!, isNew: false }
}

/** An answer of ours is about to leave. Null: this run has no such question open. */
export async function answerTalk(tx: AreaTx, { id, turn }: Named, by: { runId: string; work: string; messageId: string }, at: Date): Promise<Talk | null> {
  return first(
    await sqlOf(tx)<TalkRow>`
      update a2a_talks t set state = 'sending', turn = turn + 1, work = ${by.work}, message_id = ${by.messageId}, changed_at = ${at}, looks = 0, silences = 0, look_at = ${new Date(at.getTime() + LOOK_AT_OPEN_MS)}
      where area_id = ${tx.area} and id = ${id} and turn = ${turn} and state = 'asks' and run_id = ${by.runId} returning ${talkColumns(tx)}`,
  )
}

/** What came of the last text. One that is over stays so. False: it has gone on meanwhile, and nothing was changed. */
export async function talkBecame(tx: AreaTx, { id, turn }: Named, now: { state: Exclude<TalkState, 'sending'>; taskId: string | null; contextId: string | null; lookInMs?: number; question?: string | null }, at: Date): Promise<boolean> {
  const { state, taskId, contextId, lookInMs = 0, question = null } = now
  const sql = sqlOf(tx)
  // A statement sees only what was there when it began. So whoever begins to wait while this one waits for the row is seen by the next one
  await sql`select id from a2a_talks where area_id = ${tx.area} and id = ${id} for update`
  // whoever waits is told by the next look, also when this program ends before it can do so. An action in the ledger waits without a row here
  const [row] = await sql<{ id: string }>`
    update a2a_talks t set state = ${state}, task_id = ${taskId}, context_id = ${contextId}, question = coalesce(${question}, question), changed_at = ${at}, looks = 0, silences = 0,
      look_at = case when ${state} = 'at_work' then ${new Date(at.getTime() + lookInMs)}::timestamptz
        when is_write or exists (select 1 from a2a_waits w where w.area_id = t.area_id and w.talk_id = t.id) then ${at}::timestamptz
        when ${state} = 'asks' then ${new Date(at.getTime() + LOOK_AT_OPEN_MS)}::timestamptz end
    where area_id = ${tx.area} and id = ${id} and turn = ${turn} and state <> 'over' returning id`
  return row !== undefined
}

/** Nothing is new. `isSilent`: the other agent did not answer. */
export async function talkLooked(tx: AreaTx, { id, turn, state }: Pick<Talk, 'id' | 'turn' | 'state'>, { lookAt, isSilent }: { lookAt: Date; isSilent: boolean }): Promise<void> {
  await sqlOf(tx)`
    update a2a_talks set looks = looks + 1, silences = case when ${isSilent} then silences + 1 else 0 end, look_at = ${lookAt} where area_id = ${tx.area} and id = ${id} and turn = ${turn} and state = ${state} and state <> 'over'`
}

/** Somebody looks at once: the other agent has called. False: nobody waits for this task, or its word is another one. */
export async function lookAtTalkNow(tx: AreaTx, id: string, callBackDigest: string, at: Date): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ id: string }>`
    update a2a_talks set look_at = ${at} where area_id = ${tx.area} and id = ${id} and call_back_digest = ${callBackDigest} and state <> 'over' returning id`
  return row !== undefined
}

/** It took longer than the connection waits, or nobody wants it any more. */
export async function giveUpTalk(tx: AreaTx, { id, turn }: Named, at: Date): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ id: string }>`
    update a2a_talks set state = 'over', is_given_up = true, changed_at = ${at}, look_at = ${at} where area_id = ${tx.area} and id = ${id} and turn = ${turn} and state <> 'over' returning id`
  return row !== undefined
}

export async function forgetTalk(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from a2a_talks where area_id = ${tx.area} and id = ${id}`
}

/**
 * Whether the other agent works on this turn now. The task cannot go on before this transaction ends, so whoever writes down here that something
 * waits for it is not missed.
 */
export async function holdWorkingTalk(tx: AreaTx, { id, turn }: Named): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ id: string }>`select id from a2a_talks where area_id = ${tx.area} and id = ${id} and turn = ${turn} and state = 'at_work' for share`
  return row !== undefined
}

/**
 * From now on this request hears when the task goes on: the run gets the signal of the number that comes back. The same number for the same
 * request, until its signal is on its way. Null: the task has gone on already.
 */
export async function waitForTalk(tx: AreaTx, talk: Named, by: { runId: string; requestKey: string }, id: string): Promise<string | null> {
  if (!(await holdWorkingTalk(tx, talk))) return null
  const [row] = await sqlOf(tx)<{ id: string }>`
    insert into a2a_waits as w (area_id, id, talk_id, turn, run_id, request_key) values (${tx.area}, ${id}, ${talk.id}, ${talk.turn}, ${by.runId}, ${by.requestKey})
    on conflict (area_id, talk_id, run_id, request_key) do update set id = case when w.told_at is null and w.turn = excluded.turn then w.id else excluded.id end, turn = excluded.turn, told_at = null
    returning id`
  return row!.id
}

/** The waits for a turn that is over. From now on each of them is told, and a request that waits anew gets a number of its own. */
export async function takeTalkWaits(tx: AreaTx, { id, turn, state }: Pick<Talk, 'id' | 'turn' | 'state'>, at: Date): Promise<Array<{ id: string; runId: string }>> {
  return all(
    await sqlOf(tx)<{ id: string; runId: string }>`
      update a2a_waits set told_at = ${at} where area_id = ${tx.area} and talk_id = ${id} and (turn < ${turn} or ${state} <> 'at_work' or told_at is not null) returning id, run_id as "runId"`,
  )
}

/** This run has heard it. */
export async function endTalkWait(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from a2a_waits where area_id = ${tx.area} and id = ${id}`
}

/** Everybody who waited has heard it. */
export async function talkIsTold(tx: AreaTx, { id, turn, state }: Pick<Talk, 'id' | 'turn' | 'state'>, at: Date): Promise<void> {
  if (state === 'at_work' || state === 'sending') return
  await sqlOf(tx)`
    update a2a_talks t set look_at = ${state === 'over' ? null : new Date(at.getTime() + LOOK_AT_OPEN_MS)}
    where area_id = ${tx.area} and id = ${id} and turn = ${turn} and state = ${state} and not exists (select 1 from a2a_waits w where w.area_id = t.area_id and w.talk_id = t.id)`
}

/** Counts one more text to this connection. Null: it may go. Else for how long there is no place for it. */
export async function countText(tx: AreaTx, connection: string, aMinute: number, at: Date): Promise<number | null> {
  const sql = sqlOf(tx)
  // one after the other, over all copies of the program
  await sql`select pg_advisory_xact_lock(hashtextextended('a2a_texts/' || ${tx.area} || '/' || ${connection}, 0))`
  await sql`delete from a2a_texts where area_id = ${tx.area} and connection = ${connection} and sent_at <= ${new Date(at.getTime() - 60_000)}`
  const [row] = await sql<{ many: number; frees: Date | null }>`
    select (select count(*)::int from a2a_texts where area_id = ${tx.area} and connection = ${connection}) as many,
      (select sent_at from a2a_texts where area_id = ${tx.area} and connection = ${connection} order by sent_at desc offset ${Math.max(0, aMinute - 1)} limit 1) as frees`
  if (row!.many >= aMinute) return Math.max(1, row!.frees!.getTime() + 60_000 - at.getTime())
  await sql`insert into a2a_texts (area_id, connection, sent_at) values (${tx.area}, ${connection}, ${at})`
  return null
}

/** The names and numbers that other agents gave their tasks can be about a person, so they go with the data of the case. */
export async function forgetTalks(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const ids = JSON.stringify(runIds)
  await sqlOf(tx)`delete from a2a_waits where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${ids}::text::jsonb))`
  await sqlOf(tx)`delete from a2a_talks where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${ids}::text::jsonb))`
}

/** Which tasks of a run are not over, for whoever looks at the run. */
export async function listOpenTalks(tx: AreaTx, runId: string): Promise<Array<Pick<Talk, 'id' | 'agent' | 'connection' | 'skill' | 'state'> & { begunAt: Date; endsAt: Date; lookAt: Date }>> {
  return all(
    await sqlOf(tx)<Pick<Talk, 'id' | 'agent' | 'connection' | 'skill' | 'state'> & { begunAt: Date; endsAt: Date; lookAt: Date }>`
      select id, agent, connection, skill, state, begun_at as "begunAt", ends_at as "endsAt", look_at as "lookAt" from a2a_talks where area_id = ${tx.area} and run_id = ${runId} and state <> 'over' order by begun_at, id`,
  )
}
