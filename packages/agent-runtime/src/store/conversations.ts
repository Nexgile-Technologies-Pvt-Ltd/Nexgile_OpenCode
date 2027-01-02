/**
 * Conversations of people with agents (CHT-1), and the messages in them. A conversation is one case, and each message of the person is one run
 * of it. What was said is encrypted with the key of the case before it comes here.
 */
import type { Decimal } from '../contracts/json.ts'
import type { SeenThrough } from '../contracts/scope.ts'
import { addTalkEvents, holdTurnOfRun, type NewTalkEvent, tellOfConversation } from './conversation-events.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { reachedNobody } from './reached.ts'
import type { AttemptState, JsonObject } from '../contracts/index.ts'
import type { ApprovalRow, ApprovalRowState, QuestionRowState } from './inbox.ts'
import { keepsAllAfterRestore } from './recovery.ts'
import type { ReleaseState } from './releases.ts'
import type { RunState } from './runs.ts'
import { type ClosedBudgets, waitsForNone } from './starts.ts'

// --- Who can be talked with ------------------------------------------------------------------------------------------------------------------

export interface ChatAgentRow {
  package: string
  agent: string
  title: string
  description: string | null
  /** The roles whose people may talk with it. */
  openTo: string[]
}

/** An agent of an active release, with the release. */
export interface ReadyChatAgent extends ChatAgentRow {
  releaseId: string
  releaseDigest: string
  releaseState: ReleaseState
}

/** The active release of a package lets people talk with these agents, and with no others. */
export async function putChatAgents(tx: AreaTx, packageName: string, agents: ReadonlyArray<Omit<ChatAgentRow, 'package'>>): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    delete from chat_agents where area_id = ${tx.area} and package = ${packageName} and agent not in (select jsonb_array_elements_text(${JSON.stringify(agents.map(({ agent }) => agent))}::text::jsonb))`
  for (const { agent, title, description, openTo } of agents) {
    await sql`
      insert into chat_agents (area_id, package, agent, title, description, open_to)
      values (${tx.area}, ${packageName}, ${agent}, ${title}, ${description}, array(select jsonb_array_elements_text(${JSON.stringify(openTo)}::text::jsonb)))
      on conflict (area_id, package, agent) do update set title = excluded.title, description = excluded.description, open_to = excluded.open_to`
  }
}

/** Those of the active releases, by package and agent; or one of them. */
export async function listChatAgents(tx: AreaTx, only?: { package: string; agent: string }): Promise<ReadyChatAgent[]> {
  const rows = await sqlOf(tx)<Omit<ReadyChatAgent, 'openTo'> & { openTo: string }>`
    select c.package, c.agent, c.title, c.description, to_jsonb(c.open_to)::text as "openTo", r.id as "releaseId", r.digest as "releaseDigest", r.state as "releaseState"
    from chat_agents c join active_releases a on a.area_id = c.area_id and a.package = c.package join releases r on r.area_id = a.area_id and r.id = a.release_id
    where c.area_id = ${tx.area} and (${only?.package ?? null}::text is null or (c.package = ${only?.package ?? null} and c.agent = ${only?.agent ?? null}))
    order by c.package, c.agent`
  return rows.map((row) => ({ ...row, openTo: JSON.parse(row.openTo) as string[] }))
}

// --- Conversations ---------------------------------------------------------------------------------------------------------------------------

export interface NewConversation {
  id: string
  personId: string
  package: string
  agent: string
  caseId: string
  firstRunId: string
  releaseId: string
  title: Uint8Array | null
  beginKey: string | null
  keepMs: number
  at: Date
}

export interface ConversationRow {
  id: string
  personId: string
  package: string
  agent: string
  caseId: string
  firstRunId: string
  releaseId: string
  releaseDigest: string
  releaseVersion: string
  releaseState: ReleaseState
  releaseSince: Date
  /** The active release answers the next message, however long it has had its own. */
  movesOn: boolean
  title: Uint8Array | null
  titleBy: 'program' | 'person'
  /** `deleting`: nobody sees it any more. */
  state: 'open' | 'ended' | 'deleting'
  /** The messages of the person. */
  turns: number
  createdAt: Date
  lastAt: Date
  keepMs: number
  until: Date
  endedAt: Date | null
}

/** In a list: with what its runs do and have cost. */
export interface ListedConversation extends ConversationRow {
  /** An answer is being made, or waits for its turn. */
  isAtWork: boolean
  /** One of its runs waits until a person decides or answers. */
  waitsForPerson: boolean
  costUsd: Decimal
  tokens: number
}

/** The case and the first run are there already. False: the person's program has given this name to a conversation before. */
export async function addConversation(tx: AreaTx, c: NewConversation): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into conversations (area_id, id, person_id, package, agent, case_id, first_run_id, release_id, release_since, title, title_by, state, begin_key, created_at, last_at, keep_ms, until)
    values (${tx.area}, ${c.id}, ${c.personId}, ${c.package}, ${c.agent}, ${c.caseId}, ${c.firstRunId}, ${c.releaseId}, ${c.at}, ${c.title}, 'program', 'open', ${c.beginKey}, ${c.at}, ${c.at}, ${c.keepMs}, ${new Date(c.at.getTime() + c.keepMs)})
    on conflict (area_id, person_id, begin_key) where begin_key is not null do nothing returning id`
  return rows.length > 0
}

