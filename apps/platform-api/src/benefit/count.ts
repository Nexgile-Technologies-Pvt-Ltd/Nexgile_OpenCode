/**
 * Works out the sums of the numbers (CTL-11, docs/cloud/benefit.md, "Once a day"), in one transaction: who used an agent on which day, whose work a pull request
 * was and what it cost, which threads finished, and from that everything the page shows. All of it is made of what is kept, so a second count, one that comes
 * three days late and one that somebody asked for give the same numbers.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { BENEFIT_LIMITS } from '@nexgile/platform-client'
import { spendTimeZone } from '../modules/usage/budgets.ts'
import { dayText, localDayOf, parseDay, startOfDay, type LocalDay } from '../modules/usage/local-days.ts'
import { keepName, placesOfAll, readGroupBudgets, type GroupOf } from '../modules/usage/spend-groups.ts'
import { textArray } from '../modules/directory/store.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { withHashJoins } from '../specs/hash-joins.ts'
import { NO_GROUP } from './hidden.ts'
import { lockCount, newOrg, readOrg, workOfDoor, type OrgRow } from './store.ts'

const DAY_MS = 86_400_000
/** A workspace that was without a connection sends what it kept: so many days are worked out again each time. */
export const AGAIN_DAYS = 35
/** `usage_events` are kept 400 days: what is older cannot be worked out again, and stays as it is. */
const USE_KEPT_DAYS = 395
/** The first count goes back to the first day of the month so many months before. */
const FIRST_MONTHS = 2
export const NO_REPOSITORY = '00000000-0000-0000-0000-000000000000'

/** A day as text plus so many days. */
export const daysLater = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
export const firstOfMonth = (day: string): string => `${day.slice(0, 7)}-01`
export const mondayOf = (day: string): string => daysLater(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))
export function monthsLater(day: string, months: number): string {
  const { year, month }: LocalDay = parseDay(day)
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10)
}
const later = (a: string, b: string): string => (a > b ? a : b)
const earlier = (a: string, b: string): string => (a < b ? a : b)

export interface Reach {
  timeZone: string
  today: string
  /** The first day that is known, once this count is done. */
  beganOn: string
  /** From here on the use is worked out again. */
  from: string
  /** The last day that is over. Before `beganOn`: there is none yet. */
  until: string
}

/** How far a count, and the look at the Git hosts before it, goes. */
export async function reachOf(tx: OrgTx, org: OrgRow, now: Date): Promise<Reach> {
  const timeZone = await spendTimeZone(tx)
  const today = dayText(localDayOf(now, timeZone))
  const [row] = await tx.named('benefit.org_began')<{ createdAt: Date }>`select created_at as "createdAt" from organizations where id = ${tx.orgId}`
  const oldest = later(dayText(localDayOf(row?.createdAt ?? now, timeZone)), monthsLater(today, 1 - BENEFIT_LIMITS.months))
  const began = org.beganOn ?? later(oldest, monthsLater(today, -FIRST_MONTHS))
  const beganOn = org.askedFrom ? later(oldest, earlier(began, org.askedFrom)) : began
  const from = org.askedFrom ? later(beganOn, org.askedFrom) : org.countedUntil ? later(beganOn, daysLater(earlier(org.countedUntil, today), 1 - AGAIN_DAYS)) : beganOn
  return { timeZone, today, beganOn, from, until: daysLater(today, -1) }
}

/** The first eight letters of a thread's id, as in the trailer of its commits (`threadIdKey` of `@nexgile/shared/threads/worktrees`); '' for an id that is shorter. */
const threadKey = (tx: OrgTx, id: SqlFragment): SqlFragment => tx.fragment`
  (select case when length(b.k) < 8 then '' else left(b.k, 8) end from (select lower(regexp_replace(regexp_replace(coalesce(${id}, ''), '^[a-z]+_', '', 'i'), '[^a-zA-Z0-9]', '', 'g')) as k) b)`

