/** What the page and the report about the ready sets for laws read from the database (SAF-8). The policies leave out what is shut to the reader. */
import type { RequestAnswer, RequestKind, RequestLaw } from '@nexgile/agent-spec/content-rules'
import { STUDIO_LINK_JUDGES_MOST, type StudioLinkFact, type StudioLinkJudge, type StudioLinkMeasured } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import type { StudioRuleProofs } from '@nexgile/platform-client'

export interface AreaToldRow {
  runtimeId: string
  area: string
  knownSince: Date
  /** What its record holds. */
  proofs: StudioRuleProofs | null
  /** How its settings stand now (GRD-1). */
  facts: StudioLinkFact[] | null
}
/** Of every area of which a Runtime has told. */
export const toldOfAreas = (tx: OrgTx): Promise<AreaToldRow[]> =>
  tx.named('studio.rule_sets.proofs')<AreaToldRow>`select runtime_id as "runtimeId", area, known_since as "knownSince", proofs, facts from studio_runtime_areas where org_id = ${tx.orgId}`

/** The models of each area that judge by rules in words, as its Runtime told them (GRD-4). */
export const judgesOfAreas = (tx: OrgTx): Promise<Array<{ runtimeId: string; area: string; judges: StudioLinkJudge[] | null }>> =>
  tx.named('studio.rule_measures.areas')<{ runtimeId: string; area: string; judges: StudioLinkJudge[] | null }>`select runtime_id as "runtimeId", area, judges from studio_runtime_areas where org_id = ${tx.orgId}`

/** What a Runtime has just measured because somebody asked for it. It tells the same itself, some minutes later. */
export async function noteMeasured(tx: OrgTx, { runtimeId, area, role }: { runtimeId: string; area: string; role: string }, one: StudioLinkMeasured): Promise<void> {
  const [row] = await tx.named('studio.rule_measures.area')<{ judges: StudioLinkJudge[] | null; keepsBack: boolean; keepsCost: boolean }>`
    select a.judges, coalesce('quality' = any(r.keeps_back), false) as "keepsBack", coalesce('cost' = any(r.keeps_back), false) as "keepsCost" from studio_runtime_areas a join studio_runtimes r on r.org_id = a.org_id and r.id = a.runtime_id
    where a.org_id = ${tx.orgId} and a.runtime_id = ${runtimeId} and a.area = ${area} for no key update of a`
  if (!row?.judges || row.keepsBack) return
  const judges = row.judges.map((judge) => (judge.role === role ? { ...judge, measured: [{ ...one, costUsd: row.keepsCost ? null : one.costUsd }, ...judge.measured.filter(({ digest }) => digest !== one.digest)].slice(0, STUDIO_LINK_JUDGES_MOST.measured) } : judge))
  await tx.named('studio.rule_measures.note')`update studio_runtime_areas set judges = ${JSON.stringify(judges)}::text::jsonb where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and area = ${area}`
}

export interface ProjectGroupsRow {
  id: string
  title: string
  version: string
  /** What each test that compares groups came to, from the numbers of the report with which the release was approved (../trend). */
  verdicts: string[]
}
/** The newest release for real work of each project. */
export const groupsOfProjects = (tx: OrgTx, limit: number): Promise<ProjectGroupsRow[]> =>
  tx.named('studio.rule_sets.projects')<ProjectGroupsRow>`
    select n.id, n.title, n.version, coalesce(t.numbers->'fairness', '[]'::jsonb) as verdicts
    from (select distinct on (coalesce(p.branch_of, p.id)) p.id, p.title, r.version, r.report_id
      from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
      where r.org_id = ${tx.orgId} and r.state = 'published' and not r.for_tests order by coalesce(p.branch_of, p.id), r.published_at desc, r.id desc) n
      left join studio_test_numbers t on t.org_id = ${tx.orgId} and t.id = n.report_id
    order by n.title, n.id limit ${limit}`

// ── the report for a time (GRD-1) ────────────────────────────────────────────

export interface AreaDaysRow {
  runtimeId: string
  area: string
  first: string
  last: string
  /** Days of it in the time that is asked for. */
  days: number
}
/** Of every area that has told of a day until `to`: its first day, its last one in this time, and how many there are in it. */
export const areasWithDays = (tx: OrgTx, from: string, to: string): Promise<AreaDaysRow[]> =>
  tx.named('studio.rule_sets.areas_of_days')<AreaDaysRow>`
    select runtime_id as "runtimeId", area, min(day)::text as first, max(day)::text as last, count(*) filter (where day >= ${from}::date)::int as days
    from studio_proof_days where org_id = ${tx.orgId} and day <= ${to}::date group by runtime_id, area`

