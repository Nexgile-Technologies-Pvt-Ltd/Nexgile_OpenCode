/**
 * The record on PostgreSQL (RTM-8): what happened in a run, and what people changed in an area. Rows are only added. The numbers have
 * no gap, also when several programs write at once: who adds an event holds the row of the run (or of the area) until its
 * transaction ends.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Json } from '../contracts/json.ts'
import type { Actor, ToolRef } from '../contracts/scope.ts'
import { appendTo } from './area-events.ts'
import { all, one, pageSize, partOf, rowsOfEach, sqlOf, type AreaTx } from './internal.ts'
import { runsThatRead } from './observations.ts'
import { runFamilies, runFamily } from './run-family.ts'
import { fromColumns, toColumns, type Kept } from './values.ts'

/** The place of the next event: its number, and the digest of the one before it (null for the first). */
export interface EventPlace {
  number: number
  previousDigest: string | null
}

/** The place in a run, and what the run belongs to: an event that says something else is not written. */
export interface RunEventPlace extends EventPlace {
  caseId: string
  releaseDigest: string
}

export interface NewRunEvent {
  at: Date
  type: string
  v: number
  actor: Actor
  releaseDigest: string
  details?: Kept
  /** Personal data, encrypted with the key of the case, or where its bytes lie in the object store (`../record/private-part.ts`). */
  private?: Uint8Array
  /** SHA-256 over the event and its place. */
  digest: string
}

export interface RunEventRow extends NewRunEvent, EventPlace {
  key: string
}

interface RawRunEvent {
  number: number
  key: string
  at: Date
  type: string
  v: number
  actor_kind: Actor['kind']
  actor_id: string | null
  actor_called_by: string | null
  actor_key: string | null
  release_digest: string
  details: string | null
  details_digest: string | null
  details_size: string | null
  private: Uint8Array | null
  previous_digest: string | null
  digest: string
}

const toEvent = (runId: string, row: RawRunEvent): RunEventRow => {
  const details = fromColumns(`records/${runId}`, row.details, row.details_digest, row.details_size)
  return {
    number: row.number,
    key: row.key,
    at: row.at,
    type: row.type,
    v: row.v,
    actor: (row.actor_kind === 'system' ? { kind: 'system' } : { kind: row.actor_kind, id: row.actor_id ?? '', ...(row.actor_called_by !== null && { calledBy: row.actor_called_by }), ...(row.actor_key !== null && { key: row.actor_key }) }) as Actor,
    releaseDigest: row.release_digest,
    ...(details ? { details } : {}),
    ...(row.private ? { private: new Uint8Array(row.private) } : {}),
    previousDigest: row.previous_digest,
    digest: row.digest,
  }
}

/** Takes the row of the run, as the next event will. False: there is no such run. */
export async function holdRunRecord(tx: AreaTx, runId: string): Promise<boolean> {
  const rows = await sqlOf(tx)`select id from runs where area_id = ${tx.area} and id = ${runId} for no key update`
  return rows.length > 0
}

/**
 * Adds an event to a run. `key` names it in the run: the event of this name that is there already is answered instead. Null: there is
 * no such run. `make` gets the place and answers the event; it does not wait for anything outside, because the run is held. What it needs from
 * this transaction, `meanwhile` asks in the same trip, after the row of the run.
 */
export async function appendRunEvent(tx: AreaTx, runId: string, key: string, make: (place: RunEventPlace) => NewRunEvent, meanwhile?: () => Promise<void>): Promise<{ event: RunEventRow; isNew: boolean } | null> {
  const sql = sqlOf(tx)
  // Both go in one trip. The server answers the second one after it has the lock for the first: whoever wrote this key before us is done
  const [runs, events] = await Promise.all([
    sql<{ event_count: number; event_digest: string | null; case_id: string; release_digest: string }>`
      select r.event_count, r.event_digest, r.case_id, l.digest as release_digest from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
      where r.area_id = ${tx.area} and r.id = ${runId} for no key update of r`,
    sql<RawRunEvent>`
      select number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details::text as details, details_digest, details_size, private, previous_digest, digest
      from run_events where area_id = ${tx.area} and run_id = ${runId} and key = ${key}`,
    meanwhile?.(),
  ])
  const [run, there] = [one(runs), one(events)]
  if (!run) return null
  if (there) return { event: toEvent(runId, there), isNew: false }
  const place: EventPlace = { number: run.event_count + 1, previousDigest: run.event_digest }
  const event = make({ ...place, caseId: run.case_id, releaseDigest: run.release_digest })
  const details = toColumns(event.details, `records/${runId}`)
  await Promise.all([
    sql`
    insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details, details_digest, details_size, private, previous_digest, digest)
    values (${tx.area}, ${runId}, ${place.number}, ${key}, ${event.at}, ${event.type}, ${event.v}, ${event.actor.kind}, ${'id' in event.actor ? event.actor.id : null}, ${event.actor.kind === 'agent' ? (event.actor.calledBy ?? null) : null}, ${event.actor.kind === 'agent' ? (event.actor.key ?? null) : null}, ${event.releaseDigest},
      ${details.json}::text::jsonb, ${details.digest}, ${details.size}, ${event.private ?? null}, ${place.previousDigest}, ${event.digest})`,
    sql`update runs set event_count = ${place.number}, event_digest = ${event.digest} where area_id = ${tx.area} and id = ${runId}`,
  ])
  return { event: { ...event, ...place, key }, isNew: true }
}

