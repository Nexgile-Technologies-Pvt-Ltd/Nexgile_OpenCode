/**
 * The runs that agents of other platforms see as their tasks (OPN-4): whose each of them is, which conversation goes with a context of theirs, and
 * where they want to hear of a task. What was said stands in the record of the run.
 */
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { RunState } from './runs.ts'

/** Whoever asks. A task of one is not there for any other, also not for the same program in the name of somebody else. */
export interface TaskOwner {
  /** Which of our agents was asked. */
  address: string
  key: string
  /** In whose name, when a token proved it. */
  personId: string | null
}

export interface AskedTask extends TaskOwner {
  /** The run that it began with. Also the number of the task, for as long as it is there. */
  runId: string
  contextId: string
  /** The message that began it. */
  messageId: string
  /** The messages that answered something of it: which question or approval each was for. */
  answers: Array<{ message: string; to: string }>
  /** Of a chat: the conversation, and the message in it. */
  conversationId: string | null
  turnId: string | null
  begunAt: Date
  /** When it was last in another state. */
  changedAt: Date
}

export interface AskedTaskRow extends AskedTask {
  /** The run that does its work now: another one after a repair of our agent (docs/agents/stops.md#a-task-of-another-platform). */
  worksIn: string
  state: RunState
  createdAt: Date
  endedAt: Date | null
}

type Raw = Omit<AskedTaskRow, 'answers'> & { answers: string }
const read = (row: Raw): AskedTaskRow => ({ ...row, answers: JSON.parse(row.answers) as AskedTask['answers'] })
const columns = (tx: AreaTx) => partOf(tx)`
  t.run_id as "runId", t.address, t.access_key as key, t.person_id as "personId", t.context_id as "contextId", t.message_id as "messageId", t.answers::text as answers, t.conversation_id as "conversationId", t.turn_id as "turnId",
  t.begun_at as "begunAt", t.changed_at as "changedAt", r.id as "worksIn", ${stateOf(tx)} as state, r.created_at as "createdAt", case when ${isMoving(tx)} then null else r.ended_at end as "endedAt"`
/** Each task with the run that does its work now. */
const tasks = (tx: AreaTx) => partOf(tx)`a2a_tasks t join runs r on r.area_id = t.area_id and r.id = case when t.works_in is null then t.run_id else t.works_in end`
/** Its run has ended only for a new one to go on with its work, which is there in a moment. Whoever asked has not canceled anything, and hears nothing of it. */
const isMoving = (tx: AreaTx) => partOf(tx)`(r.state = 'canceled' and exists (select 1 from held_runs h where h.area_id = r.area_id and h.run_id = r.id and h.done_at is null))`
const stateOf = (tx: AreaTx) => partOf(tx)`case when ${isMoving(tx)} then 'paused' else r.state end`
const ownedBy = (tx: AreaTx, { address, key, personId }: TaskOwner) => partOf(tx)`t.address = ${address} and t.access_key = ${key} and t.person_id is not distinct from ${personId}`

/** False: the run is a task already, of whomever. */
export async function addAskedTask(tx: AreaTx, task: Omit<AskedTask, 'answers' | 'changedAt'>): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into a2a_tasks (area_id, run_id, address, access_key, person_id, context_id, message_id, conversation_id, turn_id, begun_at, changed_at)
    values (${tx.area}, ${task.runId}, ${task.address}, ${task.key}, ${task.personId}, ${task.contextId}, ${task.messageId}, ${task.conversationId}, ${task.turnId}, ${task.begunAt}, ${task.begunAt})
    on conflict do nothing returning run_id`).length > 0
}

/** Null: there is no such task, or it is somebody else's: nobody is told which of the two. */
export async function getAskedTask(tx: AreaTx, runId: string, owner: TaskOwner): Promise<AskedTaskRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${tasks(tx)} where t.area_id = ${tx.area} and t.run_id = ${runId} and ${ownedBy(tx, owner)}`)
  return row && read(row)
}