interface RawConversation extends Omit<ConversationRow, 'keepMs' | 'title'> {
  title: Uint8Array | null
  keepMs: string
}
const toConversation = <Row extends RawConversation>({ title, keepMs, ...row }: Row) => ({ ...row, title: title && new Uint8Array(title), keepMs: Number(keepMs) })

const conversationColumns = (tx: AreaTx) => partOf(tx)`
  c.id, c.person_id as "personId", c.package, c.agent, c.case_id as "caseId", c.first_run_id as "firstRunId", c.release_id as "releaseId", r.digest as "releaseDigest", r.version as "releaseVersion", r.state as "releaseState",
  c.release_since as "releaseSince", c.moves_on as "movesOn", c.title, c.title_by as "titleBy", c.state, c.turns, c.created_at as "createdAt", c.last_at as "lastAt", c.keep_ms::text as "keepMs", c.until, c.ended_at as "endedAt"`

/** Also one that is being deleted: look at its `state`. */
export async function getConversation(tx: AreaTx, id: string): Promise<ConversationRow | null> {
  const row = one(await sqlOf(tx)<RawConversation>`
    select ${conversationColumns(tx)} from conversations c join releases r on r.area_id = c.area_id and r.id = c.release_id where c.area_id = ${tx.area} and c.id = ${id}`)
  return row && toConversation(row)
}

/** The same, and it stays as it is until the end of the transaction: two messages at the same moment come one after the other. */
export async function holdConversation(tx: AreaTx, id: string): Promise<ConversationRow | null> {
  if ((await sqlOf(tx)`select id from conversations where area_id = ${tx.area} and id = ${id} for update`).length === 0) return null
  return getConversation(tx, id)
}

export interface ConversationOfRun extends Pick<ConversationRow, 'id' | 'personId' | 'state'> {
  /** The chat program over which its message came. Null: the Console, or a program. */
  channel: string | null
}

/** The one to which this run belongs, also one that another run of it has started: then the newest message says where it came from. */
export async function findConversationOfRun(tx: AreaTx, runId: string): Promise<ConversationOfRun | null> {
  return one(await sqlOf(tx)<ConversationOfRun>`
    select c.id, c.person_id as "personId", c.state,
      (select t.channel from conversation_turns t where t.area_id = c.area_id and t.conversation_id = c.id order by t.run_id = r.id desc, t.number desc limit 1) as channel
    from runs r join conversations c on c.area_id = r.area_id and c.case_id = r.case_id where r.area_id = ${tx.area} and r.id = ${runId}`)
}

