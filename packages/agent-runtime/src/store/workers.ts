/**
 * Action workers (ADK-4): who is there, and what runs ask of them. `src/workers` has the rules; here are only the queries. Every change
 * of a call says in which state it has to be, so that of several programs one does it.
 */
import type { JsonObject } from '../contracts/json.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

/** What a key for a worker may offer. */
export interface WorkerGrant {
  connection: string
  functions: string[]
}

export interface FunctionName {
  name: string
  version: string
  /** `read`: it reads or calculates. `action`: it changes something. */
  kind: 'read' | 'action'
}
/** A function as a worker offers it, with the shape of what goes in and comes out when it says that. */
export interface OfferedFunction extends FunctionName {
  input?: JsonObject
  output?: JsonObject
}

export interface WorkerRow {
  keyId: string
  name: string
  connection: string
  functions: FunctionName[]
  firstAt: Date
  seenAt: Date
}

/** Why a call did not go well. */
export interface CallError {
  code: string
  message: string
  /** Another call may go better. */
  again: boolean
  /** For an action: it is certain that nothing was changed. */
  nothingHappened: boolean
}

export type CallState = 'wanted' | 'invited' | 'waiting' | 'given' | 'begun' | 'done' | 'failed' | 'unknown' | 'canceled'

/** Encrypted by `src/workers`. */
export interface Sealed {
  ciphertext: Uint8Array
  keyId: string
}

export interface NewCall extends FunctionName {
  id: string
  runId: string
  question: string
  step: string
  connection: string
  input: Sealed
  outputSchema: JsonObject | null
  /** When the run is over, nobody wants it any more. */
  endsWithRun: boolean
  /** The files of the case that may go to the worker with it. Null: nobody has looked at them yet. */
  files: readonly string[] | null
  at: Date
}

/** The channel on which the programs of one database tell each other that something was asked or has ended. */
export const WORKERS_CHANNEL = 'agent_workers'
/** Goes out when the transaction is written. */
export async function tellWorkers(tx: AreaTx, message: object): Promise<void> {
  await sqlOf(tx)`select pg_notify(${WORKERS_CHANNEL}, ${JSON.stringify(message)})`
}

// --- Workers -----------------------------------------------------------------------------------------------------------------

/** What one key may keep here, so that whoever has it cannot fill the database, or hold up those who look for a function. */
export interface OfferLimits {
  /** Workers with names of their own. */
  workers: number
  /** Different lists of functions. */
  offers: number
  /** One that said nothing since then is gone, and makes place for another one. */
  since: Date
}

/** A worker is there. The same once more within five seconds writes nothing. `offer`: the hash of its functions. */
export async function noteWorker(
  tx: AreaTx,
  { keyId, name, connection, functions, offer, at }: { keyId: string; name: string; connection: string; functions: readonly OfferedFunction[]; offer: string; at: Date },
  { workers: mostWorkers, offers: mostOffers, since }: OfferLimits,
): Promise<'too_many_workers' | 'too_many_offers' | null> {
  const sql = sqlOf(tx)
  const known = one(await sql<{ seenAt: Date }>`select seen_at as "seenAt" from workers where area_id = ${tx.area} and access_key = ${keyId} and name = ${name} and offer = ${offer} and connection = ${connection}`)
  if (known && at.getTime() - known.seenAt.getTime() < 5_000) return null
  if (known && (await sql`update workers set seen_at = greatest(seen_at, ${at}) where area_id = ${tx.area} and access_key = ${keyId} and name = ${name} and offer = ${offer} returning 1`).length > 0) return null

  // from here on, one after the other: each counts what the others have written
  await sql`select 1 from access_keys where area_id = ${tx.area} and id = ${keyId} for no key update`
  const others = all(await sql<{ name: string; offer: string | null; seenAt: Date }>`select name, offer, seen_at as "seenAt" from workers where area_id = ${tx.area} and access_key = ${keyId} and name <> ${name} order by seen_at desc, name`)
  const kept = new Set<string | null>([offer])
  let places = mostWorkers - 1
  const dropped: string[] = []
  for (const other of others) {
    if (places > 0 && (kept.has(other.offer) || kept.size < mostOffers)) {
      places--
      kept.add(other.offer)
    } else if (other.seenAt >= since) return places === 0 ? 'too_many_workers' : 'too_many_offers'
    else dropped.push(other.name)
  }
  if (dropped.length > 0) await sql`delete from workers where area_id = ${tx.area} and access_key = ${keyId} and name in (select jsonb_array_elements_text(${JSON.stringify(dropped)}::text::jsonb))`
  if ((await sql`select 1 from worker_offers where area_id = ${tx.area} and access_key = ${keyId} and offer = ${offer} limit 1`).length === 0) {
    await sql`
      insert into worker_offers (area_id, access_key, offer, function, version, kind, input, output)
      select ${tx.area}, ${keyId}, ${offer}, x.name, x.version, x.kind, x.input, x.output
      from jsonb_to_recordset(${JSON.stringify(functions)}::text::jsonb) as x (name text, version text, kind text, input jsonb, output jsonb)`
  }
  await sql`
    insert into workers (area_id, access_key, name, connection, functions, offer, first_at, seen_at)
    values (${tx.area}, ${keyId}, ${name}, ${connection}, ${namesJson(functions)}::text::jsonb, ${offer}, ${at}, ${at})
    on conflict (area_id, access_key, name) do update set connection = excluded.connection, functions = excluded.functions, offer = excluded.offer, seen_at = greatest(workers.seen_at, excluded.seen_at)`
  await sql`
    delete from worker_offers o where o.area_id = ${tx.area} and o.access_key = ${keyId}
      and not exists (select 1 from workers w where w.area_id = o.area_id and w.access_key = o.access_key and w.offer = o.offer)`
  return null
}

