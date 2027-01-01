/**
 * Who builds in Studio, from what Studio keeps anyway (SEE-4, docs/agents/who-builds.md): the versions of the projects, their files, the releases and the requests
 * to a Runtime. A request is deleted after 30 days; its number is then in `studio_try_days` (`studio/runtimes/jobs.ts`), so each try is counted once.
 *
 * Every function runs in the transaction of the person who asks, so a project that is shut to them is in no number.
 */
import { PACKAGE_PARTS } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_BUILT_THINGS, type StudioBuildersBy, type StudioBuildersSums, type StudioBuiltThing } from '@nexgile/platform-client'
import { isPlace, isTime, keysOf, LEVEL, movedDay, NOT_TOLD, placeOf, timeKey, zoneOf, type Days, type Fragment, type Place } from '../all-runtimes/use-store.ts'
import { uuidList } from '../lists.ts'
import { forgetDays, SHOWS } from '../../modules/orgs/people/days.ts'

export interface BuildersQuestion {
  days: Days
  beside: Days | null
  by: StudioBuildersBy
  then: StudioBuildersBy | null
}

/** Where each of them stands in a package. */
const PLACES: Readonly<Record<StudioBuiltThing, string>> = { agents: PACKAGE_PARTS.agents.before, workflows: PACKAGE_PARTS.workflows.before, documents: PACKAGE_PARTS.documents.before, map: 'ontology/' }

/**
 * One row `s` for each thing that somebody did in these days: `day` where the organisation is, `person` (null: nobody of the organisation), `project` (a branch
 * counts for its project), its unit when that is not shut to them, `what`, how often (`n`), and for a file of a package which one it is and whether the project had none of
 * this name before.
 *
 * - A change counts for whoever saved it, and a version that others made room for has all of theirs (`stands_for`). A branch begins with a copy of what is
 *   there, and that is no change.
 * - A file counts for whoever wrote it: when a version brought in the words of others (`written_by`), such as an entry of the business map that somebody else
 *   approved or a branch that somebody else took over, for those. A project that began as a copy of something has nothing that is new.
 */
function work(tx: OrgTx, { from, to }: Days, withFiles: boolean): Fragment {
  const f = tx.fragment
  const zone = zoneOf(tx)
  const within = (at: Fragment): Fragment => f`${at} >= (${from}::date::timestamp at time zone ${zone}) and ${at} < ((${to}::date + 1)::timestamp at time zone ${zone})`
  const dayOf = (at: Fragment): Fragment => f`(${at} at time zone ${zone})::date`
  const kind = f`(case ${STUDIO_BUILT_THINGS.map((what) => f`when starts_with(f.path, ${PLACES[what]}) then ${what}`).reduce((all, one) => f`${all} ${one}`)} end)`
  const files = f`
      union all
      select v.day, w.person, v.project, v.unit_id, f.what, 1, 0::numeric, f.path, f.is_new
      from version v join file f on f.project_id = v.project_id and f.from_version = v.version and f.what is not null
        cross join lateral unnest(case
          when v.stands_for > 1 then array_append(array_remove(v.written_by, v.created_by), v.created_by)
          when cardinality(array_remove(v.written_by, v.created_by)) = 0 then array[v.created_by]
          else v.written_by end) as w (person)
      where v.version > 1 or v.is_new`
  return f`
    project as (
      select p.id, coalesce(p.branch_of, p.id) as project, u.id as unit_id, p.branch_of is not null as is_branch
      from studio_projects p left join org_units u on u.org_id = ${tx.orgId} and u.id = p.unit_id where p.org_id = ${tx.orgId} and p.deleted_at is null
    ), version as (
      select v.project_id, p.project, p.unit_id, v.version, v.created_by, ${dayOf(f`v.created_at`)} as day, v.stands_for, v.written_by,
        v.version = 1 and not p.is_branch and cardinality(v.written_by) = 0 and not exists (select 1 from studio_project_origins o where o.org_id = ${tx.orgId} and o.project_id = v.project_id) as is_new
      from studio_versions v join project p on p.id = v.project_id
      where v.org_id = ${tx.orgId} and ${within(f`v.created_at`)} and not (p.is_branch and v.version = 1)
    ), ${withFiles ? f`file as materialized (
      -- from the key of the table alone, project by project, because a file itself is large
      select f.project_id, f.path, f.from_version, ${kind} as what, f.from_version = min(f.from_version) over (partition by f.project_id, f.path) as is_new
      from studio_files f where f.org_id = ${tx.orgId} and f.project_id = any(array(select distinct project_id from version))
    ), ` : f``}work as (
      select day, created_by as person, project, unit_id, 'changes' as what, stands_for as n, 0::numeric as cost, null::text as path, false as is_new from version
      ${withFiles ? files : f``}
      union all
      select ${dayOf(f`r.published_at`)}, r.asked_by, p.project, p.unit_id, 'releases', 1, 0, null, false from studio_releases r join project p on p.id = r.project_id
      where r.org_id = ${tx.orgId} and not r.for_tests and r.again_of is null and ${within(f`r.published_at`)}
      union all
      select ${dayOf(f`r.reviewed_at`)}, r.reviewed_by, p.project, p.unit_id, 'checked', 1, 0, null, false from studio_releases r join project p on p.id = r.project_id
      where r.org_id = ${tx.orgId} and not r.for_tests and r.again_of is null and ${within(f`r.reviewed_at`)}
      union all
      select ${dayOf(f`o.created_at`)}, o.created_by, p.project, p.unit_id, case o.kind when 'try' then 'tries' else 'tests' end, 1, coalesce(t.cost_usd, 0), null, false
      from studio_runtime_orders o join project p on p.id = o.project_id left join studio_tries t on t.org_id = ${tx.orgId} and t.id = o.id
      where o.org_id = ${tx.orgId} and o.kind in ('try', 'tests') and not o.by_runtime and ${within(f`o.created_at`)}
      union all
      select d.day, d.person_id, p.project, p.unit_id, case d.kind when 'try' then 'tries' else 'tests' end, d.number, d.cost_usd, null, false
      from studio_try_days d join project p on p.id = d.project_id
      where d.org_id = ${tx.orgId} and d.day between ${from}::date and ${to}::date
    )`
}