/** The person to whose conversation each of these runs belongs. A run that belongs to none is not in it. */
export async function talkersOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, string>> {
  if (runIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<{ id: string; personId: string }>`
    select r.id, c.person_id as "personId" from runs r join conversations c on c.area_id = r.area_id and c.case_id = r.case_id
    where r.area_id = ${tx.area} and r.id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
  return new Map(rows.map(({ id, personId }) => [id, personId]))
}

/** The conversation that this person's program began with one of these names. */
export async function findBegun(tx: AreaTx, personId: string, keys: readonly string[]): Promise<string | null> {
  const row = one(await sqlOf(tx)<{ id: string }>`
    select id from conversations where area_id = ${tx.area} and person_id = ${personId} and begin_key in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) limit 1`)
  return row?.id ?? null
}

/** So the ids of made-up people begin, who try drafts (`../people/testers.ts`). */
const MADE_UP = 'try:'

export interface ConversationFilter {
  /** Left out: of everybody, but not of those who try a draft: those chats stand in Studio. */
  personId?: string
  package?: string
  agent?: string
  /** Only this one. */
  id?: string
  /** Only these. */
  ids?: readonly string[]
  before?: { lastAt: Date; id: string }
  limit?: number
}

/** The one with the newest message first. Those that are being deleted are left out. */
export async function listConversations(tx: AreaTx, { personId, package: name, agent, id, ids, before, limit }: ConversationFilter): Promise<ListedConversation[]> {
  const part = partOf(tx)
  const rows = await sqlOf(tx)<RawConversation & { isAtWork: boolean; waitsForPerson: boolean; costUsd: string; tokens: string }>`
    select ${conversationColumns(tx)}, work.at_work as "isAtWork", work.cost::text as "costUsd",
      (select coalesce(sum(t.tokens), 0)::text from conversation_turns t where t.area_id = c.area_id and t.conversation_id = c.id) as tokens,
      work.at_work and (exists (select 1 from approvals a where a.area_id = c.area_id and a.state = 'open' and a.run_id = any (work.open)) or exists (select 1 from questions q where q.area_id = c.area_id and q.state = 'open' and q.run_id = any (work.open))) as "waitsForPerson"
    from (
      select id from conversations where area_id = ${tx.area} and state <> 'deleting'
        ${personId === undefined ? part`and person_id not like ${`${MADE_UP}%`}` : part`and person_id = ${personId}`}
        ${id === undefined ? part`` : part`and id = ${id}`}
        ${ids === undefined ? part`` : part`and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`}
        ${name === undefined ? part`` : part`and package = ${name}`}
        ${agent === undefined ? part`` : part`and agent = ${agent}`}
        ${before === undefined ? part`` : part`and (last_at, id) < (${before.lastAt}, ${before.id})`}
      order by last_at desc, id desc limit ${pageSize(limit)}
    ) page join conversations c on c.area_id = ${tx.area} and c.id = page.id join releases r on r.area_id = c.area_id and r.id = c.release_id
    cross join lateral (
      select exists (select 1 from conversation_turns t join runs a on a.area_id = t.area_id and a.id = t.run_id where t.area_id = c.area_id and t.conversation_id = c.id and t.answered is null and t.stopped_at is null and a.ended_at is null) as at_work,
        coalesce(sum(o.cost_usd + o.cost_rest), 0) as cost, coalesce(array_agg(o.id) filter (where o.ended_at is null), '{}') as open from runs o where o.area_id = c.area_id and o.case_id = c.case_id
    ) work order by c.last_at desc, c.id desc`
  return rows.map(({ isAtWork, waitsForPerson, costUsd, tokens, ...row }) => ({ ...toConversation(row), isAtWork, waitsForPerson, costUsd, tokens: Number(tokens) }))
}

export interface TalkWords extends Pick<ConversationRow, 'id' | 'caseId' | 'firstRunId' | 'title' | 'lastAt'> {
  turns: Array<Pick<TurnRow, 'number' | 'runId' | 'said' | 'answered'>>
}

/** What was said in the conversations of a person, encrypted as it lies there, the one with the newest message first. For whoever looks for a word in them. */
export async function listTalkWords(tx: AreaTx, { personId, package: name, agent, before, limit }: Pick<ConversationFilter, 'package' | 'agent' | 'before' | 'limit'> & { personId: string }): Promise<TalkWords[]> {
  const part = partOf(tx)
  const rows = all(await sqlOf(tx)<Omit<TalkWords, 'turns'>>`
    select id, case_id as "caseId", first_run_id as "firstRunId", title, last_at as "lastAt" from conversations where area_id = ${tx.area} and state <> 'deleting' and person_id = ${personId}
      ${name === undefined ? part`` : part`and package = ${name}`}
      ${agent === undefined ? part`` : part`and agent = ${agent}`}
      ${before === undefined ? part`` : part`and (last_at, id) < (${before.lastAt}, ${before.id})`}
    order by last_at desc, id desc limit ${pageSize(limit)}`)
  const turns = rows.length === 0 ? [] : all(await sqlOf(tx)<TalkWords['turns'][number] & { conversation: string }>`
    select conversation_id as conversation, number, run_id as "runId", said, answered from conversation_turns
    where area_id = ${tx.area} and conversation_id = any(array(select jsonb_array_elements_text(${JSON.stringify(rows.map(({ id }) => id))}::text::jsonb))) order by number desc`)
  const of = Map.groupBy(turns, ({ conversation }) => conversation)
  return rows.map(({ title, ...row }) => ({ ...row, title: title && new Uint8Array(title), turns: (of.get(row.id) ?? []).map(({ number, runId, said, answered }) => ({ number, runId, said: new Uint8Array(said), answered: answered && new Uint8Array(answered) })) }))
}

export async function renameConversation(tx: AreaTx, id: string, title: Uint8Array): Promise<void> {
  await sqlOf(tx)`update conversations set title = ${title}, title_by = 'person' where area_id = ${tx.area} and id = ${id}`
}

/** False: it was over before. */
export async function endConversation(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update conversations set state = 'ended', ended_at = ${at} where area_id = ${tx.area} and id = ${id} and state = 'open' returning id`).length > 0
}

/** The runs of a conversation that are not over, also those that others of its runs have started. */
export async function listOpenRunsOfCase(tx: AreaTx, caseId: string): Promise<Array<{ runId: string; parentRunId: string | null }>> {
  return all(await sqlOf(tx)<{ runId: string; parentRunId: string | null }>`
    select id as "runId", parent_run_id as "parentRunId" from runs where area_id = ${tx.area} and case_id = ${caseId} and ended_at is null order by created_at, id`)
}