/** The shapes that workers who are there say of this function, the newest sign first. Of more than ten offers, a worker itself finds what fits. */
export async function listOffered(tx: AreaTx, { connection, name, version, kind }: FunctionName & { connection: string }, { since, now }: { since: Date; now: Date }): Promise<OfferedFunction[]> {
  const rows = await sqlOf(tx)<{ input: string | null; output: string | null }>`
    select o.input::text as input, o.output::text as output
    from worker_offers o cross join lateral (
      select max(w.seen_at) as seen from workers w join access_keys k on k.area_id = w.area_id and k.id = w.access_key
      where w.area_id = o.area_id and w.access_key = o.access_key and w.offer = o.offer and w.connection = ${connection} and w.seen_at >= ${since} and k.revoked_at is null and k.ends_at > ${now}) here
    where o.area_id = ${tx.area} and o.function = ${name} and o.version = ${version} and o.kind = ${kind} and here.seen is not null
    order by here.seen desc, o.access_key, o.offer limit 10`
  const shape = (text: string | null) => (text === null ? undefined : (JSON.parse(text) as JsonObject))
  return all(rows).map((row) => ({ name, version, kind, input: shape(row.input), output: shape(row.output) }))
}

/** A function of it runs, so it does not ask for work and is there all the same. */
export async function touchWorker(tx: AreaTx, keyId: string, name: string, at: Date): Promise<void> {
  await sqlOf(tx)`update workers set seen_at = ${at} where area_id = ${tx.area} and access_key = ${keyId} and name = ${name} and seen_at < ${at}::timestamptz - interval '5 seconds'`
}

/** Those that were here since then and whose key still holds, the newest sign first. */
export async function listWorkers(tx: AreaTx, { since, now, connection = null, limit = 1000 }: { since: Date; now: Date; connection?: string | null; limit?: number }): Promise<WorkerRow[]> {
  const rows = await sqlOf(tx)<Omit<WorkerRow, 'functions'> & { functions: string }>`
    select w.access_key as "keyId", w.name, w.connection, w.functions::text as functions, w.first_at as "firstAt", w.seen_at as "seenAt"
    from workers w join access_keys k on k.area_id = w.area_id and k.id = w.access_key
    where w.area_id = ${tx.area} and w.seen_at >= ${since} and k.revoked_at is null and k.ends_at > ${now} and (${connection}::text is null or w.connection = ${connection}::text)
    order by w.seen_at desc, w.access_key, w.name limit ${limit}`
  return all(rows).map((row) => ({ ...row, functions: JSON.parse(row.functions) as FunctionName[] }))
}