const dayIn = (tx: OrgTx, at: SqlFragment, timeZone: string): SqlFragment => tx.fragment`(${at} at time zone ${timeZone}::text)::date`

/** The group of each person who is in one, now, as a table (`user_id`, `place`). */
async function placesNow(tx: OrgTx): Promise<{ rows: SqlFragment; groups: Map<string, GroupOf> }> {
  const groups = new Map<string, GroupOf>()
  const places: Array<{ user_id: string; place: string }> = []
  for (const [userId, { counts }] of await placesOfAll(tx, await readGroupBudgets(tx))) {
    if (!counts) continue
    groups.set(counts.id, counts)
    places.push({ user_id: userId, place: counts.id })
  }
  return { rows: tx.fragment`jsonb_to_recordset(${JSON.stringify(places)}::text::jsonb) as p(user_id uuid, place text)`, groups }
}

/** Who used an agent on which day. A group that somebody counted in on a day stays, also when they are in another one now. */
async function countDays(tx: OrgTx, r: Reach, places: SqlFragment, gone: readonly string[]): Promise<void> {
  for (let from = later(r.from, daysLater(r.today, -USE_KEPT_DAYS)); from <= r.until; ) {
    const next = earlier(monthsLater(from, 1), daysLater(r.until, 1))
    await tx.named('benefit.days')`
      with old as (delete from benefit_days where org_id = ${tx.orgId} and day >= ${from}::date and day < ${next}::date returning day, user_id, place),
      was as (select distinct on (day, user_id) day, user_id, place from old where user_id is not null order by day, user_id, place),
      used as (
        select ${dayIn(tx, tx.fragment`e.occurred_at`, r.timeZone)} as day, case when e.user_id = any(${uuidArray(gone)}::uuid[]) then null else e.user_id end as user_id, ${threadKey(tx, tx.fragment`e.dimensions ->> 'threadId'`)} as thread, left(coalesce(e.dimensions ->> 'work', ''), 30) as work,
          coalesce(sum(e.quantity) filter (where e.meter = 'ai.cost_estimate_microusd'), 0)::bigint as microusd
        from usage_events e where e.org_id = ${tx.orgId} and e.meter in ('ai.tokens.input', 'ai.tokens.output', 'ai.cost_estimate_microusd')
          and e.occurred_at >= ${startOfDay(parseDay(from), r.timeZone)} and e.occurred_at < ${startOfDay(parseDay(next), r.timeZone)} group by 1, 2, 3, 4)
      insert into benefit_days (org_id, day, user_id, place, thread, work, microusd)
      select ${tx.orgId}::uuid, u.day, u.user_id, coalesce(was.place, p.place, ${NO_GROUP}), u.thread, u.work, u.microusd
      from used u left join was on was.day = u.day and was.user_id = u.user_id left join ${places} on p.user_id = u.user_id`
    from = next
  }
}

/** The group in which somebody counted when they last used an agent, up to a day. The day has to be a plain column: PostgreSQL uses no index here for one that it works out. */
const placeOn = (tx: OrgTx, userId: SqlFragment, day: SqlFragment): SqlFragment => tx.fragment`
  (select d.place from benefit_days d where d.org_id = ${tx.orgId} and d.user_id = ${userId} and d.day <= ${day} order by d.day desc limit 1)`