/** Nobody sees it any more from now on, and what was said is gone. The rest goes when none of its work is open. */
export async function emptyConversation(tx: AreaTx, id: string): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update conversations set state = 'deleting', title = null, begin_key = null where area_id = ${tx.area} and id = ${id}`
  await sql`update conversation_turns set said = '', answered = case when answered is null then null else ''::bytea end, shown = null, body = '' where area_id = ${tx.area} and conversation_id = ${id}`
  await sql`delete from conversation_events where area_id = ${tx.area} and conversation_id = ${id}`
  await sql`delete from conversation_summaries where area_id = ${tx.area} and conversation_id = ${id}`
  await sql`delete from conversation_sheets where area_id = ${tx.area} and conversation_id = ${id}`
  // the windows that show it close, and an answer that is being written ends
  await tellOfConversation(tx, id, all(await sql<{ runId: string }>`select run_id as "runId" from conversation_turns where area_id = ${tx.area} and conversation_id = ${id} and writer is not null`).map(({ runId }) => runId))
}

/** Whoever deletes the data of a case holds its conversation first, as everybody who writes into one does. */
export async function holdConversationOfCase(tx: AreaTx, caseId: string): Promise<void> {
  await sqlOf(tx)`select id from conversations where area_id = ${tx.area} and case_id = ${caseId} for update`
}

/** The message that this run has answered, with its answer, both encrypted. Null: it is no run of a conversation, or they were deleted. */
export interface TurnOfRun extends Pick<TurnRow, 'number' | 'said' | 'saidAt' | 'answered' | 'answeredAt' | 'stoppedAt' | 'shown'> {
  conversationId: string
  personId: string
  isFirst: boolean
  title: Uint8Array | null
}
export async function getTurnOfRun(tx: AreaTx, runId: string): Promise<TurnOfRun | null> {
  const row = one(await sqlOf(tx)<TurnOfRun>`
    select t.number, t.said, t.said_at as "saidAt", t.answered, t.answered_at as "answeredAt", t.stopped_at as "stoppedAt", t.shown, c.id as "conversationId", c.person_id as "personId", c.first_run_id = t.run_id as "isFirst", c.title
    from conversation_turns t join conversations c on c.area_id = t.area_id and c.id = t.conversation_id where t.area_id = ${tx.area} and t.run_id = ${runId}`)
  return row && { ...row, said: new Uint8Array(row.said), answered: row.answered && new Uint8Array(row.answered), shown: row.shown && new Uint8Array(row.shown), title: row.title && new Uint8Array(row.title) }
}

/** Conversations of which a message was sent before this moment, by their ids, after `after`. */
export async function listConversationsWithOldTurns(tx: AreaTx, before: Date, page: { after?: string; limit?: number } = {}): Promise<string[]> {
  const rows = all(await sqlOf(tx)<{ id: string }>`
    select id from conversations c where area_id = ${tx.area} and id > ${page.after ?? ''} and state <> 'deleting' and created_at < ${before} and not case_is_held(c.area_id, c.case_id)
      and (select t.said_at from conversation_turns t where t.area_id = c.area_id and t.conversation_id = c.id order by t.number limit 1) < ${before}
    order by id limit ${pageSize(page.limit)}`)
  return rows.map(({ id }) => id)
}

/** A turn that is over, with all runs that belong to it. */
export interface OldTurn {
  number: number
  runIds: string[]
}

/**
 * The turns of a conversation that came to their end before this moment, the oldest first. They stay while an answer of it is open, because it can
 * rest on them, and while nobody knows yet whether an action of theirs happened.
 */
export async function listOldTurns(tx: AreaTx, conversationId: string, before: Date): Promise<OldTurn[]> {
  const rows = await sqlOf(tx)<{ number: number; runIds: string }>`
    with recursive family as (
      select t.number, t.run_id as id from conversation_turns t cross join lateral (select r.ended_at from runs r where r.area_id = t.area_id and r.id = t.run_id offset 0) r
      where t.area_id = ${tx.area} and t.conversation_id = ${conversationId} and t.said_at < ${before} and r.ended_at < ${before} and coalesce(t.answered_at, r.ended_at) < ${before}
        and not exists (select 1 from conversations c join runs o on o.area_id = c.area_id and o.case_id = c.case_id where c.area_id = ${tx.area} and c.id = ${conversationId} and (c.state = 'deleting' or o.ended_at is null))
      union all select f.number, r.id from family f join runs r on r.area_id = ${tx.area} and r.parent_run_id = f.id
    )
    select number, jsonb_agg(id order by id)::text as "runIds" from family f group by number
    having not exists (select 1 from action_attempts a where a.area_id = ${tx.area} and a.run_id = any (array_agg(f.id)) and a.ended_at is null)
    order by number`
  return all(rows).map(({ number, runIds }) => ({ number, runIds: JSON.parse(runIds) as string[] }))
}

/** The answers that came behind one of these runs with files, and that have read them too. */
export async function listAnswersWithFilesOf(tx: AreaTx, conversationId: string, runIds: readonly string[]): Promise<string[]> {
  const rows = all(await sqlOf(tx)<{ id: string }>`
    select t.run_id as id from conversation_turns t where t.area_id = ${tx.area} and t.conversation_id = ${conversationId} and t.number > (
      select min(o.number) from conversation_turns o join files f on f.area_id = o.area_id and f.run_id = o.run_id
      where o.area_id = ${tx.area} and o.conversation_id = ${conversationId} and o.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
    ) order by t.number`)
  return rows.map(({ id }) => id)
}

/** When the messages up to this one were sent. */
export async function listSaidTimes(tx: AreaTx, conversationId: string, upTo: number): Promise<Array<{ number: number; saidAt: Date }>> {
  return all(await sqlOf(tx)<{ number: number; saidAt: Date }>`select number, said_at as "saidAt" from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversationId} and number <= ${upTo} order by number`)
}

/** How many messages of the person are still there, and the number of the first one. */
export async function countTurns(tx: AreaTx, conversationId: string): Promise<{ count: number; first: number | null }> {
  const [row] = await sqlOf(tx)<{ count: number; first: number | null }>`select count(*)::int as count, min(number) as first from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversationId}`
  return row!
}

/** All its messages are deleted, and what the summaries said of them too. */
export async function isNothingLeft(tx: AreaTx, conversationId: string): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ is: boolean }>`
    select not exists (select 1 from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversationId}) and not exists (select 1 from conversation_summaries where area_id = ${tx.area} and conversation_id = ${conversationId}) as is`
  return row!.is
}

/** One that is to be deleted. `at`: its place in the order, to go on after it. */
export type ConversationToDelete = Pick<ConversationRow, 'id' | 'state'> & { at: string }

/** Those whose time is over and that have no open work, those of which nothing is left, and those whose deletion has begun: the oldest first. `after`: the one before them. */
export async function listConversationsToDelete(tx: AreaTx, now: Date, { after, limit = 100 }: { after?: ConversationToDelete | undefined; limit?: number } = {}): Promise<ConversationToDelete[]> {
  const keepsAll = await keepsAllAfterRestore(tx)
  const part = partOf(tx)
  return all(await sqlOf(tx)<ConversationToDelete>`
    select id, state, until::text as at from conversations c where area_id = ${tx.area} ${after ? part`and (until, id) > (${after.at}::timestamptz, ${after.id})` : part``}
      and not case_is_held(area_id, case_id) and (state = 'deleting' or not ${keepsAll}::boolean) and (state = 'deleting' or (until <= ${now} and not exists (select 1 from runs r where r.area_id = c.area_id and r.case_id = c.case_id and r.ended_at is null))
      or (not exists (select 1 from conversation_turns t where t.area_id = c.area_id and t.conversation_id = c.id) and not exists (select 1 from conversation_summaries s where s.area_id = c.area_id and s.conversation_id = c.id)))
    order by until, id limit ${limit}`)
}

// --- Turns -----------------------------------------------------------------------------------------------------------------------------------

export interface NewTurn {
  conversationId: string
  number: number
  runId: string
  key: string
  body: string
  said: Uint8Array
  at: Date
  isNewer: boolean
  /** The chat program over which it came, such as `slack`. */
  channel?: string
  /** In which language it is written, such as `de`. Null: it is too short to tell, so it has that of the message before it. */
  language?: string | null
  /** What it says of the answer before it: the same was asked once more, or a person is wanted. */
  sign?: 'asked_again' | 'handed_over' | null
}

/** Counts it in its conversation too, which keeps its data from now on for its time once more. `release`: the one that answers from now on. */
export async function addTurn(tx: AreaTx, turn: NewTurn, release?: { id: string; keepMs: number }): Promise<void> {
  const sql = sqlOf(tx)
  const { conversationId, number, runId, key, body, said, at, isNewer, channel = null, language = null, sign = null } = turn
  await sql`
    insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, is_newer, channel, sign, language)
    values (${tx.area}, ${conversationId}, ${number}, ${runId}, ${key}, ${body}, ${said}, ${at}, ${isNewer}, ${channel}, ${sign},
      coalesce(${language}, (select language from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversationId} and number < ${number} order by number desc limit 1)))`
  if (release) await sql`update conversations set release_id = ${release.id}, release_since = ${at}, moves_on = false, keep_ms = ${release.keepMs} where area_id = ${tx.area} and id = ${conversationId}`
  await sql`
    update conversations set turns = ${number}, last_at = greatest(last_at, ${at}), until = greatest(last_at, ${at}) + keep_ms * interval '1 millisecond' where area_id = ${tx.area} and id = ${conversationId}`
}

/**
 * Writes the answer of the run, once: what is there already stays. `rest`: what nobody has read of it while it was written. Null: nobody wants it
 * any more, because the person has stopped it or deleted the conversation.
 */
export async function answerTurn(tx: AreaTx, { runId, answered, rest = [], tokens, at, also }: { runId: string; answered: Uint8Array | null; rest?: readonly NewTalkEvent[]; tokens: number; at: Date; /** When this answer is the one that stays. */ also?: () => Promise<void> }): Promise<Uint8Array | null> {
  const sql = sqlOf(tx)
  // the conversation before its turn, as everywhere
  const held = await holdTurnOfRun(tx, runId)
  if (!held) return null
  const isFirst = answered !== null && !held.isAnswered && !held.isNotWanted
  const [turn] = await sql<{ answered: Uint8Array | null }>`
    update conversation_turns set tokens = greatest(tokens, ${tokens}::bigint), answered = case when ${isFirst} then ${answered}::bytea else answered end, answered_at = case when ${isFirst} then ${at}::timestamptz else answered_at end,
      first_shown_at = case when ${isFirst} then coalesce(first_shown_at, greatest(${at}::timestamptz, said_at)) else first_shown_at end
    where area_id = ${tx.area} and run_id = ${runId} returning answered`
  if (isFirst) {
    await sql`
      update conversations set last_at = greatest(last_at, ${at}), until = greatest(last_at, ${at}) + keep_ms * interval '1 millisecond' where area_id = ${tx.area} and id = ${held.conversationId}`
    await addTalkEvents(tx, held, [...rest, { type: 'turn.ended', facts: { state: 'answered' } }], at)
    await also?.()
  }
  if (held.isNotWanted) return null
  return turn?.answered ? new Uint8Array(turn.answered) : new Uint8Array()
}

export interface TurnRow {
  number: number
  runId: string
  body: string
  /** Empty: it was deleted. */
  said: Uint8Array
  saidAt: Date
  answered: Uint8Array | null
  answeredAt: Date | null
  /** The person wanted no more of the answer. */
  stoppedAt: Date | null
  /** Of an answer that did not come to its end: what the person has read. The events that are still there come on top of it. */
  shown: Uint8Array | null
  tokens: number
  isNewer: boolean
  /** The agent works in the name of the person, so the answer can rest on their own access and is for nobody else. */
  isInTheirName: boolean
  releaseVersion: string
  releaseDigest: string
  state: RunState
  /** Why the run has failed. */
  errorCode: string | null
  /** The run has not been let in, because an earlier one is at work. */
  isInLine: boolean
  /** What the budget held for which it waits (`budgets.ts`). */
  waitsForBudget: JsonObject | null
  waitsForPerson: boolean
  costUsd: Decimal
  endedAt: Date | null
}

const turnsWhere = async (tx: AreaTx, conversationId: string, which: ReturnType<ReturnType<typeof partOf>>): Promise<TurnRow[]> => {
  const rows = await sqlOf(tx)<Omit<TurnRow, 'tokens' | 'waitsForBudget'> & { tokens: string; waitsForBudget: string | null }>`
    select t.number, t.run_id as "runId", t.body, t.said, t.said_at as "saidAt", t.answered, t.answered_at as "answeredAt", t.stopped_at as "stoppedAt", t.shown, t.tokens::text as tokens, t.is_newer as "isNewer", l.version as "releaseVersion", l.digest as "releaseDigest", s.for_person is not null as "isInTheirName",
      r.state, r.error->>'code' as "errorCode", s.begun_at is null and r.ended_at is null as "isInLine", case when b.waits_budget is not null and s.begun_at is null and r.ended_at is null then b.waits::text when r.ended_at is null then (select w.said::text from budget_rests w where w.area_id = r.area_id and w.first_run = r.id order by w.since limit 1) end as "waitsForBudget", (r.cost_usd + r.cost_rest)::text as "costUsd", r.ended_at as "endedAt",
      r.ended_at is null and (exists (select 1 from approvals a where a.area_id = r.area_id and a.state = 'open' and a.run_id = r.id) or exists (select 1 from questions q where q.area_id = r.area_id and q.state = 'open' and q.run_id = r.id)) as "waitsForPerson"
    from conversation_turns t join runs r on r.area_id = t.area_id and r.id = t.run_id join starts s on s.area_id = r.area_id and s.run_id = r.id join releases l on l.area_id = r.area_id and l.id = r.release_id
      left join budget_runs b on b.area_id = r.area_id and b.run_id = r.id
    where t.area_id = ${tx.area} and t.conversation_id = ${conversationId} ${which}`
  return rows.map(({ tokens, said, answered, shown, waitsForBudget, ...row }) => ({ ...row, waitsForBudget: waitsForBudget === null ? null : (JSON.parse(waitsForBudget) as JsonObject), said: new Uint8Array(said), answered: answered && new Uint8Array(answered), shown: shown && new Uint8Array(shown), tokens: Number(tokens) }))
}

/** In their order: the first ones after a number, or the last ones before one, or the newest. */
export async function listTurns(tx: AreaTx, conversationId: string, page: { after: number; limit?: number } | { before?: number; limit?: number }): Promise<TurnRow[]> {
  const limit = pageSize(page.limit)
  if ('after' in page) return turnsWhere(tx, conversationId, partOf(tx)`and t.number > ${page.after} order by t.number limit ${limit}`)
  const { before = null } = page
  return (await turnsWhere(tx, conversationId, partOf(tx)`and (${before}::int is null or t.number < ${before}) order by t.number desc limit ${limit}`)).reverse()
}

/** These, in their order. */
export async function listTurnsNumbered(tx: AreaTx, conversationId: string, numbers: readonly number[]): Promise<TurnRow[]> {
  return numbers.length === 0 ? [] : turnsWhere(tx, conversationId, partOf(tx)`and t.number = any(array(select jsonb_array_elements_text(${JSON.stringify(numbers)}::text::jsonb)::int)) order by t.number`)
}

export async function getTurn(tx: AreaTx, conversationId: string, by: { number: number } | { keys: readonly string[] }): Promise<TurnRow | null> {
  return one(await turnsWhere(tx, conversationId, 'number' in by
    ? partOf(tx)`and t.number = ${by.number}`
    : partOf(tx)`and t.key in (select jsonb_array_elements_text(${JSON.stringify(by.keys)}::text::jsonb)) limit 1`))
}

/**
 * An earlier message is still being answered, so the next one waits. One whose answer waits for a person holds up nothing: that can take days.
 * Nor does one that is answered or was stopped, though its run may have to be written to its end.
 */
export async function isAnswering(tx: AreaTx, conversationId: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from conversation_turns t where t.area_id = ${tx.area} and t.conversation_id = ${conversationId} and ${atWork(tx)} limit 1`).length > 0
}

