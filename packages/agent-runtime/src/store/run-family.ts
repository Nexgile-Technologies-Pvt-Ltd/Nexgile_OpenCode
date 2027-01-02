import { all, type AreaTx, partOf, sqlOf } from './internal.ts'
import type { Decimal } from '../contracts/index.ts'
import type { StarterKind } from './runs.ts'
import { fromColumns, type Kept } from './values.ts'

/**
 * For a query that begins with `with recursive`: `family` has the ids of the runs that belong together with this one, and its own. A run belongs
 * together with those that it has started and with the one that has started it, with the one that it repeats, and a turn of a conversation with all
 * the others of it: what one has read or changed counts for the next one.
 */
export function runFamily(tx: AreaTx, runId: string) {
  return partOf(tx)`
    up as (
      select id, parent_run_id, repeats_run_id, case_id, workflow from runs where area_id = ${tx.area} and id = ${runId}
      -- a run that a step of a repeat has started belongs to that repeat first, and with it to everything before
      union all select r.id, r.parent_run_id, r.repeats_run_id, r.case_id, r.workflow from runs r join up on r.id = case when up.parent_run_id is null then up.repeats_run_id else up.parent_run_id end where r.area_id = ${tx.area}
    ), first as (
      select id from up where parent_run_id is null and repeats_run_id is null
      union select r.id from up join runs r on r.area_id = ${tx.area} and r.case_id = up.case_id where up.parent_run_id is null and up.workflow like 'chat:%' and r.parent_run_id is null
    ), family as (
      select id from first
      union all select r.id from family f cross join lateral (
        select id from runs where area_id = ${tx.area} and parent_run_id = f.id
        union all select id from runs where area_id = ${tx.area} and repeats_run_id = f.id and parent_run_id is null) r
    )`
}

/**
 * The same for many runs at once: `seeds` has each of them as `run`, with the `seed` of its family, and `families` has under each `seed` the ids of
 * the runs that belong together. The messages of one conversation share their family, so it is looked up once and not for each of them. What is
 * asked of a family stands in a CTE `as materialized`, and `seeds` is joined to that: PostgreSQL would ask it for each run again.
 */
export function runFamilies(tx: AreaTx, runIds: readonly string[]) {
  return partOf(tx)`
    up as (
      select id as run, id, parent_run_id, repeats_run_id, case_id, workflow from runs where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
      union all select up.run, r.id, r.parent_run_id, r.repeats_run_id, r.case_id, r.workflow from runs r join up on r.id = case when up.parent_run_id is null then up.repeats_run_id else up.parent_run_id end where r.area_id = ${tx.area}
    ), seeds as (
      select distinct run, case when workflow like 'chat:%' then 'case ' || case_id else id end as seed, case when workflow like 'chat:%' then case_id end as talk, case when workflow not like 'chat:%' then id end as top
      from up where parent_run_id is null and (repeats_run_id is null or workflow like 'chat:%')
    ), families as (
      select s.seed, r.id from (select distinct seed, talk, top from seeds) s cross join lateral (
        select s.top as id where s.top is not null
        union all select id from runs where area_id = ${tx.area} and case_id = s.talk and parent_run_id is null) r
      union select f.seed, r.id from families f cross join lateral (
        select id from runs where area_id = ${tx.area} and parent_run_id = f.id
        union all select id from runs where area_id = ${tx.area} and repeats_run_id = f.id and parent_run_id is null) r
    )`
}

/**
 * The runs that do the same work, because one repeats the other (FLW-10): this one, the one that it repeats, the one which that one has repeated and
 * so on, and then those that somebody has begun from one of them beside it, the newest first. Only this one, when nobody has repeated it.
 */