/** Threads whose agent finished: started from outside, for a work item, or in the app (the list of all work, which the runners tell). */
async function countThreads(tx: OrgTx, r: Reach, places: SqlFragment): Promise<void> {
  const [from, end] = [startOfDay(parseDay(r.beganOn), r.timeZone), startOfDay(parseDay(r.today), r.timeZone)]
  await tx.named('benefit.threads')`
    with found as materialized (
      select f.*, ${dayIn(tx, tx.fragment`f.ended_at`, r.timeZone)} as ended_on, case when f.rank = 3 then ${threadKey(tx, tx.fragment`f.thread`)} else '' end as key
      from (
        select 1 as rank, t.workspace_id, coalesce(t.runner_thread_id, t.id::text) as thread, t.ended_at, t.acts_for as user_id, t.repository_id, ${workOfDoor(tx, tx.fragment`t.door`)} as work
          from cowork_threads t where t.org_id = ${tx.orgId} and t.state = 'finished'
        union all select 2, w.workspace_id, coalesce(w.thread_id, w.id::text), w.finished_at, w.requested_by, w.repository_id, 'ticket' from work_item_runs w where w.org_id = ${tx.orgId} and w.status = 'finished'
        union all select 3, w.workspace_id, w.id, w.changed_at, s.owner_user_id, r.id, ''
          from work_entries w join workspaces s on s.org_id = w.org_id and s.id = w.workspace_id
            left join (select distinct on (r.full_name) r.full_name, r.id from repositories r where r.org_id = ${tx.orgId} order by r.full_name, r.removed_at nulls first, r.id) r on r.full_name = w.entry ->> 'repository'
          where w.org_id = ${tx.orgId} and w.kind = 'thread' and w.entry ->> 'state' = 'finished') f
      where f.ended_at >= ${from} and f.ended_at < ${end} and not exists (select 1 from benefit_threads b where b.org_id = ${tx.orgId} and b.workspace_id = f.workspace_id and b.thread = f.thread)),
    was as materialized (select a.user_id, a.ended_on, ${placeOn(tx, tx.fragment`a.user_id`, tx.fragment`a.ended_on`)} as place from (select distinct user_id, ended_on from found where user_id is not null) a),
    used as materialized (select distinct on (d.thread) d.thread, d.work from benefit_days d join (select distinct key from found where key <> '') k on k.key = d.thread where d.org_id = ${tx.orgId} and d.thread <> '' order by d.thread, d.day, d.id)
    insert into benefit_threads (org_id, workspace_id, thread, ended_at, user_id, place, repository_id, work)
    select distinct on (f.workspace_id, f.thread) ${tx.orgId}::uuid, f.workspace_id, f.thread, f.ended_at, f.user_id, coalesce(was.place, p.place, ${NO_GROUP}), f.repository_id, case when f.rank = 3 then coalesce(used.work, '') else f.work end
    from found f left join was on was.user_id = f.user_id and was.ended_on = f.ended_on left join used on used.thread = f.key and f.key <> '' left join ${places} on p.user_id = f.user_id
    order by f.workspace_id, f.thread, f.rank
    on conflict (org_id, workspace_id, thread) do nothing`
}

/** `automation` for what a schedule or an event began, `ticket` for a work item. */
const workOfUse = (tx: OrgTx, work: SqlFragment): SqlFragment => tx.fragment`(case ${work} when 'automation' then 'automation' when 'cloud_run' then 'ticket' when 'thread' then 'thread' when 'chat' then 'thread' when '' then 'thread' else 'other' end)`