/** `offset 0`: each run is looked up for its turn. Without it, PostgreSQL 19 reads the runs of the whole area first. */
const atWork = (tx: AreaTx) => partOf(tx)`t.answered is null and t.stopped_at is null and exists (
  select 1 from runs o where o.area_id = t.area_id and o.id = t.run_id and o.ended_at is null
    and not exists (select 1 from approvals a where a.area_id = o.area_id and a.state = 'open' and a.run_id = o.id) and not exists (select 1 from questions q where q.area_id = o.area_id and q.state = 'open' and q.run_id = o.id) offset 0)`

/**
 * Lets the turns begin that wait and whose earlier ones are answered, wait for a person or have ended. Of several programs one does it. Those
 * that ended in the line, because a person stopped them, leave it. Gives the runs that may begin, and how many go on waiting.
 */
export async function letTurnsIn(tx: AreaTx, { most, now }: { most: number; now: Date }): Promise<{ letIn: string[]; waiting: number }> {
  const sql = sqlOf(tx)
  await leaveLineOfTurns(tx, now)
  const rows = await sql<{ run_id: string }>`
    update starts set begun_at = ${now} where area_id = ${tx.area} and begun_at is null and run_id = any(array(
      select s.run_id from starts s join conversation_turns n on n.area_id = s.area_id and n.run_id = s.run_id
      where ${turnsInLine(tx)} order by s.asked_at, s.run_id limit ${most} for update of s skip locked)) returning run_id`
  return { letIn: all(rows).map((row) => row.run_id), waiting: await countWaitingTurns(tx) }
}

