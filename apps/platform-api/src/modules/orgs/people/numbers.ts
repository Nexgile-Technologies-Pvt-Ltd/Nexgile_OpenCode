/**
 * The numbers of the people of an organisation, from what the product keeps anyway (SEE-5, docs/agents/members.md): Studio's projects, versions, releases and tries, the use
 * that the bill is made of, tasks, and what the connected Runtimes tell of their use. Nothing is counted for this page alone.
 *
 * Every function runs in the transaction of the person who asks, so a project that is shut to them is in no number. Work counts in the last `PEOPLE_DAYS` days where the
 * organisation is; what somebody has (projects, what they look after, open tasks) counts as it is now.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { PEOPLE_DAYS, type PeopleNumberColumn } from '@nexgile/platform-client'
import { zoneOf } from '../../../studio/all-runtimes/use-store.ts'
import { textList, uuidList } from '../../../studio/lists.ts'

/** A number, or one of the parts that it has. */
export type NumberPart = Exclude<PeopleNumberColumn, 'looks_after'> | 'agents' | 'sources' | 'documents'
export const LOOKS_AFTER = ['agents', 'sources', 'documents'] as const satisfies readonly NumberPart[]
export const partsOf = (columns: readonly PeopleNumberColumn[]): NumberPart[] => columns.flatMap((column): readonly NumberPart[] => (column === 'looks_after' ? LOOKS_AFTER : [column]))

export interface Whom {
  /** The day where the organisation is. */
  today: string
  /** Only these. Null: everybody. */
  ids: readonly string[] | null
}

/** Read and written by a model, in every way in which a provider counts it. */
const TOKENS = ['ai.tokens.input', 'ai.tokens.output', 'ai.tokens.cache_read', 'ai.tokens.cache_creation'] as const
const COST = 'ai.cost_estimate_microusd'
const ANSWERS = 'studio.assistant_answers'
const KEY = 'userId='
const DAYS_BACK = PEOPLE_DAYS - 1
const MANY = 500

/** `select person, n` for one number: a line for each person who has one. */
function read(tx: OrgTx, part: NumberPart, { today, ids }: Whom): SqlFragment {
  const f = tx.fragment
  const of = (person: SqlFragment): SqlFragment => (ids === null ? f`${person} is not null` : f`${person} = any(${uuidList(tx, ids)})`)
  const from = f`(${today}::date - ${DAYS_BACK}::int)`
  const within = (at: SqlFragment): SqlFragment => f`${at} >= (${from}::timestamp at time zone ${zoneOf(tx)})`
  /** The keys of a person's use begin alike; the words of that are those of the index `usage_daily_person`. */
  const used = (meters: readonly string[]): SqlFragment => f`
    select substr(k, ${KEY.length + 1}::int)::uuid as person, n from (
      select dimension_key as k, sum(quantity) as n from usage_daily
      where org_id = ${tx.orgId} and day between ${from} and ${today}::date and meter = any(${textList(tx, meters)}) and starts_with(dimension_key, 'userId=')
        and ${ids === null ? f`length(dimension_key) <= ${KEY.length + 36}::int` : f`dimension_key = any(${textList(tx, ids.map((id) => KEY + id))})`} group by 1) u`
  switch (part) {
    case 'projects':
      return f`
        select person, count(*) as n from (
          select e.user_id as person, coalesce(p.branch_of, p.id) as project from studio_project_people e join studio_projects p on p.org_id = e.org_id and p.id = e.project_id and p.deleted_at is null
          where e.org_id = ${tx.orgId} and ${of(f`e.user_id`)}
          union
          select v.created_by, coalesce(p.branch_of, p.id) from (select distinct created_by, project_id from studio_versions where org_id = ${tx.orgId} and ${of(f`created_by`)}) v
            join studio_projects p on p.org_id = ${tx.orgId} and p.id = v.project_id and p.deleted_at is null) x group by person`
    case 'agents':
      return f`
        select person, sum(n) as n from (
          select r.owner_id as person, count(*) as n from studio_registry_notes r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
          where r.org_id = ${tx.orgId} and ${of(f`r.owner_id`)} group by r.owner_id
          union all select owner_id, count(*) from studio_registry_outside where org_id = ${tx.orgId} and ${of(f`owner_id`)} group by owner_id) x group by person`
    case 'sources': {
      // as `responsibleOf` in knowledge/connections/store.ts: whoever made it, or the one it was passed on to
      const person = f`case h.state when 'kept' then h.owner_user_id when 'asked' then h.from_user_id when 'left' then null when 'nobody' then null else c.created_by end`
      return f`
        select ${person} as person, count(*) as n from knowledge_connections c
          left join handover_things h on h.org_id = c.org_id and h.kind = 'connection' and h.object_id = 'knowledge:' || c.id
        where c.org_id = ${tx.orgId} and ${of(person)} group by 1`
    }
    case 'documents':
      return f`select owner_user_id as person, count(*) as n from knowledge_files where org_id = ${tx.orgId} and status <> 'deleted' and ${of(f`owner_user_id`)} group by owner_user_id`
    case 'tries':
      return f`
        select person, sum(n) as n from (
          select o.created_by as person, count(*) as n from studio_runtime_orders o join studio_projects p on p.org_id = o.org_id and p.id = o.project_id and p.deleted_at is null
          where o.org_id = ${tx.orgId} and o.kind = 'try' and not o.by_runtime and ${within(f`o.created_at`)} and ${of(f`o.created_by`)} group by o.created_by
          union all
          select d.person_id, sum(d.number) from studio_try_days d join studio_projects p on p.org_id = d.org_id and p.id = d.project_id and p.deleted_at is null
          where d.org_id = ${tx.orgId} and d.kind = 'try' and d.day between ${from} and ${today}::date and ${of(f`d.person_id`)} group by d.person_id) x group by person`
    case 'releases':
      return f`
        select r.asked_by as person, count(*) as n from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
        where r.org_id = ${tx.orgId} and not r.for_tests and r.again_of is null and ${within(f`r.published_at`)} and ${of(f`r.asked_by`)} group by r.asked_by`
    case 'answers': return used([ANSWERS])
    case 'tokens': return used(TOKENS)
    case 'cost': return used([COST])
    case 'tasks':
      return f`
        select person, sum(n) as n from (
          select assignee_user_id as person, count(*) as n from work_items where org_id = ${tx.orgId} and status not in ('done', 'canceled') and ${of(f`assignee_user_id`)} group by assignee_user_id
          union all
          select g.given_to, count(*) from studio_findings g join studio_projects p on p.org_id = g.org_id and p.id = g.project_id and p.deleted_at is null
          where g.org_id = ${tx.orgId} and g.state not in ('repaired', 'dismissed') and g.joined_into is null and ${of(f`g.given_to`)} group by g.given_to) x group by person`
    case 'runs':
      return f`
        select u.id as person, sum(s.runs) as n from studio_runtime_use s join users u on lower(u.primary_email::text) = lower(s.who_email)
        where s.org_id = ${tx.orgId} and s."of" = 'all' and s.who_kind = 'person' and s.day between ${from} and ${today}::date and ${of(f`u.id`)} group by u.id`
  }
}

