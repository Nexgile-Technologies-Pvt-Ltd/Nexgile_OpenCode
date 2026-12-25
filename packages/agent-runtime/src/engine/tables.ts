/**
 * The engine's own tables, beside those of its library: which step runs since when, what a run waits for, the signals
 * that came, and the workers that live. Values of a run are only in `signals` (until it is taken into the run's history).
 */
import { Pool, type PoolClient } from 'pg'
import type { Patiently } from './outage.ts'

/** Our tables (migrations/0005_engine.sql), and those that the library makes for itself. */
export const ENGINE_SCHEMA = 'agent_engine'
export const LIBRARY_SCHEMA = 'agent_engine_dbos'
export const SIGNAL_CHANNEL = 'agent_engine_signal'

export type WaitDecision = { kind: 'signal'; value: string } | { kind: 'deadline' }
export interface Attempt {
  attempt: number
  failures: number
}
export interface Retry {
  stepKey: string
  firstRecord: number
  lastRecord: number
  by: string
  /** Null once it stands in the record of the run. */
  reason: string | null
}

export class EngineTables {
  constructor(
    readonly pool: Pool,
    private readonly patiently: Patiently,
  ) {}

  private async rows<R extends Record<string, unknown>>(text: string, values: unknown[]): Promise<R[]> {
    return (await this.pool.query<R>(text, values)).rows
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    let broken: Error | undefined
    try {
      await client.query('begin')
      const result = await work(client)
      await client.query('commit')
      return result
    } catch (err) {
      await client.query('rollback').catch((e: Error) => {
        broken = e
      })
      throw err
    } finally {
      client.release(broken)
    }
  }

  // ---- steps

  /** Notes that an attempt of a step begins. `attempt` counts every start, `failures` only those that ended with an error. */
  beginStep(runId: string, stepKey: string, workerId: string): Promise<Attempt> {
    return this.patiently(async () => {
      const [row] = await this.rows<{ attempt: number; failures: number }>(
        `insert into ${ENGINE_SCHEMA}.steps as s (run_id, step_key, attempt, worker_id) values ($1, $2, 1, $3)
         on conflict (run_id, step_key) do update
           set attempt = s.attempt + 1, worker_id = $3, started_at = now(), ended_at = null, done = false
         returning attempt, failures`,
        [runId, stepKey, workerId],
      )
      return row!
    })
  }

  /** `final`: there is no other attempt. */
  async endStep(runId: string, stepKey: string, attempt: number, result: { error: string | null; final: boolean }): Promise<void> {
    await this.patiently(() =>
      this.pool.query(
        `update ${ENGINE_SCHEMA}.steps set ended_at = now(), done = $4, error = $5, failures = failures + $6
         where run_id = $1 and step_key = $2 and attempt = $3 and ended_at is null`,
        [runId, stepKey, attempt, result.final, result.error === null ? null : withoutNull(result.error).slice(0, 2000), result.error === null ? 0 : 1],
      ),
    )
  }

  async lateResult(runId: string, stepKey: string): Promise<void> {
    await this.pool.query(`update ${ENGINE_SCHEMA}.steps set late_result_at = now() where run_id = $1 and step_key = $2`, [runId, stepKey])
  }

  // ---- signals and waits

  /** Keeps a signal, and wakes the run that waits for it. False: a signal with this id came before. */
  async keepSignal(input: { runId: string; name: string; signalId: string; value: string }): Promise<boolean> {
    const rows = await this.rows(
      `with kept as (
         insert into ${ENGINE_SCHEMA}.signals (run_id, signal_id, name, value) values ($1, $2, $3, $4)
         on conflict (run_id, signal_id) do nothing returning run_id
       )
       select pg_notify($5, run_id) from kept`,
      [input.runId, input.signalId, input.name, input.value, SIGNAL_CHANNEL],
    )
    return rows.length > 0
  }

  async hasSignal(runId: string, signalId: string): Promise<boolean> {
    return (await this.rows(`select 1 from ${ENGINE_SCHEMA}.signals where run_id = $1 and signal_id = $2`, [runId, signalId])).length > 0
  }

  async openWait(runId: string, waitKey: string, signalName: string | null, until: Date | null): Promise<void> {
    await this.patiently(() =>
      this.pool.query(
        `insert into ${ENGINE_SCHEMA}.waits (run_id, wait_key, signal_name, until) values ($1, $2, $3, $4) on conflict do nothing`,
        [runId, waitKey, signalName, until],
      ),
    )
  }

