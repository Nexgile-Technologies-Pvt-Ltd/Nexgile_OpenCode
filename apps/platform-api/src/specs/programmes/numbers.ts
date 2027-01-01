/**
 * Where a project stands, in the numbers a programme reads (SGN-4.2). Live ones are counted as the project's own lists
 * count, so that each leads to a list with as many entries (`/items?status=done`, `/tests?result=fail`,
 * `/requests?show=late`, `/open-points`, and the phases of `/specs`). Those of a frozen release are counted in its
 * record (`releases/freeze.ts`), with the open points and late requests of that moment, which a release does not hold.
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey, projectRequestKey, PROGRAMME_RELEASE_LIMITS, type ProgrammeNumbers, type WorkItemStatus } from '@nexgile/platform-client'
import { noNumbers } from '@nexgile/spec-model/programme-week'
import { lastResult } from '../../testing/store.ts'
import { onListOfAll } from '../open-points/store.ts'
import { dayOf, lateRequest } from '../project-requests/store.ts'
import { phasesOf } from '../releases/scope.ts'
import { uuidArray } from '../work-items/rules.ts'
import { ofToday } from '../past-work/today.ts'

function addPhases(n: ProgrammeNumbers, phases: ReadonlyArray<{ approved: boolean }>): void {
  n.phases.total += phases.length
  n.phases.approved += phases.filter((p) => p.approved).length
}

/** The numbers of each project at `now`. */
export async function numbersOf(tx: OrgTx, projectIds: readonly string[], now: number): Promise<Map<string, ProgrammeNumbers>> {
  const all = new Map(projectIds.map((id) => [id, noNumbers()]))
  if (all.size === 0) return all
  const ids = uuidArray([...all.keys()])
  for (const s of await tx.named('specs.programmes.numbers.phases')<{ projectId: string; workflow: unknown }>`
    select project_id as "projectId", workflow from specs where org_id = ${tx.orgId} and project_id = any(${ids}::uuid[]) and deleted_at is null`)
    addPhases(all.get(s.projectId)!, phasesOf(s.workflow))
  for (const i of await tx.named('specs.programmes.numbers.items')<{ projectId: string; status: WorkItemStatus; n: number }>`
    select w.project_id as "projectId", w.status, count(*)::int as n from work_items w
    where w.org_id = ${tx.orgId} and w.project_id = any(${ids}::uuid[]) and ${ofToday(tx)}
      and (w.spec_id is null or not exists (select 1 from specs s where s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is not null))
    group by w.project_id, w.status`)
    all.get(i.projectId)!.items[i.status] = i.n
  for (const t of await tx.named('specs.programmes.numbers.tests')<{ projectId: string; total: number; failed: number }>`
    select c.project_id as "projectId", count(*)::int as total, (count(*) filter (where ${lastResult(tx)} = 'fail'))::int as failed
    from test_cases c where c.org_id = ${tx.orgId} and c.project_id = any(${ids}::uuid[]) and c.deleted_at is null group by c.project_id`)
    all.get(t.projectId)!.tests = { failed: t.failed, total: t.total }
  for (const p of await tx.named('specs.programmes.numbers.points')<{ projectId: string; n: number }>`
    select p.project_id as "projectId", count(*)::int as n from open_points p
    where p.org_id = ${tx.orgId} and p.project_id = any(${ids}::uuid[]) and p.state = 'open' and ${onListOfAll(tx, new Date(now))} group by p.project_id`)
    all.get(p.projectId)!.openPoints = p.n
  for (const r of await tx.named('specs.programmes.numbers.requests')<{ projectId: string; n: number }>`
    select r.project_id as "projectId", count(*)::int as n from project_requests r
    where r.org_id = ${tx.orgId} and r.project_id = any(${ids}::uuid[]) and ${lateRequest(tx, dayOf(now))} group by r.project_id`)
    all.get(r.projectId)!.lateRequests = r.n
  return all
}

export interface FrozenCount {
  numbers: ProgrammeNumbers
  /** The open points and late requests that were counted, by key, at most `PROGRAMME_RELEASE_LIMITS.listed` of each. */
  listed: { openPoints: string[]; lateRequests: Array<{ id: string; key: string }> }
}

/** The numbers of a frozen release of the project, from its record, with the open points and late requests at `now`. */
export async function frozenNumbers(tx: OrgTx, projectId: string, releaseId: string, now: number): Promise<FrozenCount> {
  const numbers = noNumbers()
  const entries = (section: string) => tx.fragment`
    spec_release_records r cross join lateral jsonb_array_elements(r.entries) as e(entry) where r.org_id = ${tx.orgId} and r.release_id = ${releaseId} and r.section = ${section}`
  const specs = await tx.named('specs.programmes.frozen.phases')<{ phases: Array<{ approved: boolean }> | null }>`select e.entry -> 'phases' as phases from ${entries('specs')}`
  for (const s of specs) addPhases(numbers, s.phases ?? [])
  for (const i of await tx.named('specs.programmes.frozen.items')<{ status: WorkItemStatus; n: number }>`
    select e.entry ->> 'status' as status, count(*)::int as n from ${entries('workItems')} group by 1`)
    numbers.items[i.status] = i.n
  const [tests] = await tx.named('specs.programmes.frozen.tests')<{ total: number; failed: number }>`
    select count(*)::int as total, (count(*) filter (where e.entry ->> 'result' = 'fail'))::int as failed from ${entries('testCases')}`
  if (tests) numbers.tests = tests
  const max = PROGRAMME_RELEASE_LIMITS.listed
  const points = await tx.named('specs.programmes.frozen.points')<{ number: number; all: number }>`
    select p.number, (count(*) over ())::int as "all" from open_points p
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state = 'open' and ${onListOfAll(tx, new Date(now))} order by p.number limit ${max}`
  const requests = await tx.named('specs.programmes.frozen.requests')<{ id: string; key: string; number: number; all: number }>`
    select r.id, p.key, r.number, (count(*) over ())::int as "all" from project_requests r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and ${lateRequest(tx, dayOf(now))} order by r.number limit ${max}`
  numbers.openPoints = points[0]?.all ?? 0
  numbers.lateRequests = requests[0]?.all ?? 0
  return { numbers, listed: { openPoints: points.map((p) => openPointKey(p.number)), lateRequests: requests.map((r) => ({ id: r.id, key: projectRequestKey(r.key, r.number) })) } }
}
