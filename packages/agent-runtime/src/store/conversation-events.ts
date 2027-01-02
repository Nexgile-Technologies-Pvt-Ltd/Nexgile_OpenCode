/**
 * What happens in a conversation while an answer is on its way (CHT-2), with a number for each thing, so that a window that was cut off goes on
 * where it was. Every function that writes holds the conversation first, as everywhere: so the numbers come in the order in which they are seen.
 */
import type { UsedTool } from '../contracts/scope.ts'
import { all, one, type AreaTx, partOf, sqlOf } from './internal.ts'
import { isLastWord } from './inbox-for.ts'
import { reachedNobody } from './reached.ts'
import type { RunState } from './runs.ts'

/** The channel on which the programs of one database hear that a conversation has something new. */
export const CONVERSATIONS_CHANNEL = 'agent_conversations'

export type TalkEvent =
  | { type: 'turn.began'; facts: Record<string, never> }
  /** `body`: `{ from, text }`. From this character on, the answer is `text`. */
  | { type: 'text'; facts: Record<string, never>; body: Uint8Array }
  /** `body`: the source that a sign of the answer stands for. */
  | { type: 'source'; facts: { number: number }; body: Uint8Array }
  | { type: 'tool.began'; facts: { call: string; tool: UsedTool; title: string } }
  /** `ms`: how long it worked, without the time for which it waited for a person. Left out: a program of before wrote it. `ofTables`: it has answered a question about tables. `sheet`: what it has put beside the chat. */
  | { type: 'tool.ended'; facts: { call: string; tool: UsedTool; title: string; state: 'done' | 'not_done' | 'unknown'; id: string | null; ms?: number; ofTables?: true; sheet?: { sheet: number; version: number } } }
  /** The answer waits for a person, or no longer. `after`: when it goes on, the number of the last message that was there then. */
  | { type: 'approval'; facts: { call: string; id: string; tool: UsedTool; title: string; state: 'open' | 'over'; after?: number } }
  | { type: 'question'; facts: { call: string; id: string; state: 'open' | 'over'; after?: number } }
  | { type: 'turn.ended'; facts: { state: 'answered' | 'stopped' } }
  | { type: 'turn.failed'; facts: Record<string, never> }
export type NewTalkEvent = TalkEvent & { key?: string }

export type TalkEventRow = TalkEvent & { number: number; turn: number; runId: string; at: Date }

/** The turn of a run, while nobody else writes into its conversation. */
export interface HeldTurn {
  conversationId: string
  number: number
  runId: string
  /** The number of the last message of the person. */
  last: number
  /** The person wants no answer any more: they have stopped it, or deleted the conversation. */
  isNotWanted: boolean
  isAnswered: boolean
  isOver: boolean
  writer: string | null
  shown: Uint8Array | null
}

/** Null: the run is none of a conversation, or its data is deleted. */
export async function holdTurnOfRun(tx: AreaTx, runId: string): Promise<HeldTurn | null> {
  const sql = sqlOf(tx)
  const [held] = await sql<{ id: string; state: string; turns: number }>`
    select id, state, turns from conversations where area_id = ${tx.area} and id = (select conversation_id from conversation_turns where area_id = ${tx.area} and run_id = ${runId}) for update`
  if (!held) return null
  const row = one(await sql<Omit<HeldTurn, 'conversationId' | 'runId' | 'last' | 'isNotWanted'> & { isStopped: boolean }>`
    select number, stopped_at is not null as "isStopped", answered is not null as "isAnswered", over_at is not null as "isOver", writer, shown from conversation_turns where area_id = ${tx.area} and run_id = ${runId}`)
  if (!row) return null
  const { isStopped, shown, ...turn } = row
  return { ...turn, shown: shown && new Uint8Array(shown), conversationId: held.id, runId, last: held.turns, isNotWanted: isStopped || held.state === 'deleting' }
}

/** Whoever says this last is the one that writes the answer. The caller holds the turn. */
export async function takeWriting(tx: AreaTx, { conversationId, number, isOver }: HeldTurn, writer: string, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  const [began] = await sql`select 1 from conversation_events where area_id = ${tx.area} and conversation_id = ${conversationId} and turn = ${number} and type = 'turn.began' limit 1`
  await sql`update conversation_turns set writer = ${writer}, over_at = null where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${number}`
  // once for each time that the answer is tried
  if (isOver || !began) await addTalkEvents(tx, { conversationId, number }, [{ type: 'turn.began', facts: {} }], at)
}

