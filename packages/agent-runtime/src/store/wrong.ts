/**
 * What went wrong in real work, in groups (QUA-5, #2045; EVA-7). A run stands here once for each place that says so: a low score, a mark of a person, a
 * repair, a no to what an agent wanted to do, an error, the same question once more. What was written there stays there.
 */
import { type Cause, type FindingKind, FIRST_SIGNS, IMPROVE_LIMITS, type MoreOfGroup, WENT_WRONG, type WentWrong } from '@nexgile/agent-spec/improve'
import { all, partOf, sqlOf, type AreaTx } from './internal.ts'

export interface WrongWork {
  package: string
  /** What happened before is not looked at. */
  from: Date
  /** The signs that count. Without them, the first ones (`FIRST_SIGNS`). */
  signs?: readonly WentWrong[] | undefined
  /** Only the work of this agent, and that of nobody whom one can name. */
  agent?: string | undefined
}

/** The cases that this work is about, of `wrong_cases w`. */
const ofWork = (tx: AreaTx, { package: name, from, signs = FIRST_SIGNS, agent }: WrongWork) => partOf(tx)`w.area_id = ${tx.area} and w.package = ${name} and (w.at >= ${from} or w.kind = 'test')
  and w.kind in (select jsonb_array_elements_text(${JSON.stringify(signs)}::text::jsonb)) and (${agent ?? null}::text is null or w.agent in ('', ${agent ?? ''}))`
/** Real work whose record can still be read, of `runs r join cases c`. */
const countsAsWork = (tx: AreaTx, from: Date) => partOf(tx)`r.ended_at >= ${from} and not r.is_test and not c.is_try and r.door_agent is null and r.record_deleted_by is null and c.data_key_destroyed_at is null`
const none = (): Record<WentWrong, number> => Object.fromEntries(WENT_WRONG.map((one) => [one, 0])) as Record<WentWrong, number>