/** The event of this name in the run, or null. */
export async function getRunEvent(tx: AreaTx, runId: string, key: string): Promise<RunEventRow | null> {
  const row = one(
    await sqlOf(tx)<RawRunEvent>`
      select number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details::text as details, details_digest, details_size, private, previous_digest, digest
      from run_events where area_id = ${tx.area} and run_id = ${runId} and key = ${key}`,
  )
  return row && toEvent(runId, row)
}

/**
 * What each step of a run rests on, by the last event that says so. `tooLarge`: the numbers of the events whose details lie in the object store, because
 * there is so much in them. Whoever wants to know reads those with the record.
 */
export async function listRestsOfSteps(tx: AreaTx, runId: string): Promise<{ rests: Map<string, string[]>; tooLarge: number[] }> {
  const rows = await sqlOf(tx)<{ number: number; step: string | null; ids: string | null }>`
    select number, details->>'step' as step, (details->'observationIds')::text as ids from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'step.finished'
    union all
    select e.number, one->>'step', (one->'observationIds')::text from run_events e left join lateral jsonb_array_elements(e.details->'steps') one on true
    where e.area_id = ${tx.area} and e.run_id = ${runId} and e.type = 'steps.taken'
    order by number`
  const [rests, tooLarge] = [new Map<string, string[]>(), new Set<number>()]
  for (const { number, step, ids } of rows) {
    if (step === null || ids === null) tooLarge.add(number)
    else rests.set(step, JSON.parse(ids) as string[])
  }
  return { rests, tooLarge: [...tooLarge] }
}

/** Where in the record of a run the result with this receipt stands, and the request that it answers. */
export interface ReceiptPlace {
  receipt: string
  /** This run, or one that belongs together with it. */
  runId: string
  requestKey: string
  done: number
  asked: number | null
  /** What an agent did on its workbench. */
  isOnBench: boolean
}

/** An object with these names, in which PostgreSQL finds one at once. A list it goes through from its beginning for each. */
const namesOf = (ids: readonly string[]): string => JSON.stringify(Object.fromEntries(ids.map((id) => [id, 1])))

/**
 * The places of the results with these receipts, in the record of this run and of those that belong together with it, the oldest first. What any
 * other run has read is not here. A run can rest on thousands of them: it goes through its record once, and looks each receipt up in an object,
 * because PostgreSQL compares each one with each one when it does not know yet how many there are.
 */
export async function placesOfReceipts(tx: AreaTx, runId: string, receipts: readonly string[]): Promise<ReceiptPlace[]> {
  if (receipts.length === 0) return []
  const runs = await runsThatRead(tx, runId, receipts)
  return all(
    await sqlOf(tx)<ReceiptPlace>`
      select receipt, run_id as "runId", request_key as "requestKey", case type when 'code.kept' then ended else number end as done, asked, type = 'workbench.did' as "isOnBench"
      from (
        select run_id, number, at, type, details->>'receipt' as receipt, details->>'requestKey' as request_key,
          max(number) filter (where type in ('action.asked', 'code.asked')) over w as asked, max(number) filter (where type = 'code.ended') over w as ended
        from run_events
        where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))) and type in ('action.asked', 'action.done', 'code.asked', 'code.ended', 'code.kept', 'workbench.did')
        window w as (partition by run_id, details->>'requestKey' order by number)
      ) one
      where type in ('action.done', 'code.kept', 'workbench.did') and jsonb_exists((select ${namesOf(receipts)}::text::jsonb), receipt)
      order by at, run_id, number`,
  )
}

/**
 * The last query with which this request asked a database. Of a question over several sources: all of their queries, and how the rows were put together. In the order of the record. None: it
 * asked no database.
 */
export async function placesOfQueries(tx: AreaTx, { runId, requestKey }: Pick<ReceiptPlace, 'runId' | 'requestKey'>): Promise<number[]> {
  const rows = all(await sqlOf(tx)<{ number: number; isPart: boolean }>`
    select number, type = 'database.put_together' or details->>'part' is not null as "isPart" from run_events
    where area_id = ${tx.area} and run_id = ${runId} and type in ('database.asked', 'database.put_together') and details->>'requestKey' = ${requestKey} order by number`)
  const last = rows.at(-1)
  return last === undefined ? [] : last.isPart ? rows.filter(({ isPart }) => isPart).map(({ number }) => number) : [last.number]
}

