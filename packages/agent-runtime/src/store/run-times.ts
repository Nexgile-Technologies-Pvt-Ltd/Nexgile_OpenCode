/** What the record says about the time of a run (SEE-1): of the run and of those that it has started, without a value of their cases. `../runs/times.ts` reads it. */
import { all, type AreaTx, sqlOf } from './internal.ts'

export interface TimedRun {
  id: string
  /** The run that has started it. Null for the one that was asked for. */
  parentId: string | null
  package: string
  workflow: string
  createdAt: Date
  /** Null: it waits for its turn, or was ended before that. */
  startedAt: Date | null
  endedAt: Date | null
}

export interface TimedEvent {
  runId: string
  number: number
  /** The name of the event in its run, which says what it is about when its details lie in the object store. */
  key: string
  at: Date
  type: string
  details: unknown
}

/** A run with more than these is read up to there. */
const MOST_TIMED_RUNS = 500
const MOST_TIMED_EVENTS = 50_000

/** The events that say when something began and when it was over. */
const TYPES = [
  'step.started', 'step.finished', 'rule.decided', 'model.called', 'model.thought', 'action.asked', 'action.done', 'action.refused', 'action.failed', 'action.unknown', 'code.asked', 'code.ended',
  'computer.acted', 'computer.taken', 'computer.given_back', 'workbench.did', 'workbench.taken', 'workbench.given_back', 'approval.asked', 'approval.decided', 'question.asked', 'question.answered', 'run.stopped', 'run.continued',
]

export interface TimesOfRecord {
  /** The one that was asked for stands first. */
  runs: TimedRun[]
  events: TimedEvent[]
  /** There are more runs or events than are read here. */
  isCut: boolean
  /** Of an answer in a chat: how long after their message the person saw its first words. Null: no chat, or nothing was shown or noted. */
  shownMs: number | null
}

/** Null: there is no such run. */
export async function readTimesOfRun(tx: AreaTx, runId: string, { mostRuns = MOST_TIMED_RUNS, mostEvents = MOST_TIMED_EVENTS } = {}): Promise<TimesOfRecord | null> {
  const sql = sqlOf(tx)
  const runs = await sql<TimedRun>`
    with recursive inside as (
      select id, parent_run_id, package, workflow, created_at, started_at, ended_at, 0 as level from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id, r.package, r.workflow, r.created_at, r.started_at, r.ended_at, i.level + 1 from inside i join runs r on r.area_id = ${tx.area} and r.parent_run_id = i.id
    ) select id, case when level > 0 then parent_run_id end as "parentId", package, workflow, created_at as "createdAt", started_at as "startedAt", ended_at as "endedAt" from inside order by level, created_at, id limit ${mostRuns + 1}`
  if (runs.length === 0) return null
  const some = all(runs).slice(0, mostRuns)
  // `ids` and `types` as one text each: the driver has no lists
  const events = await sql<Omit<TimedEvent, 'details'> & { details: string | null }>`
    select run_id as "runId", number, key, at, type, details::text as details from run_events
    where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(some.map(({ id }) => id))}::text::jsonb))) and type = any(string_to_array(${TYPES.join(',')}, ','))
    order by at, run_id, number limit ${mostEvents + 1}`
  const [turn] = await sql<{ ms: string | null }>`
    select (extract(epoch from (first_shown_at - said_at)) * 1000)::text as ms from conversation_turns where area_id = ${tx.area} and run_id = ${runId} and first_shown_at is not null`
  return {
    runs: some,
    events: all(events).slice(0, mostEvents).map(({ details, ...event }) => ({ ...event, details: details === null ? null : (JSON.parse(details) as unknown) })),
    isCut: runs.length > mostRuns || events.length > mostEvents,
    shownMs: turn?.ms ? Math.max(0, Number(turn.ms)) : null,
  }
}
