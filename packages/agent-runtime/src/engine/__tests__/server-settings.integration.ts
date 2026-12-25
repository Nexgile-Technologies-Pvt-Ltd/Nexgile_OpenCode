/**
 * The database belongs to the customer. Its administrator may have set what a transaction sees, how the server writes times, that it confirms
 * before it writes to its disk, or that it compiles each statement first: the engine works the same on it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Json, StepOptions } from '../../contracts/index.ts'
import type { PostgresEngine } from '../index.ts'
import { createWorld, until, type World } from './world.ts'

const ONCE: StepOptions = { timeoutMs: 5000, attempts: 1, backoffMs: 10, retryOn: 'never' }
const RUNS = 100
const DEADLINE = new Date('2099-03-28T01:30:00.123Z')
let world: World
let engine: PostgresEngine

beforeAll(async () => {
  world = await createWorld()
  await world.sql`do $$ begin
    execute format('alter database %I set default_transaction_isolation = %L', current_database(), 'repeatable read');
    execute format('alter database %I set datestyle = German, DMY', current_database());
    execute format('alter database %I set timezone = %L', current_database(), 'Asia/Kathmandu');
    execute format('alter database %I set synchronous_commit = off', current_database());
    execute format('alter database %I set jit = on', current_database());
  end $$`
  // which table was written in which way
  await world.sql.unsafe(`
    create table public.seen_by_commit (place text, waits text, compiles text, primary key (place, waits, compiles));
    create function public.note_commit() returns trigger language plpgsql security definer as $$ begin
      insert into public.seen_by_commit values (tg_table_name, current_setting('synchronous_commit'), current_setting('jit')) on conflict do nothing;
      return null;
    end $$;
    do $$ declare place regclass; begin
      for place in select oid from pg_class where relkind = 'r' and relname <> 'seen_by_commit' and relnamespace not in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace) loop
        execute format('create trigger note_commit after insert or update or delete on %s for each statement execute function public.note_commit()', place);
      end loop;
    end $$`)
  engine = world.engine({ workerId: 'only', putAsideAfterMs: 100 })
  engine.register('waits@1', async (ctx) => {
    await ctx.step('before', async () => 1, ONCE)
    const said = await ctx.waitFor<Json>('go', {})
    await ctx.all(['left', 'right'].map((side) => () => ctx.step(side, async () => 1, ONCE)), { atOnce: 2 })
    return said.kind === 'signal' ? said.value : null
  })
  engine.register('waits long@1', async (ctx) => (await ctx.waitFor('go', { until: DEADLINE })).kind)
  await engine.open()
})
afterAll(async () => {
  await engine?.close()
  await world?.drop()
})

test('a start and an answer that come three times at the same moment count once, and none of them fails', async () => {
  const answers = await Promise.all(
    Array.from({ length: RUNS }, async (_, i) => {
      const runId = `run-${i}`
      const three = <T>(ask: () => Promise<T>) => Promise.all([ask(), ask(), ask()])
      await three(() => engine.start({ runId, program: 'waits@1', input: null }))
      return (await three(() => engine.signal({ runId, name: 'go', signalId: 'first', value: i }))).sort()
    }),
  )
  expect(new Set(answers.map((three) => three.filter((one) => one === 'taken').length))).toEqual(new Set([1]))
  await until(async () => (await world.counts()).SUCCESS === RUNS, { what: () => world.counts() })
  expect(await engine.result('run-7')).toEqual({ status: 'done', output: 7 })
}, 20_000)

test('what a run has done is on the disk when the engine goes on, so that a crash of the server does not take it back', async () => {
  const seen = (await world.sql`select place, waits from public.seen_by_commit order by place`) as Array<{ place: string; waits: string }>
  expect(seen.map(({ place }) => place)).toEqual(expect.arrayContaining(['operation_outputs', 'signals', 'steps', 'waits', 'workflow_status']))
  expect(seen.filter(({ waits }) => waits !== 'on')).toEqual([])
})

test('no statement of a run is compiled first, which takes longer than the statement', async () => {
  const seen = (await world.sql`select distinct compiles from public.seen_by_commit`) as Array<{ compiles: string }>
  expect(seen).toEqual([{ compiles: 'off' }])
})

test('a run that was put aside still says until when it waits', async () => {
  await engine.start({ runId: 'long', program: 'waits long@1', input: null })
  await until(async () => (await engine.activity('long'))?.state.startsWith('aside'))
  expect((await engine.activity('long'))?.waits).toEqual([{ signal: 'go', until: DEADLINE }])
})