/** The text of what a row `s` belongs to. */
function keyOf(tx: OrgTx, by: StudioBuildersBy | null, day: Fragment): Fragment {
  const f = tx.fragment
  switch (by) {
    case null: return f`''`
    case 'person': return f`coalesce(s.person::text, ${NOT_TOLD})`
    case 'project': return f`s.project::text`
    case 'unit': return f`coalesce(s.unit_id::text, '')`
    default: return timeKey(tx, by, day)
  }
}

type Numbers = Omit<StudioBuildersSums, StudioBuiltThing | 'before'>
async function sums(tx: OrgTx, { days, by, then }: BuildersQuestion): Promise<Map<string, Omit<StudioBuildersSums, 'before'>>> {
  const f = tx.fragment
  const often = (what: string): Fragment => f`coalesce(sum(n) filter (where what = ${what}), 0)::float8`
  // what somebody saved twice counts once, so the files are first put together for each line; and the numbers for each person and project, who are counted too
  const rows = await tx.named('studio.builders.sums')<Place & Numbers & { things: Array<{ what: StudioBuiltThing; made: number; changed: number }> | null }>`
    with ${work(tx, days, true)},
    keyed as materialized (select ${keyOf(tx, by, f`s.day`)} as k1, ${keyOf(tx, then, f`s.day`)} as k2, s.* from work s),
    once as (
      select ${LEVEL(tx)} as level, k1, k2, what, bool_or(is_new) as is_new from keyed where path is not null group by grouping sets ((project, path, what), (k1, project, path, what), (k1, k2, project, path, what))
    ), things as (
      select level, coalesce(k1, '') as k1, coalesce(k2, '') as k2, jsonb_agg(jsonb_build_object('what', what, 'made', made, 'changed', changed)) as things
      from (select level, k1, k2, what, count(*) filter (where is_new) as made, count(*) filter (where not is_new) as changed from once group by level, k1, k2, what) each group by 1, 2, 3
    ), each as (
      select k1, k2, person, project, what, sum(n) as n, sum(cost) as cost, max(s.day) as day from keyed s group by k1, k2, person, project, what
    ), numbers as (
      select ${LEVEL(tx)} as level, k1, k2, count(distinct person)::float8 as people, count(distinct project)::float8 as projects, ${often('changes')} as changes, ${often('releases')} as releases, ${often('checked')} as checked,
        ${often('tries')} as tries, ${often('tests')} as tests, trim_scale(coalesce(sum(cost) filter (where what = 'tries'), 0))::text as "tryCostUsd", max(day)::text as "lastOn"
      from each group by grouping sets ((), (k1), (k1, k2)))
    select n.*, t.things from numbers n left join things t on t.level = n.level and t.k1 = coalesce(n.k1, '') and t.k2 = coalesce(n.k2, '')`
  return new Map(rows.filter(isPlace).map(({ level, k1, k2, things, ...numbers }) => {
    const built = Object.fromEntries(STUDIO_BUILT_THINGS.map((what) => {
      const { made = 0, changed = 0 } = things?.find((one) => one.what === what) ?? {}
      return [what, { made, changed }]
    })) as Pick<StudioBuildersSums, StudioBuiltThing>
    return [placeOf({ level, k1, k2 }), { ...numbers, ...built }]
  }))
}

