/**
 * What went wrong in real work, in groups (QUA-5, #2045). A run stands here once for each place that says so: a low score, a mark of a person, a
 * repair, a no to what an agent wanted to do. What was written there stays there.
 */
import type { Cause, WentWrong } from '@nexgile/agent-spec/improve'
import { all, sqlOf, type AreaTx } from './internal.ts'

export interface WrongWork {
  package: string
  /** What happened before is not looked at. */
  from: Date
}

/** Writes down every run that something says went wrong in, once. What a person has taken back since is none any more. */
export async function findWrong(tx: AreaTx, { package: name, from }: WrongWork): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from wrong_cases w where w.area_id = ${tx.area} and w.package = ${name} and w.kind = 'mark'
    and not exists (select 1 from run_marks m where m.area_id = w.area_id and m.run_id = w.run_id and not m.is_good)`
  await sql`
    with found as (
      select run_id, 'low_score' as kind, agent from quality_runs where area_id = ${tx.area} and package = ${name} and is_low
      union select run_id, 'low_score', agent from quality_round_works where area_id = ${tx.area} and package = ${name} and is_low
      union select run_id, 'mark', '' from run_marks where area_id = ${tx.area} and not is_good and at >= ${from}
      union select run_id, 'repair', '' from run_events where area_id = ${tx.area} and type = 'step.retried' and at >= ${from}
      union select run_id, 'repair', '' from action_attempts where area_id = ${tx.area} and undoes is not null and state = 'done' and claimed_at >= ${from}
      union select run_id, 'said_no', '' from run_events where area_id = ${tx.area} and type = 'approval.decided' and at >= ${from} and details->>'result' = 'refused'
    ), fresh as materialized (
      select f.* from found f left join wrong_cases w on w.area_id = ${tx.area} and w.package = ${name} and w.run_id = f.run_id and w.kind = f.kind and (f.agent = '' or w.agent = f.agent) where w.id is null
    )
    insert into wrong_cases (area_id, id, package, kind, run_id, agent, version, at)
    select ${tx.area}, gen_random_uuid(), r.package, f.kind, r.id,
      -- when one agent alone worked in the run, it was that one
      coalesce(nullif(f.agent, ''), (select min(substring(u from 7)) from run_facts x cross join unnest(x.uses) u where x.area_id = r.area_id and x.run_id = r.id and u like 'agent:%' having count(*) = 1), ''),
      l.version, r.ended_at
    from fresh f join runs r on r.area_id = ${tx.area} and r.id = f.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.package = ${name} and r.ended_at >= ${from} and not r.is_test and not c.is_try and r.door_agent is null and r.record_deleted_by is null and c.data_key_destroyed_at is null
    on conflict do nothing`
}

/** The tests that failed the last time. One that passes now is no case any more. */
export async function setWrongTests(tx: AreaTx, name: string, tests: readonly string[], at: Date): Promise<void> {
  const sql = sqlOf(tx)
  const ids = JSON.stringify(tests)
  await sql`delete from wrong_cases where area_id = ${tx.area} and package = ${name} and kind = 'test' and test_id <> all(array(select jsonb_array_elements_text(${ids}::text::jsonb)))`
  await sql`insert into wrong_cases (area_id, id, package, kind, test_id, at) select ${tx.area}, gen_random_uuid(), ${name}, 'test', t, ${at} from jsonb_array_elements_text(${ids}::text::jsonb) t on conflict do nothing`
}

export interface WrongCaseRow {
  id: string
  kind: WentWrong
  /** Of a test it is null, and `testId` is there. */
  runId: string | null
  testId: string | null
  agent: string | null
}

/** Those that nobody has looked at yet, the newest first. `but`: another part of this program looks at them now. */
export async function listWrongWaiting(tx: AreaTx, { package: name, from }: WrongWork, { but, limit }: { but: readonly string[]; limit: number }): Promise<WrongCaseRow[]> {
  return all(await sqlOf(tx)<WrongCaseRow>`
    select id::text as id, kind, run_id as "runId", test_id as "testId", nullif(agent, '') as agent from wrong_cases
    where area_id = ${tx.area} and package = ${name} and (at >= ${from} or kind = 'test') and group_id is null and not is_unreadable
      and id <> all(array(select t::uuid from jsonb_array_elements_text(${JSON.stringify(but)}::text::jsonb) t))
    order by at desc, id limit ${limit}`)
}

export async function setWrongUnreadable(tx: AreaTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await sqlOf(tx)`update wrong_cases set is_unreadable = true where area_id = ${tx.area} and group_id is null and id = any(array(select t::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) t))`
}

export interface NamedGroup {
  id: string
  name: string
  cause: Cause
}

export async function listGroupNames(tx: AreaTx, name: string, limit: number): Promise<NamedGroup[]> {
  return all(await sqlOf(tx)<NamedGroup>`
    select g.id::text as id, g.name, g.cause from wrong_groups g where g.area_id = ${tx.area} and g.package = ${name}
    order by (select count(*) from wrong_cases w where w.area_id = g.area_id and w.group_id = g.id) desc, g.made_at, g.id limit ${limit}`)
}

/** Puts cases into groups. A group with this name that is there already takes them, whoever has made it. A case that another program was faster with stays where it is. */
export async function putInGroups(tx: AreaTx, name: string, groups: ReadonlyArray<Omit<NamedGroup, 'id'> & { cases: readonly string[] }>, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  // each row in the order of its key, so that two programs that name the same groups at the same time wait for each other and never both
  const byName = [...Map.groupBy(groups, ({ name: title }) => title.toLowerCase())].toSorted(([one], [other]) => (one < other ? -1 : 1))
  const its: Array<{ id: string; group: string }> = []
  for (const [, same] of byName) {
    const [row] = await sql<{ id: string }>`
      insert into wrong_groups (area_id, id, package, name, cause, made_at) values (${tx.area}, gen_random_uuid(), ${name}, ${same[0]!.name}, ${same[0]!.cause}, ${at})
      on conflict (area_id, package, lower(name)) do update set name = wrong_groups.name returning id::text as id`
    for (const { cases } of same) for (const id of cases) its.push({ id, group: row!.id })
  }
  await sql`
    with its as (select * from jsonb_to_recordset(${JSON.stringify(its)}::text::jsonb) as i (id uuid, "group" uuid)),
    held as (select w.id from wrong_cases w join its on its.id = w.id where w.area_id = ${tx.area} and w.group_id is null and not w.is_unreadable order by w.id for update of w)
    update wrong_cases w set group_id = its."group" from its where w.area_id = ${tx.area} and w.id = its.id and w.id in (select id from held)`
}

/** Two groups that say the same become one: the cases of `from` go to `into`. */
export async function joinGroups(tx: AreaTx, from: string, into: string): Promise<void> {
  const sql = sqlOf(tx)
  await sql`select 1 from wrong_groups where area_id = ${tx.area} and id in (${from}::uuid, ${into}::uuid) order by lower(name) for update`
  await sql`update wrong_cases set group_id = ${into}::uuid where area_id = ${tx.area} and group_id = ${from}::uuid`
  await sql`delete from wrong_groups where area_id = ${tx.area} and id = ${from}::uuid`
}

export interface WrongGroupRow extends NamedGroup {
  /** Runs and tests, each once. */
  cases: number
  from: Record<WentWrong, number>
  /** Null: nobody knows, or several did it. */
  agent: string | null
  /** The release of the first case. Null: only tests are in it. */
  since: string | null
  /** An earlier release worked in these days too, before the first case. */
  isNew: boolean
  last: string
}

/** The groups of these days, the largest first. */
export async function listWrongGroups(tx: AreaTx, { package: name, from }: WrongWork, limit: number): Promise<WrongGroupRow[]> {
  return all(await sqlOf(tx)<WrongGroupRow>`
    with its as (select * from wrong_cases where area_id = ${tx.area} and package = ${name} and (at >= ${from} or kind = 'test') and group_id is not null),
    counted as (
      select group_id, count(distinct coalesce(run_id, test_id))::int as cases, min(at) filter (where run_id is not null) as first, max(at) as last,
        mode() within group (order by nullif(agent, '')) as agent,
        count(*) filter (where kind = 'low_score')::int as low_score, count(*) filter (where kind = 'mark')::int as mark, count(*) filter (where kind = 'repair')::int as repair,
        count(*) filter (where kind = 'said_no')::int as said_no, count(*) filter (where kind = 'test')::int as test
      from its group by group_id
    )
    select g.id::text as id, g.name, g.cause, n.cases, jsonb_build_object('low_score', n.low_score, 'mark', n.mark, 'repair', n.repair, 'said_no', n.said_no, 'test', n.test) as "from",
      n.agent, f.version as since,
      f.version is not null and exists (
        select 1 from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
        where r.area_id = ${tx.area} and r.package = ${name} and not r.is_test and l.version <> f.version and r.ended_at >= ${from} and r.ended_at < n.first
      ) as "isNew",
      (n.last at time zone (select time_zone from areas where id = ${tx.area}))::date::text as last
    from counted n join wrong_groups g on g.area_id = ${tx.area} and g.id = n.group_id
      left join lateral (select version from its i where i.group_id = n.group_id and i.run_id is not null order by i.at, i.id limit 1) f on true
    order by n.cases desc, n.last desc, g.id limit ${limit}`)
}

export interface WrongNumbers {
  from: Record<WentWrong, number>
  waiting: number
  unreadable: number
}

export async function countWrong(tx: AreaTx, { package: name, from }: WrongWork): Promise<WrongNumbers> {
  const rows = all(await sqlOf(tx)<{ kind: WentWrong; n: number; waiting: number; unreadable: number }>`
    select kind, count(*)::int as n, count(*) filter (where group_id is null and not is_unreadable)::int as waiting, count(*) filter (where is_unreadable)::int as unreadable
    from wrong_cases where area_id = ${tx.area} and package = ${name} and (at >= ${from} or kind = 'test') group by kind`)
  const of = (kind: WentWrong) => rows.find((row) => row.kind === kind)?.n ?? 0
  const sum = (what: 'waiting' | 'unreadable') => rows.reduce((all, row) => all + row[what], 0)
  return { from: { low_score: of('low_score'), mark: of('mark'), repair: of('repair'), said_no: of('said_no'), test: of('test') }, waiting: sum('waiting'), unreadable: sum('unreadable') }
}

/** The newest cases of a group, each run once. */
export async function listCasesOfGroup(tx: AreaTx, { package: name, group, limit }: { package: string; group: string; limit: number }): Promise<WrongCaseRow[]> {
  return all(await sqlOf(tx)<WrongCaseRow>`
    select id, kind, "runId", "testId", agent from (
      select distinct on (coalesce(run_id, test_id)) id::text as id, kind, run_id as "runId", test_id as "testId", nullif(agent, '') as agent, at from wrong_cases
      where area_id = ${tx.area} and package = ${name} and group_id = ${group}::uuid order by coalesce(run_id, test_id), (kind = 'low_score') desc, kind, id
    ) c order by at desc, id limit ${limit}`)
}

/** The same cases again, for a program that goes on after another one. Those that are gone are missing. */
export async function getWrongCases(tx: AreaTx, ids: readonly string[]): Promise<WrongCaseRow[]> {
  return all(await sqlOf(tx)<WrongCaseRow>`
    select id::text as id, kind, run_id as "runId", test_id as "testId", nullif(agent, '') as agent from wrong_cases
    where area_id = ${tx.area} and id = any(array(select t::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) t))`)
}

export async function getWrongGroup(tx: AreaTx, { package: name, group }: { package: string; group: string }): Promise<(NamedGroup & { agent: string | null }) | null> {
  const [row] = await sqlOf(tx)<NamedGroup & { agent: string | null }>`
    select g.id::text as id, g.name, g.cause, (select mode() within group (order by nullif(w.agent, '')) from wrong_cases w where w.area_id = g.area_id and w.group_id = g.id) as agent
    from wrong_groups g where g.area_id = ${tx.area} and g.package = ${name} and g.id = ${group}::uuid`
  return row ?? null
}

/** With the record of their runs. A group in which nothing is left goes too. */
export async function deleteWrongCases(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  const gone = await sql`delete from wrong_cases where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) returning 1`
  if (gone.length > 0) await sql`delete from wrong_groups g where g.area_id = ${tx.area} and not exists (select 1 from wrong_cases w where w.area_id = g.area_id and w.group_id = g.id)`
}