/** Whether the key of a worker holds at this moment: it may have been taken back while the worker waited. */
export async function workerKeyHolds(tx: AreaTx, keyId: string, now: Date): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from access_keys where area_id = ${tx.area} and id = ${keyId} and role = 'worker' and revoked_at is null and ends_at > ${now}`).length > 0
}

// --- What runs ask -----------------------------------------------------------------------------------------------------------

/** No worker began with a call in time. */
export const NO_WORKER = 'no_worker'
/** The longest pause of a run whose calls find no free worker, though workers say that they have a place. */
const LONGEST_PAUSE_S = 60

/**
 * Asks. The same question that is open or went well stays as it is, and so does the one of an action however it ended: its id comes back.
 * Without `call`, the run only says that it needs such a worker. What this step asked in vain before gives it its place in the queue.
 * `inputKey`: with what the input of one that stays is encrypted, while no worker has it.
 */
export async function askWorkers(tx: AreaTx, asked: NewCall, call: { repeatKey: string; timeoutMs: number; beginBy: Date | null } | null): Promise<{ id: string; isNew: boolean; inputKey: string | null }> {
  const sql = sqlOf(tx)
  for (;;) {
    const made = await sql`
      insert into worker_calls (area_id, id, run_id, question, step, connection, function, version, kind, state, ends_with_run, input, input_key, output_schema, files, repeat_key, timeout_ms, begin_by, asked_at, invite_from, trouble_at, signal_due)
      select ${tx.area}, ${asked.id}, ${asked.runId}, ${asked.question}, ${asked.step}, ${asked.connection}, ${asked.name}, ${asked.version}, ${asked.kind}, ${call ? 'waiting' : 'wanted'}, ${asked.endsWithRun},
        ${asked.input.ciphertext}, ${asked.input.keyId}, ${asked.outputSchema === null ? null : JSON.stringify(asked.outputSchema)}::text::jsonb, ${asked.files === null ? null : JSON.stringify(asked.files)}::text::jsonb, ${call?.repeatKey ?? null}, ${call?.timeoutMs ?? null}, ${call?.beginBy ?? null}::timestamptz,
        coalesce(before.since, ${asked.at}::timestamptz),
        case when ${call === null} then ${asked.at}::timestamptz + case before.invited when 0 then 0 else least(${LONGEST_PAUSE_S}::int, power(2, least(before.invited, 10) - 1)) end * interval '1 second' end,
        before.trouble, ${call === null}
      from (
        select min(asked_at) as since, max(trouble_at) as trouble, count(*) filter (where state = 'invited') as invited from worker_calls
        where area_id = ${tx.area} and run_id = ${asked.runId} and step = ${asked.step} and connection = ${asked.connection} and function = ${asked.name} and version = ${asked.version} and kind = ${asked.kind}
          and (state = 'invited' or error ->> 'code' = ${NO_WORKER})
      ) before
      on conflict do nothing returning id`
    if (made.length > 0) return { id: asked.id, isNew: true, inputKey: null }
    const there = one(
      await sql<{ id: string; inputKey: string | null }>`
        select id, case when state in ('wanted', 'waiting') then input_key end as "inputKey" from worker_calls where area_id = ${tx.area} and run_id = ${asked.runId} and question = ${asked.question}
          and (state in ('wanted', 'waiting', 'given', 'begun', 'done') or (kind = 'action' and state in ('failed', 'unknown', 'canceled')))`,
    )
    // else it ended between the two questions
    if (there) return { ...there, isNew: false }
  }
}

/** The same input, encrypted with another key, as long as no worker has it. */
export async function putInputOfCall(tx: AreaTx, id: string, input: Sealed): Promise<void> {
  await sqlOf(tx)`update worker_calls set input = ${input.ciphertext}, input_key = ${input.keyId} where area_id = ${tx.area} and id = ${id} and state in ('wanted', 'waiting')`
}

export interface CallEnd {
  state: Extract<CallState, 'done' | 'failed' | 'unknown' | 'canceled'>
  output: Sealed | null
  error: CallError | null
  /** When a worker began with it; else when it was asked. */
  at: Date
}

/** How a call ended; `open` as long as it has not; null when it is not there any more. */
export async function endOfCall(tx: AreaTx, id: string): Promise<CallEnd | 'open' | null> {
  const row = one(
    await sqlOf(tx)<{ state: CallState; isOpen: boolean; output: Uint8Array | null; outputKey: string | null; error: string | null; at: Date }>`
      select state, ended_at is null as "isOpen", output, output_key as "outputKey", error::text as error, coalesce(begun_at, asked_at) as at from worker_calls where area_id = ${tx.area} and id = ${id}`,
  )
  if (!row) return null
  if (row.isOpen) return 'open'
  return { state: row.state as CallEnd['state'], output: row.output && { ciphertext: new Uint8Array(row.output), keyId: row.outputKey! }, error: row.error === null ? null : (JSON.parse(row.error) as CallError), at: row.at }
}

/** The run goes to sleep until this has ended. False: it has ended already, or is not there. */
export async function awaitSignal(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`update worker_calls set signal_due = true where area_id = ${tx.area} and id = ${id} and ended_at is null returning id`).length > 0
}

/** Nobody waits for it any more. False: a worker had begun, or it has ended. `alsoBegun`: for a function that only reads, whose worker then hears that it can stop. */
export async function withdrawCall(tx: AreaTx, id: string, { at, error, alsoBegun }: { at: Date; error: CallError; alsoBegun: boolean }): Promise<boolean> {
  return (
    (await sqlOf(tx)`
      update worker_calls set state = 'canceled', ended_at = ${at}, signal_due = false, error = ${JSON.stringify(error)}::text::jsonb
      where area_id = ${tx.area} and id = ${id} and (state in ('waiting', 'given') or (${alsoBegun} and state = 'begun' and kind = 'read')) returning id`).length > 0
  )
}

/** Whoever asked has the answer, and will not ask again. */
export async function deleteWorkerCall(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from worker_calls where area_id = ${tx.area} and id = ${id} and ended_at is not null and not signal_due`
}