export interface ProofDayRow {
  runtimeId: string
  area: string
  day: string
  counts: Record<string, [number, number | null]> | null
  facts: Record<string, [number | null, number | null]> | null
  whole: boolean
}
const DAYS_AT_ONCE = 2_000
/** The days of a time, area by area and in their order, so many at once that a year of many areas never stands in memory. */
export async function* proofDays(tx: OrgTx, { from, to, runtime }: { from: string; to: string; runtime: string | null }): AsyncGenerator<ProofDayRow[]> {
  let after: ProofDayRow | null = null
  for (;;) {
    const rows: ProofDayRow[] = await tx.named('studio.rule_sets.days')<ProofDayRow>`
      select runtime_id as "runtimeId", area, day::text as day, counts, facts, is_whole as whole from studio_proof_days
      where org_id = ${tx.orgId} and (${runtime}::uuid is null or runtime_id = ${runtime}::uuid) and day between ${from}::date and ${to}::date
        and (${after?.runtimeId ?? null}::uuid is null or (runtime_id, area, day) > (${after?.runtimeId ?? null}::uuid, ${after?.area ?? null}::text, ${after?.day ?? null}::date))
      order by runtime_id, area, day limit ${DAYS_AT_ONCE}`
    if (rows.length > 0) yield rows
    if (rows.length < DAYS_AT_ONCE) return
    after = rows.at(-1)!
  }
}
/** The numbers of the rules that held somewhere in this time. 0 is an area that took none. */
export async function versionsHeld(tx: OrgTx, { from, to, runtime }: { from: string; to: string; runtime: string | null }, limit: number): Promise<number[]> {
  const rows = await tx.named('studio.rule_sets.versions_held')<{ number: number }>`
    select distinct (facts->'rules_version'->>side)::numeric::int as number from studio_proof_days, generate_series(0, 1) as side
    where org_id = ${tx.orgId} and (${runtime}::uuid is null or runtime_id = ${runtime}::uuid) and day between ${from}::date and ${to}::date and facts->'rules_version'->>side is not null
    order by 1 desc limit ${limit}`
  return rows.map(({ number }) => number)
}

/** A request of a person about their own data. An answer after the end of the time is not there yet. */
export interface RequestRow {
  runtimeId: string
  area: string
  number: number
  what: RequestKind
  laws: RequestLaw[]
  came: string
  due: string
  answered: string | null
  answer: RequestAnswer | null
  done: string | null
  isLate: boolean
}
export interface RequestsFound {
  rows: RequestRow[]
  count: number
  late: number
  open: number
  /** So many more were noted or answered on days with very many of them. Nobody told their days. */
  untold: number
}
interface RequestsAsked {
  from: string
  to: string
  runtime: string | null
  laws: readonly RequestLaw[]
  /** The last day that is over. A request that was due until then and has no answer is late. */
  over: string
  limit: number
}
/** The requests for one of these laws that were open at some moment of this time, those that are late first and then those without an answer. */
export async function requestsOf(tx: OrgTx, { from, to, runtime, laws, over, limit }: RequestsAsked): Promise<RequestsFound> {
  const rows = await tx.named('studio.rule_sets.requests')<RequestRow & Omit<RequestsFound, 'rows' | 'untold'>>`
    with told as (
      select distinct on (d.runtime_id, d.area, r.number) d.runtime_id, d.area, r.* from studio_proof_days d,
        jsonb_to_recordset(d.requests->'list') as r(number int, what text, laws jsonb, came date, due date, answered date, answer text, done date)
      where d.org_id = ${tx.orgId} and d.requests is not null and (${runtime}::uuid is null or d.runtime_id = ${runtime}::uuid)
      order by d.runtime_id, d.area, r.number, d.day desc
    ), of_time as (
      select runtime_id, area, number, what, laws, came, due, case when answered <= ${to}::date then answered end as answered, case when answered <= ${to}::date then answer end as answer, case when done <= ${to}::date then done end as done
      from told
      where came <= ${to}::date and (done is null or done >= ${from}::date)
        and exists (select from jsonb_array_elements_text(laws) as l(law) where l.law in (select jsonb_array_elements_text(${JSON.stringify(laws)}::text::jsonb)))
    ), judged as (
      select *, case when answered is null then due <= ${over}::date else answered > due end as is_late from of_time
    )
    select runtime_id as "runtimeId", area, number, what, laws, came::text, due::text, answered::text, answer, done::text, is_late as "isLate",
      count(*) over ()::int as count, count(*) filter (where is_late) over ()::int as late, count(*) filter (where answered is null) over ()::int as open
    from judged order by is_late desc, answered is null desc, came, runtime_id, area, number limit ${limit}`
  const [{ untold } = { untold: 0 }] = await tx.named('studio.rule_sets.requests_untold')<{ untold: number }>`
    select coalesce(sum((requests->>'left')::int), 0)::int as untold from studio_proof_days
    where org_id = ${tx.orgId} and requests is not null and day between ${from}::date and ${to}::date and (${runtime}::uuid is null or runtime_id = ${runtime}::uuid)`
  const [{ count, late, open } = { count: 0, late: 0, open: 0 }] = rows
  return { rows: rows.map(({ count: _, late: __, open: ___, ...row }) => row), count, late, open, untold }
}