/** Whose work a pull request of an agent was, which group they counted in when it was opened, and what its threads used. */
async function countRequests(tx: OrgTx, r: Reach, places: SqlFragment): Promise<void> {
  await tx.named('benefit.requests_of')`
    with made as materialized (
      select q.repository_id, q.number, t.id as thread from benefit_requests q cross join lateral unnest(q.threads) t(id) where q.org_id = ${tx.orgId} and q.made_by = 'agent' and (q.user_id is null or q.work = ''))
    update benefit_requests q set user_id = coalesce(q.user_id, u.user_id), work = case when q.work = '' then ${workOfUse(tx, tx.fragment`u.work`)} else q.work end
    from (select distinct on (made.repository_id, made.number) made.repository_id, made.number, d.user_id, d.work from made join benefit_days d on d.org_id = ${tx.orgId} and d.thread = made.thread and d.thread <> ''
      order by made.repository_id, made.number, d.user_id is null, d.day, d.microusd desc, d.id) u
    where q.org_id = ${tx.orgId} and q.repository_id = u.repository_id and q.number = u.number`
  await tx.named('benefit.requests_place')`
    with asked as materialized (
      select q.repository_id, q.number, q.user_id, ${dayIn(tx, tx.fragment`q.opened_at`, r.timeZone)} as opened_on from benefit_requests q where q.org_id = ${tx.orgId} and q.place is null and q.user_id is not null),
    was as materialized (select a.user_id, a.opened_on, ${placeOn(tx, tx.fragment`a.user_id`, tx.fragment`a.opened_on`)} as place from (select distinct user_id, opened_on from asked) a)
    update benefit_requests q set place = coalesce(was.place, p.place, ${NO_GROUP})
    from asked a join was on was.user_id = a.user_id and was.opened_on = a.opened_on left join ${places} on p.user_id = a.user_id
    where q.org_id = ${tx.orgId} and q.repository_id = a.repository_id and q.number = a.number`
  // Each day of a thread counts for the first of its pull requests that ended on this day or later
  await tx.named('benefit.requests_cost')`
    with one as materialized (
      select q.repository_id, q.number, t.id as thread, ${dayIn(tx, tx.fragment`q.ended_at`, r.timeZone)} as day,
        lag(${dayIn(tx, tx.fragment`q.ended_at`, r.timeZone)}) over (partition by t.id order by q.ended_at, q.repository_id, q.number) as before
      from benefit_requests q cross join lateral unnest(q.threads) t(id) where q.org_id = ${tx.orgId} and q.made_by = 'agent' and q.ended_at is not null),
    cost as (
      select one.repository_id, one.number, sum(d.microusd)::bigint as microusd from one join benefit_days d on d.org_id = ${tx.orgId} and d.thread = one.thread and d.day <= one.day and (one.before is null or d.day > one.before)
      where d.thread <> '' group by 1, 2)
    update benefit_requests q set cost_microusd = greatest(cost.microusd, 0) from cost
    where q.org_id = ${tx.orgId} and q.repository_id = cost.repository_id and q.number = cost.number and q.cost_microusd is distinct from cost.microusd`
}

/** How many people used an agent, and of how many. A time that is over keeps its number of people: who left since then was there. */
async function countPeople(tx: OrgTx, r: Reach, places: SqlFragment, countedUntil: string | null): Promise<void> {
  // every week and month in which a day was worked out again, a month at a time
  for (let from = earlier(mondayOf(r.from), firstOfMonth(r.from)); from <= r.until; ) {
    const next = monthsLater(from, 1)
    await tx.named('benefit.people')`
      with spans as (
        select 'day' as span, g::date as starts_on, g::date + 1 as ends_on from generate_series(greatest(${from}::date, ${r.from}::date), least(${next}::date - 1, ${r.until}::date), interval '1 day') g
        union all select 'week', g::date, g::date + 7 from generate_series(${mondayOf(r.from)}::date, ${r.until}::date, interval '7 days') g where g::date >= ${from}::date and g::date < ${next}::date
        union all select 'month', g::date, (g + interval '1 month')::date from generate_series(${firstOfMonth(r.from)}::date, ${r.until}::date, interval '1 month') g where g::date >= ${from}::date and g::date < ${next}::date),
      days as (
        select distinct d.day, d.user_id, d.place from benefit_days d where d.org_id = ${tx.orgId} and d.day >= ${from}::date and d.day < ${next}::date + 7 and d.day <= ${r.until}::date and d.user_id is not null),
      used as (
        select s.span, s.starts_on, d.user_id, (array_agg(d.place order by d.day desc, d.place))[1] as place
        from days d cross join lateral (values ('day', d.day), ('week', date_trunc('week', d.day::timestamp)::date), ('month', date_trunc('month', d.day::timestamp)::date)) w(span, starts_on)
          join spans s on s.span = w.span and s.starts_on = w.starts_on group by 1, 2, 3),
      here as (select m.user_id, ${dayIn(tx, tx.fragment`m.created_at`, r.timeZone)} as came_on, coalesce(p.place, ${NO_GROUP}) as place from memberships m left join ${places} on p.user_id = m.user_id where m.org_id = ${tx.orgId}),
      each_one as (
        select coalesce(u.span, h.span) as span, coalesce(u.starts_on, h.starts_on) as starts_on, coalesce(u.place, h.place) as place, u.user_id is not null as is_used
        from used u full join (select s.span, s.starts_on, here.user_id, here.place from spans s join here on here.came_on < s.ends_on) h on h.span = u.span and h.starts_on = u.starts_on and h.user_id = u.user_id),
      n as (
        select span, starts_on, case when grouping(place) = 1 then 'all' else place end as place, count(*) filter (where is_used)::int as used, count(*)::int as of_people
        from each_one group by grouping sets ((span, starts_on), (span, starts_on, place)))
      insert into benefit_people as b (org_id, span, starts_on, place, used, of_people)
      select ${tx.orgId}::uuid, span, starts_on, place, used, of_people from n where place = 'all' or span = 'month' or used > 0
      on conflict (org_id, span, starts_on, place) do update set used = greatest(b.used, excluded.used),
        of_people = case when (b.starts_on + case b.span when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end)::date <= ${countedUntil}::date + 1
          then greatest(b.of_people, b.used, excluded.used) else greatest(excluded.of_people, b.used) end`
    from = next
  }
}