// --- Giving out ---------------------------------------------------------------------------------------------------------------

export interface WaitingCall extends FunctionName {
  id: string
  outputSchema: JsonObject | null
}
interface Offer {
  connection: string
  functions: readonly FunctionName[]
  now: Date
}
const namesJson = (functions: readonly FunctionName[]): string => JSON.stringify(functions.map(({ name, version, kind }) => ({ name, version, kind })))

/** What these functions could take, the oldest first: calls that wait, or runs that want to call (`wanted`). Another one may take them before you. */
export async function listWaiting(tx: AreaTx, state: 'waiting' | 'wanted', { connection, functions, now, after, limit }: Offer & { after: Pick<WaitingCall, 'id'> | null; limit: number }): Promise<WaitingCall[]> {
  const rows = await sqlOf(tx)<Omit<WaitingCall, 'outputSchema'> & { outputSchema: string | null }>`
    select c.id, c.function as name, c.version, c.kind, c.output_schema::text as "outputSchema"
    from worker_calls c join runs r on r.area_id = c.area_id and r.id = c.run_id
    where c.area_id = ${tx.area} and c.connection = ${connection} and c.state = ${state} and not (c.ends_with_run and r.ended_at is not null) and (c.begin_by is null or c.begin_by > ${now}) and (c.invite_from is null or c.invite_from <= ${now})
      and (c.function, c.version, c.kind) in (select x.name, x.version, x.kind from jsonb_to_recordset(${namesJson(functions)}::text::jsonb) as x (name text, version text, kind text))
      and (${after?.id ?? null}::text is null or (c.asked_at, c.id) > (select a.asked_at, a.id from worker_calls a where a.area_id = ${tx.area} and a.id = ${after?.id ?? ''}))
    order by c.asked_at, c.id limit ${limit}`
  return all(rows).map((row) => ({ ...row, outputSchema: row.outputSchema === null ? null : (JSON.parse(row.outputSchema) as JsonObject) }))
}

export async function inputOfCall(tx: AreaTx, id: string): Promise<Sealed | null> {
  const row = one(await sqlOf(tx)<{ input: Uint8Array; key: string }>`select input, input_key as key from worker_calls where area_id = ${tx.area} and id = ${id}`)
  return row && { ciphertext: new Uint8Array(row.input), keyId: row.key }
}

export interface GivenRow {
  runId: string
  step: string
  repeatKey: string
  timeoutMs: number
  /** How often a worker had it before and began with it. */
  times: number
}