  /**
   * Decides a wait once and for all: the oldest signal of its name that nobody took, else the deadline when `overdue`.
   * Null: nothing to decide yet. A decision that was made before is given again, also to a second worker.
   */
  decideWait(runId: string, waitKey: string, overdue: boolean): Promise<WaitDecision | null> {
    return this.patiently(() =>
      this.transaction(async (client) => {
        const { rows: [wait] } = await client.query<{ signal_name: string | null; outcome: string | null; signal_id: string | null }>(
          `select signal_name, outcome, signal_id from ${ENGINE_SCHEMA}.waits where run_id = $1 and wait_key = $2 for update`,
          [runId, waitKey],
        )
        if (!wait) throw new Error(`The wait ${waitKey} of the run ${runId} is not in the database`)
        if (wait.outcome === 'deadline') return { kind: 'deadline' }
        if (wait.outcome === 'signal') {
          const { rows } = await client.query<{ value: string }>(
            `select value from ${ENGINE_SCHEMA}.signals where run_id = $1 and signal_id = $2`,
            [runId, wait.signal_id],
          )
          return { kind: 'signal', value: rows[0]!.value }
        }
        if (wait.signal_name !== null) {
          const { rows: [signal] } = await client.query<{ signal_id: string; value: string }>(
            `update ${ENGINE_SCHEMA}.signals set taken_by = $3 where run_id = $1 and signal_id = (
               select signal_id from ${ENGINE_SCHEMA}.signals where run_id = $1 and name = $2 and taken_by is null
               order by seq limit 1 for update skip locked)
             returning signal_id, value`,
            [runId, wait.signal_name, waitKey],
          )
          if (signal) {
            await client.query(
              `update ${ENGINE_SCHEMA}.waits set outcome = 'signal', signal_id = $3, decided_at = now() where run_id = $1 and wait_key = $2`,
              [runId, waitKey, signal.signal_id],
            )
            return { kind: 'signal', value: signal.value }
          }
        }
        if (!overdue) return null
        await client.query(
          `update ${ENGINE_SCHEMA}.waits set outcome = 'deadline', decided_at = now() where run_id = $1 and wait_key = $2`,
          [runId, waitKey],
        )
        return { kind: 'deadline' }
      }),
    )
  }

  /** Those of the runs for which a signal lies there that nobody took. */
  async runsWithSignals(runIds: string[]): Promise<Array<{ runId: string; name: string }>> {
    const rows = await this.rows<{ run_id: string; name: string }>(
      `select distinct run_id, name from ${ENGINE_SCHEMA}.signals where taken_by is null and run_id = any($1)`,
      [runIds],
    )
    return rows.map((r) => ({ runId: r.run_id, name: r.name }))
  }

  /** True when the run has a wait that is open and no step that runs. */
  async onlyWaits(runId: string): Promise<boolean> {
    const [row] = await this.rows<{ waits: boolean; works: boolean }>(
      `select exists (select 1 from ${ENGINE_SCHEMA}.waits where run_id = $1 and outcome is null) as waits,
              exists (select 1 from ${ENGINE_SCHEMA}.steps where run_id = $1 and not done) as works`,
      [runId],
    )
    return row!.waits && !row!.works
  }

  // ---- cancels

  /** Keeps the reason of the first cancel. */
  async keepCancel(runId: string, reason: string): Promise<void> {
    await this.pool.query(`insert into ${ENGINE_SCHEMA}.cancels (run_id, reason) values ($1, $2) on conflict do nothing`, [runId, withoutNull(reason)])
  }

  async isCanceled(runId: string): Promise<boolean> {
    return (await this.rows(`select 1 from ${ENGINE_SCHEMA}.cancels where run_id = $1`, [runId])).length > 0
  }

  async cancelReason(runId: string): Promise<string> {
    const [row] = await this.rows<{ reason: string }>(`select reason from ${ENGINE_SCHEMA}.cancels where run_id = $1`, [runId])
    return row?.reason ?? ''
  }

  // ---- steps that a person lets run again

  /** The first one first. */
  async retries(runId: string): Promise<Retry[]> {
    const rows = await this.patiently(() =>
      this.rows<{ step_key: string; first_record: number; last_record: number; asked_by: string; reason: string | null }>(
        `select step_key, first_record, last_record, asked_by, reason from ${ENGINE_SCHEMA}.retries where run_id = $1 order by last_record`,
        [runId],
      ),
    )
    return rows.map((r) => ({ stepKey: r.step_key, firstRecord: r.first_record, lastRecord: r.last_record, by: r.asked_by, reason: r.reason }))
  }

