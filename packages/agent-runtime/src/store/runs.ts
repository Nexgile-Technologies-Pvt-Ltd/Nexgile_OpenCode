/** Cases, runs and their steps (RTM-3, RTM-7). A change names the states it may come from: when it returns false, somebody else was first. */
import type { RunConnections } from '../connection-choices/choose.ts'
import type { Decimal, Json, JsonObject } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { SenderDoubt } from './mail-sender.ts'
import { runsThatFit } from './run-filter.ts'
import { saveableJson } from './saveable.ts'
import { fromColumns, toColumns, type Kept, readPassedOn } from './values.ts'

export type RunState = 'queued' | 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'canceled' | 'overdue'
export const FINAL_RUN_STATES = ['done', 'failed', 'canceled', 'overdue'] as const satisfies readonly RunState[]
export type StarterKind = 'person' | 'api' | 'schedule' | 'event' | 'workflow'
/** Why a run or a step failed. The message is for people and holds no secret. */
export type RunError = { code: string; message: string; step?: string }

const isFinalRun = (state: RunState): boolean => (FINAL_RUN_STATES as readonly RunState[]).includes(state)

export interface CaseKey {
  package: string
  workflow: string
  key: string
}

/**
 * Takes a case for the run `runId`. While an earlier run holds the key (`until`), it answers with that run instead: the same
 * event does not start the work twice, also when a hundred copies of it arrive at once.
 */
export async function takeCase(tx: AreaTx, input: CaseKey & { caseId: string; runId: string; until: Date; at: Date }): Promise<{ caseId: string; runId: string; isTaken: boolean }> {
  const sql = sqlOf(tx)
  for (;;) {
    // a case whose data was deleted gets no new run: nothing personal could be kept for it
    await sql`
      update cases set key = 'deleted ' || id
      where area_id = ${tx.area} and package = ${input.package} and workflow = ${input.workflow} and key = ${input.key} and key_until <= ${input.at} and data_key_destroyed_at is not null`
    const taken = one(
      await sql<{ id: string; run_id: string }>`
        insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at)
        values (${tx.area}, ${input.caseId}, ${input.package}, ${input.workflow}, ${input.key}, ${input.runId}, ${input.until}, ${input.at})
        on conflict (area_id, package, workflow, key) do update set run_id = excluded.run_id, key_until = excluded.key_until, came_again = 0, came_read = 0, thanks_from = null, thanks_to = null
          where cases.key_until <= excluded.created_at and cases.data_key_destroyed_at is null
        returning id, run_id`,
    )
    if (taken) return { caseId: taken.id, runId: taken.run_id, isTaken: true }
    const [held] = await sql<{ id: string; run_id: string; is_free: boolean }>`
      select id, run_id, key_until <= ${input.at} as is_free from cases where area_id = ${tx.area} and package = ${input.package} and workflow = ${input.workflow} and key = ${input.key}`
    // free and still not taken: its data was deleted while the insert waited for it. Now the first statement sees that
    if (!held!.is_free) return { caseId: held!.id, runId: held!.run_id, isTaken: false }
  }
}

export interface CaseRow extends CaseKey {
  id: string
  /** Somebody tries a draft (`../tries`). */
  isTry: boolean
  runId: string
  keyUntil: Date
  createdAt: Date
}

export async function getCase(tx: AreaTx, caseId: string): Promise<CaseRow | null> {
  return one(
    await sqlOf(tx)<CaseRow>`
      select id, package, workflow, key, run_id as "runId", key_until as "keyUntil", is_try as "isTry", created_at as "createdAt" from cases where area_id = ${tx.area} and id = ${caseId}`,
  )
}

/** The case of one try of a draft. False: it is there. `until`: some program watches the try until then (`keepTries`). `fromTry`: the case of the try that it goes on from. */
export async function addTryCase(tx: AreaTx, input: CaseKey & { caseId: string; runId: string; until: Date; at: Date; fromTry?: string | undefined }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at, is_try, from_try)
    values (${tx.area}, ${input.caseId}, ${input.package}, ${input.workflow}, ${input.key}, ${input.runId}, ${input.until}, ${input.at}, true, ${input.fromTry ?? null})
    on conflict (area_id, package, workflow, key) do nothing returning id`
  return rows.length > 0
}

/** Says of these tries that a program watches them. */
export async function keepTries(tx: AreaTx, runIds: readonly string[], until: Date): Promise<void> {
  if (runIds.length === 0) return
  await sqlOf(tx)`update cases set key_until = ${until} where area_id = ${tx.area} and is_try and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

/** A chat with a draft goes on (CHT-6): from now on, its case stands for the run of this message. The one before is over, or waits for a person. */
export async function goOnInTry(tx: AreaTx, { caseId, runId, until }: { caseId: string; runId: string; until: Date }): Promise<void> {
  await sqlOf(tx)`update cases set run_id = ${runId}, key_until = ${until} where area_id = ${tx.area} and id = ${caseId} and is_try`
}

