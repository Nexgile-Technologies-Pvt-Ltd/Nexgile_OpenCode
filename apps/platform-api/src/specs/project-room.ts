/**
 * BIG-1: how much room a project has left for features and designs, and how long it lasts (docs/specs/features.md, "Limits").
 * `checkRoom` (project-docs.ts) refuses what does not fit; this says it before.
 *
 * - The pages of features and of the design say it once nine tenths are used (`shortRoom`), to everybody who sees the whole
 *   project. Somebody with a part of it is told nothing: the numbers say how many others there are.
 * - A run says it before it starts, when what it will propose cannot all fit (`runRoom`).
 */
import type { OrgTx } from '@nexgile/db'
import { isRoomShort, ROOM_WEEKS_MAX, roomLeft, type ProjectRoom, type RecoveryRun, type RoomLeft } from '@nexgile/platform-client'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { MAX_DESIGN_DOCS_PER_PROJECT } from '@nexgile/spec-model/project-docs'
import { effectiveAccess, findLiveProject } from './authz.ts'

const WEEK_MS = 7 * 86_400_000
const WEEKS = 4

/**
 * In how many weeks `left` more are there, by how many came in each of the last weeks and still are. The middle of the weeks
 * counts, so that one large import, or one week away, does not say that the product grows like that. Null: not within a year.
 */
export function weeksLeft(perWeek: readonly number[], left: number): number | null {
  const sorted = perWeek.toSorted((a, b) => a - b)
  const middle = (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.ceil((sorted.length - 1) / 2)]!) / 2
  if (left <= 0 || middle <= 0) return null
  const weeks = Math.max(1, Math.round(left / middle))
  return weeks > ROOM_WEEKS_MAX ? null : weeks
}

const MAX = { feature: MAX_FEATURES_PER_PROJECT, system_design: MAX_DESIGN_DOCS_PER_PROJECT } as const

/** How many features and designs the project has, as `documentCounts` counts them, and in how many weeks no more fit. */
export async function projectRoom(tx: OrgTx, projectId: string, now: number): Promise<ProjectRoom> {
  const rows = await tx.named('specs.project_room')<{ kind: keyof typeof MAX; weeksAgo: number | null; n: number }>`
    select kind, case when created_at > ${new Date(now - WEEKS * WEEK_MS)} then greatest(0, floor(extract(epoch from (${new Date(now)}::timestamptz - created_at)) / ${WEEK_MS / 1000}))::int end as "weeksAgo", count(*)::int as n
    from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind in ('feature', 'system_design') and deleted_at is null and (kind <> 'feature' or retired_at is null)
    group by 1, 2`
  const of = (kind: keyof typeof MAX): RoomLeft => {
    const mine = rows.filter((r) => r.kind === kind)
    const used = mine.reduce((sum, r) => sum + r.n, 0)
    const max = MAX[kind]
    return { used, max, weeksLeft: weeksLeft(Array.from({ length: WEEKS }, (_, week) => mine.find((r) => r.weeksAgo === week)?.n ?? 0), max - used) }
  }
  return { features: of('feature'), designs: of('system_design') }
}

/**
 * The room of one kind once little of it is left, for a person who sees the whole project; else undefined. `used`: how many of
 * that kind the caller read already, which saves the questions in nearly every project; null when it did not count them.
 */
export async function shortRoom(tx: OrgTx, projectId: string, userId: string, kind: keyof ProjectRoom, used: number | null, now: number): Promise<RoomLeft | undefined> {
  if (used !== null && !isRoomShort({ used, max: kind === 'features' ? MAX.feature : MAX.system_design })) return undefined
  const room = (await projectRoom(tx, projectId, now))[kind]
  if (!isRoomShort(room)) return undefined
  const project = await findLiveProject(tx, projectId)
  return project && !(await effectiveAccess(tx, { userId }, project)).areas ? room : undefined
}

/** What does not fit of a run that goes through `areas` more areas, each of which proposes one feature or more; null when all of it may. */
export async function runRoom(tx: OrgTx, projectId: string, run: { areas: number; uncreated: { features: number; designs: number } }, now: number): Promise<RecoveryRun['room']> {
  const { areas, uncreated } = run
  if (areas + uncreated.features + uncreated.designs === 0) return null
  const room = await projectRoom(tx, projectId, now)
  const [features, designs] = [roomLeft(room.features), roomLeft(room.designs)]
  const fits = areas + uncreated.features <= features && uncreated.designs <= designs
  return fits ? null : { features, designs, waitingFeatures: uncreated.features, waitingDesigns: uncreated.designs, areas }
}