/** As `letTurnsIn`, for an area with budgets: the turns that may begin, the oldest first, without those that wait for a budget that is `closed`. */
export async function turnsThatMayBegin(tx: AreaTx, { most, now, closed }: { most: number; now: Date; closed: ClosedBudgets }): Promise<string[]> {
  await leaveLineOfTurns(tx, now)
  const rows = await sqlOf(tx)<{ run_id: string }>`
    select s.run_id from starts s join conversation_turns n on n.area_id = s.area_id and n.run_id = s.run_id
    where ${turnsInLine(tx)} and ${waitsForNone(tx, closed)} order by s.asked_at, s.run_id limit ${most} for update of s skip locked`
  return rows.map((row) => row.run_id)
}

export async function countWaitingTurns(tx: AreaTx): Promise<number> {
  const [left] = await sqlOf(tx)<{ n: number }>`select count(*)::int as n from starts where area_id = ${tx.area} and trigger_id is null and begun_at is null and given_at is null`
  return left!.n
}

async function leaveLineOfTurns(tx: AreaTx, now: Date): Promise<void> {
  await sqlOf(tx)`
    update starts s set given_at = ${now} from runs r
    where s.area_id = ${tx.area} and s.trigger_id is null and s.begun_at is null and s.given_at is null and r.area_id = s.area_id and r.id = s.run_id and r.ended_at is not null`
}

