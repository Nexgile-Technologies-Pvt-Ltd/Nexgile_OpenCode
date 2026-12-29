/**
 * Budgets for a day, a week and a month (ORG-2, #2054): what an area, a package, an agent, a person and an access key have used, and what the
 * runs at work have set aside. The numbers are counted by triggers in the transaction that writes the record (migration 0083).
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal, JsonObject } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

export type BudgetSubjectKind = 'area' | 'package' | 'agent' | 'person' | 'key'
export type BudgetWhat = 'money' | 'tokens' | 'runs'

/** Nobody asks for a budget for longer than a month, and a week can begin in the month before. */
const KEPT_DAYS = 62

/** Whether the days of this area are counted, and in its time zone. */
export async function hasCountedBudgetDays(tx: AreaTx): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from budget_areas b join areas a on a.id = b.area_id and a.time_zone = b.time_zone where b.area_id = ${tx.area}`).length > 0
}

/** Counts them from the record, from the day `from` on, unless another program did it a moment ago. Runs that write down what they use wait meanwhile. */
export async function countBudgetDays(tx: AreaTx, { timeZone, from, at, dearest }: { timeZone: string; from: string; at: Date; dearest: DearestPrice }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`select hold_budget_days(${tx.area}, true)`
  if (await hasCountedBudgetDays(tx)) return
  await sql`select count_budget_days(${tx.area}, ${timeZone}, ${from}::text::date, ${at}, ${dearest.input}::numeric, ${dearest.output}::numeric)`
  // while the part was off, runs began without being asked: they wait for nothing
  await sql`
    update budget_runs b set waits_budget = null, waits_subject = null, begun_at = s.begun_at from starts s
    where b.area_id = ${tx.area} and b.waits_budget is not null and s.area_id = b.area_id and s.run_id = b.run_id and s.begun_at is not null`
}

/** What calls count for whose price nobody knows: US dollars for a million tokens. */
export interface DearestPrice {
  input: Decimal
  output: Decimal
}

export async function setDearestPrice(tx: AreaTx, { input, output }: DearestPrice): Promise<void> {
  await sqlOf(tx)`update budget_areas set dearest_in = ${input}::numeric, dearest_out = ${output}::numeric where area_id = ${tx.area} and (dearest_in, dearest_out) is distinct from (${input}::numeric, ${output}::numeric)`
}

/** What no page shows any more. The record of the area keeps what was given, and which budget held something back. */
export async function deleteOldBudgetRows(tx: AreaTx, today: string): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from budget_days where area_id = ${tx.area} and day < ${today}::text::date - ${KEPT_DAYS}::int`
  await sql`delete from budget_marks where area_id = ${tx.area} and at < ${today}::text::date - ${KEPT_DAYS}::int`
  await sql`delete from budget_extras where area_id = ${tx.area} and given_at < ${today}::text::date - ${KEPT_DAYS}::int`
}

// --- What runs may use ------------------------------------------------------------------------------------------------------------------------

/** The most that a run, or one agent in it, may use by the limits of its package. */
export interface MostUse {
  usd: Decimal
  tokens: number
}

export interface NewBudgetRun {
  runId: string
  package: string
  personId: string | null
  accessKey: string | null
  /** The packages of the runs above, of a run with which another package was called. Nothing for one that somebody or something started. */
  callers?: readonly string[]
  most: MostUse
  /** Each agent that the run can ask, by its id. */
  agents: Readonly<Record<string, MostUse>>
  at: Date
  until: Date | null
}

/** The budget for which a run waits, with whose it is when the budget is for each person or each key. */
export interface WaitsFor {
  budget: string
  subject: string
  /** What the budget held in that moment. */
  said: JsonObject
}