/** The last word of each step about the sentences of its answer (SAF-5), and about the text of each of its actions, as numbers of events, in their order. `before`: only what was written before this event. */
export async function placesOfSentences(tx: AreaTx, runId: string, { before = null }: { before?: number | null } = {}): Promise<number[]> {
  const rows = await sqlOf(tx)<{ number: number }>`
    select max(number) as number from run_events
    where area_id = ${tx.area} and run_id = ${runId} and type = 'sentences.checked' and (${before}::int is null or number < ${before})
    group by details->>'step', details->'action'->>'requestKey' order by 1`
  return rows.map(({ number }) => number)
}

/** The steps that decided by a rule, used a memory, ran a program, made a file or worked on a computer or a workbench, are over, and rest on none of these observations. One that has failed does not say on what it rests, so it is none of them. */
export async function rulesWithout(tx: AreaTx, runId: string, observationIds: readonly string[]): Promise<Set<string>> {
  const rows = await sqlOf(tx)<{ step: string }>`
    select r.details->>'step' as step
    from run_events r join run_events f on f.area_id = r.area_id and f.run_id = r.run_id and f.type = 'step.finished' and f.details->>'step' = r.details->>'step'
    where r.area_id = ${tx.area} and r.run_id = ${runId} and r.type in ('rule.decided', 'answer.scored', 'sentences.checked', 'memory.used', 'memory.proposed', 'code.asked', 'file.made', 'file.written', 'file.not_written', 'computer.acted', 'knowledge.kept', 'workbench.did')
    group by r.details->>'step'
    having not bool_or(f.details->>'result' = 'failed' or case when f.details->'observationIds' is not null then exists (
      select from jsonb_array_elements_text(f.details->'observationIds') one where jsonb_exists((select ${namesOf(observationIds)}::text::jsonb), one)) else false end)`
  return new Set(rows.map(({ step }) => step))
}

/** A request that brought no answer: it was refused, it failed, or nobody knows what became of it. */
export interface FailedRequest {
  /** This run, or one that belongs together with it. */
  runId: string
  /** The event that says so. */
  number: number
  /** The event with what was asked. */
  asked: number
  requestKey: string
  step: string
  tool: ToolRef
  forPerson: string | null
  /** An agent has asked, and has heard why. In a workflow nobody hears it but the record. */
  isOfAgent: boolean
}