type Before = NonNullable<StudioBuildersSums['before']>
const NOTHING_BEFORE: Before = { changes: 0, releases: 0, tries: 0 }
/** What each line had in the days beside. Null: a week or a month does not lie beside one of them. */
async function sumsBeside(tx: OrgTx, { days, beside, by, then }: BuildersQuestion): Promise<(place: string) => Before | null> {
  if (!beside) return () => null
  const f = tx.fragment
  const dayOf = (kind: StudioBuildersBy | null): Fragment | null => (isTime(kind) ? movedDay(tx, kind, days, beside) : f`s.day`)
  const [one, two] = [dayOf(by), dayOf(then)]
  const often = (what: string): Fragment => f`coalesce(sum(n) filter (where what = ${what}), 0)::float8`
  const rows = await tx.named('studio.builders.beside')<Place & Before>`
    with ${work(tx, beside, false)}, keyed as (select ${one ? keyOf(tx, by, one) : f`null::text`} as k1, ${two ? keyOf(tx, then, two) : f`null::text`} as k2, s.what, s.n from work s)
    select ${LEVEL(tx)} as level, k1, k2, ${often('changes')} as changes, ${often('releases')} as releases, ${often('tries')} as tries from keyed group by grouping sets ((), (k1), (k1, k2))`
  const places = new Map(rows.filter(isPlace).map(({ level, k1, k2, ...before }) => [placeOf({ level, k1, k2 }), before]))
  return (place) => {
    const level = keysOf(place).length
    return (level > 0 && !one) || (level > 1 && !two) ? null : (places.get(place) ?? NOTHING_BEFORE)
  }
}

export async function sumBuilders(tx: OrgTx, question: BuildersQuestion): Promise<Map<string, StudioBuildersSums>> {
  const [places, before] = [await sums(tx, question), await sumsBeside(tx, question)]
  return new Map([...places].map(([place, one]) => [place, { ...one, before: before(place) }]))
}

export const peopleOf = (tx: OrgTx, ids: readonly string[]): Promise<Array<{ id: string; name: string | null }>> =>
  tx.named('studio.builders.people')`select id, display_name as name from users where id = any(${uuidList(tx, ids)})`
export const titlesOf = (tx: OrgTx, ids: readonly string[]): Promise<Array<{ id: string; title: string }>> =>
  tx.named('studio.builders.projects')`select id, title from studio_projects where org_id = ${tx.orgId} and id = any(${uuidList(tx, ids)})`

/** The first day of which a try is known. */
export async function triesFrom(tx: OrgTx): Promise<string | null> {
  const [row] = await tx.named('studio.builders.tries_from')<{ day: string | null }>`
    select least(
      (select min(day) from studio_try_days where org_id = ${tx.orgId}),
      (select min(created_at at time zone ${zoneOf(tx)})::date from studio_runtime_orders where org_id = ${tx.orgId} and kind in ('try', 'tests') and not by_runtime))::text as day`
  return row!.day
}

/** Whether Owners and Admins see what single people do in Studio: here, and in the list of the members (SEE-5). */
export async function showsPeople(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('studio.builders.shows_people')<{ is: boolean }>`select ${SHOWS(tx)} as "is" from organizations where id = ${tx.orgId}`
  return row!.is
}
/** What it was. Switched off, the days on which somebody was here go too. The row is held until the end of the transaction, so that two people who switch at once are recorded in their order. */
export async function setShowsPeople(tx: OrgTx, shown: boolean): Promise<boolean> {
  await tx.named('studio.builders.hold_org')`select 1 from organizations where id = ${tx.orgId} for update`
  const was = await showsPeople(tx)
  if (was !== shown) {
    await tx.named('studio.builders.set_shows_people')`
      update organizations set settings = jsonb_set(settings, '{studio}', coalesce(settings->'studio', '{}'::jsonb) || jsonb_build_object('showsPeople', ${shown}::boolean), true) where id = ${tx.orgId}`
    if (!shown) await forgetDays(tx)
  }
  return was
}