/** A thread of the list of all work has the word of its use; the others have the word already. */
const workOfDone = (tx: OrgTx): SqlFragment => tx.fragment`(case when t.work in ('api', 'message', 'repair', 'ticket', 'other') then t.work else ${workOfUse(tx, tx.fragment`t.work`)} end)`

/**
 * What each pull request and each finished thread counts, and on which day: the columns of `benefit_sums` for one of them, and the person. The page adds up the
 * sums, and a list of single people, which has none, the same lines.
 */
export const partsOf = (tx: OrgTx, timeZone: string): SqlFragment => tx.fragment`(
  with q as (
    select repository_id, number, state, made_by, case when made_by <> 'agent' or work <> '' then work when threads <> '{}' then 'thread' else 'other' end as work, coalesce(place, ${NO_GROUP}) as place, user_id, opened_at, ended_at, is_changed, merge_commit, cost_microusd,
      ${dayIn(tx, tx.fragment`opened_at`, timeZone)} as opened_on, ${dayIn(tx, tx.fragment`ended_at`, timeZone)} as ended_on
    from benefit_requests where org_id = ${tx.orgId}),
  back as materialized (
    select a.repository_id, a.number from benefit_requests b cross join lateral unnest(b.takes_back) n(number) join benefit_requests a on a.org_id = b.org_id and a.repository_id = b.repository_id and a.number = n.number and a.number <> b.number
    where b.org_id = ${tx.orgId} and b.state = 'merged' and b.takes_back <> '{}' and a.state = 'merged' and b.ended_at >= a.ended_at and b.ended_at <= a.ended_at + make_interval(days => ${BENEFIT_LIMITS.backDays})
    union select a.repository_id, a.number from benefit_requests b cross join lateral unnest(b.takes_back_commits) c(id) join benefit_requests a on a.org_id = b.org_id and a.repository_id = b.repository_id and starts_with(a.merge_commit, c.id) and a.number <> b.number
    where b.org_id = ${tx.orgId} and b.state = 'merged' and b.takes_back_commits <> '{}' and a.state = 'merged' and b.ended_at >= a.ended_at and b.ended_at <= a.ended_at + make_interval(days => ${BENEFIT_LIMITS.backDays}))
  select opened_on as day, made_by, work, repository_id, place, user_id, 1 as opened, 0 as merged, 0 as changed, 0 as changed_of, 0 as taken_back, '{}'::int[] as merge_minutes, 0::bigint as cost_microusd, 0 as cost_of, 0 as finished from q
  union all
  select q.ended_on, q.made_by, q.work, q.repository_id, q.place, q.user_id, 0, (q.state = 'merged')::int, (q.state = 'merged' and coalesce(q.is_changed, false))::int, (q.state = 'merged' and q.is_changed is not null)::int, (back.number is not null)::int,
    case when q.state = 'merged' then array[least(extract(epoch from q.ended_at - q.opened_at) / 60, 2000000000)::int] else '{}' end, coalesce(q.cost_microusd, 0), (q.state = 'merged' and q.cost_microusd is not null)::int, 0
  from q left join back on back.repository_id = q.repository_id and back.number = q.number where q.ended_on is not null
  union all
  select ${dayIn(tx, tx.fragment`t.ended_at`, timeZone)}, 'agent', ${workOfDone(tx)}, coalesce(t.repository_id, ${NO_REPOSITORY}::uuid), t.place, t.user_id, 0, 0, 0, 0, 0, '{}', 0, 0, 1 from benefit_threads t where t.org_id = ${tx.orgId})`

