/**
 * What the triggers ask for each run, each call of a model and each use of a tool (END-4, #2214). PostgreSQL before version 18 plans a function in the
 * language SQL anew at each call, which took 0.5 to 0.8 ms under load, up to ten times for a run. In PL/pgSQL each connection keeps the plan.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let releaseId: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance')
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

test('no trigger calls a function that is planned anew for each run', async () => {
  const functions = (await owner`
    select p.oid::text as oid, p.proname::text as name, p.prosrc as body, l.lanname::text as language from pg_proc p join pg_language l on l.oid = p.prolang join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and l.lanname in ('sql', 'plpgsql')`) as unknown as Array<{ oid: string; name: string; body: string; language: string }>
  const triggers = new Set(((await owner`select distinct tgfoid::text as oid from pg_trigger where not tgisinternal`) as unknown as Array<{ oid: string }>).map(({ oid }) => oid))
  const reached = new Map(functions.filter(({ oid }) => triggers.has(oid)).map((one) => [one.oid, one]))
  // `for`: also what is added while it goes on
  for (const { body } of reached.values()) for (const one of functions) if (!reached.has(one.oid) && new RegExp(`\\b${one.name}\\(`).test(body)) reached.set(one.oid, one)
  expect(reached.size).toBeGreaterThan(triggers.size)

  const inSql = [...reached.values()].filter(({ language }) => language === 'sql').map(({ name }) => name)
  // Is a new name here? When a trigger calls it for each run, call or tool, write it in PL/pgSQL
  expect(inSql.sort()).toEqual([
    'budget_part', // written into the statement, as the next two are
    'budget_subjects',
    'budget_units',
    'called_subject',
    'case_is_held', // when a case is deleted
    'count_level', // when the level of a model changes
    'count_tokens', // for a run from before its tokens were counted
    'memory_about', // written into the statement
    'memory_is_held', // when a memory is deleted
    'ms_since', // written into the statement
    'note_all_use_days', // when somebody changes what counts as use
  ])
})

test('a run hears which one began it all, which packages called, and who pays', async () => {
  for (const id of ['first', 'second', 'third', 'other']) await addTestRun(t.store, 'finance', { id, releaseId })
  await owner`update runs set parent_run_id = case id when 'second' then 'first' else 'second' end where area_id = 'finance' and id in ('second', 'third')`
  await owner.begin(async (sql) => {
    // the trigger that began it is not there
    await sql`set local session_replication_role = replica`
    await sql`insert into starts (area_id, run_id, trigger_id, for_person, asked_at) values ('finance', 'other', 'orders', 'berta', now())`
  })

  const asked = await owner`
    select id, first_run_of('finance', id) as first, (runs_above('finance', id)).ids as above, cardinality((runs_above('finance', id)).packages) as packages,
      (payer_of_run('finance', first_run_of('finance', id))).person_id as payer
    from unnest(array['first', 'second', 'third', 'other', 'nobody']) with ordinality one (id, place) order by place`
  expect([...asked].map((row) => ({ ...row }))).toEqual([
    { id: 'first', first: 'first', above: ['first'], packages: 1, payer: 'person-1' },
    { id: 'second', first: 'first', above: ['second', 'first'], packages: 2, payer: 'person-1' },
    { id: 'third', first: 'first', above: ['third', 'second', 'first'], packages: 3, payer: 'person-1' },
    { id: 'other', first: 'other', above: ['other'], packages: 1, payer: 'berta' },
    { id: 'nobody', first: null, above: null, packages: null, payer: null },
  ])
})