/** For a call to its caller, who is not here to say who they are: whether they may still hear of it is looked at after this. */
export async function getTaskForCall(tx: AreaTx, runId: string): Promise<AskedTaskRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${tasks(tx)} where t.area_id = ${tx.area} and t.run_id = ${runId}`)
  return row && read(row)
}

/** The work of a run goes on in another one, and whoever asked for it over A2A goes on with the same task. */
export async function moveAskedTask(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<void> {
  await sqlOf(tx)`update a2a_tasks set works_in = ${to} where area_id = ${tx.area} and ((run_id = ${from} and works_in is null) or works_in = ${from})`
}

/** Nobody else changes the task to the end of the transaction. */
export async function holdAskedTask(tx: AreaTx, runId: string): Promise<AskedTask['answers']> {
  const row = one(await sqlOf(tx)<{ answers: string }>`select answers::text as answers from a2a_tasks where area_id = ${tx.area} and run_id = ${runId} for no key update`)
  return row === null ? [] : (JSON.parse(row.answers) as AskedTask['answers'])
}

export async function setTaskAnswers(tx: AreaTx, runId: string, answers: AskedTask['answers']): Promise<void> {
  await sqlOf(tx)`update a2a_tasks set answers = ${JSON.stringify(answers)}::text::jsonb where area_id = ${tx.area} and run_id = ${runId}`
}

export interface TasksWanted {
  contextId?: string
  /** Only runs in one of these states. */
  states?: readonly RunState[]
  /** Only those of these numbers. */
  ids?: readonly string[]
  /** Changed at this time or after it. */
  since?: Date
  /** The last task of the page before. */
  before?: { changedAt: Date; runId: string }
  limit: number
}

const wantedOf = (tx: AreaTx, owner: TaskOwner, { contextId, states, ids, since }: Omit<TasksWanted, 'limit' | 'before'>) => {
  const part = partOf(tx)
  const oneOf = (values: readonly string[]) => part`any(array(select jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb)))`
  return part`t.area_id = ${tx.area} and ${ownedBy(tx, owner)}
    ${contextId === undefined ? part`` : part`and t.context_id = ${contextId}`} ${states === undefined ? part`` : part`and ${stateOf(tx)} = ${oneOf(states)}`}
    ${ids === undefined ? part`` : part`and t.run_id = ${oneOf(ids)}`} ${since === undefined ? part`` : part`and t.changed_at >= ${since}`}`
}

/** The one that changed last comes first. */
export async function listAskedTasks(tx: AreaTx, owner: TaskOwner, wanted: TasksWanted): Promise<AskedTaskRow[]> {
  const { before, limit } = wanted
  const part = partOf(tx)
  return all(await sqlOf(tx)<Raw>`
    select ${columns(tx)} from ${tasks(tx)}
    where ${wantedOf(tx, owner, wanted)} ${before === undefined ? part`` : part`and (t.changed_at, t.run_id) < (${before.changedAt}, ${before.runId})`}
    order by t.changed_at desc, t.run_id desc limit ${pageSize(limit, 10_000, 50)}`).map(read)
}

export async function countAskedTasks(tx: AreaTx, owner: TaskOwner, wanted: Omit<TasksWanted, 'limit' | 'before'>): Promise<number> {
  return (await sqlOf(tx)<{ many: number }>`select count(*)::int as many from ${tasks(tx)} where ${wantedOf(tx, owner, wanted)}`)[0]!.many
}

/** Each of these runs, with those that its steps have started, and theirs. `isOpen`: only those that are not over. */
export async function listRunsOfTasks(tx: AreaTx, runIds: readonly string[], { isOpen }: { isOpen: boolean }): Promise<Array<{ root: string; id: string }>> {
  if (runIds.length === 0) return []
  const part = partOf(tx)
  const [open, openBelow] = isOpen ? [part`and ended_at is null`, part`and r.ended_at is null`] : [part``, part``]
  return all(await sqlOf(tx)<{ root: string; id: string }>`
    with recursive below as (
      select id as root, id from runs where area_id = ${tx.area} ${open} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
      union all select b.root, r.id from below b join runs r on r.area_id = ${tx.area} and r.parent_run_id = b.id ${openBelow}
    ) select root, id from below`)
}

/** Whether a run is a task of this caller, or was started by a step of one. */
export async function isBelowTaskOf(tx: AreaTx, runId: string, owner: TaskOwner): Promise<boolean> {
  return (await sqlOf(tx)`
    with recursive up as (
      select id, parent_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id from up join runs r on r.area_id = ${tx.area} and r.id = up.parent_run_id
    ) select 1 from up join a2a_tasks t on t.area_id = ${tx.area} and ((t.run_id = up.id and t.works_in is null) or t.works_in = up.id) where ${ownedBy(tx, owner)} limit 1`).length > 0
}

export interface EndOfRun {
  /** The event that holds what the workflow gives. */
  number: number
  /** That of the step "end" that has ended it, which holds the word and the sentence of the workflow for this end. Null: none did, or it is not over by itself. */
  said: number | null
}
/** Which events of each of these runs tell its end. */
export async function listEndsOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, EndOfRun>> {
  if (runIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<EndOfRun & { runId: string }>`
    select e.run_id as "runId", max(e.number) filter (where e.type = 'run.finished') as number,
      max(e.number) filter (where e.type = 'step.finished' and exists (
        select 1 from run_steps s where s.area_id = e.area_id and s.run_id = e.run_id and s.key = e.details->>'step' and s.kind = 'end' and s.state = 'done'
      )) as said
    from run_events e
    where e.area_id = ${tx.area} and e.type in ('run.finished', 'step.finished') and e.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
    group by e.run_id having bool_or(e.type = 'run.finished')`
  return new Map(rows.map(({ runId, number, said }) => [runId, { number, said }]))
}

// ── contexts of conversations ─────────────────────────────────────────────

type ContextOf = Omit<TaskOwner, 'personId'> & { personId: string; contextId: string }

/** The conversation that belongs to a context of this caller. Null: none has begun. */
export async function findContext(tx: AreaTx, of: ContextOf): Promise<string | null> {
  return one(await sqlOf(tx)<{ conversationId: string }>`
    select conversation_id as "conversationId" from a2a_contexts
    where area_id = ${tx.area} and address = ${of.address} and access_key = ${of.key} and person_id = ${of.personId} and context_id = ${of.contextId} and conversation_id is not null`)?.conversationId ?? null
}

/** False: another message has begun a conversation for this context a moment ago. */
export async function addContext(tx: AreaTx, of: ContextOf, { conversationId, at }: { conversationId: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into a2a_contexts (area_id, address, access_key, person_id, context_id, conversation_id, claimed_at) values (${tx.area}, ${of.address}, ${of.key}, ${of.personId}, ${of.contextId}, ${conversationId}, ${at})
    on conflict do nothing returning context_id`).length > 0
}

