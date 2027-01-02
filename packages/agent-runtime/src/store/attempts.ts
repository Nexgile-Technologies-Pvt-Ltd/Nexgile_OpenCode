/**
 * The attempts of the ledger (GTW-3). `src/ledger` decides what may happen to one; here are the rows. A function that
 * changes an attempt expects that its transaction holds it (`lockAttempt`).
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Json, JsonObject } from '../contracts/json.ts'
import type { Actor, AttemptState, KeptOtherwise, Problem } from '../contracts/index.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { fromColumns, toColumns, type Kept } from './values.ts'

/** What ended an attempt: the answer to the call, a look at the system, or the word of a person. */
export type SettledBy = 'answer' | 'check' | 'person'

export interface AttemptRow {
  id: string
  runId: string
  caseId: string
  releaseDigest: string
  requestKey: string
  action: string
  /** The digest of area, action and the key fields. */
  key: string
  keyFields: string[]
  input: Kept
  /** The same for two inputs with the same fields and values. */
  inputDigest: string
  keyIsSent: boolean
  state: AttemptState
  sent: number
  output: Kept | undefined
  /** What the reader has to know about the output. */
  notes: string[]
  problem: Problem | null
  settledBy: SettledBy | null
  /** Who said how an unknown attempt ended, and what they saw. */
  said: { actor: Actor; saw: string } | null
  claimedAt: Date
  changedAt: Date
  sentAt: Date | null
  answerBy: Date | null
  lateMs: number
  looks: number
  lookedAt: Date | null
  lookAt: Date | null
  /** The system said that it did it, and `output` holds its answer. Before the end only a look is missing. */
  answeredAt: Date | null
  /** The attempt that this one takes back. */
  undoes: string | null
  /** What the caller wrote beside the claim, for whoever goes on with the attempt. */
  note: JsonObject
  contradiction: Json
  /** What stands there otherwise than it was sent. */
  otherwise: Array<KeptOtherwise & { now: string | null }> | null
  notedBy: string | null
  /** The turn of the task of another agent for which it waits, or null. */
  waitsFor: string | null
}

interface Raw {
  id: string
  run_id: string
  case_id: string
  release_digest: string
  request_key: string
  action: string
  key: string
  key_fields: string[]
  input: string | null
  input_digest: string
  input_canonical: string
  input_size: string | null
  is_repeatable: boolean
  state: AttemptState
  sends: number
  output: string | null
  output_digest: string | null
  output_size: string | null
  notes: string[]
  error: string | null
  settled_by: SettledBy | null
  proof: string | null
  claimed_at: Date
  changed_at: Date | null
  sent_at: Date | null
  answer_by: Date | null
  late_ms: number
  looks: number
  looked_at: Date | null
  look_at: Date | null
  answered_at: Date | null
  undoes: string | null
  note: string
  contradiction: string | null
  otherwise: string | null
  noted_by: string | null
  waits_for: string | null
}

/**
 * What a `Raw` holds, column by column: with a `*`, the statements that an older program has prepared fail at once and for good when a migration
 * adds a column ("cached plan must not change result type"), in the middle of an upgrade (SHP-2).
 */
const columns = (tx: AreaTx) => partOf(tx)`
  id, run_id, case_id, release_digest, request_key, action, key, key_fields, input::text as input, input_digest, input_canonical, input_size, is_repeatable, state, sends,
  output::text as output, output_digest, output_size, notes, error::text as error, settled_by, proof::text as proof, claimed_at, changed_at, sent_at, answer_by, late_ms, looks, looked_at,
  look_at, answered_at, undoes, note::text as note, contradiction::text as contradiction, noted_by, waits_for, otherwise::text as otherwise`

const parsed = <T>(text: string | null): T | null => (text === null ? null : (JSON.parse(text) as T))