/** The person sees the first words of the answer now. Only the first time counts. The caller holds the turn. */
export async function noteFirstShown(tx: AreaTx, { conversationId, number }: Pick<HeldTurn, 'conversationId' | 'number'>, at: Date): Promise<void> {
  await sqlOf(tx)`update conversation_turns set first_shown_at = greatest(${at}, said_at) where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${number} and first_shown_at is null`
}

/** One whose `key` the turn has already is left out. The caller holds the conversation. */
export async function addTalkEvents(tx: AreaTx, { conversationId, number }: Pick<HeldTurn, 'conversationId' | 'number'>, events: readonly NewTalkEvent[], at: Date): Promise<void> {
  if (events.length === 0) return
  const sql = sqlOf(tx)
  const keys = events.flatMap(({ key }) => (key === undefined ? [] : [key]))
  const known = new Set(keys.length === 0 ? [] : all(await sql<{ key: string }>`
    select key from conversation_events where area_id = ${tx.area} and conversation_id = ${conversationId} and turn = ${number} and key in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))`).map(({ key }) => key))
  const added = events.filter(({ key }) => key === undefined || !known.has(key))
  if (added.length === 0) return
  const [counted] = await sql<{ last: number }>`update conversations set events = events + ${added.length} where area_id = ${tx.area} and id = ${conversationId} returning events as last`
  if (!counted) return
  const rows = added.map(({ type, key = null, facts, ...event }, index) => ({ number: counted.last - added.length + 1 + index, type, key, facts, body: 'body' in event ? Buffer.from(event.body).toString('hex') : null }))
  await sql`
    insert into conversation_events (area_id, conversation_id, number, turn, type, key, facts, body, at)
    select ${tx.area}, ${conversationId}, v.number, ${number}, v.type, v.key, v.facts, decode(v.body, 'hex'), ${at} from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as v (number int, type text, key text, facts jsonb, body text)`
  await tellOfConversation(tx, conversationId)
}

/** What the programs hear when the transaction is written. */
export interface TalkNews {
  area: string
  conversation: string
  /** The runs whose answers were stopped. */
  stopped?: string[]
}
export async function tellOfConversation(tx: AreaTx, conversation: string, stopped?: string[]): Promise<void> {
  await sqlOf(tx)`select pg_notify(${CONVERSATIONS_CHANNEL}, ${JSON.stringify({ area: tx.area, conversation, ...(stopped && { stopped }) } satisfies TalkNews)})`
}

/**
 * Something changed that the answer of this run waits for: an approval, or a question. It holds nothing, so that whoever decides never waits for a
 * conversation. A run that is no answer has nobody who hears it.
 */
export async function tellOfRun(tx: AreaTx, runId: string): Promise<void> {
  await sqlOf(tx)`
    select pg_notify(${CONVERSATIONS_CHANNEL}, jsonb_build_object('area', area_id, 'conversation', conversation_id)::text) from conversation_turns where area_id = ${tx.area} and run_id = ${runId}`
}

/** In their order. `turn`: of this one alone. `goesOnBehind`: of the turns whose runs are not over, and of those that have an event behind this number. */
export async function listTalkEvents(
  tx: AreaTx, conversationId: string, { after = 0, upTo, turn, goesOnBehind, limit = 500 }: { after?: number; upTo?: number; turn?: number; goesOnBehind?: number; limit?: number | null } = {},
): Promise<TalkEventRow[]> {
  const rows = await sqlOf(tx)<{ number: number; turn: number; runId: string; type: TalkEvent['type']; facts: string; body: Uint8Array | null; at: Date }>`
    select e.number, e.turn, t.run_id as "runId", e.type, e.facts::text as facts, e.body, e.at from conversation_events e join conversation_turns t on t.area_id = e.area_id and t.conversation_id = e.conversation_id and t.number = e.turn
    where e.area_id = ${tx.area} and e.conversation_id = ${conversationId} and e.number > ${after} and (${upTo ?? null}::int is null or e.number <= ${upTo ?? null}) and (${turn ?? null}::int is null or e.turn = ${turn ?? null})
      and (${goesOnBehind ?? null}::int is null or t.over_at is null or exists (select 1 from conversation_events l where l.area_id = e.area_id and l.conversation_id = e.conversation_id and l.turn = e.turn and l.number > ${goesOnBehind ?? null}))
    order by e.number limit ${limit}`
  return rows.map(({ facts, body, ...row }) => ({ ...row, facts: JSON.parse(facts) as unknown, ...(body && { body: new Uint8Array(body) }) }) as TalkEventRow)
}