// ── where a caller wants to hear of a task ────────────────────────────────

export interface CallBackRow {
  runId: string
  /** The caller may choose it. */
  id: string
  /** The host, which an administrator has allowed. */
  webhookId: string
  url: string
  /** What the caller wants to see again in each call. */
  secrets: { ciphertext: Uint8Array; keyId: string } | null
  isOff: boolean
}
type RawCallBack = Omit<CallBackRow, 'secrets'> & { secrets: Uint8Array | null; keyId: string | null }
const readCallBack = ({ secrets, keyId, ...row }: RawCallBack): CallBackRow => ({ ...row, secrets: secrets && keyId !== null ? { ciphertext: new Uint8Array(secrets), keyId } : null })
const callBackColumns = (tx: AreaTx) => partOf(tx)`b.run_id as "runId", b.id, b.webhook_id as "webhookId", b.address as url, b.secrets, b.key_id as "keyId", b.is_off as "isOff"`

/** The same again with the key that holds now. */
export type EncryptedCallBack = { runId: string; id: string; ciphertext: Uint8Array; keyId: string }

export async function takeCallBackSecrets(tx: AreaTx, { keys, after, limit }: { keys: readonly string[]; after: Pick<EncryptedCallBack, 'runId' | 'id'> | null; limit: number }): Promise<EncryptedCallBack[]> {
  const rows = await sqlOf(tx)<EncryptedCallBack>`
    select run_id as "runId", id, secrets as ciphertext, key_id as "keyId" from a2a_call_backs
    where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and (run_id, id) > (${after?.runId ?? ''}, ${after?.id ?? ''})
    order by run_id, id limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putCallBackKey(tx: AreaTx, { runId, id, ciphertext, keyId }: EncryptedCallBack): Promise<void> {
  await sqlOf(tx)`update a2a_call_backs set secrets = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and run_id = ${runId} and id = ${id}`
}

/** One with the same id is replaced. */
export async function putCallBack(tx: AreaTx, { runId, id, webhookId, url, secrets }: Omit<CallBackRow, 'isOff'>, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into a2a_call_backs (area_id, run_id, id, webhook_id, address, secrets, key_id, made_at) values (${tx.area}, ${runId}, ${id}, ${webhookId}, ${url}, ${secrets?.ciphertext ?? null}, ${secrets?.keyId ?? null}, ${at})
    on conflict (area_id, run_id, id) do update set webhook_id = excluded.webhook_id, address = excluded.address, secrets = excluded.secrets, key_id = excluded.key_id, is_off = false`
}