const toAttempt = (r: Raw): AttemptRow => ({
  id: r.id,
  runId: r.run_id,
  caseId: r.case_id,
  releaseDigest: r.release_digest,
  requestKey: r.request_key,
  action: r.action,
  key: r.key,
  keyFields: r.key_fields,
  input: fromColumns(`runs/${r.run_id}`, r.input, r.input_digest, r.input_size)!,
  inputDigest: r.input_canonical,
  keyIsSent: r.is_repeatable,
  state: r.state,
  sent: r.sends,
  output: fromColumns(`runs/${r.run_id}`, r.output, r.output_digest, r.output_size),
  notes: r.notes,
  problem: parsed(r.error),
  settledBy: r.settled_by,
  said: parsed(r.proof),
  claimedAt: r.claimed_at,
  changedAt: r.changed_at ?? r.claimed_at,
  sentAt: r.sent_at,
  answerBy: r.answer_by,
  lateMs: r.late_ms,
  looks: r.looks,
  lookedAt: r.looked_at,
  lookAt: r.look_at,
  answeredAt: r.answered_at,
  undoes: r.undoes,
  note: JSON.parse(r.note) as JsonObject,
  contradiction: parsed(r.contradiction),
  notedBy: r.noted_by,
  waitsFor: r.waits_for,
  otherwise: parsed(r.otherwise),
})

const attemptOf = (rows: readonly Raw[]): AttemptRow | null => {
  const row = one(rows)
  return row && toAttempt(row)
}

export interface NewAttempt {
  id: string
  runId: string
  caseId: string
  releaseDigest: string
  requestKey: string
  action: string
  key: string
  keyFields: readonly string[]
  input: Kept
  inputDigest: string
  keyIsSent: boolean
  undoes?: string | null
  /** What the run takes back itself with it. */
  makesUpFor?: string | null
  note?: JsonObject
  /** The digest of the key as a person reads it. Null: nobody asks for it. */
  readsAs?: string | null
  at: Date
}

/**
 * Takes the key. Null: another attempt has it, or takes back the same one. While another transaction is about to take it, this waits for its end, and for the
 * end of one that takes a key that reads alike (`readsAs`): neither of two at the same moment would see the other one afterwards.
 */
export async function addAttempt(tx: AreaTx, a: NewAttempt): Promise<AttemptRow | null> {
  const input = toColumns(a.input, `runs/${a.runId}`)
  return attemptOf(
    await sqlOf(tx)<Raw>`
      insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_digest, input_size, input_canonical, is_repeatable, undoes, makes_up_for, note, reads_as, claimed_at, changed_at)
      values (${tx.area}, ${a.id}, ${a.runId}, ${a.caseId}, ${a.releaseDigest}, ${a.requestKey}, ${a.action}, ${a.key}, ${JSON.stringify(a.keyFields)}::text::jsonb,
        ${input.json}::text::jsonb, ${input.digest ?? a.inputDigest}, ${input.size}, ${a.inputDigest}, ${a.keyIsSent}, ${a.undoes ?? null}, ${a.makesUpFor ?? null}, ${JSON.stringify(a.note ?? {})}::text::jsonb, ${a.readsAs === undefined || a.readsAs === null ? null : oneByOne(tx, a.action, a.readsAs)}, ${a.at}, ${a.at})
      on conflict do nothing
      returning ${columns(tx)}`,
  )
}

/** The digest itself, once nobody else is about to take a key that reads alike. */
const oneByOne = (tx: AreaTx, action: string, readsAs: string): SqlFragment => partOf(tx)`
  (with held as materialized (select pg_advisory_xact_lock(hashtextextended(${`reads as ${tx.area} ${action} ${readsAs}`}, 0)) as lock) select case when count(lock) = 1 then ${readsAs}::text end from held)`

/** The attempt that holds the key now. */
export async function findAttempt(tx: AreaTx, action: string, key: string): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and action = ${action} and key = ${key} and state <> 'failed'`,
  )
}

/**
 * What was done under another key that reads alike, the newest first: without what did not happen and what a person or the run itself has taken back. `keys`: the
 * names that the key of whoever asks can have. Of a key that is used a hundred times with other signs in it, ten say enough.
 */
export async function findAttemptsReadAs(tx: AreaTx, action: string, { digests, keys }: { digests: readonly string[]; keys: readonly string[] }): Promise<AttemptRow[]> {
  return all(
    // Digest after digest, and each question with a limit of its own: otherwise PostgreSQL reads all attempts of the action or of the area, until it has statistics
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb) as wanted(reads) cross join lateral (
        select * from action_attempts a
        where a.area_id = ${tx.area} and a.action = ${action} and a.reads_as = wanted.reads and a.key not in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
          and case coalesce(a.contradiction ->> 'kind', '') when 'did_not_happen' then false when 'happened_after_all' then true else a.state <> 'failed' end
          and (select u.id from action_attempts u where u.area_id = ${tx.area} and u.undoes = a.id and u.state = 'done' limit 1) is null
          and (select u.id from action_attempts u where u.area_id = ${tx.area} and u.makes_up_for = a.id and u.state = 'done'
            and (select c.id from action_attempts c where c.area_id = ${tx.area} and c.undoes = u.id and c.state = 'done' limit 1) is null limit 1) is null
        order by a.claimed_at desc, a.id desc limit 10
      ) found
      order by claimed_at desc, id desc`,
  ).map(toAttempt)
}