/** One number of everybody, for a list that is sorted or filtered by it: `person`, `n`. */
export function numberOf(tx: OrgTx, column: PeopleNumberColumn, whom: Whom): SqlFragment {
  const [first, ...others] = partsOf([column]).map((part) => read(tx, part, whom))
  return others.length === 0 ? first! : tx.fragment`select person, sum(n) as n from (${others.reduce((all, one) => tx.fragment`${all} union all ${one}`, first!)}) x group by person`
}

/** The chosen numbers of some people, in one question. */
export async function readNumbers(tx: OrgTx, columns: readonly PeopleNumberColumn[], whom: Whom & { ids: readonly string[] }): Promise<Map<string, Map<NumberPart, string>>> {
  const numbers = new Map<string, Map<NumberPart, string>>()
  const parts = partsOf(columns)
  if (parts.length === 0 || whom.ids.length === 0) return numbers
  // for a file with thousands of people everybody is read at once, which is quicker than so many searches
  const asked = { today: whom.today, ids: whom.ids.length > MANY ? null : whom.ids }
  const all = parts.map((part) => tx.fragment`select person::text as person, ${part}::text as part, n::text as n from (${read(tx, part, asked)}) x`).reduce((so, one) => tx.fragment`${so} union all ${one}`)
  for (const { person, part, n } of await tx.named('orgs.people_numbers')<{ person: string; part: NumberPart; n: string }>`${all}`) {
    const theirs = numbers.get(person) ?? new Map<NumberPart, string>()
    numbers.set(person, theirs.set(part, n))
  }
  return numbers
}

export interface MonthNumbers { month: string; tries: number; releases: number; changes: number; answers: number; tokens: number; costMicros: number; runs: number }

