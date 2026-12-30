/** What the page over all Runtimes reads from the database (OBS-5): the policies leave out what belongs to a unit or a project that is shut to the reader. */
import type { OrgTx } from '@nexgile/db'
import type { StudioAreaBudget } from '@nexgile/platform-client'
import { textList, uuidList } from '../lists.ts'
import type { Hidden } from '../runtimes/store.ts'

export interface AreaRow {
  runtimeId: string
  area: string
  /** The last day of which it told. */
  lastDay: string
  runs: number
  failed: number
  costUsd: string
  /** Null: no line of these days says it. */
  judged: number | null
  scoreSum: string | null
  /** The Runtime keeps it back, at least of one of these days. */
  noRuns: boolean
  noFailed: boolean
  noCost: boolean
  noQuality: boolean
}

const without = (tx: OrgTx, hidden: Hidden) => tx.fragment`package <> all(${textList(tx, [...hidden.packages])})`
/** A cost that is kept back can stand in the table all the same, for a budget of a unit (`StudioLinkNowTold`). Nothing shows it. */
const shownCost = (tx: OrgTx) => tx.fragment`trim_scale(coalesce(sum(cost_usd) filter (where not ('cost' = any(kept_back))), 0))::text as "costUsd"`

/** One line for each area of each of these Runtimes that did something in these days. */
export const areasBetween = (tx: OrgTx, runtimes: readonly string[], from: string, to: string, hidden: Hidden): Promise<AreaRow[]> =>
  tx.named('studio.all_runtimes.areas')<AreaRow>`
    select runtime_id as "runtimeId", area, to_char(max(day), 'YYYY-MM-DD') as "lastDay", sum(started)::float8 as runs, sum(failed)::float8 as failed, ${shownCost(tx)}, sum(judged)::float8 as judged, trim_scale(sum(score_sum))::text as "scoreSum",
      bool_or('runs' = any(kept_back)) as "noRuns", bool_or('failed' = any(kept_back)) as "noFailed", bool_or('cost' = any(kept_back)) as "noCost", bool_or('quality' = any(kept_back)) as "noQuality"
    from studio_runtime_numbers where org_id = ${tx.orgId} and runtime_id = any(${uuidList(tx, runtimes)}) and day between ${from}::date and ${to}::date and ${without(tx, hidden)}
    group by runtime_id, area`

export interface Total {
  runs: number
  failed: number
  costUsd: string
  lines: number
}
export async function totalBetween(tx: OrgTx, runtimes: readonly string[], from: string, to: string, hidden: Hidden): Promise<Total> {
  const [row] = await tx.named('studio.all_runtimes.total')<Total>`
    select coalesce(sum(started), 0)::float8 as runs, coalesce(sum(failed), 0)::float8 as failed, ${shownCost(tx)}, count(*)::float8 as lines
    from studio_runtime_numbers where org_id = ${tx.orgId} and runtime_id = any(${uuidList(tx, runtimes)}) and day between ${from}::date and ${to}::date and ${without(tx, hidden)}`
  return row!
}

export interface AreaNow {
  runtimeId: string
  area: string
  waiting: number | null
  since: Date | null
  budget: StudioAreaBudget | null
}
export const areasNow = (tx: OrgTx): Promise<AreaNow[]> =>
  tx.named('studio.all_runtimes.now')<AreaNow>`
    select runtime_id as "runtimeId", area, waiting, waiting_since as since, case when budget_per is not null then jsonb_build_object('per', budget_per, 'from', to_char(budget_from, 'YYYY-MM-DD'),
      'to', to_char(budget_to, 'YYYY-MM-DD'), 'usedUsd', trim_scale(budget_used_usd)::text, 'mostUsd', trim_scale(budget_most_usd)::text) end as budget
    from studio_runtime_areas where org_id = ${tx.orgId}`

export interface SaidOfItself {
  /** Null: it never said anything about it. */
  keepsBack: ReadonlySet<string> | null
  console: string | null
}
/** What each Runtime said that it keeps back, and where its Console is. */
export async function saidOfThemselves(tx: OrgTx): Promise<Map<string, SaidOfItself>> {
  const rows = await tx.named('studio.all_runtimes.kept_back')<{ id: string; keepsBack: string[] | null; console: string | null }>`
    select id, to_jsonb(keeps_back) as "keepsBack", console_address as console from studio_runtimes where org_id = ${tx.orgId} and stands_for is null`
  return new Map(rows.map(({ id, keepsBack, console }) => [id, { keepsBack: keepsBack && new Set(keepsBack), console }]))
}

export interface NewestRelease {
  projectId: string
  title: string
  package: string
  version: string
  digest: string
  at: Date
  by: string | null
  byName: string | null
  hasLeft: boolean
}
/** The newest release for real work of each project that the reader may see, and who signed it. */
export const newestReleases = (tx: OrgTx): Promise<NewestRelease[]> =>
  tx.named('studio.all_runtimes.newest')<NewestRelease>`
    select n."projectId", n.title, n.package, n.version, n.digest, n.at, n.by, u.display_name as "byName", n.by is null or not exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = n.by) as "hasLeft"
    from (select distinct on (coalesce(p.branch_of, p.id)) coalesce(p.branch_of, p.id) as "projectId", p.title, r.package, r.version, r.digest, r.published_at as at, r.published_by as by
      from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
      where r.org_id = ${tx.orgId} and r.state = 'published' and not r.for_tests order by coalesce(p.branch_of, p.id), r.published_at desc, r.id desc) n left join users u on u.id = n.by`

/** When each of these releases came out, by its digest. One that Studio did not make is not there. */
export async function releasedAt(tx: OrgTx, digests: readonly string[]): Promise<Map<string, number>> {
  if (digests.length === 0) return new Map()
  const rows = await tx.named('studio.all_runtimes.released_at')<{ digest: string; at: Date }>`
    select digest, max(published_at) as at from studio_releases where org_id = ${tx.orgId} and state in ('published', 'taken_back') and digest = any(${textList(tx, digests)}) group by digest`
  return new Map(rows.map(({ digest, at }) => [digest, at.getTime()]))
}