/** The attempt that this request of a run made, unless it failed. */
export async function findAttemptOfRequest(tx: AreaTx, request: { runId: string; requestKey: string; action: string }): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and run_id = ${request.runId} and request_key = ${request.requestKey} and action = ${request.action} and state <> 'failed'
      order by claimed_at desc, id desc limit 1`,
  )
}

/** The attempt that takes `id` back, unless it failed. */
export async function findUndoOf(tx: AreaTx, id: string): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and undoes = ${id} and state <> 'failed'`,
  )
}

/** An attempt with the key that counts as failed although it happened. */
export async function findContradictedFailure(tx: AreaTx, action: string, key: string): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and action = ${action} and key = ${key} and state = 'failed' and contradiction is not null
      order by claimed_at desc, id desc limit 1`,
  )
}

/** The attempt of a forgotten case that holds one of these keys: `keys` are the names that its key can have since then. */
export async function findForgottenAttempt(tx: AreaTx, action: string, keys: readonly string[]): Promise<AttemptRow | null> {
  if (keys.length === 0) return null
  const names = JSON.stringify(keys)
  // Name after name, and each half by the index that has its condition. The two "limit 1" make sure of it: without them, PostgreSQL reads all
  // attempts of the action until it has statistics, which is in the first minute of an area.
  return attemptOf(
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and id = (
        select held.id from jsonb_array_elements_text(${names}::text::jsonb) as wanted(name) cross join lateral (
          (select id, claimed_at from action_attempts where area_id = ${tx.area} and action = ${action} and key = wanted.name and state <> 'failed' limit 1)
          union all
          (select id, claimed_at from action_attempts where area_id = ${tx.area} and action = ${action} and key = wanted.name and state = 'failed' and contradiction is not null order by claimed_at desc, id desc limit 1)
        ) held
        order by held.claimed_at desc, held.id desc limit 1)`,
  )
}

/** The attempts of these runs whose key is still the digest of its fields. */
export async function listPlainKeys(tx: AreaTx, runIds: readonly string[]): Promise<Array<{ id: string; key: string }>> {
  return all(
    await sqlOf(tx)<{ id: string; key: string }>`
      select id, key from action_attempts
      where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)) and key not like 'forgotten:%' order by id`,
  )
}

/** Writes the new keys of attempts whose values are gone. PostgreSQL refuses it for any other. Nobody looks for them in the business system any more: what a look needs is gone. */
export async function replacePlainKeys(tx: AreaTx, attempts: ReadonlyArray<{ id: string; key: string }>): Promise<void> {
  await sqlOf(tx)`
    update action_attempts a set key = x.key, look_at = null from jsonb_to_recordset(${JSON.stringify(attempts)}::text::jsonb) as x (id text, key text)
    where a.area_id = ${tx.area} and a.id = x.id`
}

/**
 * Another attempt with one of these keys went out, and only a look or a person said that nothing came of it: since that time, or since
 * `unseenSince` when the business system showed nothing in fewer than `looks` later looks.
 */
export async function wentOutBefore(tx: AreaTx, { action, keys, id }: { action: string; keys: readonly string[]; id: string }, { since, looks, unseenSince }: { since: Date; looks: number; unseenSince: Date }): Promise<boolean> {
  const [{ yes }] = (await sqlOf(tx)`
    select exists (
      select 1 from action_attempts
      where area_id = ${tx.area} and action = ${action} and key in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and state = 'failed' and id <> ${id} and sends > 0 and settled_by <> 'answer'
        and (ended_at > ${since} or (looks < ${looks} and ended_at > ${unseenSince}))
    ) as yes`) as [{ yes: boolean }]
  return yes
}