/** The runs of tries that are open and that no program watches any more. */
export async function listLeftTries(tx: AreaTx, now: Date): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select r.id from cases c join runs r on r.area_id = c.area_id and r.id = c.run_id where c.area_id = ${tx.area} and c.is_try and c.key_until < ${now} and r.ended_at is null order by c.created_at limit 100`
  return rows.map(({ id }) => id)
}

/** Tries that began before this time and whose data is still there, the oldest first. */
export async function listOldTries(tx: AreaTx, before: Date): Promise<Array<{ caseId: string; openRun: string | null }>> {
  return all(await sqlOf(tx)<{ caseId: string; openRun: string | null }>`
    select c.id as "caseId", case when r.ended_at is null then r.id end as "openRun" from cases c left join runs r on r.area_id = c.area_id and r.id = c.run_id
    where c.area_id = ${tx.area} and c.is_try and c.created_at < ${before} and c.data_key_destroyed_at is null order by c.created_at limit 1000`)
}

export async function isTryCase(tx: AreaTx, caseId: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from cases where area_id = ${tx.area} and id = ${caseId} and is_try`).length > 0
}

/** Whether this case is that of a try, and the other one that of a try before it: what the first one took over can name files of the second. */
export async function hasGoneOnFrom(tx: AreaTx, caseId: string, before: string): Promise<boolean> {
  const rows = await sqlOf(tx)`
    with recursive earlier as (
      select from_try as id from cases where area_id = ${tx.area} and id = ${caseId} and is_try
      union
      select c.from_try from earlier e join cases c on c.area_id = ${tx.area} and c.id = e.id)
    select 1 from earlier where id = ${before}`
  return rows.length > 0
}