/** Gives a waiting call to a worker. Null: another one was faster. */
export async function giveCall(tx: AreaTx, id: string, to: { ticket: string; keyId: string; worker: string; at: Date }): Promise<GivenRow | null> {
  return one(
    await sqlOf(tx)<GivenRow>`
      update worker_calls set state = 'given', ticket = ${to.ticket}, access_key = ${to.keyId}, worker = ${to.worker}, given_at = ${to.at}, heard_at = ${to.at}, begun_at = null, secrets = null, secrets_key = null
      where area_id = ${tx.area} and id = (select id from worker_calls where area_id = ${tx.area} and id = ${id} and state = 'waiting' for update skip locked)
      returning run_id as "runId", step, repeat_key as "repeatKey", timeout_ms as "timeoutMs", times + returned as times`,
  )
}

/** Keeps which secrets go out with a call, until its end. False: it does not belong to this ticket any more. */
export async function keepCallSecrets(tx: AreaTx, { id, ticket }: Ticket, secrets: Sealed): Promise<boolean> {
  return (await sqlOf(tx)`update worker_calls set secrets = ${secrets.ciphertext}, secrets_key = ${secrets.keyId} where area_id = ${tx.area} and id = ${id} and ticket = ${ticket} and state = 'given' returning id`).length > 0
}

/** The secrets that went out with this ticket. Null: none did, or the call has its end. */
export async function secretsOfCall(tx: AreaTx, { id, ticket }: Ticket): Promise<Sealed | null> {
  const row = one(await sqlOf(tx)<{ secrets: Uint8Array; key: string }>`select secrets, secrets_key as key from worker_calls where area_id = ${tx.area} and id = ${id} and ticket = ${ticket} and secrets is not null`)
  return row && { ciphertext: new Uint8Array(row.secrets), keyId: row.key }
}

/** The call that a run has for this question. For an action there is one at most, however it ended. */
export async function callOfQuestion(tx: AreaTx, runId: string, question: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ id: string }>`select id from worker_calls where area_id = ${tx.area} and run_id = ${runId} and question = ${question} order by asked_at desc, id desc limit 1`)?.id ?? null
}

/** The number of a call at one worker. */
export interface Ticket {
  /** Of the call. */
  id: string
  ticket: string
}

/** The way to the worker was cut before the answer went out. */
export async function takeCallBack(tx: AreaTx, { id, ticket }: Ticket): Promise<boolean> {
  return (await sqlOf(tx)`update worker_calls set state = 'waiting' where area_id = ${tx.area} and id = ${id} and ticket = ${ticket} and state = 'given' returning id`).length > 0
}

/**
 * A worker that has to stop does not finish it. `back`: another one can have it at once. `began`: it cannot be given again, because an action
 * may have happened, or because so many workers had to stop while this function ran. The caller ends it in the same transaction.
 */
export async function returnCall(tx: AreaTx, { id, ticket }: Ticket, keyId: string, most: number): Promise<{ kind: 'back' | 'was_back' | 'began'; asked: FunctionName & { connection: string } } | NotWanted> {
  const sql = sqlOf(tx)
  const row = one(
    await sql<FunctionName & { connection: string; state: CallState; isMine: boolean; returned: number }>`
      select function as name, version, kind, connection, state, coalesce(ticket = ${ticket} and access_key = ${keyId}, false) as "isMine", returned from worker_calls where area_id = ${tx.area} and id = ${id} for update`,
  )
  if (!row) return 'unknown'
  const { state, isMine, returned, ...asked } = row
  if (!isMine) return 'too_late'
  if (state === 'canceled') return state
  // the same once more
  if (state === 'waiting') return { kind: 'was_back', asked }
  if (state === 'begun' && (asked.kind === 'action' || returned >= most)) return { kind: 'began', asked }
  if (state !== 'given' && state !== 'begun') return 'too_late'
  const began = state === 'begun' ? 1 : 0
  await sql`update worker_calls set state = 'waiting', returned = returned + ${began}, times = times - ${began} where area_id = ${tx.area} and id = ${id}`
  return { kind: 'back', asked }
}

