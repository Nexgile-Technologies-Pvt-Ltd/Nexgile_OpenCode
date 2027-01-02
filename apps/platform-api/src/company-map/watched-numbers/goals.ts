/**
 * USE-6 (#2470): how the goals of workstreams stand that numbers of the company map measure (docs/cloud/workstream-goals.md).
 *
 * The goal is in its workspace, which measures it round by round and decides what counts. It tells us of each change (the event `workstream_goal.number`) and with each measurement
 * (goal-runner.ts), and both write the same row: what comes with a lower version than the row has is old, whichever way it took.
 *
 * Whoever opens the page of the number sees a goal only when they may be in its workspace, and its value only when they may ask for the number.
 */
import type { OrgTx } from '@nexgile/db'
import type { NumberGoal } from '@nexgile/platform-client'
import type { WorkstreamGoalNumberData } from '@nexgile/platform-client/internal'
import type { z } from 'zod'
import { placeFor } from '../../modules/runners/access.ts'
import { registerRunnerEventSink } from '../../modules/runners/event-sinks.ts'
import { endUse, reportUse } from '../versions/uses.ts'
import { goalPath } from './goal-path.ts'
import { meaningOf } from './store.ts'

export type GoalTold = z.infer<typeof WorkstreamGoalNumberData>

/** What a measurement brought. */
export type Measured = { value: string; from: string | null; to: string | null; meaning: string } | { no: string }

interface Where {
  workspaceId: string
  /** In whose name it is asked. */
  personId: string | null
  at: Date
}

/** Writes how it stands. False: something newer is there already. */
export async function goalStands(tx: OrgTx, { workspaceId, personId, at }: Where, { projectId, goalId, version, now }: GoalTold): Promise<boolean> {
  if (now === null) {
    const gone = await tx.named('company_map.goal_over')<{ id: string }>`
      delete from company_map_number_goals where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and goal_id = ${goalId} and version <= ${version} returning id`
    if (gone.length > 0) await endUse(tx, 'goal', ...gone.map(({ id }) => id))
    return true
  }
  const main = now.numbers.find(({ isMain }) => isMain)
  // whoever set it can have left meanwhile. With another number, over other days or towards another side, the old values say nothing. The same after a person let another meaning count
  const [row] = await tx.named('company_map.goal_stands')<{ id: string }>`
    insert into company_map_number_goals as g (org_id, id, workspace_id, project_id, goal_id, version, workstream, slug, person_id, way, target, until, unit, is_paused, number_id, days, meaning, created_at, updated_at)
    values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${workspaceId}, ${projectId}, ${goalId}, ${version}, ${now.workstream}, ${now.slug}, (select m.user_id from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${personId}::uuid),
      ${now.way}, ${now.target}, ${now.until}::date, ${now.unit}, ${now.isPaused}, ${main?.id ?? null}, ${main?.days ?? null}, ${main?.meaning ?? null}, ${at}, ${at})
    on conflict (workspace_id, goal_id) do update set version = excluded.version, workstream = excluded.workstream, slug = excluded.slug, person_id = excluded.person_id, way = excluded.way, target = excluded.target,
      until = excluded.until, unit = excluded.unit, is_paused = excluded.is_paused, number_id = excluded.number_id, days = excluded.days, updated_at = excluded.updated_at,
      meaning = coalesce(excluded.meaning, case when ${IS_SAME(tx)} then g.meaning end),
      first_value = case when ${IS_SAME(tx)} then g.first_value end, value = case when ${IS_SAME(tx)} then g.value end, from_day = case when ${IS_SAME(tx)} then g.from_day end, to_day = case when ${IS_SAME(tx)} then g.to_day end,
      measured_at = case when ${IS_SAME(tx)} then g.measured_at end, message = case when ${IS_SAME(tx)} then g.message end
    where g.version <= excluded.version returning g.id`
  if (!row) return false
  await reportUse(tx, { part: 'goal', id: row.id, entries: [...new Set(now.numbers.map(({ id }) => id))].map((id) => ({ kind: 'number', id })), version: null, at })
  return true
}
const IS_SAME = (tx: OrgTx) => tx.fragment`(g.number_id is not distinct from excluded.number_id and g.days is not distinct from excluded.days and g.way = excluded.way
  and coalesce(excluded.meaning, g.meaning) is not distinct from coalesce(g.meaning, excluded.meaning))`

