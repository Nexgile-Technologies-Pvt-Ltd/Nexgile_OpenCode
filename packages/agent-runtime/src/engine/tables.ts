/**
 * The engine's own tables, beside those of its library: which step runs since when, what a run waits for, the signals
 * that came, and the workers that live. Values of a run are only in `signals` (until it is taken into the run's history).
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { Pool, type PoolClient } from 'pg'
import type { StandsFor } from '../contracts/index.ts'
import type { Patiently } from './outage.ts'

/** Our tables (migrations/0005_engine.sql), and those that the library makes for itself. */
export const ENGINE_SCHEMA = 'agent_engine'
export const LIBRARY_SCHEMA = 'agent_engine_dbos'
export const SIGNAL_CHANNEL = 'agent_engine_signal'
/** On the same channel, in front of the run that was canceled. A program that does not know it finds no run of this name. */
export const CANCELED_SIGN = 'canceled:'
/** The holder of the runs that no program holds, because they only wait. A program that does not know it takes these runs like those of a worker that is gone. */
export const PUT_ASIDE = 'put-aside'
/** What the library finds in its table of runs without an index of its own: who holds those that are at work. */
export const HOLDERS_INDEX = 'agent_engine_holders'
/** The wait of a run that stands still, until somebody looks at it again. No step and no wait of a program has a name that begins so. */
export const STANDS = '@stands'
/** What the run needs, in the place of a step that fails: the operator reads it there. */
export const STANDS_FOR: Record<StandsFor, string> = { version: '@version', release: '@release' }
/** The looks at a run that stands still come after 1, 2, 4 seconds and so on, and at the end once in about eight and a half minutes. */
const MOST_DOUBLED = 9

export type WaitDecision =
  | { kind: 'signal'; value: string }
  | { kind: 'deadline' }
  /** This worker does not hold the run any more, and decides nothing about it. */
  | { kind: 'elsewhere' }