/** The case, and for one of a try before it those from which it has gone on, the oldest first. */
export async function listCaseWithBefore(tx: AreaTx, caseId: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    with recursive earlier as (
      select id, from_try, 0 as back from cases where area_id = ${tx.area} and id = ${caseId}
      union
      select c.id, c.from_try, e.back + 1 from earlier e join cases c on c.area_id = ${tx.area} and c.id = e.from_try and c.is_try where e.back < 1000)
    select id from earlier order by back desc`
  return rows.map(({ id }) => id)
}

export interface NewRun {
  id: string
  caseId: string
  releaseId: string
  package: string
  workflow: string
  parentRunId?: string
  state: 'queued' | 'running'
  startedBy: { kind: StarterKind; id: string }
  /** Of a run that another one has started. */
  subject?: string
  /** Of a run that another one has started: the key of the step there, or that of the call of an agent. */
  parentStep?: string
  /** The agents of the run above that ask it, the nearest first. Left out: a step wants it. */
  askedBy?: readonly string[]
  isTest?: boolean
  input: Kept
  /** In whose name it acts, when somebody else has started it. */
  forPerson?: string | null
  /** The input itself, of a start whose input can be too large for its row: it can name a cost centre (`usage.ts`). */
  whole?: JsonObject
  /** Headers of the start for the systems that this run calls, by names in small letters. A run that another one has started gets those of that one. */
  passOn?: Readonly<Record<string, string>>
  /**
   * Which of several connections of the area it works with (`../connection-choices`). Null: there was nothing to choose. Every way to begin a run says it,
   * and a test holds that.
   */
  connections?: RunConnections | null
  at: Date
  deadlineAt?: Date
  repeats?: RepeatOf
  /** Of the email that begins it: nothing proves who has sent it (`mail-sender.ts`). */
  mailSender?: SenderDoubt | null
  /** The email that begins it is written to somebody else, and our mailbox stands only in its copy (docs/agents/only-in-copy.md). A run that this one starts, and one that repeats it, have it too. */
  mailInCopy?: boolean
}

/** Which run another one repeats, and from where (`../repeats`). */
export interface RepeatOf {
  runId: string
  /** The keys of the step with which it begins, and of that in the run which this step has started. Null: from the beginning. */
  from: string[] | null
  /** The first run of them all, and when that one began. */
  origin: { runId: string; at: Date }
}

/** What of an input can name a cost centre: its short texts and its numbers, some levels deep. */
function shortValuesOf(value: Json, depth = 5): JsonObject {
  const short: JsonObject = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return short
  for (const [name, inner] of Object.entries(value)) {
    if ((typeof inner === 'string' && inner.length <= 100) || typeof inner === 'number') short[name] = inner
    else if (depth > 1 && typeof inner === 'object' && inner !== null && !Array.isArray(inner)) short[name] = shortValuesOf(inner, depth - 1)
  }
  return short
}

export async function addRun(tx: AreaTx, run: NewRun): Promise<void> {
  const input = toColumns(run.input, `runs/${run.id}`)
  const says = saveableJson(shortValuesOf('inline' in run.input ? run.input.inline : (run.whole ?? null)))
  await sqlOf(tx)`
    insert into runs (area_id, id, case_id, release_id, package, workflow, parent_run_id, state, started_by_kind, started_by, is_test,
      input, input_digest, input_size, created_at, started_at, deadline_at, subject, search_subject, repeats_run_id, repeats_from, origin_run_id, origin_at, parent_step, asked_by, settings_number, passed_on, connections, mail_sender, mail_in_copy, cost_centre)
    values (${tx.area}, ${run.id}, ${run.caseId}, ${run.releaseId}, ${run.package}, ${run.workflow}, ${run.parentRunId ?? null}, ${run.state}, ${run.startedBy.kind}, ${run.startedBy.id}, ${run.isTest ?? false},
      ${input.json}::text::jsonb, ${input.digest}, ${input.size}, ${run.at}, ${run.state === 'running' ? run.at : null}, ${run.deadlineAt ?? null},
      ${run.subject ?? null}, lower(${run.subject ?? null}::text),
      ${run.repeats?.runId ?? null}, ${run.repeats?.from ? JSON.stringify(run.repeats.from) : null}::text::jsonb, ${run.repeats?.origin.runId ?? null}, ${run.repeats?.origin.at ?? null},
      ${run.parentStep ?? null}, ${run.askedBy ? JSON.stringify(run.askedBy) : null}::text::jsonb,
      -- a run that another one has started works with the settings of that one
      coalesce((select settings_number from runs where area_id = ${tx.area} and id = ${run.parentRunId ?? null}), (select settings_number from areas where id = ${tx.area})),
      coalesce(${run.passOn ? JSON.stringify(run.passOn) : null}::text::jsonb, (select passed_on from runs where area_id = ${tx.area} and id = ${run.parentRunId ?? null})),
      ${run.connections ? JSON.stringify(run.connections) : null}::text::jsonb, ${run.mailSender ?? null},
      ${run.mailInCopy ?? false} or coalesce((select mail_in_copy from runs where area_id = ${tx.area} and id = ${run.parentRunId ?? run.repeats?.runId ?? null}), false),
      -- and counts for the cost centre of that one
      case when ${run.parentRunId ?? null}::text is null then cost_centre_of(${tx.area}, ${run.forPerson ?? (run.startedBy.kind === 'person' ? run.startedBy.id : null)}, ${says}::text::jsonb)
        else (select cost_centre from runs where area_id = ${tx.area} and id = ${run.parentRunId ?? null}) end)`
}

export interface RunSummary {
  id: string
  caseId: string
  caseKey: string
  /** What it is about, when another run has started it: the key that its own workflow gives a case. Null when that says nothing more than `caseKey`. */
  subject: string | null
  releaseId: string
  package: string
  workflow: string
  parentRunId: string | null
  /** Null: it repeats none. */
  repeats: RepeatOf | null
  state: RunState
  startedBy: { kind: StarterKind; id: string }
  isTest: boolean
  /** It belongs to the try of a draft (`../tries`): it reaches only what is for tests. */
  isTry: boolean
  /** `NewRun.connections` */
  connections: RunConnections | null
  error: RunError | null
  /** Of the models. */
  costUsd: Decimal
  createdAt: Date
  startedAt: Date | null
  deadlineAt: Date | null
  endedAt: Date | null
}

export interface RunRow extends RunSummary {
  input: Kept
  /** `NewRun.passOn` */
  passOn: Record<string, string> | null
  /** `NewRun.mailInCopy` */
  mailInCopy: boolean
  output: Kept | undefined
}

interface RawRun {
  id: string
  case_id: string
  case_key: string
  subject: string | null
  release_id: string
  package: string
  workflow: string
  parent_run_id: string | null
  repeats_run_id: string | null
  repeats_from: string | null
  origin_run_id: string | null
  origin_at: Date | null
  state: RunState
  started_by_kind: StarterKind
  started_by: string
  is_test: boolean
  is_try: boolean
  connections: string | null
  error: string | null
  cost_usd: string
  created_at: Date
  started_at: Date | null
  deadline_at: Date | null
  ended_at: Date | null
}

/** The case has another run now, when the one before was the one that it named: whoever comes with the same key gets the new one. */
export async function giveCaseTo(tx: AreaTx, caseId: string, runs: { from: readonly string[]; to: string }): Promise<void> {
  await sqlOf(tx)`update cases set run_id = ${runs.to} where area_id = ${tx.area} and id = ${caseId} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runs.from)}::text::jsonb))`
}

/** Of a row with the columns of `RepeatOf`. */
export const toRepeat = (row: Pick<RawRun, 'repeats_run_id' | 'repeats_from' | 'origin_run_id' | 'origin_at'>): RepeatOf | null =>
  row.repeats_run_id === null ? null : { runId: row.repeats_run_id, from: row.repeats_from === null ? null : (JSON.parse(row.repeats_from) as string[]), origin: { runId: row.origin_run_id!, at: row.origin_at! } }

function toSummary(row: RawRun): RunSummary {
  return {
    id: row.id,
    caseId: row.case_id,
    caseKey: row.case_key,
    subject: row.subject,
    releaseId: row.release_id,
    package: row.package,
    workflow: row.workflow,
    parentRunId: row.parent_run_id,
    repeats: toRepeat(row),
    state: row.state,
    startedBy: { kind: row.started_by_kind, id: row.started_by },
    isTest: row.is_test,
    isTry: row.is_try,
    connections: row.connections === null ? null : (JSON.parse(row.connections) as RunConnections),
    error: row.error === null ? null : (JSON.parse(row.error) as RunError),
    costUsd: row.cost_usd,
    createdAt: row.created_at,
    startedAt: row.started_at,
    deadlineAt: row.deadline_at,
    endedAt: row.ended_at,
  }
}

export async function getRun(tx: AreaTx, runId: string): Promise<RunRow | null> {
  interface Raw extends RawRun {
    input: string | null
    input_digest: string | null
    input_size: string | null
    output: string | null
    output_digest: string | null
    output_size: string | null
    passed_on: string | null
    mail_in_copy: boolean
  }
  const row = one(
    await sqlOf(tx)<Raw>`
      select r.id, r.case_id, c.key as case_key, r.subject, r.release_id, r.package, r.workflow, r.parent_run_id, r.repeats_run_id, r.repeats_from::text as repeats_from, r.origin_run_id, r.origin_at, r.state, r.started_by_kind, r.started_by, r.is_test, c.is_try, r.connections::text as connections, r.error::text as error,
        trim_scale(r.cost_usd + r.cost_rest)::text as cost_usd, r.created_at, r.started_at, r.deadline_at, r.ended_at,
        r.input::text as input, r.input_digest, r.input_size, r.output::text as output, r.output_digest, r.output_size, r.passed_on::text as passed_on, r.mail_in_copy
      from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
      where r.area_id = ${tx.area} and r.id = ${runId}`,
  )
  if (!row) return null
  const owner = `runs/${row.id}` as const
  return { ...toSummary(row), passOn: readPassedOn(row.passed_on), mailInCopy: row.mail_in_copy, input: fromColumns(owner, row.input, row.input_digest, row.input_size)!, output: fromColumns(owner, row.output, row.output_digest, row.output_size) }
}

export interface RunFilter {
  /** Only these. */
  ids?: readonly string[]
  package?: string
  workflow?: string
  states?: readonly RunState[]
  /** Only those that ended after this time, and whose record is still there. */
  endedAfter?: Date
  /** Only those that work in the name of this person, with the runs that these have started. */
  forPerson?: string
  /** Only those that this access key has begun itself, without the runs that these have started. */
  begunBy?: string
  /** Only what people call a case: no answer in a conversation, and no run that another one has started. */
  onlyCases?: boolean
  /** Without those that nobody has to look at: another run has repeated them, or they are tried again by themselves after this moment, or a person has said that nothing is left to do there. The same goes for a run that such a run has started. */
  withoutTriedAgainAt?: Date
  /** Only those that work with this choice of a connection, as the package calls it. */
  choice?: { connection: string; key: string }
  /** The last run of the page before. */
  before?: { createdAt: Date; id: string }
  /** At most 200; 50 without it, and with `ids` every one of them. */
  limit?: number
}

/** The newest runs first, without their inputs and outputs. */
export async function listRuns(tx: AreaTx, filter: RunFilter = {}): Promise<RunSummary[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const rows = await sql<RawRun>`
    select r.id, r.case_id, c.key as case_key, r.subject, r.release_id, r.package, r.workflow, r.parent_run_id, r.repeats_run_id, r.repeats_from::text as repeats_from, r.origin_run_id, r.origin_at, r.state, r.started_by_kind, r.started_by, r.is_test, c.is_try, r.connections::text as connections, r.error::text as error,
      trim_scale(r.cost_usd + r.cost_rest)::text as cost_usd, r.created_at, r.started_at, r.deadline_at, r.ended_at
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.area_id = ${tx.area}
      ${filter.ids === undefined ? part`` : part`and r.id = any(array(select jsonb_array_elements_text(${JSON.stringify(filter.ids)}::text::jsonb)))`}
      ${runsThatFit(tx, filter)}
    order by r.created_at desc, r.id desc limit ${filter.ids !== undefined && filter.limit === undefined ? filter.ids.length : pageSize(filter.limit)}`
  return rows.map(toSummary)
}

export interface RunThatFailed extends Pick<RunSummary, 'id' | 'package' | 'workflow' | 'releaseId'> {
  /** Of its error. */
  code: string
  endedAt: Date
  /** Its time is over, or its data was deleted: it never goes on. */
  isOver: boolean
}

/** The runs that failed after `endedAfter` and whose record is still there, the latest first: only what is needed to put many of them together. */
export async function listFailedRuns(tx: AreaTx, { endedAfter, at, limit }: { endedAfter: Date; at: Date; limit: number }): Promise<RunThatFailed[]> {
  const rows = await sqlOf(tx)<{ id: string; package: string; workflow: string; release_id: string; code: string | null; ended_at: Date; is_over: boolean }>`
    select r.id, r.package, r.workflow, r.release_id, r.error ->> 'code' as code, r.ended_at, (r.deadline_at <= ${at}) is true or c.data_key_destroyed_at is not null or r.values_deleted_at is not null as is_over
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.area_id = ${tx.area}
      ${runsThatFit(tx, { states: ['failed'], endedAfter })}
    order by r.ended_at desc, r.id desc limit ${limit}`
  return rows.map((row) => ({ id: row.id, package: row.package, workflow: row.workflow, releaseId: row.release_id, code: row.code ?? '', endedAt: row.ended_at, isOver: row.is_over }))
}

export interface StepThatFailed {
  runId: string
  /** The id of the step in the workflow, and the code of its error. Null for what has no row of its own, such as the output of a run. */
  step: string | null
  code: string | null
  /** Nobody knows yet whether an action of this run has happened. */
  hasUnknownResult: boolean
  /** The run `inside`, when it is there. */
  inside: Pick<RunSummary, 'id' | 'workflow' | 'state'> | null
}

/** What each of these runs failed at. `key`: of the step in the run, such as `look/2`. `inside`: the id of the run that this step may have started. */
export async function stepsThatFailed(tx: AreaTx, steps: ReadonlyArray<{ runId: string; key: string; inside: string }>): Promise<StepThatFailed[]> {
  const rows = await sqlOf(tx)<{ run_id: string; step: string | null; code: string | null; has_unknown: boolean; inside_id: string | null; inside_workflow: string; inside_state: RunState }>`
    select wanted."runId" as run_id, s.step, s.code, i.id as inside_id, i.workflow as inside_workflow, i.state as inside_state,
      exists (select 1 from action_attempts a where a.area_id = ${tx.area} and a.run_id = wanted."runId" and a.state = 'unknown') as has_unknown
    from jsonb_to_recordset(${JSON.stringify(steps)}::text::jsonb) as wanted("runId" text, key text, inside text)
      left join lateral (
        select t.step, t.error ->> 'code' as code from run_steps t
        where t.area_id = ${tx.area} and t.run_id = wanted."runId" and t.key = wanted.key and t.state = 'failed' order by t.attempt desc limit 1
      ) s on true
      left join runs i on i.area_id = ${tx.area} and i.id = wanted.inside`
  return rows.map((row) => ({ runId: row.run_id, step: row.step, code: row.code, hasUnknownResult: row.has_unknown, inside: row.inside_id === null ? null : { id: row.inside_id, workflow: row.inside_workflow, state: row.inside_state } }))
}

/** Moves a run from one of the states `from` to `to`. A final state sets the end and keeps the output or the error; a run that goes on has neither. `observationIds`: what the output rests on, or the failure. */
export async function moveRun(tx: AreaTx, runId: string, change: { from: readonly RunState[]; to: RunState; at: Date; output?: Kept; observationIds?: readonly string[]; error?: RunError }): Promise<boolean> {
  const output = toColumns(change.output, `runs/${runId}`)
  const rows = await sqlOf(tx)`
    update runs set state = ${change.to},
      started_at = case when ${change.to} = 'running' then coalesce(started_at, ${change.at}) else started_at end,
      ended_at = ${isFinalRun(change.to) ? change.at : null},
      output = coalesce(${output.json}::text::jsonb, output), output_digest = coalesce(${output.digest}, output_digest), output_size = coalesce(${output.size}, output_size),
      output_rests = coalesce(${change.observationIds ? JSON.stringify(change.observationIds) : null}::text::jsonb, output_rests),
      error = case when ${change.to} = 'running' then null else coalesce(${change.error ? JSON.stringify(change.error) : null}::text::jsonb, error) end
    where area_id = ${tx.area} and id = ${runId} and state = any(string_to_array(${change.from.join(',')}, ','))
    returning id`
  return rows.length > 0
}

/** The observations that the output of a run rests on, or its failure. */
export async function restsOfRun(tx: AreaTx, runId: string): Promise<string[]> {
  const row = one(await sqlOf(tx)<{ ids: string }>`select output_rests::text as ids from runs where area_id = ${tx.area} and id = ${runId}`)
  return row === null ? [] : (JSON.parse(row.ids) as string[])
}

/** Runs that are not at their end, for each release: a release with open runs stays. */
export async function countOpenRuns(tx: AreaTx, releaseId: string): Promise<number> {
  const [row] = await sqlOf(tx)<{ n: number }>`select count(*)::int as n from runs where area_id = ${tx.area} and release_id = ${releaseId} and ended_at is null`
  return row!.n
}

/** A run as whoever writes about it needs it. */
export interface HeldRun {
  state: RunState
  caseId: string
  workflow: string
  releaseDigest: string
}

/** Holds the row of a run until the transaction ends: what is written about one run is written one after the other. Null: there is no such run. */
export async function holdRun(tx: AreaTx, runId: string): Promise<HeldRun | null> {
  return one(
    await sqlOf(tx)<HeldRun>`
      select r.state, r.case_id as "caseId", r.workflow, l.digest as "releaseDigest" from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
      where r.area_id = ${tx.area} and r.id = ${runId} for no key update of r`,
  )
}

/**
 * Holds the runs that this one names: the one that has started it, the one that it repeats and the first of those. Whoever changes a run twice in one transaction
 * asks for them, and whoever deletes the data of their case holds all runs of it, the oldest first. So this comes before `holdRun`, for a run that is over.
 */
export async function holdRunsBefore(tx: AreaTx, runId: string): Promise<void> {
  await sqlOf(tx)`
    select r.id from runs r where r.area_id = ${tx.area} and r.id in (select unnest(array[n.parent_run_id, n.repeats_run_id, n.origin_run_id]) from runs n where n.area_id = ${tx.area} and n.id = ${runId}) order by r.id for key share of r`
}

/** A transaction that is about to name this run asks for it before its case, as whoever deletes the data of the case does: PostgreSQL would ask only when the name is written. */
export async function holdNamedRun(tx: AreaTx, runId: string): Promise<void> {
  await sqlOf(tx)`select 1 from runs where area_id = ${tx.area} and id = ${runId} for key share`
}

/** The digest of the release that a run works with. It never changes. Null: there is no such run. */
export async function releaseOfRun(tx: AreaTx, runId: string): Promise<string | null> {
  const row = one(await sqlOf(tx)<{ digest: string }>`select l.digest from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id where r.area_id = ${tx.area} and r.id = ${runId}`)
  return row?.digest ?? null
}

/** The digests of the releases that work on a case now: those of its open runs, and where none is open, the one of the newest run. */
export async function releasesOfCase(tx: AreaTx, caseId: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ digest: string }>`
    select distinct l.digest from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
    where r.area_id = ${tx.area} and r.case_id = ${caseId}
      and (r.ended_at is null or r.id = (select n.id from runs n where n.area_id = ${tx.area} and n.case_id = ${caseId} order by (n.ended_at is null) desc, n.created_at desc, n.id desc limit 1))
    order by l.digest`
  return all(rows).map(({ digest }) => digest)
}

/** The open runs that steps of this run have started, the oldest first. */
export async function listOpenInnerRuns(tx: AreaTx, parentRunId: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`select id from runs where area_id = ${tx.area} and parent_run_id = ${parentRunId} and ended_at is null order by created_at, id`
  return all(rows).map((row) => row.id)
}

/** Steps whose rows say that they are at work, while only the steps inside them are. */
const AROUND = 'choose,parallel,each,repeat'

/**
 * An open run is `running` while one of its steps works, `paused` when nothing works and a stop holds it back, and `waiting` when each of its open
 * steps waits for somebody or something. What an agent does has no row of its own: a stop inside of it counts for its step. Hold the run before.
 * `asksFirst`: a person is asked before the first step, so nothing works.
 */
export async function settleRunState(tx: AreaTx, runId: string, asksFirst = false): Promise<void> {
  await sqlOf(tx)`
    update runs r set state = s.state
    from (select case
          when count(*) filter (where t.state = 'running' and t.kind <> all(string_to_array(${AROUND}, ','))
            and not exists (select 1 from stopped_runs w where w.area_id = t.area_id and w.run_id = t.run_id and (w.step = t.key or starts_with(w.step, t.key || '/')))) > 0 then 'running'
          when exists (select 1 from stopped_runs where area_id = ${tx.area} and run_id = ${runId}) then 'paused'
          when count(*) filter (where t.state = 'waiting') > 0 or (count(*) = 0 and ${asksFirst}) then 'waiting' else 'running' end as state
      from run_steps t where t.area_id = ${tx.area} and t.run_id = ${runId} and t.ended_at is null) s
    where r.area_id = ${tx.area} and r.id = ${runId} and r.state in ('running', 'waiting', 'paused') and r.state <> s.state`
}

export type StepState = 'running' | 'waiting' | 'done' | 'failed' | 'skipped' | 'canceled'

export interface NewStep {
  runId: string
  /** The step's id, with the item of `each` and the round of `repeat`. */
  key: string
  attempt?: number
  step: string
  kind: string
  input?: Kept
  at: Date
}

/** Writes the start of a step. False: this attempt of the step was started before, and its row stays as it is. */
export async function startStep(tx: AreaTx, step: NewStep): Promise<boolean> {
  const input = toColumns(step.input, `runs/${step.runId}`)
  const rows = await sqlOf(tx)`
    insert into run_steps (area_id, run_id, key, attempt, step, kind, state, input, input_digest, input_size, started_at)
    values (${tx.area}, ${step.runId}, ${step.key}, ${step.attempt ?? 1}, ${step.step}, ${step.kind}, 'running', ${input.json}::text::jsonb, ${input.digest}, ${input.size}, ${step.at})
    on conflict (area_id, run_id, key, attempt) do nothing returning key`
  return rows.length > 0
}

export interface TakenStepRow {
  key: string
  step: string
  kind: string
  state: 'done' | 'failed' | 'skipped'
  output: Kept
  error?: RunError
}

/** Steps that this run has from another one. Their rows stand in this order, also when all have the same moment. Those that are there already stay. */
export async function addTakenSteps(tx: AreaTx, { runId, from, steps, at }: { runId: string; from: string; steps: readonly TakenStepRow[]; at: Date }): Promise<void> {
  const rows = steps.map(({ key, step, kind, state, output, error }, index) => {
    const { json, digest, size } = toColumns(output, `runs/${runId}`)
    return { key, step, kind, state, output: json, digest, size, error: error ?? null, n: index }
  })
  await sqlOf(tx)`
    insert into run_steps (area_id, run_id, key, attempt, step, kind, state, output, output_digest, output_size, error, started_at, ended_at, taken_from)
    select ${tx.area}, ${runId}, key, 1, step, kind, state, output::jsonb, digest, size, error, ${at}::timestamptz + n * interval '1 microsecond', ${at}::timestamptz + n * interval '1 microsecond', ${from}
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as taken (key text, step text, kind text, state text, output text, digest text, size bigint, error jsonb, n integer)
    on conflict (area_id, run_id, key, attempt) do nothing`
}

/** Marks an open step as waiting (for a person, an event, a time) or as running again. `until`: the time for which it waits, when it waits for one. `because`: the code of the outcome after which it is tried again then. */
export async function moveStep(tx: AreaTx, step: { runId: string; key: string; attempt?: number; to: 'running' | 'waiting'; until?: Date; because?: string }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update run_steps set state = ${step.to}, waits_until = ${step.until ?? null}, waits_because = ${step.because ?? null}
    where area_id = ${tx.area} and run_id = ${step.runId} and key = ${step.key} and attempt = ${step.attempt ?? 1} and ended_at is null returning key`
  return rows.length > 0
}

