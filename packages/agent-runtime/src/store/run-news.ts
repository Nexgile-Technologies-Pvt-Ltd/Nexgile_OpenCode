/** The events of all runs of an area in one order, for programs that follow them (OPN-2). Why they get their numbers afterwards stands in its migration (`…_programs.sql`). */
import { goesOnElsewhere } from './goes-on.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

export interface NewsRow {
  runId: string
  /** Of the event in its run. */
  number: number
  type: string
  at: Date
}

export interface NumberedNews extends NewsRow {
  /** Over the event and its place in the record. */
  digest: string
  /** Of an event that has one, such as `done`. */
  result: string | null
}

/** In this area the news of the runs are noted from now on. `setRunNews` does it for all areas at the start of a program. */
export async function noteRunNews(tx: AreaTx, { series, at }: { series: string; at: Date }): Promise<void> {
  await sqlOf(tx)`insert into run_news_areas (area_id, series, since) values (${tx.area}, ${series}, ${at}) on conflict do nothing`
}

/** Gives the next events their numbers, and answers them. Null: another program does it at this moment. */
export async function numberNews(tx: AreaTx, limit: number): Promise<NumberedNews[] | null> {
  const sql = sqlOf(tx)
  const area = one(await sql<{ last: string }>`select last from run_news_areas where area_id = ${tx.area} for no key update skip locked`)
  if (!area) return null
  const rows = await sql<NumberedNews & { id: string }>`
    delete from run_news_unnumbered where area_id = ${tx.area} and id in (select id from run_news_unnumbered where area_id = ${tx.area} order by id limit ${limit})
    returning id, run_id as "runId", number, type, at, digest, result`
  if (rows.length === 0) return []
  const last = Number(area.last)
  const sorted = rows.map(({ id, ...row }) => ({ id: BigInt(id), row })).sort((a, b) => (a.id < b.id ? -1 : 1)).map(({ row }) => row)
  await sql`
    insert into run_news (area_id, position, run_id, number, type, at)
    select ${tx.area}, ${last}::bigint + place, one->>0, (one->>1)::int, one->>2, (one->>3)::timestamptz from jsonb_array_elements(${JSON.stringify(sorted.map(({ runId, number, type, at }) => [runId, number, type, at]))}::text::jsonb) with ordinality all_of_them (one, place)`
  await sql`update run_news_areas set last = ${last + sorted.length}::bigint where area_id = ${tx.area}`
  return sorted
}

export interface RunOfNews {
  id: string
  package: string
  workflow: string
  /** It belongs to the try of a draft. */
  isTry: boolean
  /** It is over only for a new run to go on with its work, so its end is none for those who wait for the work. */
  goesOn: boolean
}

/** What has to be known of runs to say who hears of them. */
export async function listRunsOfNews(tx: AreaTx, ids: readonly string[]): Promise<RunOfNews[]> {
  if (ids.length === 0) return []
  return all(await sqlOf(tx)<RunOfNews>`
    select r.id, r.package, r.workflow, exists (select 1 from cases c where c.area_id = r.area_id and c.id = r.case_id and c.is_try) as "isTry", ${goesOnElsewhere(tx)} as "goesOn"
    from runs r where r.area_id = ${tx.area} and r.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`)
}

export interface NewsState {
  series: string
  last: number
  keptFrom: number
}

/** How far the numbers of an area are. Null: nothing is noted there. */
export async function getNewsState(tx: AreaTx): Promise<NewsState | null> {
  const row = one(await sqlOf(tx)<{ series: string; last: string; keptFrom: string }>`select series, last, kept_from as "keptFrom" from run_news_areas where area_id = ${tx.area}`)
  return row && { series: row.series, last: Number(row.last), keptFrom: Number(row.keptFrom) }
}

export interface NewsFilter {
  package?: string
  workflow?: string
  /** Who has started the run, or the one from which it comes. */
  startedBy?: string
  /** The person in whose name it works. */
  forPerson?: string
  /** Also the tries of drafts. */
  withTries: boolean
}

export interface News extends NewsRow {
  position: number
  package: string
  workflow: string
  /** The run with which its work began, when this one repeats it or goes on with it. */
  firstRun: string | null
  /** As in `RunOfNews`. */
  goesOn: boolean
}

/**
 * What is new after a number, of the runs that fit. It goes through `limit` events and no more: `end` is the last of them, also when none fits.
 * A run whose row is gone is left out.
 */
