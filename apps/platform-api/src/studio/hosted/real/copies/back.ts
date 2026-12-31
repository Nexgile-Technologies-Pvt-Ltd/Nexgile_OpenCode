/**
 * A copy in the place of a hosted Runtime (RDY-7).
 *
 * - **Because people want it.** They looked at it beside the Runtime (beside.ts), and an Owner said that it takes its place. The Runtime stops, and writes down what it did outside after the moment of the copy. Its machine ends with everything
 *   copied, so that also this can be undone. The next machine gets the volume of the copy.
 * - **Because the volume is lost.** The machine says that there is no database on it, or that PostgreSQL does not begin with it. Then nobody is asked: the newest copy comes back on a new volume, with everything that was copied after it. When
 *   that one cannot be used, the ones before it are tried.
 *
 * In both cases the volume of before stays for a week, and no action leaves the Runtime before an operator of the customer has opened each area (docs/agents/restore.md).
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_HOSTED_COPIES as C } from '@nexgile/platform-client'
import { askState, type HostedMachineAt, type HostedState, writeDone } from '../call.ts'
import { openDoorKey } from '../keys.ts'
import type { HostedRow } from '../store.ts'
import { HOSTED_ACTOR } from '../who.ts'
import type { StepOf } from './keep.ts'
import { beginOf, changeRestore, endRestore, insertRestore, listCopies, listOpenRestores, type RestoreRow } from './store.ts'
import { tellOperators, tellPeople } from './tell.ts'
import { waysAfterLoss } from './time.ts'

const MINUTE = 60_000
const DAY = 86_400_000
/** So long the Runtime of now is asked for what it did. Without an answer nobody knows it, and the copy takes its place all the same. */
const ASK_MS = 2 * MINUTE
/** Failures within this time are of one loss. */
const ONE_LOSS_MS = 7 * DAY
/** When no copy led back. */
const AGAIN_MS = 60 * MINUTE

/** The Runtime has stopped for it (`isPaused`). True: what it did after the moment is written down, or nobody will know it. */
export async function readyToMove({ env, inOrg, place }: StepOf, row: HostedRow, one: RestoreRow): Promise<boolean> {
  if (one.result?.doneSince !== undefined || !row.machineId || !row.machineUrl) return true
  const door = await inOrg('door', (tx) => openDoorKey(env, tx, row.machineId!, row.door!))
  const at: HostedMachineAt = { url: row.machineUrl, door }
  const said = await askState(place.calls, at)
  const isPaused = said !== null && said.generation >= row.generation && !said.answers
  const count = isPaused ? await writeDone(place.calls, at, one.id, one.moment!) : null
  if (count === null && env.now() - row.stateAt.getTime() < ASK_MS) return false
  await inOrg('done_since', (tx) => changeRestore(tx, one, 'done_since', tx.fragment`result = coalesce(result, '{}'::jsonb) || ${JSON.stringify({ doneSince: count })}::text::jsonb`))
  return true
}

/** Both machines are gone. From now on the volume of the copy is that of the Runtime. */
export async function move({ env, inOrg, change }: StepOf, row: HostedRow, one: RestoreRow): Promise<HostedRow> {
  const until = new Date(env.now() + C.oldDays * DAY)
  return inOrg('moves', async (tx) => {
    await changeRestore(tx, one, 'moves', tx.fragment`old_space = ${row.spaceId}, old_space_until = ${until}, machine_id = null, machine_ref = null, machine_url = null, door_encrypted = null`)
    return change(tx, row, 'set_space', tx.fragment`space_id = ${one.id}, begins = ${JSON.stringify(beginOf(one))}::text::jsonb, generation = generation + 1`)
  })
}

/**
 * Its machine cannot begin with its volume. `said`: null when that was so before. False: there is nothing to come back from now. The operators hear of it, and it is tried again each hour, because the second place can have been away.
 */