/** Writes the end of a step. False: it had ended before, and nothing changed. */
export async function endStep(
  tx: AreaTx,
  step: { runId: string; key: string; attempt?: number; state: 'done' | 'failed' | 'skipped' | 'canceled'; output?: Kept; error?: RunError; at: Date },
): Promise<boolean> {
  const output = toColumns(step.output, `runs/${step.runId}`)
  // a call in it that waited for room in a budget waits no more, also when the step came to its end in the middle of it
  const rows = await sqlOf(tx)`
    with rests as (delete from budget_rests where area_id = ${tx.area} and run_id = ${step.runId} and starts_with(step, ${step.key} || '/'))
    update run_steps set state = ${step.state}, output = ${output.json}::text::jsonb, output_digest = ${output.digest}, output_size = ${output.size},
      error = ${step.error ? JSON.stringify(step.error) : null}::text::jsonb, waits_until = null, waits_because = null, ended_at = ${step.at}
    where area_id = ${tx.area} and run_id = ${step.runId} and key = ${step.key} and attempt = ${step.attempt ?? 1} and ended_at is null returning key`
  return rows.length > 0
}

/**
 * Starts the steps with these keys once more that had failed the last time, with the input that they had. The kind of each that began, the
 * one that began first before those inside of it; a step that did not fail, or whose attempt is there already, is not among them.
 */