/**
 * The failures with the key are not looked at any more: a look could not tell which of them it sees. The new attempt is looked at instead
 * (`wentOutBefore`). It answers whether one of them has left something that `takeMemoryOver` could take: mostly there is nothing, and then nobody asks.
 */
export async function endLooksAtFailures(tx: AreaTx, action: string, key: string): Promise<boolean> {
  const [{ yes }] = (await sqlOf(tx)`
    with ended as (update action_attempts set look_at = null where area_id = ${tx.area} and action = ${action} and key = ${key} and state = 'failed' and look_at is not null)
    select exists (
      select 1 from action_attempts where area_id = ${tx.area} and action = ${action} and key = ${key} and state = 'failed' and sends > 0 and settled_by <> 'answer' and note ? 'memory'
    ) as yes`) as [{ yes: boolean }]
  return yes
}

/**
 * What the last attempt with the same key and input has written down goes on with this one, when only a look or a person said that nothing came of
 * it. A look sees a whole result and not the half of one, such as a chart that has no name yet, and without this the half stays there beside a
 * second one. Only from the same request, or from a failure after `since`: the older it is, the more others have changed there. Null: there is nothing.
 */
export async function takeMemoryOver(tx: AreaTx, id: string, since: Date): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      update action_attempts set note = jsonb_set(note, '{memory}', before.memory)
      from (
        select last.note -> 'memory' as memory from action_attempts mine cross join lateral (
          select * from action_attempts f where f.area_id = mine.area_id and f.action = mine.action and f.key = mine.key and f.state = 'failed'
          order by f.claimed_at desc, f.id desc limit 1
        ) last
        where mine.area_id = ${tx.area} and mine.id = ${id} and last.sends > 0 and last.settled_by <> 'answer' and last.note ? 'memory'
          and last.input_canonical = mine.input_canonical and last.case_id = mine.case_id
          and ((last.run_id = mine.run_id and last.request_key = mine.request_key) or last.ended_at > ${since})
      ) before
      where area_id = ${tx.area} and id = ${id} and state = 'claimed'
      returning ${columns(tx)}`,
  )
}

export async function getAttempt(tx: AreaTx, id: string): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and id = ${id}`,
  )
}

/** Reads the attempt and holds it until the end of the transaction. */
export async function lockAttempt(tx: AreaTx, id: string): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and id = ${id} for update`,
  )
}

/** One more call goes out. */
export async function markAttemptSent(tx: AreaTx, id: string, times: { at: Date; answerBy: Date; lateMs: number }): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      update action_attempts
      set state = 'sent', sends = sends + 1, sent_at = coalesce(sent_at, ${times.at}), answer_by = ${times.answerBy}, late_ms = ${times.lateMs}, looks = 0, looked_at = null, look_at = ${times.answerBy}, waits_for = null, changed_at = ${times.at}
      where area_id = ${tx.area} and id = ${id}
      returning ${columns(tx)}`,
  )
}

/** What is known without a change of the state: the call is over, or a look proved nothing. */
export async function markAttemptLooked(tx: AreaTx, id: string, set: { answerBy: Date | null; keyIsSent: boolean; looks: number; lookedAt: Date | null; lookAt: Date | null }): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      update action_attempts set answer_by = ${set.answerBy}, is_repeatable = ${set.keyIsSent}, looks = ${set.looks}, looked_at = ${set.lookedAt}, look_at = ${set.lookAt}, waits_for = null
      where area_id = ${tx.area} and id = ${id}
      returning ${columns(tx)}`,
  )
}

/**
 * An agent of another platform works on it (OPN-3), at the latest until `until`. Nothing is sent again and nobody looks before its task goes on
 * (`attemptGoesOn`).
 */
export async function markAttemptWaits(tx: AreaTx, id: string, { waitsFor, until }: { waitsFor: string; until: Date }): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      update action_attempts set waits_for = ${waitsFor}, answer_by = ${until}, look_at = ${until}, is_repeatable = false, looks = 0, looked_at = null
      where area_id = ${tx.area} and id = ${id} and state = 'sent'
      returning ${columns(tx)}`,
  )
}