/** A worker has a free place for this run, so it may ask now. False: another worker was faster. */
export async function inviteRun(tx: AreaTx, id: string, now: Date): Promise<boolean> {
  return (
    (await sqlOf(tx)`
      update worker_calls set state = 'invited', ended_at = ${now}
      where area_id = ${tx.area} and id = (select id from worker_calls where area_id = ${tx.area} and id = ${id} and state = 'wanted' for update skip locked) returning id`).length > 0
  )
}

/** `canceled`: nobody wants it any more. `too_late`: it has ended, or it waits for another worker or has one. `unknown`: there is no such call. */
export type NotWanted = 'canceled' | 'too_late' | 'unknown'

export interface HeardCall {
  id: string
  runId: string
  connection: string
  worker: string
  /** It was given and not begun. */
  isNew: boolean
}

/** The call behind a ticket, while a worker may work on it. The transaction holds it. `lost`: an action that a worker had begun and was silent for too long, and it is here again. */
export async function holdCall(tx: AreaTx, { id, ticket }: Ticket, keyId: string, now: Date): Promise<HeardCall | NotWanted | 'lost'> {
  const row = one(
    await sqlOf(tx)<HeardCall & { state: CallState; isMine: boolean; isOver: boolean; isLate: boolean; isLost: boolean }>`
      select c.id, c.run_id as "runId", c.connection, c.worker, c.state = 'given' as "isNew", c.state = 'unknown' and c.error ->> 'code' = 'worker_lost' as "isLost", c.state, coalesce(c.ticket = ${ticket} and c.access_key = ${keyId}, false) as "isMine",
        c.ends_with_run and r.ended_at is not null as "isOver", c.state = 'given' and c.begin_by is not null and c.begin_by <= ${now} as "isLate"
      from worker_calls c join runs r on r.area_id = c.area_id and r.id = c.run_id where c.area_id = ${tx.area} and c.id = ${id} for update of c`,
  )
  if (!row) return 'unknown'
  const { state, isMine, isOver, isLate, isLost, ...call } = row
  if (!isMine) return 'too_late'
  if (isOver || state === 'canceled') return 'canceled'
  if (isLost) return 'lost'
  if (isLate || (state !== 'given' && state !== 'begun')) return 'too_late'
  return call
}

/** What a worker that asks for a file of its call has to do with. */
export async function aboutCall(tx: AreaTx, id: string): Promise<{ runId: string; step: string; connection: string; files: string[] | null; run: { caseId: string; releaseDigest: string; workflow: string } } | null> {
  const row = one(
    await sqlOf(tx)<{ runId: string; step: string; connection: string; files: string | null; caseId: string; releaseDigest: string; workflow: string }>`
      select c.run_id as "runId", c.step, c.connection, c.files::text as files, r.case_id as "caseId", l.digest as "releaseDigest", r.workflow
      from worker_calls c join runs r on r.area_id = c.area_id and r.id = c.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id where c.area_id = ${tx.area} and c.id = ${id}`,
  )
  return row && { runId: row.runId, step: row.step, connection: row.connection, files: row.files === null ? null : (JSON.parse(row.files) as string[]), run: { caseId: row.caseId, releaseDigest: row.releaseDigest, workflow: row.workflow } }
}