  /** The record of the run has it. */
  async retryRecorded(runId: string, retry: Retry): Promise<void> {
    await this.patiently(() =>
      this.pool.query(`update ${ENGINE_SCHEMA}.retries set recorded_at = now(), reason = null where run_id = $1 and step_key = $2 and first_record = $3`, [runId, retry.stepKey, retry.firstRecord]),
    )
  }

  /**
   * Lets a failed step run again: its record and what the program did after it do not count any more. `undone` has the names of these steps
   * and waits: they begin to count anew, and a signal that ended one of these waits does not end the next one.
   */
  async keepRetry(input: { runId: string; step: string; firstRecord: number; lastRecord: number; by: string; reason: string; undone: { steps: string[]; waits: string[] } }): Promise<void> {
    await this.transaction(async (client) => {
      const { rowCount } = await client.query(
        `insert into ${ENGINE_SCHEMA}.retries (run_id, step_key, first_record, last_record, asked_by, reason) values ($1, $2, $3, $4, $5, $6) on conflict do nothing`,
        [input.runId, input.step, input.firstRecord, input.lastRecord, input.by, withoutNull(input.reason)],
      )
      if (!rowCount) return
      await client.query(`delete from ${ENGINE_SCHEMA}.waits where run_id = $1 and wait_key = any($2)`, [input.runId, input.undone.waits])
      await client.query(`delete from ${ENGINE_SCHEMA}.steps where run_id = $1 and step_key = any($2)`, [input.runId, input.undone.steps])
    })
  }

  /** Deletes the rows of a run in every table that has them. */
  async forgetRun(runId: string): Promise<void> {
    await this.transaction(async (client) => {
      for (const table of ['steps', 'waits', 'signals', 'cancels', 'retries']) await client.query(`delete from ${ENGINE_SCHEMA}.${table} where run_id = $1`, [runId])
    })
  }

  // ---- workers

  async beat(worker: { id: string; codeVersion: string; programs: string[] }): Promise<void> {
    await this.pool.query(
      `insert into ${ENGINE_SCHEMA}.workers as w (worker_id, code_version, programs) values ($1, $2, $3)
       on conflict (worker_id) do update set beat = w.beat + 1, seen_at = now(), programs = $3`,
      [worker.id, worker.codeVersion, worker.programs],
    )
  }

  /** Each worker with its beat, and each one that holds a run and is not in the list (`beat` null). */
  async workers(): Promise<Array<{ id: string; beat: string | null }>> {
    return this.rows<{ id: string; beat: string | null }>(
      `select worker_id as id, beat::text as beat from ${ENGINE_SCHEMA}.workers
       union all
       select distinct executor_id, null from ${LIBRARY_SCHEMA}.workflow_status s
       where status = 'PENDING' and executor_id is not null
         and not exists (select 1 from ${ENGINE_SCHEMA}.workers w where w.worker_id = s.executor_id)`,
      [],
    )
  }

  /** Runs that a worker holds beside these, and that nothing was written about for a while. */
  async heldBut(workerId: string, runIds: string[], quietForMs: number): Promise<string[]> {
    const rows = await this.rows<{ id: string }>(
      `select workflow_uuid as id from ${LIBRARY_SCHEMA}.workflow_status
       where status = 'PENDING' and executor_id = $1 and workflow_uuid <> all($2) and updated_at < (extract(epoch from now()) * 1000)::bigint - $3`,
      [workerId, runIds, quietForMs],
    )
    return rows.map((r) => r.id)
  }

  /** Forgets a worker, unless it said something after `beat`. */
  async forgetWorker(id: string, beat: string | null): Promise<void> {
    if (beat === null) return
    await this.pool.query(`delete from ${ENGINE_SCHEMA}.workers where worker_id = $1 and beat = $2::bigint`, [id, beat])
  }

  async leave(id: string): Promise<void> {
    await this.pool.query(`delete from ${ENGINE_SCHEMA}.workers where worker_id = $1`, [id])
  }
}

/** PostgreSQL refuses a null byte in `text`. */
const withoutNull = (text: string): string => text.replaceAll('\u0000', '')