export async function addBudgetRun(tx: AreaTx, run: NewBudgetRun, waits: WaitsFor | null = null): Promise<void> {
  const agents = Object.fromEntries(Object.entries(run.agents).map(([id, { usd, tokens }]) => [id, { usd, tokens }]))
  await sqlOf(tx)`
    insert into budget_runs (area_id, run_id, package, person_id, access_key, asked_at, until, most_usd, most_tokens, agents, callers, waits_budget, waits_subject, waits)
    values (${tx.area}, ${run.runId}, ${run.package}, ${run.personId}, ${run.accessKey}, ${run.at}, ${run.until}, ${run.most.usd}::numeric, ${run.most.tokens}, ${JSON.stringify(agents)}::text::jsonb,
      array(select jsonb_array_elements_text(${JSON.stringify(run.callers ?? [])}::text::jsonb)), ${waits?.budget ?? null}, ${waits?.subject ?? null}, ${waits ? JSON.stringify(waits.said) : null}::text::jsonb)
    on conflict (area_id, run_id) do nothing`
}

/** These runs begin: what they may use is set aside, and each counts as a run of today. */
export async function beginBudgetRuns(tx: AreaTx, runIds: readonly string[], at: Date): Promise<void> {
  if (runIds.length > 0) await sqlOf(tx)`select begin_budget_runs(${tx.area}, array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)), ${at})`
}

/** Each of these runs waits for a budget from now on, or for another one than before. */
export async function waitForBudgets(tx: AreaTx, runs: ReadonlyArray<{ runId: string } & WaitsFor>): Promise<void> {
  if (runs.length === 0) return
  await sqlOf(tx)`
    update budget_runs b set waits_budget = w.budget, waits_subject = w.subject, waits = w.said from jsonb_to_recordset(${JSON.stringify(runs)}::text::jsonb) as w ("runId" text, budget text, subject text, said jsonb)
    where b.area_id = ${tx.area} and b.run_id = w."runId" and b.begun_at is null`
}