export async function startStepsAgain(tx: AreaTx, again: { runId: string; keys: readonly string[]; attempt: number; at: Date }): Promise<Array<{ key: string; kind: string }>> {
  return all(await sqlOf(tx)<{ key: string; kind: string }>`
    with last as (
      select one.* from (select distinct named from jsonb_array_elements_text(${JSON.stringify(again.keys)}::text::jsonb) named) names
      cross join lateral (
        select key, step, kind, state, input, input_digest, input_size, started_at from run_steps where area_id = ${tx.area} and run_id = ${again.runId} and key = named order by attempt desc limit 1
      ) one
    ), begun as (
      insert into run_steps (area_id, run_id, key, attempt, step, kind, state, input, input_digest, input_size, started_at)
      select ${tx.area}, ${again.runId}, key, ${again.attempt}, step, kind, 'running', input, input_digest, input_size, ${again.at} from last where state = 'failed'
      on conflict (area_id, run_id, key, attempt) do nothing returning key
    )
    select key, kind from last join begun using (key) order by started_at, key`)
}

/**
 * Adds what a call of a model cost to its run and to the step in which it was made, in the transaction that writes the call into the record.
 * So nobody else adds up what a run costs. `step`: the key of the step, or of what goes on inside of it, such as `assess/2/attempt-2/clerk/1`.
 */