/** The start `s` of the turn `n` waits, and no earlier turn of its conversation is at work. */
const turnsInLine = (tx: AreaTx) => partOf(tx)`s.area_id = ${tx.area} and s.trigger_id is null and s.begun_at is null and s.given_at is null
  and not exists (select 1 from conversation_turns t where t.area_id = n.area_id and t.conversation_id = n.conversation_id and t.number < n.number and ${atWork(tx)})`

// --- What the agent did for its answers ------------------------------------------------------------------------------------------------------

export interface TurnTool {
  runId: string
  /** The number of the observation or of the attempt. */
  id: string
  /** The key of an action within its run. Null for a read. */
  call: string | null
  tool: SeenThrough
  /** `read`: something was read. The others are the states of an action in the ledger. */
  state: 'read' | AttemptState
  at: Date
  /** Of an action that has ended: from its beginning to its end. */
  ms: number | null
  /** The numbers of all reads of the run that asked the same, with this one. Empty for an action. */
  same: string[]
}

/** Whom an approval or a question waits for. */
interface TurnAsked {
  runId: string
  id: string
  /** The key of what it was asked for, within its run. */
  call: string
  /** A role, or `person:` with an id or an address. Null: somebody named is asked (`toPeople`). */
  role: string | null
  standIn: string | null
  /** Since when the stand-in is asked too. */
  standInAskedAt: Date | null
  /** Who must not decide (`NewApproval`). */
  neverBy: string[]
  /** It is open, and the emails about it have reached nobody. */
  isUnreached: boolean
  at: Date
  /** Until then, or the stand-in is asked. */
  until: Date
  endedAt: Date | null
}

export interface TurnApproval extends TurnAsked {
  role: string
  /** Null: its request is deleted, or too large for the row. */
  action: string | null
  effect: ApprovalRow['effect']
  amount: { value: string; currency: string } | null
  notBy: string[]
  ownAllowed: string | null
  wantedBy: string[]
  peopleNeeded: number
  state: ApprovalRowState
  /** Enough people have said yes for this time, and it is open until then. */
  goesAt: Date | null
  /** Everybody who has to has decided, and whoever did can take it back until then. It is `open` until then, and waits for nobody. */
  countsAt: Date | null
}

export interface TurnQuestion extends TurnAsked {
  title: string
  toPeople: string[] | null
  /** Of a question that an approver has asked back. */
  about: string | null
  askedBy: string | null
  answeredBy: { id: string; name: string } | null
  state: QuestionRowState
}

/** What these runs have read and changed, the oldest first. The same question to the same system stands there once: a program that was killed asks it again. */
export async function listTurnTools(tx: AreaTx, runIds: readonly string[]): Promise<TurnTool[]> {
  if (runIds.length === 0) return []
  const ids = JSON.stringify(runIds)
  const rows = await sqlOf(tx)<Omit<TurnTool, 'tool'> & { kind: SeenThrough['kind']; name: string }>`
    select "runId", id, null as call, kind, name, state, at, null::int as ms, same from (
      select distinct on (run_id, tool, input) run_id as "runId", id, tool_kind as kind, tool as name, 'read' as state, at, array_agg(id) over (partition by run_id, tool, input) as same from observations
      where area_id = ${tx.area} and tool_kind = 'read' and run_id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb))) and position('~' in id) = 0
      order by run_id, tool, input, at desc, id) reads
    union all
    select run_id, id, request_key, 'action', action, state, claimed_at, least(greatest(extract(epoch from ended_at - claimed_at) * 1000, 0), 2147483647)::int, array[]::text[]
    from action_attempts where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb)))
    order by at, id`
  return rows.map(({ kind, name, ...row }) => ({ ...row, tool: { kind, id: name } }))
}