/** Whoever asks whether a run may begin does it alone in its area, until the end of the transaction. */
export async function holdBudgets(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`budgets:${tx.area}`}, 0))`
}

// --- What a budget holds ----------------------------------------------------------------------------------------------------------------------

export interface BudgetAsked {
  id: string
  kind: BudgetSubjectKind
  /** As in `budget_days`. */
  subject: string
  /** Of the budget for all other packages: those that have one of their own. */
  without?: readonly string[]
  /** Of the budget of a unit in Studio: the packages that belong to it. */
  those?: readonly string[]
  what: BudgetWhat
  /** The first and the last day of its window, and the name of the window. */
  from: string
  to: string
  window: string
}

/** Everything in the unit of the budget: US dollars, tokens or runs. */
export interface BudgetNumbers {
  id: string
  subject: string
  used: Decimal
  /** The part of it that is for calls whose price nobody knows. */
  guessed: Decimal
  /** What the runs at work may still use. */
  held: Decimal
  /** What somebody gave on top, for this window. */
  more: Decimal
  /** Somebody waits for it already. */
  hasLine: boolean
}

/** What `b` counts in a row of `budget_days`. */
const counted = (tx: AreaTx): SqlFragment => partOf(tx)`sum(case b.what when 'money' then d.usd + d.guessed_usd when 'tokens' then d.tokens else d.runs end) as used, sum(case b.what when 'money' then d.guessed_usd else 0 end) as guessed`

/** What a run `r` of `budget_runs` may still use, in the unit of the budget `b`. A budget of runs has them in its days already. */
const left = (tx: AreaTx): SqlFragment => partOf(tx)`case
  when b.what = 'runs' then 0
  when b.kind = 'agent' then greatest(0, case b.what
    when 'money' then (r.agents #>> array[split_part(b.subject, '/', 2), 'usd'])::numeric - coalesce((r.agents #>> array[split_part(b.subject, '/', 2), 'usedUsd'])::numeric, 0)
    else (r.agents #>> array[split_part(b.subject, '/', 2), 'tokens'])::numeric - coalesce((r.agents #>> array[split_part(b.subject, '/', 2), 'usedTokens'])::numeric, 0) end)
  when b.what = 'money' then greatest(0, r.most_usd - r.used_usd)
  else greatest(0, r.most_tokens - r.used_tokens) end`

/** Whether the budget `b` for packages is about this one. */
const isOf = (tx: AreaTx, name: SqlFragment): SqlFragment => partOf(tx)`case when b.those is not null then b.those ? ${name} when b.without is not null then not b.without ? ${name} else b.subject = ${name} end`

/**
 * What packages have used because others called them, in a row of `called`. With a budget that is about the caller and not about the one that was
 * called, it belongs to the caller as well. The run itself is none of its own; and when the budget is about both, the call is no second run.
 */
const calledToo = (tx: AreaTx): SqlFragment => partOf(tx)`
  select case b.what when 'runs' then case when c.own then - c.runs else 0 end when 'money' then case when c.own then 0 else c.usd + c.guessed_usd end else case when c.own then 0 else c.tokens end end as used,
    case when b.what = 'money' and not c.own then c.guessed_usd else 0 end as guessed
  from (
    select d.usd, d.guessed_usd, d.tokens, d.runs, ${isOf(tx, partOf(tx)`p.names[1]`)} as own, (select bool_or(${isOf(tx, partOf(tx)`one`)}) from unnest(p.names[2:]) one) as calls
    from budget_days d cross join lateral (select string_to_array(d.subject, ' ') as names) p where b.kind = 'package' and d.area_id = ${tx.area} and d.kind = 'called' and d.day between b."from" and b."to"
  ) c where c.calls`

export async function readBudgets(tx: AreaTx, asked: readonly BudgetAsked[], now: Date): Promise<BudgetNumbers[]> {
  if (asked.length === 0) return []
  return all(await sqlOf(tx)<BudgetNumbers>`
    select b.id, b.subject, trim_scale(u.used)::text as used, trim_scale(u.guessed)::text as guessed, trim_scale(h.held)::text as held, trim_scale(x.more)::text as more,
      coalesce((select true from budget_runs w where w.area_id = ${tx.area} and w.waits_budget = b.id and w.waits_subject = b.subject limit 1), false) as "hasLine"
    from jsonb_to_recordset(${JSON.stringify(asked.map((one, place) => ({ ...one, place })))}::text::jsonb) as b (id text, kind text, subject text, without jsonb, those jsonb, what text, "from" date, "to" date, "window" text, place int)
      cross join lateral (select coalesce(sum(used), 0) as used, coalesce(sum(guessed), 0) as guessed from (
        select ${counted(tx)} from budget_days d where b.without is null and b.those is null and d.area_id = ${tx.area} and d.kind = b.kind and d.subject = b.subject and d.day between b."from" and b."to"
        union all select ${counted(tx)} from budget_days d where b.without is not null and d.area_id = ${tx.area} and d.kind = b.kind and not b.without ? d.subject and d.day between b."from" and b."to"
        union all select ${counted(tx)} from budget_days d where b.those is not null and d.area_id = ${tx.area} and d.kind = b.kind and b.those ? d.subject and d.day between b."from" and b."to"
        union all ${calledToo(tx)}
      ) one) u
      cross join lateral (select coalesce(sum(${left(tx)}), 0) as held from budget_runs r where b.what <> 'runs' and r.area_id = ${tx.area} and r.working > 0 and (r.until is null or r.until > ${now})
        and case b.kind when 'area' then r.callers = '{}' when 'person' then r.callers = '{}' and r.person_id = b.subject when 'key' then r.callers = '{}' and r.access_key = b.subject
          when 'agent' then r.package = split_part(b.subject, '/', 1) and r.agents ? split_part(b.subject, '/', 2)
          -- what another package calls is a part of what it may use itself
          else ${isOf(tx, partOf(tx)`r.package`)} and not exists (select 1 from unnest(r.callers) one where ${isOf(tx, partOf(tx)`one`)}) end) h
      cross join lateral (select coalesce(sum(e.amount), 0) as more from budget_extras e where e.area_id = ${tx.area} and e.budget = b.id and e."window" = b."window" and e.what = b.what and e.subject in ('', b.subject)) x
    order by b.place`)
}

/** Of a budget for each person or each key: those who have used the most in its window, and how many have used anything. */
export async function readBudgetSubjects(tx: AreaTx, asked: Pick<BudgetAsked, 'kind' | 'what' | 'from' | 'to'>, { least = '0', limit }: { least?: Decimal; limit: number }): Promise<Array<{ subject: string; used: Decimal; of: number }>> {
  return all(await sqlOf(tx)<{ subject: string; used: Decimal; of: number }>`
    select d.subject, trim_scale(d.used)::text as used, count(*) over ()::int as "of" from (
      select subject, sum(case ${asked.what}::text when 'money' then usd + guessed_usd when 'tokens' then tokens else runs end) as used from budget_days
      where area_id = ${tx.area} and kind = ${asked.kind} and day between ${asked.from}::text::date and ${asked.to}::text::date group by subject) d
    where d.used > 0 and d.used >= ${least}::numeric order by d.used desc, d.subject limit ${limit}`)
}

// --- Who waits --------------------------------------------------------------------------------------------------------------------------------

export interface BudgetLine {
  budget: string
  subject: string
  waiting: number
  /** When the first of them was asked for. */
  since: Date
}

export async function listBudgetLines(tx: AreaTx): Promise<BudgetLine[]> {
  return all(await sqlOf(tx)<BudgetLine>`
    select waits_budget as budget, waits_subject as subject, count(*)::int as waiting, min(asked_at) as since from budget_runs
    where area_id = ${tx.area} and waits_budget is not null group by waits_budget, waits_subject order by 1, 2`)
}

/** Runs that wait, by their ids, the one first that was asked for first. One that `listUnknownRuns` has is not among them. */
export async function listWaitingRuns(tx: AreaTx, runIds: readonly string[]): Promise<NewBudgetRun[]> {
  if (runIds.length === 0) return []
  const rows = await sqlOf(tx)<Omit<NewBudgetRun, 'most' | 'agents'> & { usd: Decimal; tokens: string; agents: string }>`
    select run_id as "runId", package, person_id as "personId", access_key as "accessKey", asked_at as at, until, most_usd::text as usd, most_tokens::text as tokens, agents::text as agents
    from budget_runs where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) order by asked_at, run_id`
  return rows.map(({ usd, tokens, agents, ...row }) => ({ ...row, most: { usd, tokens: Number(tokens) }, agents: JSON.parse(agents) as Record<string, MostUse> }))
}

/** Runs that wait and were asked for before the area had budgets, or by an older program: nobody has written down what they may use. */
export async function listUnknownRuns(tx: AreaTx, limit: number): Promise<Array<Pick<NewBudgetRun, 'runId' | 'package' | 'personId' | 'accessKey' | 'at' | 'until'> & { workflow: string; releaseDigest: string }>> {
  return all(await sqlOf(tx)<Pick<NewBudgetRun, 'runId' | 'package' | 'personId' | 'accessKey' | 'at' | 'until'> & { workflow: string; releaseDigest: string }>`
    select r.id as "runId", r.package, r.workflow, l.digest as "releaseDigest", p.person_id as "personId", p.access_key as "accessKey", s.asked_at as at, r.deadline_at as until
    from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id cross join lateral payer_of_run(r.area_id, r.id) p
    where s.area_id = ${tx.area} and s.begun_at is null and s.given_at is null and r.ended_at is null and not exists (select 1 from budget_runs b where b.area_id = s.area_id and b.run_id = s.run_id)
    order by s.asked_at, s.run_id limit ${limit}`)
}

/** What a run waits for, or has waited for. Null: for no budget. */
export async function budgetWaitOf(tx: AreaTx, runId: string): Promise<{ budget: string | null; said: JsonObject; askedAt: Date; begunAt: Date | null } | null> {
  const row = one(await sqlOf(tx)<{ budget: string | null; said: string; askedAt: Date; begunAt: Date | null }>`
    select waits_budget as budget, waits::text as said, asked_at as "askedAt", begun_at as "begunAt" from budget_runs where area_id = ${tx.area} and run_id = ${runId} and waits is not null`)
  return row && { ...row, said: JSON.parse(row.said) as JsonObject }
}

// --- Give more, and what was reached ----------------------------------------------------------------------------------------------------------

export interface BudgetExtra {
  id: string
  budget: string
  /** Empty: for everybody. */
  subject: string
  window: string
  what: BudgetWhat
  amount: Decimal
  reason: string
  by: string
  at: Date
}

/** The same request was here before. */
export async function hasBudgetExtra(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from budget_extras where area_id = ${tx.area} and id = ${id}`).length > 0
}