export async function listRunNews(tx: AreaTx, { after, limit, filter }: { after: number; limit: number; filter: NewsFilter }): Promise<{ news: News[]; end: number }> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const { package: name, workflow, startedBy, forPerson, withTries } = filter
  const nothing = part``
  // A run that a step has started belongs to whoever started the first one. Each `offset 0` has the runs looked up one by one: else a database that
  // does not know yet how large the table is goes through all runs of the area
  const rows = await sql<Omit<News, 'position'> & { position: string; fits: boolean }>`
    with page as materialized (select position, run_id, number, type, at from run_news where area_id = ${tx.area} and position > ${after}::bigint order by position limit ${limit}),
    fits as materialized (
      select r.id, r.package, r.workflow, r.origin_run_id, ${goesOnElsewhere(tx)} as goes_on from (select distinct run_id from page) p
      cross join lateral (select o.area_id, o.id, o.case_id, o.parent_run_id, o.started_by, o.package, o.workflow, o.origin_run_id, o.state, o.error from runs o where o.area_id = ${tx.area} and o.id = p.run_id offset 0) r
      where true ${withTries ? nothing : part`and not exists (select 1 from cases c where c.area_id = r.area_id and c.id = r.case_id and c.is_try)`}
        ${name === undefined ? nothing : part`and r.package = ${name}`}
        ${workflow === undefined ? nothing : part`and r.workflow = ${workflow}`}
        ${startedBy === undefined && forPerson === undefined ? nothing : part`and exists (
          with recursive up as (
            select r.id, r.parent_run_id, r.started_by
            union all select o.id, o.parent_run_id, o.started_by from up cross join lateral (select id, parent_run_id, started_by from runs where area_id = ${tx.area} and id = up.parent_run_id offset 0) o
          ) select 1 from up left join starts s on s.area_id = ${tx.area} and s.run_id = up.id where up.parent_run_id is null
            ${startedBy === undefined ? nothing : part`and (up.started_by = ${startedBy} or s.access_key = ${startedBy})`}
            ${forPerson === undefined ? nothing : part`and s.for_person = ${forPerson}`})`}
    )
    select p.position, p.run_id as "runId", p.number, p.type, p.at, f.package, f.workflow, f.origin_run_id as "firstRun", f.goes_on as "goesOn", f.id is not null as fits
    from page p left join fits f on f.id = p.run_id
    order by p.position`
  return { news: rows.filter(({ fits }) => fits).map(({ fits: _, position, ...row }) => ({ ...row, position: Number(position) })), end: rows.length === 0 ? after : Number(rows.at(-1)!.position) }
}

/** Which runs have something new after a number, for those who follow one of them. A run whose step has started another one has the news of that one too. */
export async function listRunsWithNews(tx: AreaTx, after: number, limit: number): Promise<{ runs: string[]; end: number }> {
  const sql = sqlOf(tx)
  const rows = await sql<{ position: string; runId: string }>`select position, run_id as "runId" from run_news where area_id = ${tx.area} and position > ${after}::bigint order by position limit ${limit}`
  if (rows.length === 0) return { runs: [], end: after }
  const runs = [...new Set(rows.map(({ runId }) => runId))]
  const above = await sql<{ id: string }>`
    with recursive up as (
      select parent_run_id as id from runs where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))) and parent_run_id is not null
      union select r.parent_run_id from up join runs r on r.area_id = ${tx.area} and r.id = up.id where r.parent_run_id is not null
    ) select id from up`
  return { runs: [...new Set([...runs, ...above.map(({ id }) => id)])], end: Number(rows.at(-1)!.position) }
}

/** Deletes what is older. Whoever has read less far hears that something is missing. */
export async function deleteOldRunNews(tx: AreaTx, before: Date, limit = 10_000): Promise<number> {
  const sql = sqlOf(tx)
  // first, as whoever writes news and whoever begins a new series after a restore
  await sql`select 1 from run_news_areas where area_id = ${tx.area} for no key update`
  const rows = await sql<{ position: string }>`
    delete from run_news where area_id = ${tx.area} and position in (select position from run_news where area_id = ${tx.area} order by position limit ${limit}) and at < ${before} returning position`
  if (rows.length === 0) return 0
  const end = Math.max(...rows.map(({ position }) => Number(position)))
  await sql`update run_news_areas set kept_from = greatest(kept_from, ${end + 1}::bigint) where area_id = ${tx.area}`
  return all(rows).length
}