/** The task for which this action waited has gone on: somebody can look now what became of it. */
export async function attemptGoesOn(tx: AreaTx, id: string, waitsFor: string, at: Date): Promise<void> {
  await sqlOf(tx)`update action_attempts set waits_for = null, answer_by = ${at}, look_at = ${at} where area_id = ${tx.area} and id = ${id} and waits_for = ${waitsFor} and state = 'sent'`
}

/** The system said that it did it. Its answer is kept until a look shows it. */
export async function markAttemptAnswered(tx: AreaTx, attempt: { id: string; runId: string }, set: { at: Date; output: Kept; notes?: readonly string[]; problem?: Problem }): Promise<AttemptRow | null> {
  const output = toColumns(set.output, `runs/${attempt.runId}`)
  return attemptOf(
    await sqlOf(tx)<Raw>`
      update action_attempts set answered_at = ${set.at}, answer_by = ${set.at}, look_at = ${set.at}, waits_for = null, output = ${output.json}::text::jsonb, output_digest = ${output.digest}, output_size = ${output.size},
        notes = ${JSON.stringify(set.notes ?? [])}::text::jsonb, error = ${set.problem ? JSON.stringify(set.problem) : null}::text::jsonb
      where area_id = ${tx.area} and id = ${attempt.id}
      returning ${columns(tx)}`,
  )
}

export interface AttemptEnd {
  state: 'done' | 'failed' | 'unknown'
  at: Date
  settledBy: SettledBy | null
  output?: Kept
  notes?: readonly string[]
  problem?: Problem
  said?: { actor: Actor; saw: string }
  /** What stands there otherwise than it was sent. Left out: as it was. */
  otherwise?: readonly (KeptOtherwise & { now: string | null })[]
  lookAt: Date | null
}

export async function endAttempt(tx: AreaTx, attempt: { id: string; runId: string }, end: AttemptEnd): Promise<AttemptRow | null> {
  const output = toColumns(end.output, `runs/${attempt.runId}`)
  return attemptOf(
    await sqlOf(tx)<Raw>`
      update action_attempts
      set state = ${end.state}, settled_by = ${end.settledBy}, changed_at = ${end.at}, ended_at = ${end.state === 'unknown' ? null : end.at}, looks = 0, look_at = ${end.lookAt}, waits_for = null,
        output = ${output.json}::text::jsonb, output_digest = ${output.digest}, output_size = ${output.size},
        notes = ${JSON.stringify(end.notes ?? [])}::text::jsonb, otherwise = case when ${end.otherwise === undefined}::boolean then otherwise else ${end.otherwise?.length ? JSON.stringify(end.otherwise) : null}::text::jsonb end,
        error = ${end.problem ? JSON.stringify(end.problem) : null}::text::jsonb, proof = ${end.said ? JSON.stringify(end.said) : null}::text::jsonb
      where area_id = ${tx.area} and id = ${attempt.id}
      returning ${columns(tx)}`,
  )
}

/**
 * The numbers in an answer that does not lie in its row: what PostgreSQL picks by itself from the others (`numbers_of`, 0286_action_numbers). `head` is its beginning
 * (`headOf`). An attempt whose values were deleted gets none.
 */
export async function addNumbersOf(tx: AreaTx, attemptId: string, head: Json): Promise<void> {
  await sqlOf(tx)`
    insert into action_numbers (area_id, number, run_id, attempt_id)
    select a.area_id, n, a.run_id, a.id from action_attempts a cross join lateral numbers_of('[]', ${JSON.stringify(head)}::text::jsonb) n where a.area_id = ${tx.area} and a.id = ${attemptId} and a.input_canonical <> ''
    on conflict do nothing`
}

/** Writes a loud entry. An older one that somebody noted is replaced. `looksOn`: it says nothing about how often it happened, so the later looks go on. */
export async function contradictAttempt(tx: AreaTx, id: string, contradiction: Json, looksOn = false): Promise<AttemptRow | null> {
  return attemptOf(
    await sqlOf(tx)<Raw>`
      update action_attempts set contradiction = ${JSON.stringify(contradiction)}::text::jsonb, look_at = case when ${looksOn}::boolean then look_at end, noted_by = null, noted_at = null
      where area_id = ${tx.area} and id = ${id}
      returning ${columns(tx)}`,
  )
}