export async function addBudgetExtra(tx: AreaTx, extra: BudgetExtra): Promise<void> {
  await sqlOf(tx)`
    insert into budget_extras (area_id, id, budget, subject, "window", what, amount, reason, given_by, given_at)
    values (${tx.area}, ${extra.id}, ${extra.budget}, ${extra.subject}, ${extra.window}, ${extra.what}, ${extra.amount}::numeric, ${extra.reason}, ${extra.by}, ${extra.at})`
}

export async function listBudgetExtras(tx: AreaTx, windows: readonly string[]): Promise<Array<BudgetExtra & { byName: string | null }>> {
  return all(await sqlOf(tx)<BudgetExtra & { byName: string | null }>`
    select e.id, e.budget, e.subject, e."window", e.what, trim_scale(e.amount)::text as amount, e.reason, e.given_by as by, p.name as "byName", e.given_at as at
    from budget_extras e left join people p on p.id = e.given_by
    where e.area_id = ${tx.area} and e."window" = any(array(select jsonb_array_elements_text(${JSON.stringify(windows)}::text::jsonb))) order by e.given_at, e.id`)
}

export type BudgetMarkName = '50' | '80' | '100' | 'stopped'
export interface BudgetMark {
  budget: string
  subject: string
  window: string
  /** With what was given on top. */
  limit: Decimal
  mark: BudgetMarkName
  used: Decimal
  at: Date
}