/** What came of a measurement of the goal's own number. One that is over meanwhile stays over. */
export async function goalMeasured(tx: OrgTx, { workspaceId, at }: Where, { goalId, version }: GoalTold, measured: Measured): Promise<void> {
  const value = 'value' in measured ? measured : null
  await tx.named('company_map.goal_measured')`
    update company_map_number_goals set updated_at = ${at}, message = ${'no' in measured ? measured.no.slice(0, 2_000) : null},
      value = case when ${value !== null} then ${value?.value ?? null}::text else value end, first_value = case when ${value !== null} then coalesce(first_value, ${value?.value ?? null}::text) else first_value end,
      from_day = case when ${value !== null} then ${value?.from ?? null}::date else from_day end, to_day = case when ${value !== null} then ${value?.to ?? null}::date else to_day end,
      measured_at = case when ${value !== null} then ${at} else measured_at end, meaning = coalesce(meaning, ${value?.meaning ?? null}::text)
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and goal_id = ${goalId} and version = ${version}`
}

interface GoalRow extends Pick<NumberGoal, 'id' | 'workspaceId' | 'workstream' | 'way' | 'target' | 'until' | 'unit' | 'isPaused' | 'days' | 'first' | 'value' | 'from' | 'to' | 'message' | 'person'> {
  slug: string
  measuredAt: Date | null
  meaning: string | null
}

/** The goals that this number is, in the workspaces in which this person may be. Whoever calls this looks whether they may ask for it, before it gives them anything. */
export async function goalsOfNumber(tx: OrgTx, userId: string, numberId: string, limit: number): Promise<NumberGoal[]> {
  const rows = await tx.named('company_map.goals_of_number')<GoalRow>`
    select g.id, g.workspace_id as "workspaceId", left(g.workstream, 300) as workstream, g.slug, g.way, g.target, g.until::text as until, g.unit, g.is_paused as "isPaused", g.days, g.first_value as first, g.value,
      g.from_day::text as "from", g.to_day::text as "to", g.measured_at as "measuredAt", g.message, g.meaning, (select left(coalesce(nullif(u.display_name, ''), u.primary_email::text), 300) from users u where u.id = g.person_id) as person
    from company_map_number_goals g join workspaces w on w.id = g.workspace_id
    where g.org_id = ${tx.orgId} and g.number_id = ${numberId} and w.desired_state <> 'deleted' and w.state not in ('deleting', 'deleted')
      and exists (select 1 from workspace_access a where a.workspace_id = g.workspace_id and a.user_id = ${userId})
    order by lower(g.workstream) collate "C", g.id limit ${limit}`
  const places = new Map<string, boolean>()
  for (const { workspaceId } of rows) if (!places.has(workspaceId)) places.set(workspaceId, (await placeFor(tx, workspaceId, userId)) !== null)
  const seen = rows.filter(({ workspaceId }) => places.get(workspaceId))
  const today = seen.length > 0 ? await meaningOf(tx, numberId) : null
  return seen.map(({ slug, meaning, measuredAt, ...goal }) => ({
    ...goal, path: goalPath({ workspaceId: goal.workspaceId, slug }), measuredAt: measuredAt && measuredAt.toISOString(), isOther: meaning !== null && today !== null && meaning !== today,
  }))
}

/** The workspace tells how a goal stands. */
export function registerNumberGoalSink(): () => void {
  return registerRunnerEventSink(['workstream_goal.number'], async (event, { tx, workspaceId }) => {
    await goalStands(tx, { workspaceId, personId: event.userId ?? null, at: new Date(event.at) }, event.data as GoalTold)
  })
}
