/** Conversations that go on with the release of today, because their agent was stopped and repaired (#2215, docs/agents/stops.md#conversations). */
import { moveAskedTask } from './a2a-tasks.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { StopRow } from './stops.ts'

type Covers = Pick<StopRow, 'id' | 'covers' | 'target'>

/**
 * Open conversations whose next message a release answers that is not the active one of its package. Of a stop of an agent, a workflow, a release or the area, all that it
 * covers; of any other, those of which a message waits at it.
 */
function oldTalksOf(tx: AreaTx, { id, covers, target }: Covers) {
  const which = partOf(tx)
  const covered =
    covers === 'area' || covers === 'runtime' ? which`true`
    : covers === 'agent' ? which`c.agent = ${target}`
    : covers === 'workflow' ? which`'chat:' || c.agent = ${target}`
    : covers === 'release' ? which`c.release_id = ${target}`
    : which`exists (select 1 from stopped_runs w join conversation_turns t on t.area_id = w.area_id and t.run_id = w.run_id where w.area_id = c.area_id and w.stop_id = ${id} and w.told_at is null and t.conversation_id = c.id)`
  return which`c.area_id = ${tx.area} and c.state = 'open' and not c.moves_on and ${covered}
    and exists (select 1 from active_releases a where a.area_id = c.area_id and a.package = c.package and a.release_id <> c.release_id)`
}

/** How many, and of which packages. */
export async function countOldTalks(tx: AreaTx, stop: Covers): Promise<{ oldTalks: number; talkPackages: string[] }> {
  const rows = all(await sqlOf(tx)<{ package: string; n: number }>`select c.package, count(*)::int as n from conversations c where ${oldTalksOf(tx, stop)} group by c.package order by c.package`)
  return { oldTalks: rows.reduce((sum, { n }) => sum + n, 0), talkPackages: rows.map((row) => row.package) }
}

/** From now on the release of today answers in them. Gives how many. */
export async function letTalksMoveOn(tx: AreaTx, stop: Covers): Promise<number> {
  const sql = sqlOf(tx)
  // in one order, as whoever deletes many of them does
  const ids = (await sql<{ id: string }>`select c.id from conversations c where ${oldTalksOf(tx, stop)} order by c.id for update`).map(({ id }) => id)
  if (ids.length > 0) await sql`update conversations set moves_on = true where area_id = ${tx.area} and id = any(${ids})`
  return ids.length
}

/** Something was changed for this message already, or a person was asked about it. So nobody asks it a second time. */
export async function hasChangedSomething(tx: AreaTx, runId: string): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 where exists (select 1 from action_attempts where area_id = ${tx.area} and run_id = ${runId}) or exists (select 1 from approvals where area_id = ${tx.area} and run_id = ${runId})
      or exists (select 1 from questions where area_id = ${tx.area} and run_id = ${runId}) or exists (select 1 from conversation_sheets where area_id = ${tx.area} and run_id = ${runId} and made_by = 'agent')`).length > 0
}

/** Another run answers this message from now on, with another release. Its files come along. False: it was answered or stopped meanwhile. */
export async function giveTurnTo(tx: AreaTx, { from, to, said, release, at }: { from: string; to: string; said: Uint8Array; release: { id: string; keepMs: number }; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  const turn = one(await sql<{ conversationId: string }>`
    update conversation_turns set run_id = ${to}, said = ${said}, is_newer = true where area_id = ${tx.area} and run_id = ${from} and answered is null and stopped_at is null returning conversation_id as "conversationId"`)
  if (!turn) return false
  await moveAskedTask(tx, { from, to })
  await sql`update files set run_id = ${to} where area_id = ${tx.area} and run_id = ${from}`
  // no longer than whoever wrote has read when they began
  await sql`
    update conversations set release_id = ${release.id}, release_since = ${at}, moves_on = false, keep_ms = least(keep_ms, ${release.keepMs}::bigint) where area_id = ${tx.area} and id = ${turn.conversationId}`
  return true
}