/** Writes down what was reached, and gives those that nobody had written down before. */
export async function addBudgetMarks(tx: AreaTx, marks: readonly BudgetMark[]): Promise<BudgetMark[]> {
  if (marks.length === 0) return []
  return all(await sqlOf(tx)<BudgetMark>`
    insert into budget_marks (area_id, budget, subject, "window", "limit", mark, used, at)
    select ${tx.area}, m.budget, m.subject, m."window", m."limit", m.mark, m.used, m.at from jsonb_to_recordset(${JSON.stringify(marks)}::text::jsonb) as m (budget text, subject text, "window" text, "limit" numeric, mark text, used numeric, at timestamptz)
    on conflict do nothing returning budget, subject, "window", trim_scale("limit")::text as "limit", mark, trim_scale(used)::text as used, at`)
}

/** What was reached in these windows, the oldest first. */
export async function listBudgetMarks(tx: AreaTx, windows: readonly string[]): Promise<BudgetMark[]> {
  return all(await sqlOf(tx)<BudgetMark>`
    select budget, subject, "window", trim_scale("limit")::text as "limit", mark, trim_scale(used)::text as used, at from budget_marks
    where area_id = ${tx.area} and "window" = any(array(select jsonb_array_elements_text(${JSON.stringify(windows)}::text::jsonb))) order by at, mark`)
}