/** What an answer waits for, with everything of it that a person sees change. */
export interface OpenAsk {
  kind: 'approval' | 'question'
  id: string
  role: string | null
  /** How many have said something about it. */
  said: number
  isStandInAsked: boolean
  /** The emails about it have reached nobody. */
  isUnreached: boolean
}

/** How far a conversation is, for whoever shows it. */
export interface TalkStanding {
  id: string
  personId: string
  isGone: boolean
  /** The number of the last event. */
  events: number
  /** Up to this number some of them are deleted: whoever has seen less reads the messages again. */
  gone: number
  /** The turns that have no end yet. */
  open: Array<{ turn: number; state: RunState; isInLine: boolean; asks: OpenAsk[] }>
}

/**
 * Those of these conversations that are there. `offset 0` keeps the order in which it is read: the few open turns of each, and then their runs. Without
 * it PostgreSQL went through every open run of the area for each conversation: 0.6 s for 126 conversations beside 1,179 open cases, every few seconds.
 */
export async function standingsOfTalks(tx: AreaTx, ids: readonly string[]): Promise<TalkStanding[]> {
  const part = partOf(tx)
  const rows = await sqlOf(tx)<Omit<TalkStanding, 'open'> & { open: string }>`
    select c.id, c.person_id as "personId", c.state = 'deleting' as "isGone", c.events, c.events_gone as gone,
      (select coalesce(jsonb_agg(jsonb_build_object('turn', t.number, 'state', r.state, 'isInLine', s.begun_at is null,
          'asks', (select coalesce(jsonb_agg(to_jsonb(k) - 'at' order by k.at, k.id), '[]') from (
            select 'approval' as kind, a.id, a.role, (select count(*) from decisions d where d.area_id = a.area_id and d.approval_id = a.id and d.answer in ('yes', 'no') and ${isLastWord(partOf(tx))}) as said, a.stand_in_asked_at is not null as "isStandInAsked", a.goes_at is null and ${reachedNobody(tx, part`a.id`)} as "isUnreached", a.created_at as at
              from approvals a where a.area_id = r.area_id and a.run_id = r.id and a.state = 'open'
            union all select 'question', q.id, q.role, 0, q.stand_in_asked_at is not null, ${reachedNobody(tx, part`q.id`)}, q.created_at from questions q where q.area_id = r.area_id and q.run_id = r.id and q.state = 'open') k)) order by t.number), '[]')::text
        from (select number, run_id from conversation_turns where area_id = c.area_id and conversation_id = c.id and answered is null and stopped_at is null offset 0) t
          join lateral (select area_id, id, state from runs where area_id = c.area_id and id = t.run_id and ended_at is null offset 0) r on true join starts s on s.area_id = r.area_id and s.run_id = r.id) as open
    from conversations c where c.area_id = ${tx.area} and c.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  return rows.map(({ open, ...row }) => ({ ...row, open: JSON.parse(open) as TalkStanding['open'] }))
}

/** A turn whose answer the person has stopped. */
export interface StoppedTurn {
  turn: number
  runId: string
  /** Somebody works on its answer. They end it, and say what it has cost. */
  isWritten: boolean
}

/**
 * Stops the answers that are on their way, also those that wait in the line; with `turn` this one alone, also when it waits for a person. One that
 * has ended stays as it is. The caller holds the conversation.
 */
export async function stopTurns(tx: AreaTx, conversationId: string, { turn, at }: { turn?: number; at: Date }): Promise<StoppedTurn[]> {
  const sql = sqlOf(tx)
  const rows = await sql<StoppedTurn>`
    update conversation_turns t set stopped_at = ${at} from (
      select o.area_id, o.id, o.ended_at, exists (select 1 from approvals a where a.area_id = o.area_id and a.state = 'open' and a.run_id = o.id) or exists (select 1 from questions q where q.area_id = o.area_id and q.state = 'open' and q.run_id = o.id) as waits
      from runs o where o.area_id = ${tx.area} and o.id in (select run_id from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversationId})) r
    where t.area_id = ${tx.area} and t.conversation_id = ${conversationId} and t.answered is null and t.stopped_at is null and r.area_id = t.area_id and r.id = t.run_id and r.ended_at is null
      and (t.number = ${turn ?? null} or (${turn ?? null}::int is null and not r.waits))
    returning t.number as turn, t.run_id as "runId", t.writer is not null and not r.waits as "isWritten"`
  const stopped = all(rows).toSorted((a, b) => a.turn - b.turn)
  for (const one of stopped) await addTalkEvents(tx, { conversationId, number: one.turn }, [{ type: 'turn.ended', facts: { state: 'stopped' } }], at)
  if (stopped.length > 0) await tellOfConversation(tx, conversationId, stopped.map(({ runId }) => runId))
  return stopped
}

/** The run of a turn is over. When the person has heard nothing of its end yet, they do now. The caller holds the turn. */
export async function turnIsOver(tx: AreaTx, held: HeldTurn, result: 'done' | 'failed' | 'overdue' | 'canceled', at: Date): Promise<void> {
  const { conversationId, number, isOver, isAnswered, isNotWanted } = held
  if (isOver) return
  await sqlOf(tx)`update conversation_turns set over_at = ${at}, writer = null where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${number}`
  if (!isAnswered && !isNotWanted) await addTalkEvents(tx, held, [result === 'canceled' ? { type: 'turn.ended', facts: { state: 'stopped' } } : { type: 'turn.failed', facts: {} }], at)
}

/** Stopped answers whose runs are not over: the program that wrote them was killed before it could end them. */
export async function listTurnsToCancel(tx: AreaTx, stoppedBefore: Date, limit = 100): Promise<string[]> {
  return all(await sqlOf(tx)<{ runId: string }>`
    select distinct t.run_id as "runId" from conversation_events e join conversation_turns t on t.area_id = e.area_id and t.conversation_id = e.conversation_id and t.number = e.turn
    where e.area_id = ${tx.area} and e.type = 'turn.ended' and t.stopped_at < ${stoppedBefore} and t.over_at is null limit ${limit}`).map(({ runId }) => runId)
}

/** Turns whose runs were over at this time, and whose events are still there. */
export async function listTurnsToFold(tx: AreaTx, overBefore: Date, limit = 100): Promise<Array<{ conversationId: string; turn: number; runId: string; caseId: string }>> {
  return all(await sqlOf(tx)<{ conversationId: string; turn: number; runId: string; caseId: string }>`
    select distinct t.conversation_id as "conversationId", t.number as turn, t.run_id as "runId", c.case_id as "caseId"
    from conversation_events e join conversation_turns t on t.area_id = e.area_id and t.conversation_id = e.conversation_id and t.number = e.turn join conversations c on c.area_id = t.area_id and c.id = t.conversation_id
    where e.area_id = ${tx.area} and e.at < ${overBefore} and t.over_at < ${overBefore} limit ${limit}`)
}

/** Deletes the events of a turn. `shown`: what the person has read of an answer that did not come to its end. The caller holds the turn. */
export async function foldTurn(tx: AreaTx, { conversationId, number }: HeldTurn, shown: Uint8Array | null): Promise<void> {
  const sql = sqlOf(tx)
  if (shown) await sql`update conversation_turns set shown = ${shown} where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${number}`
  await sql`
    update conversations set events_gone = greatest(events_gone, (select max(number) from conversation_events where area_id = ${tx.area} and conversation_id = ${conversationId} and turn = ${number})) where area_id = ${tx.area} and id = ${conversationId}`
  await sql`delete from conversation_events where area_id = ${tx.area} and conversation_id = ${conversationId} and turn = ${number}`
}

/** Those of these runs whose answers were stopped: for a program that heard nothing of it. */
export async function stoppedAmong(tx: AreaTx, runIds: readonly string[]): Promise<string[]> {
  return all(await sqlOf(tx)<{ runId: string }>`
    select run_id as "runId" from conversation_turns where area_id = ${tx.area} and stopped_at is not null and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`).map(({ runId }) => runId)
}

/** Every message of the person, encrypted: what they have written, they may read. */
export async function listSaid(tx: AreaTx, conversationId: string): Promise<Array<{ runId: string; said: Uint8Array }>> {
  const rows = await sqlOf(tx)<{ runId: string; said: Uint8Array }>`
    select run_id as "runId", said from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversationId} order by number`
  return rows.map(({ runId, said }) => ({ runId, said: new Uint8Array(said) }))
}
