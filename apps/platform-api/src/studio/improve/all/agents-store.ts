/** What the page of all agents reads out of the database (EVA-8). Rules are in agents.ts. Every function runs as the person who asks, who finds only projects that are not shut to them. */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_FINDING_KINDS, STUDIO_OPEN_FINDINGS, STUDIO_SEVERITIES, type StudioFindingKind, type StudioSeverity, type StudioWatch } from '@nexgile/platform-client'
import { textList, uuidList } from '../../lists.ts'
import { isFor, proposalWaits } from '../findings-store.ts'

export interface ProjectOfFindings {
  id: string
  title: string
  unitId: string | null
  unitName: string | null
  /** From the top down to its unit. */
  units: string[]
}
/** Those that are not deleted. What is found in a branch is told of its main one (BLD-8). */
export const projectsWithUnits = (tx: OrgTx): Promise<ProjectOfFindings[]> =>
  tx.named('studio.findings.projects')<ProjectOfFindings>`
    select p.id, p.title, u.id as "unitId", u.name::text as "unitName", coalesce(to_jsonb(u.path), '[]') as units
    from studio_projects p left join org_units u on u.org_id = p.org_id and u.id = p.unit_id where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null`

export interface OpenRow {
  projectId: string
  agent: string | null
  runtimeId: string
  area: string
  severity: StudioSeverity
  n: number
  back: number
  proposals: number
  needs: number
  late: number
  mine: number
}
export interface OpenQuery {
  severity: readonly StudioSeverity[] | undefined
  kind: readonly StudioFindingKind[] | undefined
  reader: string
  /** Where the reader is. */
  today: string
}
/** The findings that wait for somebody, counted. */
export const openFindings = (tx: OrgTx, { severity, kind, reader, today }: OpenQuery): Promise<OpenRow[]> =>
  tx.named('studio.findings.open')<OpenRow>`
    with proposals as materialized (${proposalWaits(tx)})
    select coalesce(p.branch_of, p.id) as "projectId", f.agent, f.runtime_id as "runtimeId", f.area, f.severity, count(*)::int as n, (count(*) filter (where f.state = 'back'))::int as back,
      (count(*) filter (where (f.project_id, f.runtime_id, f.area, f.group_id) in (select project_id, runtime_id, area, group_id from proposals)))::int as proposals,
      (count(*) filter (where f.needs_encrypted is not null))::int as needs, (count(*) filter (where f.until < ${today}::date))::int as late,
      (count(*) filter (where ${isFor(tx, reader)}))::int as mine
    from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id and p.deleted_at is null
    where f.org_id = ${tx.orgId} and f.joined_into is null and f.state = any(${textList(tx, STUDIO_OPEN_FINDINGS)}) and f.severity = any(${textList(tx, severity ?? STUDIO_SEVERITIES)})
      and f.kind = any(${textList(tx, kind ?? STUDIO_FINDING_KINDS)})
    group by 1, 2, 3, 4, 5`

/** Agents that had a finding at some time, also when none waits now. */
export const agentsWithFindings = (tx: OrgTx): Promise<Array<{ projectId: string; agent: string | null; runtimeId: string; area: string }>> =>
  tx.named('studio.findings.agents_with')`
    select distinct coalesce(p.branch_of, p.id) as "projectId", f.agent, f.runtime_id as "runtimeId", f.area
    from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id and p.deleted_at is null where f.org_id = ${tx.orgId} and f.joined_into is null`

export interface WatchedPlace extends Pick<StudioWatch, 'isOn' | 'every' | 'afterLow' | 'proposeFrom' | 'problem' | 'isLooking'> {
  projectId: string
  runtimeId: string
  area: string
  agent: string
  lookedAt: Date | null
  nextAt: Date | null
  limitId: string | null
}
export const allWatches = (tx: OrgTx): Promise<WatchedPlace[]> =>
  tx.named('studio.findings.watches')<WatchedPlace>`
    select coalesce(p.branch_of, p.id) as "projectId", w.runtime_id as "runtimeId", w.area, w.agent, w.is_on as "isOn", w.every, w.after_low as "afterLow", w.propose_from as "proposeFrom", w.looked_at as "lookedAt", w.next_at as "nextAt", w.problem, w.limit_id as "limitId",
      exists (select 1 from studio_wrong_looks l join studio_runtime_orders o on o.org_id = l.org_id and o.id = l.id where l.org_id = w.org_id and l.watch_id = w.id and not l.is_counted and o.state in ('waiting', 'taken')) as "isLooking"
    from studio_agent_watches w join studio_projects p on p.org_id = w.org_id and p.id = w.project_id and p.deleted_at is null where w.org_id = ${tx.orgId}`

/** The last look that somebody began by hand in each place. Without an agent: it was at all of them. */
export const looksByHand = (tx: OrgTx): Promise<Array<{ projectId: string; runtimeId: string; area: string; agent: string | null; at: Date }>> =>
  tx.named('studio.findings.by_hand')`
    select coalesce(p.branch_of, p.id) as "projectId", o.runtime_id as "runtimeId", l.area, l.agent, max(o.ended_at) as at
    from studio_wrong_looks l join studio_runtime_orders o on o.org_id = l.org_id and o.id = l.id and o.state = 'done' join studio_projects p on p.org_id = l.org_id and p.id = l.project_id and p.deleted_at is null
    where l.org_id = ${tx.orgId} and l.watch_id is null and o.ended_at is not null group by 1, 2, 3, 4`

export interface MarksRow {
  runtimeId: string
  area: string
  package: string
  agent: string
  day: string
  judged: number
  sum: number
}
/** What judges said of the runs of these agents, day by day, where a Runtime tells it. */
export const marksOf = (tx: OrgTx, agents: readonly string[], runtimes: readonly string[], from: string): Promise<MarksRow[]> =>
  tx.named('studio.findings.marks')<MarksRow>`
    select runtime_id as "runtimeId", area, package, agent, to_char(day, 'YYYY-MM-DD') as day, judged, score_sum::float8 as sum from studio_runtime_agent_numbers
    where org_id = ${tx.orgId} and day >= ${from}::date and agent = any(${textList(tx, agents)}) and runtime_id = any(${uuidList(tx, runtimes)}) and judged is not null and score_sum is not null`
