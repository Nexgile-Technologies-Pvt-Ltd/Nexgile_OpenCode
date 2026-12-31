/**
 * WI-5: the phase filters that follow the calendar (`phase=current`, `previous`, `next`, `past`, `upcoming`; see
 * `WORK_ITEM_RELATIVE_PHASES`). A query that names one is resolved before it is built: the dated phases of the
 * project (of every project, for "My work") are read, the relative values become those phases' ids for today in the
 * viewer's time zone, and the rest of the query is unchanged. A saved view keeps the relative value, so the same view
 * lists the next phase's items once the current one ends.
 *
 * Per project, in the project's order of phases (position, then id), counting only phases with a start or a target
 * date (one date: that one day, as the roadmap draws an item with one date):
 * - current: today is within the phase's start and target (several when phases overlap);
 * - past / upcoming: every phase that ended before today / starts after today;
 * - previous / next: the last past phase / the first upcoming phase.
 * A value nothing matches keeps no items (it never falls back to another phase). A phase that was taken over from the past
 * (PAS-2) is none of these: the last phase of the plan is never one that nobody planned.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_RELATIVE_PHASES, type WorkItemRelativePhase } from '@nexgile/platform-client'
import type { QueryScope, WorkItemFilters } from './query.ts'

export interface DatedPhase {
  id: string
  projectId: string
  position: number
  /** `YYYY-MM-DD` or null. */
  startDate: string | null
  targetDate: string | null
}

const RELATIVE = new Set<string>(WORK_ITEM_RELATIVE_PHASES)

export const isRelativePhase = (value: string): value is WorkItemRelativePhase => RELATIVE.has(value)

/** The ids of the phases each relative value names on `today` (`YYYY-MM-DD`), over the phases of any projects. */
export function relativePhaseIds(phases: readonly DatedPhase[], today: string, which: readonly WorkItemRelativePhase[]): string[] {
  const wanted = new Set(which)
  const byProject = new Map<string, DatedPhase[]>()
  for (const p of phases) {
    if (p.startDate === null && p.targetDate === null) continue
    const list = byProject.get(p.projectId) ?? []
    list.push(p)
    byProject.set(p.projectId, list)
  }
  const out: string[] = []
  for (const list of byProject.values()) {
    list.sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const spans = list.map((p) => ({ id: p.id, start: (p.startDate ?? p.targetDate) as string, end: (p.targetDate ?? p.startDate) as string }))
    const past = spans.filter((s) => s.end < today)
    const upcoming = spans.filter((s) => s.start > today)
    if (wanted.has('current')) out.push(...spans.filter((s) => s.start <= today && today <= s.end).map((s) => s.id))
    if (wanted.has('past')) out.push(...past.map((s) => s.id))
    if (wanted.has('upcoming')) out.push(...upcoming.map((s) => s.id))
    if (wanted.has('previous') && past.length > 0) out.push(past[past.length - 1]!.id)
    if (wanted.has('next') && upcoming.length > 0) out.push(upcoming[0]!.id)
  }
  return [...new Set(out)]
}

/** The phases with a date of the query's project, or of the organisation's projects for "My work". */
async function datedPhases(tx: OrgTx, projectId: string | null): Promise<DatedPhase[]> {
  const rows = await tx.named('specs.work_items.dated_phases')<{ id: string; projectId: string; position: number; startDate: string | null; targetDate: string | null }>`
    select id, project_id as "projectId", position, start_date::text as "startDate", target_date::text as "targetDate"
    from spec_project_phases
    where org_id = ${tx.orgId} and (${projectId}::uuid is null or project_id = ${projectId}::uuid)
      and (start_date is not null or target_date is not null) and not from_past`
  return rows
}

/**
 * The filters with each relative phase value replaced by the ids it names today (`scope.today`); the
 * filters as they were when none is named. Ids and `none` given beside them are kept.
 */
export async function resolvePhaseFilter<F extends WorkItemFilters>(tx: OrgTx, scope: QueryScope, f: F): Promise<F> {
  const relative = (f.phase ?? []).filter(isRelativePhase)
  if (relative.length === 0) return f
  const ids = relativePhaseIds(await datedPhases(tx, scope.projectId), scope.today, relative)
  const kept = (f.phase ?? []).filter((v) => !isRelativePhase(v))
  return { ...f, phase: [...new Set([...kept, ...ids])] }
}