/** Everything that the page adds up, by day, who made it, kind of work, repository and group. */
async function sumUp(tx: OrgTx, r: Reach): Promise<void> {
  await tx.named('benefit.sums_away')`delete from benefit_sums where org_id = ${tx.orgId}`
  await tx.named('benefit.sums')`
    insert into benefit_sums (org_id, day, made_by, work, repository_id, place, opened, merged, changed, changed_of, taken_back, merge_minutes, cost_microusd, cost_of, finished)
    select ${tx.orgId}::uuid, p.day, p.made_by, p.work, p.repository_id, p.place, sum(opened), sum(merged), sum(changed), sum(changed_of), sum(taken_back),
      coalesce(array_agg(merge_minutes[1] order by merge_minutes[1]) filter (where merge_minutes[1] is not null), '{}'), sum(cost_microusd), sum(cost_of), sum(finished)
    from ${partsOf(tx, r.timeZone)} p where p.day >= ${r.beganOn}::date and p.day <= ${r.until}::date group by 1, 2, 3, 4, 5, 6`
}

/** `gone`: people whose account was deleted. False: no day is over yet. */
export async function countAll(tx: OrgTx, now: Date, gone: readonly string[]): Promise<boolean> {
  await lockCount(tx)
  await newOrg(tx)
  const org = await readOrg(tx)
  const r = await reachOf(tx, org, now)
  const { rows: places, groups } = await placesNow(tx)
  if (r.until >= r.beganOn) {
    await countDays(tx, r, places, gone)
    // the first count of a large organisation reads what it has just written
    await withHashJoins(tx, async () => {
      await countThreads(tx, r, places)
      await countRequests(tx, r, places)
      await countPeople(tx, r, places, org.countedUntil)
      await sumUp(tx, r)
    })
    const used = await tx.named('benefit.places_used')<{ place: string }>`select distinct place from benefit_people where org_id = ${tx.orgId} and place = any(${textArray([...groups.keys()])}::text[])`
    for (const { place } of [...used].sort((a, b) => (a.place < b.place ? -1 : 1))) await keepName(tx, groups.get(place)!)
  }
  await tx.named('benefit.counted')`
    update benefit_orgs set time_zone = ${r.timeZone}, began_on = ${r.beganOn}::date, counted_until = ${r.until}::date, counted_at = ${now},
      asked_from = case when asked_at is not distinct from ${org.askedAt}::timestamptz then null else asked_from end, asked_at = case when asked_at is not distinct from ${org.askedAt}::timestamptz then null else asked_at end
    where org_id = ${tx.orgId}`
  return r.until >= r.beganOn
}