export async function comeBack({ env, inOrg, change, orgId }: StepOf, row: HostedRow, said: HostedState | null): Promise<boolean> {
  const now = new Date(env.now())
  const id = Bun.randomUUIDv7()
  return inOrg('comes_back', async (tx) => {
    const [using] = (await listOpenRestores(tx, row.id)).filter(({ state }) => state === 'using')
    if (using) {
      await endRestore(tx, using, 'failed', now, { problem: 'copy' })
      if (using.oldSpace) await changeRestore(tx, { id: using.id, state: 'failed' }, 'hands_over', tx.fragment`old_space = null, old_space_until = null`)
    }
    if (using?.kind === 'asked' && using.oldSpace) {
      // people chose this copy. What they had before is still there
      await tellPeople(tx, env, using.askedBy, { type: 'studio.hosted.restore', payload: { hostedId: row.id, what: 'failed', moment: using.moment?.toISOString() ?? null, name: null } }, `${using.id}:failed`)
      await tellOperators(tx, env, row, { what: 'not_restored', problem: 'copy' }, using.id)
      await change(tx, row, 'set_space', tx.fragment`space_id = ${using.oldSpace}, begins = null, generation = generation + 1, problem = null, tries = 0`)
      return true
    }
    const [before] = await tx.named('studio.hosted.lost_failed')<{ failed: number; last: Date | null }>`
      select count(*)::int as failed, max(ended_at) as last from studio_hosted_restores where org_id = ${tx.orgId} and hosted_id = ${row.id} and kind = 'lost' and state = 'failed'
        and ended_at > coalesce((select max(ended_at) from studio_hosted_restores where org_id = ${tx.orgId} and hosted_id = ${row.id} and kind = 'lost' and state = 'done'), ${new Date(now.getTime() - ONE_LOSS_MS)})`
    const { failed, last } = before!
    const ways = waysAfterLoss(id, await listCopies(tx, row.id))
    // each way was tried, and none led back
    const isRound = failed > 0 && failed % ways.length === 0
    if (isRound && said === null && now.getTime() - last!.getTime() < AGAIN_MS) return false
    const begin = isRound && said !== null ? null : (ways[failed % ways.length] ?? null)
    if (said) env.logger.error('The volume of a hosted Runtime cannot be used', { event: 'studio_hosted_lost', hosted_id: row.id, org_id: orgId, reason: said.lost ?? 'copy', failed, has_copy: begin !== null })
    await tellOperators(tx, env, row, { what: begin ? 'lost' : 'lost_for_good', problem: said?.lost ?? null }, `${row.id}:${begin ? 'lost' : 'lost_for_good'}:${now.toISOString().slice(0, 10)}`)
    if (!begin) return false
    await insertRestore(tx, { id, hostedId: row.id, kind: 'lost', state: 'using', begin, image: row.image, oldSpace: { id: using?.oldSpace ?? row.spaceId, until: new Date(now.getTime() + C.oldDays * DAY) } }, now)
    await change(tx, row, 'set_space', tx.fragment`space_id = ${id}, begins = ${JSON.stringify(begin)}::text::jsonb, generation = generation + 1, problem = null, tries = 0`)
    return true
  })
}

/** How far it is, for the page. */
export async function hearBack({ inOrg }: StepOf, one: RestoreRow, { brought }: HostedState): Promise<void> {
  if (brought?.id !== one.id || brought.state === 'failed') return
  const moment = brought.at ? new Date(brought.at) : null
  if (brought.phase === one.phase && Math.floor(brought.done) === one.done && Math.floor(brought.all) === one.whole && moment?.getTime() === one.moment?.getTime()) return
  await inOrg('back_far', (tx) => changeRestore(tx, one, 'far', tx.fragment`phase = ${brought.phase}, done = ${Math.floor(brought.done)}, whole = ${Math.floor(brought.all)}, moment = coalesce(${moment}, moment)`))
}

/** In the transaction in which the Runtime is ready with it. */
export async function setBack(tx: OrgTx, { env, orgId, change }: Pick<StepOf, 'env' | 'orgId' | 'change'>, row: HostedRow, one: RestoreRow, { brought }: HostedState): Promise<HostedRow> {
  const at = new Date(env.now())
  const moment = one.moment ?? (brought?.at ? new Date(brought.at) : null)
  await endRestore(tx, one, 'done', at, { by: one.endedBy, result: { ...one.result, ms: at.getTime() - (one.kind === 'lost' ? one.askedAt : row.stateAt).getTime(), filesBack: brought?.files ?? null } })
  if (moment) await tx.named('studio.hosted.restore_moment')`update studio_hosted_restores set moment = ${moment} where org_id = ${tx.orgId} and id = ${one.id}`
  await env.audit.record({ orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.restored', target: { type: 'studio_hosted', id: row.id }, outcome: 'success', details: { restoreId: one.id, why: one.kind === 'asked' ? 'asked' : 'lost', moment: moment?.toISOString() ?? null } }, tx)
  await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.restore', payload: { hostedId: row.id, what: one.kind === 'lost' ? 'came_back' : 'used', moment: moment?.toISOString() ?? null, name: null } }, `${one.id}:done`)
  return change(tx, row, 'has_begun', tx.fragment`begins = null`)
}