/** The worker begins, or says that it still runs. For a call that `holdCall` holds. */
export async function hearOfCall(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    update worker_calls set state = 'begun', heard_at = ${at}, begun_at = coalesce(begun_at, ${at}), times = times + case state when 'given' then 1 else 0 end where area_id = ${tx.area} and id = ${id}`
}

/**
 * The end of a call, from its worker or because its secrets could not go with it. The same once more changes nothing. That of an action counts
 * also when its worker was silent for too long: nobody else has done it, and nobody else knows what became of it.
 */
export async function endCall(
  tx: AreaTx,
  { id, ticket }: Ticket,
  keyId: string,
  { at, seal, error }: { at: Date } & ({ seal: (id: string) => Sealed; error?: undefined } | { error: CallError; seal?: undefined }),
): Promise<{ isNew: boolean } | NotWanted> {
  const sql = sqlOf(tx)
  const row = one(
    await sql<{ state: CallState; kind: 'read' | 'action'; isMine: boolean; isAnswered: boolean }>`
      select state, kind, coalesce(ticket = ${ticket} and access_key = ${keyId}, false) as "isMine", is_answered as "isAnswered" from worker_calls where area_id = ${tx.area} and id = ${id} for update`,
  )
  if (!row) return 'unknown'
  const { state, kind } = row
  if (!row.isMine) return 'too_late'
  if (row.isAnswered) return { isNew: false }
  if (state === 'canceled') return 'canceled'
  if (state !== 'given' && state !== 'begun' && state !== 'unknown') return 'too_late'
  const output = seal ? seal(id) : null
  const ends: CallState = output ? 'done' : kind === 'action' && !error!.nothingHappened ? 'unknown' : 'failed'
  await sql`
    update worker_calls set state = ${ends}, ended_at = ${at}, heard_at = ${at}, is_answered = true, output = ${output?.ciphertext ?? null}, output_key = ${output?.keyId ?? null}, error = ${error ? JSON.stringify(error) : null}::text::jsonb,
      secrets = null, secrets_key = null
    where area_id = ${tx.area} and id = ${id}`
  return { isNew: true }
}

// --- What is looked after. More of it, over all areas, is in `admin.ts` ----------------------------------------------------------

/** What waits for a worker in this area, for people. */
export async function listWaitingFor(tx: AreaTx): Promise<Array<FunctionName & { connection: string; count: number; since: Date }>> {
  return all(
    await sqlOf(tx)<FunctionName & { connection: string; count: number; since: Date }>`
      select connection, function as name, version, kind, count(*)::int as count, min(asked_at) as since from worker_calls
      where area_id = ${tx.area} and state in ('waiting', 'wanted') and ended_at is null group by 1, 2, 3, 4 order by 6, 1, 2, 3 limit 1000`,
  )
}

export interface OpenCall extends FunctionName {
  id: string
  runId: string
  connection: string
  /** Of one that has ended, and its run has not heard of it, the state with which it ended. */
  state: CallState
  outputSchema: JsonObject | null
}

/** Every call of this area that is not over, the oldest first: it has not ended, or its run has not heard of the end. */
export async function listOpenCalls(tx: AreaTx): Promise<OpenCall[]> {
  const rows = await sqlOf(tx)<Omit<OpenCall, 'outputSchema'> & { outputSchema: string | null }>`
    select id, run_id as "runId", connection, function as name, version, kind, state, output_schema::text as "outputSchema" from worker_calls
    where area_id = ${tx.area} and (ended_at is null or signal_due) order by asked_at, id`
  return all(rows).map((row) => ({ ...row, outputSchema: row.outputSchema === null ? null : (JSON.parse(row.outputSchema) as JsonObject) }))
}

/** The run that has to hear of the end of this call, or null. */
export async function runToTell(tx: AreaTx, id: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ runId: string }>`select run_id as "runId" from worker_calls where area_id = ${tx.area} and id = ${id} and signal_due and ended_at is not null`)?.runId ?? null
}

export async function endCallSignal(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update worker_calls set signal_due = false where area_id = ${tx.area} and id = ${id} and ended_at is not null`
}

export interface Unanswered extends FunctionName {
  connection: string
  since: Date
  runs: number
  /** One of them. */
  id: string
  outputSchema: JsonObject | null
}

/** What nobody has taken since before then. From now on, the operators have heard of it. */
export async function takeUnanswered(tx: AreaTx, before: Date, now: Date): Promise<Unanswered[]> {
  const rows = await sqlOf(tx)<Omit<Unanswered, 'outputSchema'> & { outputSchema: string | null }>`
    with late as (
      update worker_calls set trouble_at = ${now} where area_id = ${tx.area} and ended_at is null and state in ('waiting', 'wanted') and trouble_at is null and asked_at < ${before}
      returning id, connection, function, version, kind, asked_at, run_id, output_schema)
    select connection, function as name, version, kind, min(asked_at) as since, count(distinct run_id)::int as runs, (array_agg(id order by asked_at, id))[1] as id, (array_agg(output_schema order by asked_at, id))[1]::text as "outputSchema"
    from late group by 1, 2, 3, 4 order by 5`
  return all(rows).map((row) => ({ ...row, outputSchema: row.outputSchema === null ? null : (JSON.parse(row.outputSchema) as JsonObject) }))
}
