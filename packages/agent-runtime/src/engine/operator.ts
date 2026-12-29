/** What an operator sees of the engine: runs that hang, and why. */
import { ENGINE_SCHEMA, LIBRARY_SCHEMA, PUT_ASIDE, STANDS, STANDS_FOR, type EngineTables } from './tables.ts'

export type RunTrouble =
  /** No living worker knows the program of the run, or none can read its release: a newer or an older version of the Runtime has to run. */
  | 'program_missing'
  /** The release of the run cannot be opened: its files are gone or are not the ones that were installed. */
  | 'release_missing'
  /** Nobody holds the run. Another worker takes it soon; when this stays, no worker is there. */
  | 'no_worker'
  /** A step failed, or what it needs is away, and it is tried again. */
  | 'step_fails'
  /** A step is at work for longer than the time that was asked for. */
  | 'step_is_slow'

export interface OpenRun {
  runId: string
  program: string
  startedAt: Date
  /** The worker that holds the run. Null also for a run that only waits: after a minute, no worker holds it. */
  workerId: string | null
  trouble: RunTrouble | null
  /** Steps that are at work, or that wait for another attempt. `failures`: how often it failed; the rest of the attempts was stopped with its process. */
  steps: Array<{ step: string; attempt: number; failures: number; since: Date; error: string | null }>
  /** `signal` null: a sleep. `until` null: no deadline. */
  waits: Array<{ signal: string | null; until: Date | null; since: Date }>
}

export interface FailedRun {
  runId: string
  program: string
  failedAt: Date
  /** The step that the program did not catch, or null when the program itself threw. */
  step: string | null
  message: string
}

interface OpenRow extends Record<string, unknown> {
  run_id: string
  program: string | null
  started_ms: string
  worker_id: string | null
  program_known: boolean
  held: boolean
  steps: Array<{ step: string; attempt: number; failures: number; since: string; error: string | null; slow: boolean }> | null
  waits: Array<{ signal: string | null; until: string | null; since: string }> | null
}

/** The open runs, the oldest first. With `onlyTrouble`, those that need a look. `slowAfterMs`: from when on a step counts as slow. */
export async function readOpenRuns(tables: EngineTables, options: { limit: number; onlyTrouble: boolean; slowAfterMs: number; after?: Pick<OpenRun, 'runId' | 'startedAt'> }): Promise<OpenRun[]> {
  const { rows } = await tables.pool.query<OpenRow>(
    `select r.* from (
       select s.workflow_uuid as run_id, s.attributes->>'program' as program, s.created_at::text as started_ms,
              case when s.status = 'PENDING' and s.executor_id <> '${PUT_ASIDE}' then s.executor_id end as worker_id,
              exists (select 1 from ${ENGINE_SCHEMA}.workers w where s.attributes->>'program' = any(w.programs)) as program_known,
              s.status = 'PENDING' and (s.executor_id = '${PUT_ASIDE}' or exists (select 1 from ${ENGINE_SCHEMA}.workers w where w.worker_id = s.executor_id)) as held,
              (select json_agg(json_build_object('step', t.step_key, 'attempt', t.attempt, 'failures', t.failures + t.away, 'since', t.started_at, 'error', t.error,
                                                 'slow', t.ended_at is null and t.started_at < now() - make_interval(secs => $1)) order by t.started_at)
                 from ${ENGINE_SCHEMA}.steps t where t.run_id = s.workflow_uuid and not t.done) as steps,
              (select json_agg(json_build_object('signal', w.signal_name, 'until', w.until, 'since', w.opened_at) order by w.opened_at)
                 from ${ENGINE_SCHEMA}.waits w where w.run_id = s.workflow_uuid and w.outcome is null and w.wait_key <> '${STANDS}') as waits
         from ${LIBRARY_SCHEMA}.workflow_status s
        -- in two parts, because the library has an index for each, and none for the three together: with those that are over, this is most of the table
        where s.status in ('PENDING', 'ENQUEUED') or s.status = 'DELAYED'
     ) r
     where ($4::bigint is null or (r.started_ms::bigint, r.run_id) > ($4::bigint, $5))
       and (not $2 or not r.program_known or not r.held
        or exists (select 1 from json_array_elements(r.steps) e where (e->>'slow')::boolean or (e->>'failures')::int > 0))
     order by r.started_ms::bigint, r.run_id limit $3`,
    [options.slowAfterMs / 1000, options.onlyTrouble, options.limit, options.after?.startedAt.getTime() ?? null, options.after?.runId ?? null],
  )
  return rows.map((row) => ({
    runId: row.run_id,
    program: row.program ?? '',
    startedAt: new Date(Number(row.started_ms)),
    workerId: row.worker_id,
    trouble: trouble(row),
    steps: (row.steps ?? []).map(({ slow: _, since, ...step }) => ({ ...step, since: new Date(since) })),
    waits: (row.waits ?? []).map((w) => ({ signal: w.signal, until: w.until === null ? null : new Date(w.until), since: new Date(w.since) })),
  }))
}

function trouble(row: OpenRow): RunTrouble | null {
  if (!row.program_known) return 'program_missing'
  if (row.steps?.some((s) => s.step === STANDS_FOR.version)) return 'program_missing'
  if (row.steps?.some((s) => s.step === STANDS_FOR.release)) return 'release_missing'
  if (!row.held) return 'no_worker'
  if (row.steps?.some((s) => s.failures > 0)) return 'step_fails'
  return row.steps?.some((s) => s.slow) ? 'step_is_slow' : null
}