export async function addCost(tx: AreaTx, { runId, step, usd }: { runId: string; step: string; usd: Decimal }): Promise<void> {
  // a run with many branches is one row: it is not touched for nothing
  if (Number(usd) === 0) return
  const parts = step.split('/')
  const around = parts.map((_, at) => parts.slice(0, at + 1).join('/'))
  await sqlOf(tx)`
    with the_step as (
      update run_steps set cost_usd = cost_usd + round(${usd}::numeric, 6), cost_rest = cost_rest + ${usd}::numeric - round(${usd}::numeric, 6) where area_id = ${tx.area} and run_id = ${runId} and (key, attempt) = (
        select last.key, last.attempt from jsonb_array_elements_text(${JSON.stringify(around)}::text::jsonb) named
        cross join lateral (select key, attempt from run_steps where area_id = ${tx.area} and run_id = ${runId} and key = named order by attempt desc limit 1) last
        order by length(last.key) desc limit 1)
    )
    update runs set cost_usd = cost_usd + round(${usd}::numeric, 6), cost_rest = cost_rest + ${usd}::numeric - round(${usd}::numeric, 6) where area_id = ${tx.area} and id = ${runId}`
}

export interface OpenStep {
  key: string
  attempt: number
  step: string
  kind: string
}

export async function listOpenSteps(tx: AreaTx, runId: string): Promise<OpenStep[]> {
  return all(await sqlOf(tx)<OpenStep>`select key, attempt, step, kind from run_steps where area_id = ${tx.area} and run_id = ${runId} and ended_at is null order by started_at, key`)
}