/** What a connector writes down about a call that is out. False: the attempt has its end. */
export async function keepAttemptMemory(tx: AreaTx, id: string, memory: JsonObject): Promise<boolean> {
  return (
    (await sqlOf(tx)`
      update action_attempts set note = jsonb_set(note, '{memory}', ${JSON.stringify(memory)}::text::jsonb)
      where area_id = ${tx.area} and id = ${id} and state = 'sent' returning id`).length > 0
  )
}

/** What connectors have written down for the attempts with these actions in one run, however they ended, but not for `besides`. The oldest first. */
export async function memoriesOfRun(tx: AreaTx, runId: string, actions: readonly string[], besides: string): Promise<JsonObject[]> {
  const rows = await sqlOf(tx)<{ memory: JsonObject }>`
    select note -> 'memory' as memory from action_attempts
    where area_id = ${tx.area} and run_id = ${runId} and id <> ${besides} and note ? 'memory' and jsonb_typeof(note -> 'memory') = 'object'
      and action = any(array(select jsonb_array_elements_text(${JSON.stringify(actions)}::text::jsonb)))
    order by claimed_at, id`
  return rows.map(({ memory }) => memory)
}

/** Somebody took note of the loud entry. False: there is none, or somebody did already. */
export async function noteAttempt(tx: AreaTx, id: string, by: string, at: Date): Promise<boolean> {
  return (
    (await sqlOf(tx)`
      update action_attempts set noted_by = ${by}, noted_at = ${at}
      where area_id = ${tx.area} and id = ${id} and contradiction is not null and noted_by is null returning id`).length > 0
  )
}

/** `run`: all of one run, however they ended. `runs`: the same of several. `open`: not over. `due`: a look is due at `at`. `never_sent`: claimed before `at`. `loud`: nobody took note of it. The oldest first. */
export type AttemptList = { list: 'run'; runId: string } | { list: 'runs'; runIds: readonly string[] } | { list: 'open' } | { list: 'unknown' } | { list: 'loud' } | { list: 'due'; at: Date } | { list: 'never_sent'; at: Date }

/** How many wait for a word of a person: nobody knows whether they happened, or what was seen later does not fit and nobody took note of it. */
export async function countAttemptsForPeople(tx: AreaTx): Promise<number> {
  const rows = await sqlOf(tx)<{ count: number }>`
    select ((select count(*) from action_attempts where area_id = ${tx.area} and state = 'unknown')
      + (select count(*) from action_attempts where area_id = ${tx.area} and contradiction is not null and noted_by is null and state <> 'unknown'))::int as count`
  return rows[0]!.count
}

export async function listAttempts(tx: AreaTx, which: AttemptList, limit?: number): Promise<AttemptRow[]> {
  const sql = sqlOf(tx)
  const most = limit === undefined && (which.list === 'open' || which.list === 'run' || which.list === 'runs') ? null : pageSize(limit, 1000, 100)
  if (which.list === 'run') {
    const ofRun = await sql<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and run_id = ${which.runId} order by claimed_at, id limit ${most}`
    return ofRun.map(toAttempt)
  }
  if (which.list === 'runs') {
    const ofRuns = await sql<Raw>`
      select ${columns(tx)}
      from action_attempts where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(which.runIds)}::text::jsonb))) order by claimed_at, id limit ${most}`
    return ofRuns.map(toAttempt)
  }
  const rows =
    which.list === 'open'
      ? await sql<Raw>`
          select ${columns(tx)}
          from action_attempts where area_id = ${tx.area} and state in ('claimed', 'sent', 'unknown') order by claimed_at, id limit ${most}`
      : which.list === 'unknown'
        ? await sql<Raw>`
            select ${columns(tx)}
            from action_attempts where area_id = ${tx.area} and state = 'unknown' order by claimed_at, id limit ${most}`
        : which.list === 'loud'
          ? await sql<Raw>`
              select ${columns(tx)}
              from action_attempts where area_id = ${tx.area} and contradiction is not null and noted_by is null order by claimed_at, id limit ${most}`
          : which.list === 'due'
            ? await sql<Raw>`
                select ${columns(tx)}
                from action_attempts where area_id = ${tx.area} and look_at <= ${which.at} order by look_at, id limit ${most}`
            : await sql<Raw>`
                select ${columns(tx)}
                from action_attempts where area_id = ${tx.area} and state = 'claimed' and claimed_at < ${which.at} order by claimed_at, id limit ${most}`
  return rows.map(toAttempt)
}