export type Attempt = {
  attempt: number
  failures: number
  /** How often it found something away. That is no failure. */
  away: number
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

  /** `name`: each connection keeps the statement and its plan. To plan one that every step needs took longer than to do it. */
  private async rows<R extends Record<string, unknown>>(text: string, values: unknown[], name?: string): Promise<R[]> {
    return (await this.pool.query<R>({ name, text, values })).rows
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

  /**
   * Notes that an attempt of a step begins. `attempt` counts every start, `failures` only those that ended with an error. Null: the run is
   * canceled, or another execution holds it. `holder` is the token that the library gives to each execution and checks at each of its writes.
   */
  beginStep(runId: string, stepKey: string, workerId: string, holder: string): Promise<Attempt | null> {
    return this.patiently(async () => {
      const [row] = await this.rows<Attempt>(
        `insert into ${ENGINE_SCHEMA}.steps as s (run_id, step_key, attempt, worker_id)
         select $1, $2, 1, $3 from ${LIBRARY_SCHEMA}.workflow_status where workflow_uuid = $1 and owner_xid = $4
         on conflict (run_id, step_key) do update
           set attempt = s.attempt + 1, worker_id = $3, started_at = now(), ended_at = null, done = false
         returning attempt, failures, away`,
        [runId, stepKey, workerId, holder],
        'agent_begin_step',
      )
      return row ?? null
    })
  }

  /** True while this execution holds the run. */
  async holds(runId: string, holder: string): Promise<boolean> {
    return (await this.patiently(() => this.rows(`select 1 from ${LIBRARY_SCHEMA}.workflow_status where workflow_uuid = $1 and owner_xid = $2`, [runId, holder]))).length > 0
  }

  /** `final`: there is no other attempt. `isAway`: it found something away, and does not count as a failure. */
  async endStep(runId: string, stepKey: string, attempt: number, { error, final, isAway = false }: { error: string | null; final: boolean; isAway?: boolean }): Promise<void> {
    await this.patiently(() =>
      this.rows(
        `update ${ENGINE_SCHEMA}.steps set ended_at = now(), done = $4, error = $5, failures = failures + $6, away = away + $7
         where run_id = $1 and step_key = $2 and attempt = $3 and ended_at is null`,
        [runId, stepKey, attempt, final, error === null ? null : startOf(withoutNull(error), 2000), error === null || isAway ? 0 : 1, isAway ? 1 : 0],
        'agent_end_step',
      ),
    )
  }

  async lateResult(runId: string, stepKey: string): Promise<void> {
    await this.pool.query(`update ${ENGINE_SCHEMA}.steps set late_result_at = now() where run_id = $1 and step_key = $2`, [runId, stepKey])
  }

  // ---- signals and waits

  /** Keeps a signal, and wakes the run that waits for it in the memory of a program. `isAside`: no program holds it, so somebody has to take it. */
  async keepSignal(input: { runId: string; name: string; signalId: string; value: string }): Promise<{ isNew: boolean; isAside: boolean }> {
    const [kept] = await this.rows<{ aside: boolean }>(
      `with kept as (
         insert into ${ENGINE_SCHEMA}.signals (run_id, signal_id, name, value) values ($1, $2, $3, $4)
         on conflict (run_id, signal_id) do nothing returning run_id
       )
       select pg_notify($5, run_id),
              exists (select 1 from ${ENGINE_SCHEMA}.waits w where w.run_id = kept.run_id and w.signal_name = $3 and w.aside and w.outcome is null) as aside
         from kept`,
      [input.runId, input.signalId, input.name, input.value, SIGNAL_CHANNEL],
    )
    return { isNew: kept !== undefined, isAside: kept?.aside ?? false }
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
   * Null: nothing to decide yet. A decision that was made before is given again, also to a second worker. A new one is made only by the worker
   * that holds the run: a signal that another one took would not wake the run where it waits now.
   *
   * `hadBy`, when it is not null: also a signal that another wait took, but none that one of these had.
   */
  decideWait(runId: string, waitKey: string, { overdue, hadBy, workerId }: { overdue: boolean; hadBy: readonly string[] | null; workerId: string }): Promise<WaitDecision | null> {
    return this.patiently(() =>
      this.transaction(async (client) => {
        const { rows: [wait] } = await client.query<{ signal_name: string | null; outcome: string | null; signal_id: string | null; elsewhere: boolean }>(
          `select signal_name, outcome, signal_id,
                  exists (select 1 from ${LIBRARY_SCHEMA}.workflow_status s where s.workflow_uuid = $1 and s.status = 'PENDING' and s.executor_id <> $3) as elsewhere
             from ${ENGINE_SCHEMA}.waits where run_id = $1 and wait_key = $2 for update of waits`,
          [runId, waitKey, workerId],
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
        if (wait.elsewhere) return { kind: 'elsewhere' }
        if (wait.signal_name !== null) {
          const { rows: [signal] } = await client.query<{ signal_id: string; value: string }>(
            hadBy
              ? `update ${ENGINE_SCHEMA}.signals set taken_by = coalesce(taken_by, $3) where run_id = $1 and signal_id = (
                   select g.signal_id from ${ENGINE_SCHEMA}.signals g where g.run_id = $1 and g.name = $2
                     and not exists (select 1 from ${ENGINE_SCHEMA}.waits w where w.run_id = $1 and w.wait_key = any($4) and w.signal_id = g.signal_id)
                   order by g.seq limit 1)
                 returning signal_id, value`
              : `update ${ENGINE_SCHEMA}.signals set taken_by = $3 where run_id = $1 and signal_id = (
                   select signal_id from ${ENGINE_SCHEMA}.signals where run_id = $1 and name = $2 and taken_by is null
                   order by seq limit 1 for update skip locked)
                 returning signal_id, value`,
            [runId, wait.signal_name, waitKey, ...(hadBy ? [hadBy] : [])],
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

  // ---- runs that only wait, and that no program holds

  /**
   * Lets go of runs that this worker holds and that only wait. Gives back those that nobody holds now: also one of a call before, of which the
   * answer was lost. A run whose signal lies there stays with the worker. The library writes nothing any more for who had it.
   */
  putAside(workerId: string, runIds: string[]): Promise<string[]> {
    return this.patiently(async () => {
      const rows = await this.rows<{ id: string }>(
        `with mine as materialized (
           select s.workflow_uuid as id from ${LIBRARY_SCHEMA}.workflow_status s
            where s.workflow_uuid = any($1) and s.status = 'PENDING' and s.executor_id = $2
              and not exists (select 1 from ${ENGINE_SCHEMA}.waits w join ${ENGINE_SCHEMA}.signals g on g.run_id = w.run_id and g.name = w.signal_name and g.taken_by is null
                               where w.run_id = s.workflow_uuid and w.outcome is null)
            order by s.workflow_uuid for update of s
         ), marked as (
           update ${ENGINE_SCHEMA}.waits w set aside = true from mine where w.run_id = mine.id and w.outcome is null returning w.run_id
         ), aside as (
           update ${LIBRARY_SCHEMA}.workflow_status set executor_id = $3, owner_xid = null, updated_at = (extract(epoch from now()) * 1000)::bigint
            where workflow_uuid in (select run_id from marked) returning workflow_uuid as id
         )
         select id from aside
         union select workflow_uuid from ${LIBRARY_SCHEMA}.workflow_status where workflow_uuid = any($1) and status = 'PENDING' and executor_id = $3`,
        [runIds, workerId, PUT_ASIDE],
      )
      return rows.map((r) => r.id)
    })
  }

  /**
   * Gives runs that nobody holds to `holder`: one, or those whose signal came or whose time is over. Two workers never get the same one. The
   * row of the run is locked first, here and in `putAside`, so a mark is never taken away from a run that was just put aside again.
   */
  async claimAside(holder: string, which: { runId: string } | { until: Date; atMost: number }): Promise<number> {
    const [wanted, values]: [string, unknown[]] =
      'runId' in which
        ? ['select $3::text as id', [holder, PUT_ASIDE, which.runId]]
        : [
            `(select run_id as id from ${ENGINE_SCHEMA}.waits where aside and outcome is null and until <= $3 order by until limit $4)
             union
             (select g.run_id from (select distinct run_id, name from ${ENGINE_SCHEMA}.signals where taken_by is null offset 0) g
               where exists (select 1 from ${ENGINE_SCHEMA}.waits w where w.run_id = g.run_id and w.signal_name = g.name and w.aside and w.outcome is null) limit $4)`,
            [holder, PUT_ASIDE, which.until, which.atMost],
          ]
    const [claimed] = await this.rows<{ runs: number }>(
      `with wanted as materialized (${wanted}), locked as materialized (
         select s.workflow_uuid as id, s.status = 'PENDING' and s.executor_id = $2 as aside from ${LIBRARY_SCHEMA}.workflow_status s
          where s.workflow_uuid in (select id from wanted) order by s.workflow_uuid for update of s skip locked
       ), claimed as (
         update ${LIBRARY_SCHEMA}.workflow_status set executor_id = $1, updated_at = (extract(epoch from now()) * 1000)::bigint
          where workflow_uuid in (select id from locked where aside) returning 1
       ), unmarked as (
         update ${ENGINE_SCHEMA}.waits set aside = false where aside and run_id in (select id from locked)
       )
       select count(*)::int as runs from claimed`,
      values,
    )
    return claimed!.runs
  }

  // ---- runs that no program can go on with

  /**
   * Lets go of a run that this worker holds and cannot go on with. It is put aside as one that only waits, and what it waits for is the next
   * look. Its own waits stay as they are: a signal for them is kept. True: it did not stand still before.
   */
  standStill(runId: string, workerId: string, { needs, says, now }: { needs: StandsFor; says: string; now: Date }): Promise<boolean> {
    return this.patiently(async () => {
      const [row] = await this.rows<{ attempt: number }>(
        `with mine as materialized (
           select workflow_uuid as id from ${LIBRARY_SCHEMA}.workflow_status where workflow_uuid = $1 and status = 'PENDING' and executor_id = $2 for update
         ), other as (
           delete from ${ENGINE_SCHEMA}.steps where run_id in (select id from mine) and step_key = any($7) and step_key <> $3
         ), looked as (
           insert into ${ENGINE_SCHEMA}.steps as s (run_id, step_key, attempt, worker_id, ended_at, away, error) select id, $3, 1, $2, now(), 1, $4 from mine
           on conflict (run_id, step_key) do update set attempt = s.attempt + 1, away = s.away + 1, worker_id = $2, ended_at = now(), error = $4
           returning attempt
         ), next as (
           insert into ${ENGINE_SCHEMA}.waits (run_id, wait_key, until, aside)
           select $1, '${STANDS}', $5::timestamptz + interval '1 second' * power(2, least(attempt - 1, ${MOST_DOUBLED})), true from looked
           on conflict (run_id, wait_key) do update set until = excluded.until, aside = true
         ), aside as (
           update ${LIBRARY_SCHEMA}.workflow_status set executor_id = $6, owner_xid = null, updated_at = (extract(epoch from now()) * 1000)::bigint where workflow_uuid in (select id from mine)
         )
         select attempt from looked`,
        [runId, workerId, STANDS_FOR[needs], startOf(withoutNull(says), 2000), now, PUT_ASIDE, Object.values(STANDS_FOR)],
      )
      return row?.attempt === 1
    })
  }

  async standsStill(runId: string): Promise<boolean> {
    return (await this.patiently(() => this.rows(`select 1 from ${ENGINE_SCHEMA}.waits where run_id = $1 and wait_key = '${STANDS}'`, [runId]))).length > 0
  }

  async goesOn(runId: string): Promise<void> {
    await this.patiently(() =>
      this.rows(`with gone as (delete from ${ENGINE_SCHEMA}.steps where run_id = $1 and step_key = any($2)) delete from ${ENGINE_SCHEMA}.waits where run_id = $1 and wait_key = '${STANDS}'`, [runId, Object.values(STANDS_FOR)]),
    )
  }

  /** The next look at every run that stands still comes now. */
  async lookAtStanding(now: Date): Promise<void> {
    await this.patiently(() => this.pool.query(`update ${ENGINE_SCHEMA}.waits set until = $1 where aside and outcome is null and wait_key = '${STANDS}' and until > $1`, [now]))
  }

  /** What a run waits for that nobody holds, or null when it was not put aside. */
  async asideWaits(runId: string): Promise<Array<{ key: string; signal: string | null; until: Date | null }> | null> {
    const rows = await this.rows<{ key: string; signal: string | null; until: Date | null }>(
      `select w.wait_key as key, w.signal_name as signal, w.until from ${ENGINE_SCHEMA}.waits w join ${LIBRARY_SCHEMA}.workflow_status s on s.workflow_uuid = w.run_id
        where w.run_id = $1 and w.aside and w.outcome is null and s.status = 'PENDING' and s.executor_id = $2 order by w.wait_key`,
      [runId, PUT_ASIDE],
    )
    return rows.length > 0 ? rows : null
  }

  // ---- cancels

  /** Keeps the reason of the first cancel. */
  async keepCancel(runId: string, reason: string): Promise<void> {
    await this.pool.query(`insert into ${ENGINE_SCHEMA}.cancels (run_id, reason) values ($1, $2) on conflict do nothing`, [runId, withoutNull(reason)])
  }

  /** Tells the other programs, so that whichever has the run breaks off at once what is at work in it. Without it, its next look at the database finds the cancel. */
  async tellCancel(runId: string): Promise<void> {
    await this.pool.query('select pg_notify($1, $2)', [SIGNAL_CHANNEL, `${CANCELED_SIGN}${runId}`])
  }

  /** The program that began the last step of a run, when it has shown itself since `aliveMs`. */
  async programAt(runId: string, aliveMs: number): Promise<string | null> {
    const [row] = await this.rows<{ id: string }>(
      `select w.worker_id as id from (select worker_id from ${ENGINE_SCHEMA}.steps where run_id = $1 order by started_at desc limit 1) s
         join ${ENGINE_SCHEMA}.workers w on w.worker_id = s.worker_id where w.seen_at > now() - $2 * interval '1 millisecond'`,
      [runId, aliveMs],
    )
    return row?.id ?? null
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
      // the steps before the waits, as in `forgetRun`
      await client.query(`delete from ${ENGINE_SCHEMA}.steps where run_id = $1 and step_key = any($2)`, [input.runId, input.undone.steps])
      await client.query(`delete from ${ENGINE_SCHEMA}.waits where run_id = $1 and wait_key = any($2)`, [input.runId, input.undone.waits])
    })
  }

  /** Deletes the rows of a run in every table that has them. */
  async forgetRun(runId: string): Promise<void> {
    await this.transaction(async (client) => {
      for (const table of ['steps', 'waits', 'signals', 'cancels', 'retries']) await client.query(`delete from ${ENGINE_SCHEMA}.${table} where run_id = $1`, [runId])
    })
  }

  // ---- workers

  async beat(worker: { id: string; codeVersion: string; keys: readonly string[]; programs: string[] }): Promise<void> {
    await this.pool.query(
      `insert into ${ENGINE_SCHEMA}.workers as w (worker_id, code_version, programs, keys) values ($1, $2, $3, $4)
       on conflict (worker_id) do update set beat = w.beat + 1, seen_at = now(), programs = $3, keys = $4`,
      [worker.id, worker.codeVersion, worker.programs, worker.keys],
    )
  }

  /** Each worker with its beat, and each one that holds a run and is not in the list (`beat` null). */
  async workers(): Promise<Array<{ id: string; beat: string | null }>> {
    return this.rows<{ id: string; beat: string | null }>(
      `select worker_id as id, beat::text as beat from ${ENGINE_SCHEMA}.workers
       union all
       select distinct executor_id, null from ${LIBRARY_SCHEMA}.workflow_status s
       where status = 'PENDING' and executor_id <> '${PUT_ASIDE}'
         and not exists (select 1 from ${ENGINE_SCHEMA}.workers w where w.worker_id = s.executor_id)`,
      [],
    )
  }

  /** Runs that a worker holds beside these, and that nothing was written about for a while. */
  async heldBut(workerId: string, runIds: string[], quietForMs: number): Promise<string[]> {
    const rows = await this.rows<{ id: string }>(
      `select workflow_uuid as id from ${LIBRARY_SCHEMA}.workflow_status
       where status = 'PENDING' and executor_id = $1 and executor_id <> '${PUT_ASIDE}' and workflow_uuid <> all($2) and updated_at < (extract(epoch from now()) * 1000)::bigint - $3`,
      [workerId, runIds, quietForMs],
    )
    return rows.map((r) => r.id)
  }

  /** Puts a run that this worker holds into a queue. Nothing happens when another one has it by now, or when it is over. */
  async giveBack(runId: string, workerId: string, queue: string): Promise<void> {
    await this.patiently(() =>
      this.pool.query(
        `update ${LIBRARY_SCHEMA}.workflow_status set status = 'ENQUEUED', queue_name = $3, owner_xid = null, started_at_epoch_ms = null, updated_at = (extract(epoch from now()) * 1000)::bigint
         where workflow_uuid = $1 and status = 'PENDING' and executor_id = $2`,
        [runId, workerId, queue],
      ),
    )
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