export interface StepRow {
  key: string
  attempt: number
  step: string
  kind: string
  state: StepState
  input: Kept | undefined
  output: Kept | undefined
  error: RunError | null
  costUsd: Decimal
  startedAt: Date
  endedAt: Date | null
  /** The run that has done it, when this one has only taken over the result. */
  takenFrom: string | null
  /** What it gave left the record, because the terms of a system do not allow to keep it. Then `output` has null in its place. */
  outputLeftAt: Date | null
}

interface RawStep {
  key: string
  attempt: number
  step: string
  kind: string
  state: StepState
  input: string | null
  input_digest: string | null
  input_size: string | null
  output: string | null
  output_digest: string | null
  output_size: string | null
  error: string | null
  cost_usd: string
  started_at: Date
  ended_at: Date | null
  taken_from: string | null
  output_left_at: Date | null
}

const toStep = (runId: string, row: RawStep): StepRow => ({
  key: row.key,
  attempt: row.attempt,
  step: row.step,
  kind: row.kind,
  state: row.state,
  input: fromColumns(`runs/${runId}`, row.input, row.input_digest, row.input_size),
  output: fromColumns(`runs/${runId}`, row.output, row.output_digest, row.output_size),
  error: row.error === null ? null : (JSON.parse(row.error) as RunError),
  costUsd: row.cost_usd,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  takenFrom: row.taken_from,
  outputLeftAt: row.output_left_at,
})