/** What one person did, month by month: `months` of them, the last one is not over. A try is deleted after 30 days and counted then (`studio_try_days`), so it is here once. */
export async function monthsOf(tx: OrgTx, { userId, today, months }: { userId: string; today: string; months: number }): Promise<MonthNumbers[]> {
  const f = tx.fragment
  const zone = zoneOf(tx)
  const from = f`(date_trunc('month', ${today}::date::timestamp) - ${months - 1}::int * interval '1 month')::date`
  const at = (time: SqlFragment): SqlFragment => f`(${time} at time zone ${zone})::date`
  const within = (time: SqlFragment): SqlFragment => f`${time} >= (${from}::timestamp at time zone ${zone})`
  const sum = (what: string): SqlFragment => f`coalesce(sum(w.n) filter (where w.what = ${what}), 0)::float8`
  const live = (project: SqlFragment): SqlFragment => f`exists (select 1 from studio_projects p where p.org_id = ${tx.orgId} and p.id = ${project} and p.deleted_at is null)`
  return tx.named('orgs.person_months')<MonthNumbers>`
    with work as (
      select ${at(f`o.created_at`)} as day, 'tries' as what, 1::numeric as n from studio_runtime_orders o
        where o.org_id = ${tx.orgId} and o.kind = 'try' and not o.by_runtime and o.created_by = ${userId} and ${within(f`o.created_at`)} and ${live(f`o.project_id`)}
      union all select d.day, 'tries', d.number from studio_try_days d where d.org_id = ${tx.orgId} and d.kind = 'try' and d.person_id = ${userId} and d.day >= ${from} and ${live(f`d.project_id`)}
      union all select ${at(f`r.published_at`)}, 'releases', 1 from studio_releases r
        where r.org_id = ${tx.orgId} and r.asked_by = ${userId} and not r.for_tests and r.again_of is null and ${within(f`r.published_at`)} and ${live(f`r.project_id`)}
      -- a branch begins with a copy of what is there, and that is no change
      union all select ${at(f`v.created_at`)}, 'changes', v.stands_for from studio_versions v join studio_projects p on p.org_id = v.org_id and p.id = v.project_id and p.deleted_at is null
        where v.org_id = ${tx.orgId} and v.created_by = ${userId} and ${within(f`v.created_at`)} and not (p.branch_of is not null and v.version = 1)
      union all select u.day, case u.meter when ${ANSWERS} then 'answers' when ${COST} then 'cost' else 'tokens' end, u.quantity from usage_daily u
        where u.org_id = ${tx.orgId} and u.day between ${from} and ${today}::date and u.meter = any(${textList(tx, [...TOKENS, COST, ANSWERS])}) and u.dimension_key = ${KEY + userId}
      union all select s.day, 'runs', s.runs from users u cross join lateral runtime_use_of_person(u.primary_email::text, ${from}, ${today}::date) as own
        join studio_runtime_use s on s.org_id = ${tx.orgId} and s.runtime_id = own.runtime_id and s.area = own.area and s.day = own.day and s.line = own.line
        where u.id = ${userId} and s."of" = 'all'
    )
    select to_char(m.at, 'YYYY-MM') as month, ${sum('tries')} as tries, ${sum('releases')} as releases, ${sum('changes')} as changes, ${sum('answers')} as answers, ${sum('tokens')} as tokens,
      ${sum('cost')} as "costMicros", ${sum('runs')} as runs
    from generate_series(${from}::timestamp, date_trunc('month', ${today}::date::timestamp), interval '1 month') m (at) left join work w on date_trunc('month', w.day::timestamp) = m.at
    group by m.at order by m.at`
}

/** The projects that they work in, the last one first, and the agents that they look after. */
export async function placesOf(tx: OrgTx, userId: string, most: number): Promise<{ projects: Array<{ id: string; title: string; lastOn: string | null }>; agents: Array<{ projectId: string | null; project: string | null; name: string }> }> {
  const projects = await tx.named('orgs.person_projects')<{ id: string; title: string; lastOn: string | null }>`
    select t.id::text as id, t.title, (max(x.at) at time zone ${zoneOf(tx)})::date::text as "lastOn" from (
      select project_id, null::timestamptz as at from studio_project_people where org_id = ${tx.orgId} and user_id = ${userId}
      union all select project_id, max(created_at) from studio_versions where org_id = ${tx.orgId} and created_by = ${userId} group by project_id) x
    join studio_projects p on p.org_id = ${tx.orgId} and p.id = x.project_id and p.deleted_at is null
    join studio_projects t on t.org_id = p.org_id and t.id = case when p.branch_of is null then p.id else p.branch_of end and t.deleted_at is null
    group by t.id, t.title order by max(x.at) desc nulls last, lower(t.title), t.id limit ${most}`
  const agents = await tx.named('orgs.person_agents')<{ projectId: string | null; project: string | null; name: string }>`
    select * from (
      select p.id::text as "projectId", p.title as project, r.agent as name from studio_registry_notes r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
      where r.org_id = ${tx.orgId} and r.owner_id = ${userId}
      union all select null, null, name from studio_registry_outside where org_id = ${tx.orgId} and owner_id = ${userId}) x
    order by lower(x.name), x."projectId" nulls last limit ${most}`
  return { projects, agents }
}
