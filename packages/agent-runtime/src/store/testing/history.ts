/**
 * An area with a long history, and PostgreSQL's own numbers of what is read in it (#1479). One query that reads a whole table is not seen
 * in a small database, and with 100,000 runs it is most of the time of an action.
 */
import type { SQL } from 'bun'
import type { AreaTx, Store } from '../index.ts'
import { sqlOf } from '../internal.ts'

/**
 * Runs with a case, a start, four events, three steps, a read, an action that failed and one that was done, a question, an approval, two
 * notices, their place on a signed list, the facts by which they are found, and what the engine keeps of them. One half is over. The other half waits for the answer to its
 * question, in the memory of no program; with `waiting`, only so many of the newest runs do. They are in the area as somebody who looks for
 * rows of an area finds them. What is in them is not true, and no chain of events holds.
 */
export async function addHistory(owner: SQL, { area, release, runs, waiting }: { area: string; release: string; runs: number; waiting?: number }): Promise<void> {
  await owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there
    await sql`set local session_replication_role = replica`
    await sql`create temporary table old on commit drop as
      select 'old-' || i as id, at, md5(i::text) || md5(i::text) as digest, waits, case when not waits then at end as ended, now() + interval '1 year' as later
      from generate_series(1, ${runs}::int) i cross join lateral (select '2025-12-01'::timestamptz + i * interval '10 minutes' as at, case when ${waiting ?? null}::int is null then i % 2 = 0 else i > ${runs}::int - ${waiting ?? 0}::int end as waits) t`
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select ${area}, id, 'refunds', 'refund', id, id, at, at from old`
    await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, deadline_at, ended_at, event_count, event_digest, listed_count)
      select ${area}, id, id, ${release}, 'refunds', 'refund', case when waits then 'waiting' else 'done' end, 'event', 'trigger-1', '{}', at, at, later, ended, 4, digest, 4 from old`
    await sql`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, worked_ms, uses)
      select ${area}, id, id, at, 'refunds', 'refund', ${release}, case when waits then 'waiting' else 'done' end, 'event', 'trigger-1', 1000, '{tool:get-invoice,tool:book-refund}' from old`
    await sql`insert into run_uses (area_id, run_id, kind, name, times, errors, refused, took_ms) select ${area}, id, kind, name, times, errors, 0, 500 from old cross join (values ('read', 'get-invoice', 1, 0), ('action', 'book-refund', 2, 1)) as uses (kind, name, times, errors)`
    await sql`insert into starts (area_id, run_id, trigger_id, asked_at, begun_at, given_at) select ${area}, id, 'trigger-1', at, at, at from old`
    await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, previous_digest, digest)
      select ${area}, id, n, 'event ' || n, at, (array['run.started', 'content.checked', 'action.asked', 'action.decided'])[n], 1, 'system', digest, case when n > 1 then digest end, digest
      from old cross join generate_series(1, 4) n`
    await sql`insert into record_list_runs (area_id, run_id, list_number, event_number, event_digest) select ${area}, id, 1, 4, digest from old`
    await sql`insert into run_steps (area_id, run_id, key, step, kind, state, started_at, ended_at) select ${area}, id, 'step-' || n, 'step-' || n, 'action', 'done', at, at from old cross join generate_series(1, 3) n`
    await sql`insert into observations (area_id, id, run_id, tool_kind, tool, input, at, digest, kept_digest, kept_size, keep_until)
      select ${area}, 'read-' || id, id, 'read', 'get-invoice', '{}', at, digest, digest, 1, later from old`
    await sql`insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, state, sends, claimed_at, sent_at, ended_at)
      select ${area}, state || '-' || id, id, state, 'book-refund', 'key ' || id, digest, state, 1, at, at, at from old cross join (values ('failed'), ('done')) as ends (state)`
    await sql`insert into limit_reservations (area_id, attempt_id, counter_id, amount, state, reserved_at, ended_at) select ${area}, 'done-' || id, 'counter ' || id, 1, 'spent', at, at from old`
    await sql`insert into questions (area_id, id, run_id, request_key, request, role, state, created_at, ends_at, next_at, ended_at)
      select ${area}, 'question-' || id, id, 'ask-' || id, '{}', 'finance-lead', case when waits then 'open' else 'answered' end, at, later, case when waits then later end, ended from old`
    await sql`insert into approvals (area_id, id, run_id, request_key, digest, request, role, state, used_by, created_at, ends_at, ended_at) select ${area}, 'approval-' || id, id, 'pay', digest, '{}', 'finance-lead', 'used', 'done-' || id, at, at, at from old`
    await sql`insert into decisions (area_id, id, approval_id, person_id, answer, seen_digest, at) select ${area}, 'decision-' || id, 'approval-' || id, 'lea', 'yes', digest, at from old`
    await sql`insert into notices (area_id, id, person_id, about, about_id, kind, created_at, ended_at, result)
      select ${area}, about || '-notice-' || id, 'lea', about, about || '-' || id, 'asked', at, at, 'sent' from old cross join (values ('question'), ('approval')) as kinds (about)`
    const [{ engine }] = (await sql`select to_regclass('agent_engine_dbos.workflow_status') is not null as engine`) as [{ engine: boolean }]
    if (engine) {
      await sql`insert into agent_engine_dbos.workflow_status (workflow_uuid, status, name, executor_id, serialization, application_name, application_version, completed_at)
        select id, case when waits then 'PENDING' else 'SUCCESS' end, 'agent.run', case when waits then 'put-aside' else 'another' end, 'agent_json', 'agent-runtime', '1', case when not waits then 1764547200000 end from old`
      await sql`insert into agent_engine_dbos.workflow_input (workflow_uuid, inputs) select id, '{}' from old`
      await sql`insert into agent_engine_dbos.workflow_output (workflow_uuid, output) select id, '{}' from old where not waits`
      await sql`insert into agent_engine_dbos.operation_outputs (workflow_uuid, function_id, function_name) select id, n, 'step' from old cross join generate_series(1, 4) n`
      await sql`insert into agent_engine.steps (run_id, step_key, attempt, worker_id, started_at, ended_at, done) select id, 'step-' || n, 1, 'another', at, at, true from old cross join generate_series(1, 4) n`
      await sql`insert into agent_engine.waits (run_id, wait_key, signal_name, until, opened_at, outcome, signal_id, decided_at, aside)
        select id, 'wait', 'answer', later, at, case when not waits then 'signal' end, case when not waits then 'answer' end, ended, waits from old`
      await sql`insert into agent_engine.signals (run_id, signal_id, name, value, arrived_at, taken_by) select id, 'answer', 'answer', '{}', at, 'wait' from old where not waits`
    }
  })
  await owner`vacuum analyze`
}

export type RowsRead = Record<string, number>

/**
 * What `work` reads of each table (all of it, one row after the other) and of each index, where it is more than `most`. In one transaction
 * and at once; for what more than one transaction does, there is `readsMoreThan`. With `undo`, nothing stays of what it changes.
 */
export async function readsInside<T>(most: number, store: Store, area: string, work: (tx: AreaTx) => Promise<T>, { undo = false } = {}): Promise<{ answer: T; reads: RowsRead }> {
  let found: { answer: T; reads: RowsRead } | undefined
  const undone = new Error('undone')
  const all = store.inArea(area, async (tx) => {
    const soFar = async () => {
      const rows = await sqlOf(tx)<{ name: string; n: number }>`
        select relname as name, pg_stat_get_xact_tuples_returned(oid)::float8 as n from pg_class where relkind in ('r', 'i') and relnamespace = 'public'::regnamespace`
      return new Map(rows.map(({ name, n }) => [name, n]))
    }
    // a helper of the server counts for itself, and the transaction does not see it
    await sqlOf(tx)`select set_config('max_parallel_workers_per_gather', '0', true)`
    const before = await soFar()
    const answer = await work(tx)
    const after = await soFar()
    found = { answer, reads: Object.fromEntries([...after].map(([name, n]) => [name, n - (before.get(name) ?? 0)] as const).filter(([, n]) => n > most)) }
    if (undo) throw undone
  }, 'test.reads')
  await all.catch((error) => {
    if (error !== undone) throw error
  })
  return found!
}

/**
 * What `work` reads of each table (all of it, one row after the other) and of each index, divided by `calls`, where it is more than `most`.
 * `connections`: as many as the store has. What other programs read in this database at the same time counts too.
 */
export async function readsMoreThan(most: number, { owner, store, connections, calls }: { owner: SQL; store: Store; connections: number; calls: number }, work: () => Promise<void>): Promise<RowsRead> {
  /**
   * A connection hands in its numbers at the end of a transaction, at most once a second. So each of them gets one, a second later. Those of
   * the engine get none from here: they do it with their next one, or after 10 seconds without any. Else the numbers of before would come
   * in the middle of the work, and there are many of them: right after a history is written, no query has the right plan.
   */
  const handedIn = async () => {
    const [{ since }] = (await owner`select clock_timestamp()::text as since`) as [{ since: string }]
    await Bun.sleep(1100)
    // the engine has one transaction that stays open as long as it runs: nothing comes from that one
    const isMissing = async () =>
      ((await owner`
        select from pg_stat_activity where datname = current_database() and application_name like 'agent-engine%'
          and case state when 'idle' then state_change between clock_timestamp() - interval '10.5 seconds' and ${since}::timestamptz + interval '1 second' else xact_start > ${since}::timestamptz end`) as unknown[]).length > 0
    while (await isMissing()) await Bun.sleep(100)
    const { promise: allThere, resolve } = Promise.withResolvers<void>()
    let there = 0
    const one = () =>
      store.inArea('finance', async (tx) => {
        if (++there === connections) resolve()
        await allThere
        // the store does not wait for the end of a transaction that only read
        await sqlOf(tx)`select set_config('agent_runtime.numbers', '', true)`
      }, 'test.numbers')
    await Promise.all(Array.from({ length: connections }, one))
  }
  const soFar = async () => {
    await handedIn()
    const rows = (await owner`
      select schemaname || '.' || relname as name, seq_tup_read::float8 as n from pg_stat_user_tables
      union all select schemaname || '.' || relname || ' by ' || indexrelname, idx_tup_read::float8 from pg_stat_user_indexes`) as Array<{ name: string; n: number }>
    return new Map(rows.map(({ name, n }) => [name, n]))
  }
  const before = await soFar()
  await work()
  const after = await soFar()
  return Object.fromEntries([...after].map(([name, n]) => [name, Math.round((n - (before.get(name) ?? 0)) / calls)] as const).filter(([, n]) => n > most))
}