/** What an answer of this conversation has read or done under this number, and its run. Null: there is none. */
export async function findTurnTool(tx: AreaTx, conversationId: string, id: string): Promise<Pick<TurnTool, 'id' | 'runId' | 'tool'> | null> {
  const row = one(await sqlOf(tx)<{ runId: string; kind: SeenThrough['kind']; name: string }>`
    select t.run_id as "runId", u.kind, u.name from (
      select run_id, tool_kind as kind, tool as name from observations where area_id = ${tx.area} and id = ${id} and tool_kind in ('read', 'code')
      union all select run_id, 'action', action from action_attempts where area_id = ${tx.area} and id = ${id}) u
    join conversation_turns t on t.area_id = ${tx.area} and t.run_id = u.run_id where t.conversation_id = ${conversationId} limit 1`)
  return row && { id, runId: row.runId, tool: { kind: row.kind, id: row.name } }
}

/** How these attempts and approvals stand now. One that is not there any more is left out. */
export async function statesOfActs(tx: AreaTx, ids: readonly string[]): Promise<Array<{ id: string; state: AttemptState | ApprovalRowState }>> {
  if (ids.length === 0) return []
  const named = JSON.stringify(ids)
  return all(await sqlOf(tx)<{ id: string; state: AttemptState | ApprovalRowState }>`
    select id, state from action_attempts where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${named}::text::jsonb)))
    union all select id, state from approvals where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${named}::text::jsonb))) order by id`)
}

/**
 * This run works in nobody's name, was refused something for that alone, and has begun nothing that changes anything. So the same question can be asked
 * once more in the name of a person, and nothing is done twice.
 */
export async function lacksPerson(tx: AreaTx, runId: string): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 from run_events e where e.area_id = ${tx.area} and e.run_id = ${runId} and e.type = 'action.refused' and e.details->'problem'->>'code' = 'no_person'
      and not exists (select 1 from action_attempts a where a.area_id = e.area_id and a.run_id = e.run_id) and not exists (select 1 from approvals p where p.area_id = e.area_id and p.run_id = e.run_id) limit 1`).length > 0
}

/** What people were asked to approve in these runs, the oldest first. */
export async function listTurnApprovals(tx: AreaTx, runIds: readonly string[]): Promise<TurnApproval[]> {
  if (runIds.length === 0) return []
  const rows = await sqlOf(tx)<Omit<TurnApproval, 'amount' | 'notBy' | 'wantedBy' | 'neverBy'> & { value: string | null; currency: string | null; notBy: string[] | null; wantedBy: string[] | null; neverBy: string[] | null }>`
    select run_id as "runId", id, request_key as call, request->>'actionId' as action, effect, amount::text as value, currency, role, stand_in_role as "standIn", stand_in_asked_at as "standInAskedAt",
      not_by as "notBy", own_allowed as "ownAllowed", wanted_by as "wantedBy", never_by as "neverBy", people_needed as "peopleNeeded", state, goes_at as "goesAt", case when state = 'open' then counts_at end as "countsAt", state = 'open' and goes_at is null and counts_at is null and ${reachedNobody(tx, partOf(tx)`approvals.id`)} as "isUnreached", created_at as at, case when stand_in_asked_at is null then due_at else ends_at end as until, ended_at as "endedAt"
    from approvals where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) order by created_at, id`
  return rows.map(({ value, currency, notBy, wantedBy, neverBy, ...row }) => ({ ...row, amount: value === null ? null : { value, currency: currency ?? '' }, notBy: notBy ?? [], wantedBy: wantedBy ?? [], neverBy: neverBy ?? [] }))
}

/** What people were asked in these runs, the oldest first: by the agent, by one of its rules, by a system, or back by whoever has to approve something. */
export async function listTurnQuestions(tx: AreaTx, runIds: readonly string[]): Promise<TurnQuestion[]> {
  if (runIds.length === 0) return []
  const rows = await sqlOf(tx)<Omit<TurnQuestion, 'answeredBy' | 'neverBy'> & { neverBy: string[] | null; answeredById: string | null; answeredByName: string | null }>`
    select q.run_id as "runId", q.id, q.request_key as call, q.title, q.role, q.to_people as "toPeople", q.stand_in_role as "standIn", q.stand_in_asked_at as "standInAskedAt", q.never_by as "neverBy", q.about_approval as about, q.asked_by as "askedBy",
      q.state, q.state = 'open' and ${reachedNobody(tx, partOf(tx)`q.id`)} as "isUnreached", q.created_at as at, case when q.stand_in_asked_at is null then q.due_at else q.ends_at end as until, q.ended_at as "endedAt", coalesce('outside:' || d.outside_id, d.person_id) as "answeredById", shown_name(p) as "answeredByName"
    from questions q left join decisions d on d.area_id = q.area_id and d.question_id = q.id left join people p on p.id = d.person_id
    where q.area_id = ${tx.area} and q.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) order by q.created_at, q.id`
  return rows.map(({ answeredById, answeredByName, neverBy, ...row }) => ({ ...row, neverBy: neverBy ?? [], answeredBy: answeredById === null ? null : { id: answeredById, name: answeredByName ?? '' } }))
}

/** Whether this run answers a message of somebody who talks with an agent. */
export async function isTurnOfTalk(tx: AreaTx, runId: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from conversation_turns where area_id = ${tx.area} and run_id = ${runId} limit 1`).length > 0
}