/** The steps of a run in the order of their start. */
export async function listSteps(tx: AreaTx, runId: string): Promise<StepRow[]> {
  const rows = await sqlOf(tx)<RawStep>`
    select key, attempt, step, kind, state, input::text as input, input_digest, input_size, output::text as output, output_digest, output_size, error::text as error, trim_scale(cost_usd + cost_rest)::text as cost_usd, started_at, ended_at, taken_from, output_left_at
    from run_steps where area_id = ${tx.area} and run_id = ${runId} order by started_at, key, attempt`
  return rows.map((row) => toStep(runId, row))
}

/** The runs that the steps `workflow` of a run have started, by the keys of the steps. */
export async function listStartsOfRuns(tx: AreaTx, runId: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ key: string }>`select distinct key from run_steps where area_id = ${tx.area} and run_id = ${runId} and kind = 'workflow' and state <> 'skipped' order by key`
  return rows.map(({ key }) => key)
}

/** Which of these `ids` are runs that this one has started. */
export async function listStartedOf(tx: AreaTx, runId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await sqlOf(tx)<{ id: string }>`select id from runs where area_id = ${tx.area} and parent_run_id = ${runId} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  return new Set(rows.map(({ id }) => id))
}

/** The runs in which agents of other packages have answered agents of this run, the last one first. `call`: only this call, by its key without the attempts in it. */
export async function listAskedRuns(tx: AreaTx, parentRunId: string, call: string | null = null): Promise<Array<{ runId: string; key: string }>> {
  return all(await sqlOf(tx)<{ runId: string; key: string }>`
    select id as "runId", parent_step as key from runs
    where area_id = ${tx.area} and parent_run_id = ${parentRunId} and asked_by is not null and (${call}::text is null or regexp_replace(parent_step, '/attempt-[0-9]+(?=/)', '', 'g') = ${call})
    order by created_at desc, id limit 1000`)
}

/** The call of an agent for which this run was started, by its key in the run above. Null: no agent of another package asked for it. */
export async function askedFor(tx: AreaTx, runId: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ key: string }>`select parent_step as key from runs where area_id = ${tx.area} and id = ${runId} and asked_by is not null`)?.key ?? null
}

/**
 * What a step was given, the last time that it began. Without `input`: it has not begun, or it was given nothing. `taken`: this run has the
 * result from that one, which has done the step and was given this, and what came out. `actionId`: the last attempt in the ledger of an action that the
 * step has asked for itself, as a step of a workflow does; what an agent asked for has the record. `hasLeft`: something of it left the record, because
 * the terms of a system do not allow to keep it.
 */
export async function inputOfStep(tx: AreaTx, runId: string, key: string): Promise<{ input: Kept | undefined; hasLeft: boolean; taken: { runId: string; output: Kept | undefined } | null; actionId: string | null }> {
  const read = async (id: string) => one(await sqlOf(tx)<Pick<RawStep, 'input' | 'input_digest' | 'input_size' | 'output' | 'output_digest' | 'output_size' | 'taken_from'> & { has_left: boolean; output_has_left: boolean }>`
    select input::text as input, input_digest, input_size, output::text as output, output_digest, output_size, taken_from, input_left_at is not null as has_left, output_left_at is not null as output_has_left
    from run_steps where area_id = ${tx.area} and run_id = ${id} and key = ${key} order by attempt desc limit 1`)
  const row = await read(runId)
  const from = row?.taken_from ?? null
  const done = from === null ? row : await read(from)
  const action = one(await sqlOf(tx)<{ id: string }>`
    select id from action_attempts where area_id = ${tx.area} and run_id = ${from ?? runId} and request_key = ${key} and undoes is null order by claimed_at desc limit 1`)
  return {
    actionId: action?.id ?? null,
    hasLeft: done?.has_left === true || (from !== null && row!.output_has_left),
    input: done ? fromColumns(`runs/${from ?? runId}`, done.input, done.input_digest, done.input_size) : undefined,
    taken: from === null ? null : { runId: from, output: fromColumns(`runs/${runId}`, row!.output, row!.output_digest, row!.output_size) },
  }
}

/** One attempt of a step. Asked for by its whole key: a run can have 100,000 steps, and asks this at the end of each. */
export async function getStep(tx: AreaTx, runId: string, { key, attempt }: Pick<StepRow, 'key' | 'attempt'>): Promise<StepRow | null> {
  const row = one(await sqlOf(tx)<RawStep>`
    select key, attempt, step, kind, state, input::text as input, input_digest, input_size, output::text as output, output_digest, output_size, error::text as error, trim_scale(cost_usd + cost_rest)::text as cost_usd, started_at, ended_at, taken_from, output_left_at
    from run_steps where area_id = ${tx.area} and run_id = ${runId} and key = ${key} and attempt = ${attempt}`)
  return row ? toStep(runId, row) : null
}