export async function listSameWork(tx: AreaTx, runId: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    with recursive back as (
      select id, repeats_run_id, case_id, coalesce(origin_run_id, id) as origin, 1 as level from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.repeats_run_id, b.case_id, b.origin, b.level + 1 from runs r join back b on r.id = b.repeats_run_id where r.area_id = ${tx.area}
    ), beside as (
      select r.id, r.created_at from back b join runs r on r.area_id = ${tx.area} and r.case_id = b.case_id and (r.id = b.origin or r.origin_run_id = b.origin) where b.level = 1 and r.id not in (select id from back)
    ) select id from (select id, level, null::timestamptz as at from back union all select id, null, created_at from beside) every order by level nulls last, at desc, id desc`
  return all(rows).map(({ id }) => id)
}

/** For a run with which a step or an agent of `runId` begins: the packages of all runs above it, each once, their workflows, and for whom the first of them works. */
export async function getRunsAbove(tx: AreaTx, runId: string): Promise<{ callers: string[]; workflows: string[]; personId: string | null; accessKey: string | null }> {
  const [row] = await sqlOf(tx)<{ callers: string[]; workflows: string[]; person_id: string | null; access_key: string | null }>`
    select array(select distinct one from unnest(above.packages) one order by one) as callers, array(select r.workflow from runs r where r.area_id = ${tx.area} and r.id = any(above.ids)) as workflows, payer.person_id, payer.access_key
      from runs_above(${tx.area}, ${runId}) above cross join lateral payer_of_run(${tx.area}, above.ids[cardinality(above.ids)]) payer`
  if (!row) throw new Error(`There is no run ${runId}`)
  return { callers: row.callers, workflows: row.workflows, personId: row.person_id, accessKey: row.access_key }
}

/** Who started this run, those above it, and those that they repeat: the nearest first. */
export async function listStarters(tx: AreaTx, runId: string): Promise<Array<{ runId: string; kind: StarterKind; id: string }>> {
  return all(await sqlOf(tx)<{ runId: string; kind: StarterKind; id: string }>`
    with recursive up as (
      select id, parent_run_id, repeats_run_id, started_by_kind, started_by, 1 as level from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id, r.repeats_run_id, r.started_by_kind, r.started_by, up.level + 1 from runs r join up on r.id = case when up.parent_run_id is null then up.repeats_run_id else up.parent_run_id end where r.area_id = ${tx.area}
    ) select id as "runId", started_by_kind as kind, started_by as id from up order by level`)
}

/**
 * Of these runs, those in which somebody talks with an agent, and those that such a run has started: whoever wrote the message. A run that repeats
 * another one still answers the person of the first one, whoever has repeated it.
 */
export async function listTalkers(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, string>> {
  if (runIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<{ run: string; person: string }>`
    with recursive up as (
      select id as run, parent_run_id, repeats_run_id, workflow, started_by_kind, started_by, 1 as level from runs where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
      union all select up.run, r.parent_run_id, r.repeats_run_id, r.workflow, r.started_by_kind, r.started_by, up.level + 1 from runs r join up on r.id = case when up.parent_run_id is null then up.repeats_run_id else up.parent_run_id end where r.area_id = ${tx.area}
    ) select distinct on (run) run, started_by as person from up where workflow like 'chat:%' and started_by_kind = 'person' order by run, level desc`
  return new Map(all(rows).map(({ run, person }) => [run, person]))
}

/** These runs, the runs that their steps have started, and all that they repeat: whatever was done for these pieces of work. */
export async function listBelow(tx: AreaTx, runIds: readonly string[]): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    with recursive below as (
      select id, repeats_run_id from runs where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))
      union select r.id, r.repeats_run_id from below b cross join lateral (
        select id, repeats_run_id from runs where area_id = ${tx.area} and parent_run_id = b.id
        union all select id, repeats_run_id from runs where area_id = ${tx.area} and id = b.repeats_run_id) r
    ) select id from below`
  return all(rows).map(({ id }) => id)
}

/** Of these runs: whose release each one works on. */
export async function packagesOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, string>> {
  const rows = await sqlOf(tx)<{ id: string; package: string }>`select id, package from runs where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
  return new Map(all(rows).map((row) => [row.id, row.package]))
}

/** What the runs of other packages have cost that the steps and the agents of this run have started, with everything below them. */
export async function costOfOthers(tx: AreaTx, runId: string): Promise<Decimal> {
  const [row] = await sqlOf(tx)<{ cost: Decimal }>`
    with recursive below as (
      select r.id, r.cost_usd + r.cost_rest as cost from runs r join runs own on own.area_id = r.area_id and own.id = r.parent_run_id where r.area_id = ${tx.area} and r.parent_run_id = ${runId} and r.package <> own.package
      union all select r.id, r.cost_usd + r.cost_rest from below b join runs r on r.area_id = ${tx.area} and r.parent_run_id = b.id
    ) select trim_scale(coalesce(sum(cost), 0))::text as cost from below`
  return row!.cost
}

/** The runs that repeat this one, the newest first. Not those that repeat one of them. */
export async function listRepeatsOf(tx: AreaTx, runId: string): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select id from runs where area_id = ${tx.area} and repeats_run_id = ${runId} order by created_at desc, id desc limit 100`).map(({ id }) => id)
}

/** Which of these runs somebody has repeated, or a run above them, and with which run last. */
export async function repeatsOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, string>> {
  const rows = await sqlOf(tx)<{ of: string; id: string }>`
    with recursive up as (
      select id as of, id, parent_run_id from runs where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))
      union all select up.of, r.id, r.parent_run_id from runs r join up on r.id = up.parent_run_id where r.area_id = ${tx.area}
    ) select distinct on (up.of) up.of, r.id from up join runs r on r.area_id = ${tx.area} and r.repeats_run_id = up.id order by up.of, r.created_at desc, r.id desc`
  return new Map(all(rows).map(({ of, id }) => [of, id]))
}

/** With what this run and each one above it began, with the case whose signs stand in it. */
export async function inputsAbove(tx: AreaTx, runId: string): Promise<Array<{ runId: string; caseId: string; input: Kept }>> {
  const rows = all(await sqlOf(tx)<{ id: string; caseId: string; input: string | null; digest: string | null; size: string | null }>`
    with recursive ${runFamily(tx, runId)}
    select r.id, r.case_id as "caseId", r.input::text as input, r.input_digest as digest, r.input_size as size from up join runs r on r.area_id = ${tx.area} and r.id = up.id`)
  return rows.flatMap(({ id, caseId, input, digest, size }) => {
    const stored = fromColumns(`runs/${id}`, input, digest, size)
    return stored === undefined ? [] : [{ runId: id, caseId, input: stored }]
  })
}