/** The requests of each of these runs, and of those that belong together with it, which brought no answer, in their order. */
export async function failedRequests(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, FailedRequest[]>> {
  if (runIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<Omit<FailedRequest, 'tool'> & { of: string; kind: ToolRef['kind']; id: string }>`
    with recursive ${runFamilies(tx, runIds)}, found as materialized (
      select f.seed, e.run_id, e.number, a.number as asked, e.request_key, a.details
      from families f cross join lateral (
          select run_id, number, details->>'requestKey' as request_key from run_events
          where area_id = ${tx.area} and run_id = f.id and type in ('action.refused', 'action.failed', 'action.unknown') offset 0) e
        cross join lateral (
          select number, type, details from run_events
          where area_id = ${tx.area} and run_id = e.run_id and type in ('action.asked', 'action.refused', 'action.failed', 'action.unknown') and details->>'requestKey' = e.request_key order by number limit 1) a
      where a.type = 'action.asked'
    )
    select s.run as of, run_id as "runId", number, asked, request_key as "requestKey", details->>'step' as step, details->'tool'->>'kind' as kind, details->'tool'->>'id' as id, details->>'forPerson' as "forPerson", details->>'agentId' is not null as "isOfAgent"
    from found join seeds s using (seed) order by run_id, number`
  return rowsOfEach(rows.map(({ kind, id, ...row }) => ({ ...row, tool: { kind, id } })))
}

/** The keys of what this run has asked systems without changing anything there. */
export async function readRequests(tx: AreaTx, runId: string): Promise<Set<string>> {
  const rows = await sqlOf(tx)<{ key: string }>`
    select details->>'requestKey' as key from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'action.asked' and details->'tool'->>'kind' = 'read'`
  return new Set(rows.map(({ key }) => key))
}

/**
 * What this run has asked after it had heard one of these answers. `first`: the number of the event that brought the first of them, or null. `requests`: with which keys they were asked for.
 * `questions`: the numbers of the reads, and of the calls of a helper, that can hold a value of them: their step names one that was there before
 * they were asked, or it does not say on what it rests, because it is not over or has failed.
 */
export async function askedAfter(tx: AreaTx, runId: string, receipts: readonly string[]): Promise<{ first: number | null; questions: Set<number>; requests: Set<string> }> {
  if (receipts.length === 0) return { first: null, questions: new Set(), requests: new Set() }
  const sql = sqlOf(tx)
  const heard = await sql<{ receipt: string; number: number; request: string }>`
    select details->>'receipt' as receipt, number, details->>'requestKey' as request from run_events
    where area_id = ${tx.area} and run_id = ${runId} and type = 'action.done' and jsonb_exists((select ${namesOf(receipts)}::text::jsonb), details->>'receipt')
    order by number`
  const first = heard[0]?.number ?? null
  const requests = new Set(heard.map(({ request }) => request))
  if (first === null) return { first, questions: new Set(), requests }
  // PostgreSQL does not know how many rows such a list has, and would compare each question with each step
  const rows = await sql<{ number: number; type: string; step: string; isDone: boolean; heard: number | null }>`
    select number, type, details->>'step' as step, details->>'result' = 'done' as "isDone",
      case when type = 'step.finished' then (select min((heard.at->>one)::int) from jsonb_array_elements_text(details->'observationIds') one) end as heard
    from run_events, (select ${JSON.stringify(Object.fromEntries(heard.map(({ receipt, number }) => [receipt, number])))}::text::jsonb as at) heard
    where area_id = ${tx.area} and run_id = ${runId} and number > ${first}
      and (type in ('helper.asked', 'step.finished') or (type = 'action.asked' and details->'tool'->>'kind' = 'read'))`
  /** From which event on a question of a step can hold such a value: the first of them that the step names. */
  const from = new Map<string, number>()
  for (const { type, step, isDone, heard: named } of rows) if (type === 'step.finished') from.set(step, Math.min(from.get(step) ?? Infinity, isDone ? (named ?? Infinity) : 0))
  return { first, requests, questions: new Set(rows.flatMap(({ type, number, step }) => (type !== 'step.finished' && number > (from.get(step) ?? 0) ? [number] : []))) }
}

/**
 * What in this run rests on these reads alone. `steps`: they are over, and whatever they have read is one of `own`. `before`: the number of the
 * first event that brings something which is no read (`reads` are all of the run), such as the answer of an action or of anybody but `person`, a page on the computer of an agent, what a command on its workbench printed, or what an agent remembers or a workflow has kept from other cases. A
 * step says on which reads it rests, and does not name those others: the kinds of steps below bring what a system, a person, an event, a function
 * or another run has answered. Null: there is none. `foreign`: that of the first read which is none of `own`. A program of an agent can use whatever
 * was there before it, so what it has given is one of `own` when it ended before both, and before `until`. `requests`: with which keys `own` were asked for.
 */
export async function restingOn(tx: AreaTx, runId: string, { own, reads, person, until = Infinity }: { own: readonly string[]; reads: readonly string[]; person: string; until?: number }): Promise<{ steps: Set<string>; before: number | null; foreign: number | null; requests: Set<string> }> {
  const { before, foreign, programs, requests } = one(await sqlOf(tx)<{ before: number | null; foreign: number | null; programs: string; requests: string }>`
    select
      (select coalesce(jsonb_agg(details->>'requestKey'), '[]') from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'action.done'
        and jsonb_exists((select ${namesOf(own)}::text::jsonb), details->>'receipt'))::text as requests,
      (select coalesce(jsonb_agg(jsonb_build_array(number, details->>'receipt')), '[]') from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'code.kept')::text as programs,
      (select min(number) from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'action.done'
        and jsonb_exists((select ${namesOf(reads)}::text::jsonb), details->>'receipt') and not jsonb_exists((select ${namesOf(own)}::text::jsonb), details->>'receipt')) as foreign,
      (select min(e.number) from run_events e where e.area_id = ${tx.area} and e.run_id = ${runId} and (
        -- a site shows to the account of the area what it does not show to everybody
        e.type in ('approval.said', 'approval.decided', 'action.looked_for', 'computer.acted', 'workbench.did')
        or (e.type = 'memory.used' and (e.details->>'does' = 'recall' or e.details->>'refused' = 'changed') and e.details->'entries' <> '[]'::jsonb)
        or e.type = 'steps.taken'
        or (e.type = 'kept.found' and e.details->'found' <> '[]'::jsonb)
        or (e.type in ('question.answered', 'plan.told') and e.details->>'person' is distinct from ${person}::text)
        or (e.type = 'action.done' and not coalesce(jsonb_exists((select ${namesOf(reads)}::text::jsonb), e.details->>'receipt'), false))
        or (e.type = 'step.finished' and e.details->>'step' in (select details->>'step' from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'step.started'
          and details->>'kind' in ('action', 'ask', 'wait', 'code', 'remember', 'keep-in-knowledge', 'workflow')))
      )) as before`)!
  const most = Math.min(before ?? Infinity, foreign ?? Infinity, until)
  const ownPrograms = (JSON.parse(programs) as Array<[number, string]>).flatMap(([number, receipt]) => (number < most ? [receipt] : []))
  const steps = all(await sqlOf(tx)<{ step: string }>`
    select details->>'step' as step from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'step.finished'
    group by 1 having bool_and(case when details->'observationIds' is not null then not exists (
      select from jsonb_array_elements_text(details->'observationIds') one
        where not jsonb_exists((select ${namesOf(own)}::text::jsonb), one) and not jsonb_exists((select ${namesOf(ownPrograms)}::text::jsonb), split_part(one, '~', 1))) end)`)
  return { steps: new Set(steps.map(({ step }) => step)), before, foreign, requests: new Set(JSON.parse(requests) as string[]) }
}

/** The numbers of the events in which a person looked for this attempt and could not tell. */
export async function placesOfLooks(tx: AreaTx, runId: string, attemptId: string): Promise<number[]> {
  const rows = await sqlOf(tx)<{ number: number }>`
    select number from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'action.looked_for' and details->>'attemptId' = ${attemptId} order by number desc limit 20`
  return rows.map(({ number }) => number).reverse()
}

/**
 * Which of these attempts another run did: this one asked for the same, and heard what became of it. `isNamed`: the record of the other run says
 * that it was done, or that nobody knew, or that record was deleted after its time.
 */
export async function listAttemptsOfOtherRuns(tx: AreaTx, runId: string, attemptIds: readonly string[]): Promise<Array<{ id: string; isNamed: boolean }>> {
  return all(
    await sqlOf(tx)<{ id: string; isNamed: boolean }>`
      select a.id, r.record_deleted_by is not null or exists (
        select 1 from run_events e where e.area_id = a.area_id and e.run_id = a.run_id and e.key in (a.request_key || '/done/' || a.id, a.request_key || '/unknown/' || a.id)) as "isNamed"
      from action_attempts a join runs r on r.area_id = a.area_id and r.id = a.run_id
      where a.area_id = ${tx.area} and a.id = any(array(select jsonb_array_elements_text(${JSON.stringify(attemptIds)}::text::jsonb))) and a.run_id <> ${runId}`,
  )
}

/** What the record of a run says about an approval in one event. A field that this kind of event does not have is null, or empty. */
export interface ApprovalWord {
  number: number
  type: 'approval.asked' | 'approval.said' | 'approval.taken_back' | 'approval.decided' | 'outside.answered'
  v: number
  approvalId: string
  peopleNeeded: number | null
  person: string | null
  answer: string | null
  result: string | null
  people: string[]
  /** So many outside the company have to say yes before one of them counts. */
  outsideNeeded: number | null
  /** Of a yes for a later time: when it is to go out. */
  goesAt: string | null
  at: Date
}

/** The events of a run about these approvals, in their order. `outside.answered` says what one of several outside has said. */
export async function listApprovalWords(tx: AreaTx, runId: string, approvalIds: readonly string[]): Promise<ApprovalWord[]> {
  return all(
    await sqlOf(tx)<ApprovalWord>`
      select number, type, v, coalesce(details->>'approvalId', details->>'askedId') as "approvalId", (details->>'peopleNeeded')::int as "peopleNeeded", coalesce(details->>'person', 'outside:' || (details->>'outsideId')) as person,
        case when type = 'outside.answered' then details->>'said' else details->>'answer' end as answer, details->>'result' as result, coalesce(details->'people', '[]') as people, (details->>'outsideNeeded')::int as "outsideNeeded", details->>'goesAt' as "goesAt", at
      from run_events
      where area_id = ${tx.area} and run_id = ${runId} and type in ('approval.asked', 'approval.said', 'approval.taken_back', 'approval.decided', 'outside.answered')
        and coalesce(details->>'approvalId', details->>'askedId') in (select jsonb_array_elements_text(${JSON.stringify(approvalIds)}::text::jsonb))
      order by number`,
  )
}

/** The events of a run in their order, those after the number `after`: a long record is read page by page. */
export async function listRunEvents(tx: AreaTx, runId: string, page: { after?: number; limit?: number } = {}): Promise<RunEventRow[]> {
  const rows = await sqlOf(tx)<RawRunEvent>`
    select number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details::text as details, details_digest, details_size, private, previous_digest, digest
    from run_events where area_id = ${tx.area} and run_id = ${runId} and number > ${page.after ?? 0} order by number limit ${pageSize(page.limit, 1000, 200)}`
  return rows.map((row) => toEvent(runId, row))
}

/** The events of these types of this run and of those that belong together with it, and the runs with which all of them began. */
export async function listEventsOfFamily(tx: AreaTx, runId: string, types: readonly string[]): Promise<{ events: Array<RunEventRow & { runId: string; caseId: string }>; firstRunIds: string[] }> {
  const firstRuns = await sqlOf(tx)<{ id: string }>`with recursive ${runFamily(tx, runId)} select id from first order by id`
  const rows = await sqlOf(tx)<RawRunEvent & { run_id: string; case_id: string }>`
    with recursive ${runFamily(tx, runId)}
    select e.run_id, r.case_id, number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details::text as details, details_digest, details_size, private, previous_digest, digest
    from run_events e join family f on e.run_id = f.id join runs r on r.area_id = e.area_id and r.id = e.run_id
    where e.area_id = ${tx.area} and type in (select jsonb_array_elements_text(${JSON.stringify(types)}::text::jsonb)) order by at, e.run_id, number`
  return { events: rows.map((row) => ({ ...toEvent(row.run_id, row), runId: row.run_id, caseId: row.case_id })), firstRunIds: firstRuns.map(({ id }) => id) }
}

/** The events of a run with these numbers, in their order. As many reads of one event each sort the rest of the run every time, until PostgreSQL has counted its rows. */
export async function listRunEventsOf(tx: AreaTx, runId: string, numbers: readonly number[]): Promise<RunEventRow[]> {
  if (numbers.length === 0) return []
  const rows = await sqlOf(tx)<RawRunEvent>`
    select number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details::text as details, details_digest, details_size, private, previous_digest, digest
    from run_events where area_id = ${tx.area} and run_id = ${runId} and number = any(array(select jsonb_array_elements_text(${JSON.stringify(numbers)}::text::jsonb)::integer)) order by number`
  return rows.map((row) => toEvent(runId, row))
}

/**
 * Some events of a run in their order, as many as have `bytes` in their rows, and at least one: the first ones after a number, or the last ones
 * before one. `isCut`: there are more on that side.
 */
export async function listRunEventsWithin(tx: AreaTx, runId: string, { limit, bytes, ...from }: { limit: number; bytes: number } & ({ after: number } | { before: number })): Promise<{ rows: RunEventRow[]; isCut: boolean }> {
  const part = partOf(tx)
  const size = pageSize(limit, 1000, 200)
  const isUp = 'after' in from
  const order = isUp ? part`number` : part`number desc`
  // the sizes are known without unpacking the values, and one row more tells whether there are more
  const rows = await sqlOf(tx)<RawRunEvent & { found: number }>`
    select number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details::text as details, details_digest, details_size, private, previous_digest, digest, found
    from (
      select *, (count(*) over ())::int as found, coalesce(sum(coalesce(octet_length(private), 0) + coalesce(pg_column_size(details), 0)) over (order by ${order} rows between unbounded preceding and 1 preceding), 0) as bytes_before
      from (select * from run_events where area_id = ${tx.area} and run_id = ${runId} and ${isUp ? part`number > ${from.after}` : part`number < ${from.before}`} order by ${order} limit ${size + 1}) found_rows
    ) sized where bytes_before < ${bytes} order by ${order}`
  const some = rows.slice(0, size).map((row) => toEvent(runId, row))
  return { rows: isUp ? some : some.reverse(), isCut: (rows[0]?.found ?? 0) > some.length }
}

/** Every column that the tables have in this version. `stored_at` is not in the digest: it is the clock of the database. */
export const EVENT_COLUMNS = {
  run_events: 'area_id,run_id,number,key,at,type,v,actor_kind,actor_id,actor_called_by,actor_key,release_digest,details,details_digest,details_size,private,previous_digest,digest,stored_at',
  area_events: 'area_id,number,at,type,v,actor_kind,actor_id,details,previous_digest,digest,stored_at',
} as const

/**
 * Whether an event has something in a column that this version does not know. A newer version wrote it, and what is in there is in the digest too:
 * whoever adds something to the digest of an event gives it a column of its own, which is null in every event that has none. `runId` null: an event
 * of the area. The answer null: there is no such event.
 */
export async function hasNewerColumns(tx: AreaTx, runId: string | null, number: number): Promise<boolean | null> {
  const sql = sqlOf(tx)
  const event = one(
    runId === null
      ? await sql<{ has: boolean }>`select jsonb_strip_nulls(to_jsonb(e)) - string_to_array(${EVENT_COLUMNS.area_events}, ',') <> '{}' as has from area_events e where area_id = ${tx.area} and number = ${number}`
      : await sql<{ has: boolean }>`select jsonb_strip_nulls(to_jsonb(e)) - string_to_array(${EVENT_COLUMNS.run_events}, ',') <> '{}' as has from run_events e where area_id = ${tx.area} and run_id = ${runId} and number = ${number}`,
  )
  return event?.has ?? null
}

export type AreaActor = { kind: 'person'; id: string } | { kind: 'access_key'; id: string } | { kind: 'system' }

export interface NewAreaEvent {
  at: Date
  /** Such as `release.activated`, `role.given`, `key.created`, `stop.set`. */
  type: string
  v: number
  actor: AreaActor
  details: { [name: string]: Json }
  digest: string
}

export interface AreaEventRow extends NewAreaEvent, EventPlace {}

/** Adds an event to the record of the area. Null: there is no such area. */
export async function appendAreaEvent(tx: AreaTx, make: (place: EventPlace) => NewAreaEvent): Promise<AreaEventRow | null> {
  return await appendTo(tx, tx.area, make)
}

interface RawAreaEvent {
  number: number
  at: Date
  type: string
  v: number
  actor_kind: AreaActor['kind']
  actor_id: string | null
  details: string
  previous_digest: string | null
  digest: string
}

const toAreaEvent = (row: RawAreaEvent): AreaEventRow => ({
  number: row.number,
  at: row.at,
  type: row.type,
  v: row.v,
  actor: row.actor_kind === 'system' ? { kind: 'system' } : { kind: row.actor_kind, id: row.actor_id ?? '' },
  details: JSON.parse(row.details) as { [name: string]: Json },
  previousDigest: row.previous_digest,
  digest: row.digest,
})

/** The newest first; `before` is the last number of the page before. */
export async function listAreaEvents(tx: AreaTx, page: { before?: number; types?: readonly string[]; limit?: number } = {}): Promise<AreaEventRow[]> {
  const rows = await sqlOf(tx)<RawAreaEvent>`
    select number, at, type, v, actor_kind, actor_id, details::text as details, previous_digest, digest from area_events
    where area_id = ${tx.area} and (${page.before ?? null}::int is null or number < ${page.before ?? null})
      and (${page.types ? page.types.join(',') : null}::text is null or type = any(string_to_array(${page.types?.join(',') ?? ''}, ',')))
    order by number desc limit ${pageSize(page.limit, 1000)}`
  return rows.map(toAreaEvent)
}

export interface ConnectionEventRow extends AreaEventRow {
  /** Of a change of its settings: what they were before and what they are since then. Null: a page says nothing about it. */
  settings: { before: Json; after: Json } | null
}

/** What people did to a connection, its account and its secret, the newest first. */
export const listConnectionEvents = (tx: AreaTx, connection: string, page: PageOfEvents = {}): Promise<ConnectionEventRow[]> =>
  listEventsOf(tx, { found: partOf(tx)`details ? 'connection' and details ->> 'connection' = ${connection} and type like 'connection.%'`, setting: `connections.${connection}` }, page)

/** What people, programs and the Runtime did with a named secret, the newest first. Never a value. (`secret` as the name of a field would hide what stands there.) */
export const listSecretEvents = (tx: AreaTx, secret: string, page: PageOfEvents = {}): Promise<ConnectionEventRow[]> =>
  listEventsOf(tx, { found: partOf(tx)`type like 'secret.%' and details ->> 'named' = ${secret}`, setting: `secrets.${secret}` }, page)

interface PageOfEvents {
  before?: number | null
  limit?: number
}
async function listEventsOf(tx: AreaTx, { found, setting }: { found: SqlFragment; setting: string }, page: PageOfEvents): Promise<ConnectionEventRow[]> {
  const [before, limit] = [page.before ?? 2_147_483_647, pageSize(page.limit, 200)]
  const rows = await sqlOf(tx)<RawAreaEvent & { value_before: string | null; value_after: string | null }>`
    with found as (
      (select * from area_events where area_id = ${tx.area} and ${found} and number < ${before} order by number desc limit ${limit})
      union all
      (select * from area_events where area_id = ${tx.area} and type = 'setting.changed' and details ->> 'name' = ${setting} and number < ${before} order by number desc limit ${limit})
    )
    select e.number, e.at, e.type, e.v, e.actor_kind, e.actor_id, e.details::text as details, e.previous_digest, e.digest, was.value::text as value_before, is_now.value::text as value_after
    from found e
      -- only of a change: the events of a secret can have a word there, and PostgreSQL may read it before it looks at the type
      left join area_settings is_now on is_now.area_id = e.area_id and is_now.number = case when e.type = 'setting.changed' then (e.details ->> 'number')::int end
      left join area_settings was on was.area_id = is_now.area_id and was.number = is_now.replaces
    order by e.number desc limit ${limit}`
  const read = (text: string | null): Json => (text === null ? null : (JSON.parse(text) as Json))
  return rows.map((row) => ({ ...toAreaEvent(row), settings: row.type === 'setting.changed' ? { before: read(row.value_before), after: read(row.value_after) } : null }))
}

/** What the support saw through one of its doors (RDY-8), the newest first. */
export async function listHelpLooks(tx: AreaTx, door: string, page: { before?: number; limit?: number } = {}): Promise<AreaEventRow[]> {
  const rows = await sqlOf(tx)<RawAreaEvent>`
    select number, at, type, v, actor_kind, actor_id, details::text as details, previous_digest, digest from area_events
    where area_id = ${tx.area} and type = 'help.looked' and details ->> 'door' = ${door} and number < ${page.before ?? 2_147_483_647} order by number desc limit ${pageSize(page.limit, 200)}`
  return rows.map(toAreaEvent)
}

/** The oldest first, those after the number `after`: for a check and for an export. */
export async function followAreaEvents(tx: AreaTx, page: { after: number; limit?: number }): Promise<AreaEventRow[]> {
  const rows = await sqlOf(tx)<RawAreaEvent>`
    select number, at, type, v, actor_kind, actor_id, details::text as details, previous_digest, digest from area_events
    where area_id = ${tx.area} and number > ${page.after} order by number limit ${pageSize(page.limit, 1000)}`
  return rows.map(toAreaEvent)
}

/**
 * Whether a check of the content noted for this run that its next change waits for a person (`content.checked` with `raisesApproval`). In a
 * conversation, a text that was found for an earlier message still stands before the model, so it counts for all later ones.
 */
export async function isRunMarked(tx: AreaTx, runId: string): Promise<boolean> {
  // details that are too large for a row lie in the object store. They are not read here: the careful answer is yes
  const rows = await sqlOf(tx)`
    with recursive back as (
      -- a run that repeats another one has what that one has found
      select id, repeats_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.repeats_run_id from runs r join back b on r.id = b.repeats_run_id where r.area_id = ${tx.area}
    )
    select 1 from run_events where area_id = ${tx.area} and run_id = any(array(
      select ${runId}::text union select id from back union select r.id from runs one join runs r on r.area_id = one.area_id and r.case_id = one.case_id where one.area_id = ${tx.area} and one.id = ${runId} and one.workflow like 'chat:%'
    )) and type = 'content.checked' and (details is null or details -> 'raisesApproval' = 'true'::jsonb) limit 1`
  return rows.length > 0
}

/**
 * Who hears of new events: the customer's systems (CNS-5), which are the stream of the record, the traces and the numbers; and `studio`,
 * which counts the runs of each day here in the database, and gets no event itself (STU-12).
 */
export type ReceiverName = 'record' | 'traces' | 'metrics' | 'studio'

/** What an event belongs to, beside what it says itself. */
export interface RunOfEvent {
  runId: string
  caseId: string
  parentRunId: string | null
  package: string
  workflow: string
  isTest: boolean
}

/** An event that a receiver has not had yet. */
export interface UnsentEvent {
  /** Of this note, not of the event. */
  id: string
  number: number
  about:
    | ({ kind: 'run'; event: RunEventRow } & RunOfEvent)
    | { kind: 'area'; event: AreaEventRow }
    /** Its record was deleted before it was sent. */
    | { kind: 'gone' }
}

/** What a receiver has not had yet, in the order in which it was added. Within a run that is the order of its events. */
export async function listUnsentEvents(tx: AreaTx, receiver: ReceiverName, limit?: number): Promise<UnsentEvent[]> {
  const rows = await sqlOf(tx)<{ id: string; noted: number; run: string | null; case: string | null; parent: string | null; package: string | null; workflow: string | null; is_test: boolean | null } & RawRunEvent & { area_type: string | null }>`
    select u.id::text as id, u.number as noted, u.run_id as run, r.case_id as case, r.parent_run_id as parent, r.package, r.workflow, r.is_test, a.type as area_type,
      coalesce(e.number, a.number) as number, e.key, coalesce(e.at, a.at) as at, coalesce(e.type, a.type) as type, coalesce(e.v, a.v) as v,
      coalesce(e.actor_kind, a.actor_kind) as actor_kind, coalesce(e.actor_id, a.actor_id) as actor_id, e.actor_called_by, e.actor_key, e.release_digest,
      coalesce(e.details, a.details)::text as details, e.details_digest, e.details_size, e.private,
      coalesce(e.previous_digest, a.previous_digest) as previous_digest, coalesce(e.digest, a.digest) as digest
    from (select * from unsent_events where area_id = ${tx.area} and receiver = ${receiver} order by id limit ${pageSize(limit, 1000, 200)}) u
      left join run_events e on e.area_id = u.area_id and e.run_id = u.run_id and e.number = u.number
      left join runs r on r.area_id = u.area_id and r.id = u.run_id
      left join area_events a on u.run_id is null and a.area_id = u.area_id and a.number = u.number
    order by u.id`
  return rows.map((row): UnsentEvent => {
    const { id, noted: number } = row
    if (row.digest === null) return { id, number, about: { kind: 'gone' } }
    if (row.run === null) return { id, number, about: { kind: 'area', event: toAreaEvent(row as unknown as RawAreaEvent) } }
    return { id, number, about: { kind: 'run', runId: row.run, caseId: row.case!, parentRunId: row.parent, package: row.package!, workflow: row.workflow!, isTest: row.is_test!, event: toEvent(row.run, row) } }
  })
}

/** The receiver has them. Returns how many of them still waited: fewer, when another program was faster. */
export async function deleteUnsentEvents(tx: AreaTx, receiver: ReceiverName, ids: readonly string[]): Promise<number> {
  return (await sqlOf(tx)`delete from unsent_events where area_id = ${tx.area} and receiver = ${receiver} and id = any (string_to_array(${ids.join(',')}, ',')::bigint[]) returning 1 as ok`).length
}

/** The events of a run before one of them, the last ones first. */
export async function listRunEventsBefore(tx: AreaTx, runId: string, before: number, limit?: number): Promise<RunEventRow[]> {
  const rows = await sqlOf(tx)<RawRunEvent>`
    select number, key, at, type, v, actor_kind, actor_id, actor_called_by, actor_key, release_digest, details::text as details, details_digest, details_size, private, previous_digest, digest
    from run_events where area_id = ${tx.area} and run_id = ${runId} and number < ${before} order by number desc limit ${pageSize(limit, 1000, 500)}`
  return rows.map((row) => toEvent(runId, row))
}

/** How many spans of each case went out. */
export async function readSpanCounts(tx: AreaTx, caseIds: readonly string[]): Promise<Map<string, number>> {
  const rows = await sqlOf(tx)<{ id: string; spans: number }>`select id, spans from cases where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(caseIds)}::text::jsonb))`
  return new Map(rows.map(({ id, spans }) => [id, spans]))
}

export async function addSpanCounts(tx: AreaTx, spans: ReadonlyMap<string, number>): Promise<void> {
  const sql = sqlOf(tx)
  // in one order, so that two programs cannot wait for each other
  for (const [id, more] of [...spans].sort(([a], [b]) => (a < b ? -1 : 1))) await sql`update cases set spans = spans + ${more} where area_id = ${tx.area} and id = ${id}`
}