/** Writes down every run that something says went wrong in, once. What a person has taken back since is none any more. */
export async function findWrong(tx: AreaTx, { package: name, from, signs = FIRST_SIGNS }: WrongWork): Promise<void> {
  const sql = sqlOf(tx)
  const kinds = JSON.stringify(signs)
  await sql`delete from wrong_cases w where w.area_id = ${tx.area} and w.package = ${name} and w.kind = 'mark'
    and not exists (select 1 from run_marks m where m.area_id = w.area_id and m.run_id = w.run_id and not m.is_good)`
  // somebody let it go on, and it came to its end
  await sql`delete from wrong_cases w where w.area_id = ${tx.area} and w.package = ${name} and w.kind = 'error'
    and not exists (select 1 from runs r where r.area_id = w.area_id and r.id = w.run_id and r.state in ('failed', 'overdue'))`
  await sql`
    with found as (
      select run_id, 'low_score' as kind, agent, severity from quality_runs where area_id = ${tx.area} and package = ${name} and is_low
      union select run_id, 'low_score', agent, severity from quality_pieces where area_id = ${tx.area} and package = ${name} and is_low
      union select run_id, 'low_score', agent, severity from quality_round_works where area_id = ${tx.area} and package = ${name} and is_low
      union select run_id, 'mark', '', null from run_marks where area_id = ${tx.area} and not is_good and at >= ${from}
      union select run_id, 'repair', '', null from run_events where area_id = ${tx.area} and type = 'step.retried' and at >= ${from}
      union select run_id, 'repair', '', null from action_attempts where area_id = ${tx.area} and undoes is not null and state = 'done' and claimed_at >= ${from}
      union select run_id, 'said_no', '', null from run_events where area_id = ${tx.area} and type = 'approval.decided' and at >= ${from} and details->>'result' = 'refused'
      union select id, 'error', '', null from runs where area_id = ${tx.area} and package = ${name} and state in ('failed', 'overdue') and ended_at >= ${from}
      -- the message says it of the answer before it
      union select b.run_id, t.sign, '', null from conversation_turns t join conversation_turns b on b.area_id = t.area_id and b.conversation_id = t.conversation_id and b.number = t.number - 1
        where t.area_id = ${tx.area} and t.sign is not null and t.said_at >= ${from}
      union select run_id, 'handed_over', '', null from run_events where area_id = ${tx.area} and type in ('computer.taken', 'workbench.taken') and at >= ${from}
    ), once as (
      -- an answer and a call of the same run can both be low: the worse word counts
      select run_id, kind, agent, min(array_position(array['critical', 'high', 'medium', 'low'], severity)) as place from found where kind in (select jsonb_array_elements_text(${kinds}::text::jsonb)) group by run_id, kind, agent
    ), fresh as materialized (
      -- "limit 1" lets each of them be looked up by itself. After a night with thousands of them, a join of rows of which the database knows nothing yet takes minutes. 5: no word, 9: it is not there
      select f.* from once f where coalesce(f.place, 5) < coalesce((
        select coalesce(array_position(array['critical', 'high', 'medium', 'low'], w.severity), 5) from wrong_cases w
        where w.area_id = ${tx.area} and w.run_id = f.run_id and w.kind = f.kind and (f.agent = '' or w.agent = f.agent) limit 1), 9)
    )
    insert into wrong_cases (area_id, id, package, kind, run_id, agent, version, at, severity)
    select ${tx.area}, gen_random_uuid(), r.package, f.kind, r.id,
      -- when one agent alone worked in the run, it was that one
      coalesce(nullif(f.agent, ''), (select min(substring(u from 7)) from run_facts x cross join unnest(x.uses) u where x.area_id = r.area_id and x.run_id = r.id and u like 'agent:%' having count(*) = 1), ''),
      l.version, r.ended_at, (array['critical', 'high', 'medium', 'low'])[f.place]
    from fresh f join runs r on r.area_id = ${tx.area} and r.id = f.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.package = ${name} and ${countsAsWork(tx, from)}
    on conflict (area_id, run_id, kind, agent) where run_id is not null do update set severity = excluded.severity`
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
export async function listWrongWaiting(tx: AreaTx, work: WrongWork, { but, limit }: { but: readonly string[]; limit: number }): Promise<WrongCaseRow[]> {
  return all(await sqlOf(tx)<WrongCaseRow>`
    select id::text as id, kind, run_id as "runId", test_id as "testId", nullif(agent, '') as agent from wrong_cases w
    where ${ofWork(tx, work)} and group_id is null and not is_unreadable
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
  /** Null: nobody has said it yet. */
  kind: FindingKind | null
}

export async function listGroupNames(tx: AreaTx, name: string, limit: number): Promise<NamedGroup[]> {
  return all(await sqlOf(tx)<NamedGroup>`
    select g.id::text as id, g.name, g.cause, g.kind from wrong_groups g where g.area_id = ${tx.area} and g.package = ${name}
    order by (select count(*) from wrong_cases w where w.area_id = g.area_id and w.group_id = g.id) desc, g.made_at, g.id limit ${limit}`)
}

/** Puts cases into groups. A group with this name that is there already takes them, whoever has made it. A case that another program was faster with stays where it is. */
export async function putInGroups(tx: AreaTx, name: string, groups: ReadonlyArray<Omit<NamedGroup, 'id'> & { cases: readonly string[] }>, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  // each row in the order of its key, so that two programs that name the same groups at the same time wait for each other and never both
  const byName = [...Map.groupBy(groups.map((group) => ({ ...group, name: group.name.normalize('NFC') })), ({ name: title }) => title.toLowerCase())].toSorted(([one], [other]) => (one < other ? -1 : 1))
  const its: Array<{ id: string; group: string }> = []
  for (const [, same] of byName) {
    const [row] = await sql<{ id: string }>`
      insert into wrong_groups (area_id, id, package, name, cause, kind, made_at) values (${tx.area}, gen_random_uuid(), ${name}, ${same[0]!.name}, ${same[0]!.cause}, ${same[0]!.kind}, ${at})
      on conflict (area_id, package, lower(name)) do update set kind = coalesce(wrong_groups.kind, excluded.kind) returning id::text as id`
    for (const { cases } of same) for (const id of cases) its.push({ id, group: row!.id })
  }
  await sql`
    with its as (select * from jsonb_to_recordset(${JSON.stringify(its)}::text::jsonb) as i (id uuid, "group" uuid)),
    held as (select w.id from wrong_cases w join its on its.id = w.id where w.area_id = ${tx.area} and w.group_id is null and not w.is_unreadable order by w.id for update of w)
    update wrong_cases w set group_id = its."group" from its where w.area_id = ${tx.area} and w.id = its.id and w.id in (select id from held)`
}

/**
 * Findings that Studio has and this area has no group of any more, because the records of their cases were deleted. Each is there again under its number, so
 * that the same mistake goes into it. One that was joined with another one stays gone, and so does one whose name another group has now: that is the same.
 */
export async function bringGroupsBack(tx: AreaTx, name: string, known: ReadonlyArray<NamedGroup>, at: Date): Promise<void> {
  if (known.length === 0) return
  const sql = sqlOf(tx)
  const rows = JSON.stringify(known)
  await sql`
    insert into wrong_groups (area_id, id, package, name, cause, kind, made_at)
    select ${tx.area}, k.id, ${name}, k.name, k.cause, k.kind, ${at} from jsonb_to_recordset(${rows}::text::jsonb) as k (id uuid, name text, cause text, kind text)
    where not exists (select 1 from wrong_group_joins j where j.area_id = ${tx.area} and j.from_id = k.id) order by lower(k.name)
    on conflict do nothing`
  await sql`
    insert into wrong_group_joins (area_id, from_id, into_id, package, at)
    select ${tx.area}, k.id, g.id, ${name}, ${at} from jsonb_to_recordset(${rows}::text::jsonb) as k (id uuid, name text)
      join wrong_groups g on g.area_id = ${tx.area} and g.package = ${name} and lower(g.name) = lower(k.name) and g.id <> k.id
    on conflict do nothing`
}

/** Which of these groups are a part of another one now, the oldest first. */
export async function listGroupJoins(tx: AreaTx, name: string, limit: number): Promise<Array<{ from: string; into: string }>> {
  return all(await sqlOf(tx)<{ from: string; into: string }>`
    select "from", "into" from (
      select from_id::text as "from", into_id::text as "into", at from wrong_group_joins where area_id = ${tx.area} and package = ${name} order by at desc, from_id limit ${limit}
    ) j order by at, "from"`)
}

/** Two groups that say the same become one: the cases of `from` go to `into`. */
export async function joinGroups(tx: AreaTx, from: string, into: string, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`select 1 from wrong_groups where area_id = ${tx.area} and id in (${from}::uuid, ${into}::uuid) order by lower(name) for update`
  await sql`update wrong_cases set group_id = ${into}::uuid where area_id = ${tx.area} and group_id = ${from}::uuid`
  // a model that said "other" for the one knew better for the other
  await sql`
    update wrong_groups g set kind = o.kind from wrong_groups o
    where g.area_id = ${tx.area} and g.id = ${into}::uuid and coalesce(g.kind, 'other') = 'other' and o.area_id = ${tx.area} and o.id = ${from}::uuid and o.kind is not null`
  await sql`
    insert into wrong_group_joins (area_id, from_id, into_id, package, at)
    select area_id, id, ${into}::uuid, package, ${at} from wrong_groups where area_id = ${tx.area} and id = ${from}::uuid on conflict do nothing`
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

/**
 * The groups of these days, the largest first, each with all of its cases. For one agent, those in which it has one, or nobody whom one can name: of
 * the others nobody has read the newest cases yet, so their numbers would be those of another day.
 */
export async function listWrongGroups(tx: AreaTx, work: WrongWork, limit: number): Promise<WrongGroupRow[]> {
  const { package: name, from } = work
  const rows = all(await sqlOf(tx)<Omit<WrongGroupRow, 'from'> & { from: Partial<Record<WentWrong, number>> }>`
    with its as (select w.* from wrong_cases w where ${ofWork(tx, { ...work, agent: undefined })} and group_id is not null),
    counted as (
      select group_id, count(distinct coalesce(run_id, test_id))::int as cases, min(at) filter (where run_id is not null) as first, max(at) as last,
        mode() within group (order by nullif(agent, '')) as agent,
        (select jsonb_object_agg(k.kind, k.n) from (select i.kind, count(*)::int as n from its i where i.group_id = its.group_id group by i.kind) k) as signs
      from its group by group_id
      having ${work.agent ?? null}::text is null or bool_or(agent in ('', ${work.agent ?? ''}))
    )
    select g.id::text as id, g.name, g.cause, g.kind, n.cases, n.signs as "from",
      n.agent, f.version as since,
      f.version is not null and exists (
        select 1 from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
        where r.area_id = ${tx.area} and r.package = ${name} and not r.is_test and l.version <> f.version and r.ended_at >= ${from} and r.ended_at < n.first
      ) as "isNew",
      (n.last at time zone (select time_zone from areas where id = ${tx.area}))::date::text as last
    from counted n join wrong_groups g on g.area_id = ${tx.area} and g.id = n.group_id
      left join lateral (select version from its i where i.group_id = n.group_id and i.run_id is not null order by i.at, i.id limit 1) f on true
    order by n.cases desc, n.last desc, g.id limit ${limit}`)
  return rows.map((row) => ({ ...row, from: { ...none(), ...row.from } }))
}

/** What a finding needs to know of each of these groups, by their numbers. One in which only tests are is missing. */
export async function moreOfGroups(tx: AreaTx, work: WrongWork, groups: readonly string[]): Promise<Map<string, MoreOfGroup>> {
  if (groups.length === 0) return new Map()
  const L = IMPROVE_LIMITS
  const rows = all(await sqlOf(tx)<Omit<MoreOfGroup, 'kind'> & { id: string; kind: FindingKind | null }>`
    with its as materialized (
      select w.*, (w.at at time zone (select time_zone from areas where id = ${tx.area}))::date::text as day from wrong_cases w
      where ${ofWork(tx, { ...work, agent: undefined })} and w.kind <> 'test' and w.group_id = any(array(select t::uuid from jsonb_array_elements_text(${JSON.stringify(groups)}::text::jsonb) t))
    ), money as (
      -- "limit 1" lets each run be looked up by itself: a join of so many rows of which the database knows nothing yet takes seconds
      select distinct group_id from (select distinct group_id, run_id from its) i where coalesce(
        (select true from approvals p where p.area_id = ${tx.area} and p.run_id = i.run_id and p.amount is not null limit 1),
        (select true from action_attempts a join limit_reservations l on l.area_id = a.area_id and l.attempt_id = a.id join limit_counters c on c.area_id = l.area_id and c.id = l.counter_id
          where a.area_id = ${tx.area} and a.run_id = i.run_id and c.currency <> '' limit 1), false)
    )
    select g.id::text as id, g.kind, to_char(n.first at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as first, to_char(n.last at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as last,
      (select jsonb_agg(jsonb_build_object('day', d.day, 'cases', d.cases) order by d.day) from (select day, count(distinct run_id)::int as cases from its where group_id = g.id group by day) d) as days,
      (select coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'cases', v.cases, 'last', to_char(v.last at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by v.last desc, v.version), '[]') from (
        select version, count(distinct run_id)::int as cases, max(at) as last from its where group_id = g.id and version is not null group by version order by max(at) desc, version limit ${L.versions}
      ) v) as versions,
      (select jsonb_agg(jsonb_build_object('run', e.run_id, 'at', to_char(e.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'from', e.kind, 'version', e.version) order by e.at desc, e.id) from (
        select * from (select distinct on (run_id) id, run_id, at, kind, version from its where group_id = g.id order by run_id, (kind = 'low_score') desc, kind, id) one order by at desc, id limit ${L.examples}
      ) e) as examples,
      n.worst,
      exists (select 1 from money m where m.group_id = g.id) as "isMoney"
    from (
      select group_id, min(at) as first, max(at) as last, (array['critical', 'high', 'medium', 'low'])[min(array_position(array['critical', 'high', 'medium', 'low'], severity))] as worst from its group by group_id
    ) n join wrong_groups g on g.area_id = ${tx.area} and g.id = n.group_id`)
  return new Map(rows.map(({ id, kind, ...row }) => [id, { ...row, kind: kind ?? 'other' }]))
}

/** Runs of each of these agents on each day, whether something went wrong in them or not. */
export async function listRunDaysOfAgents(tx: AreaTx, { package: name, from }: WrongWork, agents: readonly string[], limit: number): Promise<Array<{ agent: string; day: string; runs: number }>> {
  return all(await sqlOf(tx)<{ agent: string; day: string; runs: number }>`
    select agent, to_char(day, 'YYYY-MM-DD') as day, runs from studio_agent_days
    where area_id = ${tx.area} and package = ${name} and runs > 0 and day >= (${from}::timestamptz at time zone (select time_zone from areas where id = ${tx.area}))::date
      and agent in (select jsonb_array_elements_text(${JSON.stringify(agents)}::text::jsonb))
    order by studio_agent_days.day desc, agent limit ${limit}`)
}

/**
 * For each agent, so many low scores of the last days that no look has put into a group yet, for a Studio that looks as soon as there are enough of them. It
 * writes nothing, so a look finds them itself.
 */
export async function countNewLowScores(tx: AreaTx, from: Date): Promise<Array<{ package: string; agent: string; low: number }>> {
  return all(await sqlOf(tx)<{ package: string; agent: string; low: number }>`
    select f.package, f.agent, count(*)::int as low from (
      select package, agent, run_id from quality_runs where area_id = ${tx.area} and is_low and day >= ${from}::timestamptz::date
      union select package, agent, run_id from quality_pieces where area_id = ${tx.area} and is_low and day >= ${from}::timestamptz::date
    ) f where not exists (
      select 1 from wrong_cases w where w.area_id = ${tx.area} and w.run_id = f.run_id and w.kind = 'low_score' and w.agent = f.agent and (w.group_id is not null or w.is_unreadable)
    ) and coalesce((
      -- what no look would take would wait for ever
      select true from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${tx.area} and r.id = f.run_id and ${countsAsWork(tx, from)} limit 1
    ), false) group by f.package, f.agent order by f.package, f.agent`)
}

export interface WrongNumbers {
  from: Record<WentWrong, number>
  waiting: number
  unreadable: number
}

export async function countWrong(tx: AreaTx, work: WrongWork): Promise<WrongNumbers> {
  const rows = all(await sqlOf(tx)<{ kind: WentWrong; n: number; waiting: number; unreadable: number }>`
    select kind, count(*)::int as n, count(*) filter (where group_id is null and not is_unreadable)::int as waiting, count(*) filter (where is_unreadable)::int as unreadable
    from wrong_cases w where ${ofWork(tx, work)} group by kind`)
  const sum = (what: 'waiting' | 'unreadable') => rows.reduce((all, row) => all + row[what], 0)
  return { from: { ...none(), ...Object.fromEntries(rows.map(({ kind, n }) => [kind, n])) }, waiting: sum('waiting'), unreadable: sum('unreadable') }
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
    select g.id::text as id, g.name, g.cause, g.kind, (select mode() within group (order by nullif(w.agent, '')) from wrong_cases w where w.area_id = g.area_id and w.group_id = g.id) as agent
    from wrong_groups g where g.area_id = ${tx.area} and g.package = ${name} and g.id = ${group}::uuid`
  return row ?? null
}

/** With the record of their runs. A group in which nothing is left goes too. */
export async function deleteWrongCases(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  const gone = await sql`delete from wrong_cases where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) returning 1`
  if (gone.length === 0) return
  // whoever puts cases into a group now holds it: it is not empty, and who waited here for them could be waited for by them
  const left = JSON.stringify(all(await sql<{ id: string }>`
    select g.id::text as id from wrong_groups g where g.area_id = ${tx.area} and not exists (select 1 from wrong_cases w where w.area_id = g.area_id and w.group_id = g.id) order by g.id for update skip locked`).map(({ id }) => id))
  if (left === '[]') return
  const empty = await sql`
    delete from wrong_groups g where g.area_id = ${tx.area} and g.id = any(array(select jsonb_array_elements_text(${left}::text::jsonb)::uuid))
      and not exists (select 1 from wrong_cases w where w.area_id = g.area_id and w.group_id = g.id) returning 1`
  // that it took in others says nothing any more
  if (empty.length > 0) await sql`delete from wrong_group_joins j where j.area_id = ${tx.area} and not exists (select 1 from wrong_groups g where g.area_id = j.area_id and g.id = j.into_id)
    and not exists (select 1 from wrong_group_joins later where later.area_id = j.area_id and later.from_id = j.into_id)`
}