/** The oldest first. */
export async function listCallBacks(tx: AreaTx, runIds: readonly string[]): Promise<CallBackRow[]> {
  if (runIds.length === 0) return []
  return all(await sqlOf(tx)<RawCallBack>`
    select ${callBackColumns(tx)} from a2a_call_backs b where b.area_id = ${tx.area} and b.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) order by b.number`).map(readCallBack)
}

/** What waits for it is not sent any more. False: there is none. */
export async function deleteCallBack(tx: AreaTx, { runId, id }: Pick<CallBackRow, 'runId' | 'id'>, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`update webhook_calls set state = 'not_needed', next_at = null, taken_until = null, ended_at = ${at} where area_id = ${tx.area} and task_run_id = ${runId} and call_back = ${id} and state = 'waits'`
  return (await sql`delete from a2a_call_backs where area_id = ${tx.area} and run_id = ${runId} and id = ${id} returning id`).length > 0
}

/** The receiver said that nobody is there any more. */
export async function endCallBack(tx: AreaTx, { runId, id }: Pick<CallBackRow, 'runId' | 'id'>, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update a2a_call_backs set is_off = true where area_id = ${tx.area} and run_id = ${runId} and id = ${id}`
  await sql`update webhook_calls set state = 'given_up', next_at = null, taken_until = null, ended_at = ${at} where area_id = ${tx.area} and task_run_id = ${runId} and call_back = ${id} and state = 'waits'`
}

/** Which tasks somebody wants to hear of, of the runs with news and those above them. */
export interface CallBackOfNews {
  /** The run that has news: the one that does the work of the task, or one that a step of it has started. */
  of: string
  isItself: boolean
  taskRunId: string
  id: string
  webhookId: string
}
export async function listCallBacksOfNews(tx: AreaTx, runIds: readonly string[]): Promise<CallBackOfNews[]> {
  if (runIds.length === 0) return []
  return all(await sqlOf(tx)<CallBackOfNews>`
    with recursive up as (
      select id as of, id, parent_run_id from runs where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
      union all select up.of, r.id, r.parent_run_id from up join runs r on r.area_id = ${tx.area} and r.id = up.parent_run_id
    )
    select up.of, up.of = coalesce(t.works_in, t.run_id) as "isItself", b.run_id as "taskRunId", b.id, b.webhook_id as "webhookId" from up join a2a_tasks t on t.area_id = ${tx.area} and ((t.run_id = up.id and t.works_in is null) or t.works_in = up.id)
      join a2a_call_backs b on b.area_id = t.area_id and b.run_id = t.run_id and not b.is_off
      join webhooks w on w.area_id = b.area_id and w.id = b.webhook_id and w.removed_at is null and w.off_at is null order by b.number`)
}

// ── for the people of the area ────────────────────────────────────────────

export interface AskedOften {
  address: string
  /** Since the time that was asked for. */
  tasks: number
  /** How many of them ended without a result. */
  failed: number
  lastAt: Date | null
}

/** How often each address was asked. */
export async function countAsked(tx: AreaTx, since: Date): Promise<AskedOften[]> {
  return all(await sqlOf(tx)<AskedOften>`
    select t.address, count(*)::int as tasks, (count(*) filter (where r.state in ('failed', 'overdue')))::int as failed, max(t.begun_at) as "lastAt"
    from ${tasks(tx)} where t.area_id = ${tx.area} and t.begun_at >= ${since} group by t.address`)
}

/** Who asked each address, the one who asked last first. */
export async function listAskers(tx: AreaTx, since: Date): Promise<Array<{ address: string; key: string; name: string; tasks: number; lastAt: Date }>> {
  return all(await sqlOf(tx)<{ address: string; key: string; name: string; tasks: number; lastAt: Date }>`
    select t.address, t.access_key as key, coalesce(k.name, t.access_key) as name, count(*)::int as tasks, max(t.begun_at) as "lastAt"
    from a2a_tasks t left join access_keys k on k.area_id = t.area_id and k.id = t.access_key where t.area_id = ${tx.area} and t.begun_at >= ${since}
    group by t.address, t.access_key, k.name order by max(t.begun_at) desc`)
}

