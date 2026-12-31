/**
 * One branch is in another one (BLD-9): what is written beside the version that holds both. The same for one that went directly (service.ts) and for a
 * pull request that somebody merged at the host (git/round.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditDetailsOf, AuditAction } from '../../audit/catalogue.ts'
import type { BranchActor, BranchEnv } from '../branches/service.ts'
import { changesArrived } from '../improve/service.ts'
import { keepVersions } from '../projects/sittings.ts'
import { bringApprovals, bringTheRest, type ApprovedWords } from './along.ts'
import { Branches, countAgain } from './branches.ts'
import type { Has, Point } from './history.ts'
import { tellWhoeverAsked } from './notices.ts'
import { endPromotion, findPromotion, putRequest, type PromotionRequest, type PromotionRow } from './store.ts'

export type RecordActor = Pick<BranchActor, 'audit' | 'meta'>

export function record<A extends AuditAction>(env: Pick<BranchEnv, 'audit'>, tx: OrgTx, actor: RecordActor, action: A, mainId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: mainId }, outcome: 'success', ...actor.meta, details }, tx)
}

export interface Arrived {
  id: string
  source: Point
  target: string
  /** The versions of the target that it came upon and that holds both. The same one: nothing changed. */
  before: number
  version: number
  paths: readonly string[]
  approvedBefore: readonly ApprovedWords[]
}

/** The caller holds the main project and the target, and has read `approvedBefore` before it saved the version. */
export async function settle(env: BranchEnv, tx: OrgTx, by: RecordActor & { userId: string | null }, mainId: string, { id, source, target, before, version, paths, approvedBefore }: Arrived): Promise<void> {
  const now = new Date(env.now())
  const { edges } = await Branches.of(tx, mainId)
  const since = new Date(Math.max(0, ...edges.filter(({ from, to }) => (from === source.branch && to === target) || (from === target && to === source.branch)).map(({ at }) => at.getTime())))
  await keepVersions(tx, source.branch, [source.version], 'branch')
  await keepVersions(tx, target, [before, version], 'branch')
  await endPromotion(tx, id, { state: 'done', before, version, changedCount: paths.length, approvedBefore }, { userId: by.userId, at: now })
  await tellWhoeverAsked(env, tx, by.userId, (await findPromotion(tx, mainId, id))!, 'came_in')
  const approvals = await bringApprovals(tx, source.branch, { id: target, version }, paths, now)
  const { cases } = await bringTheRest(env, tx, source.branch, target, since, now)
  await countAgain(tx, mainId, target)
  let has: Has | null = null
  await changesArrived(env, tx, by, target, version, async (branch) => (has ??= (await Branches.of(tx, mainId)).history.has({ branch: target, version })).get(branch) ?? 0)
  await record(env, tx, by, 'studio.promotion.done', mainId, { promotionId: id, from: source.branch, version: source.version, into: target, newVersion: version, changedFiles: paths.length, approvals, cases })
}

/** Everybody who said yes to it. */
export const yesOf = ({ answers }: Pick<PromotionRow, 'answers'>): string[] => answers.filter(({ said }) => said === 'yes').map(({ userId }) => userId)

/** It ended without coming in. What the host still has of it is closed by the job. */
export async function endWithout(env: BranchEnv, tx: OrgTx, by: RecordActor & { userId: string | null }, row: PromotionRow, state: 'closed' | 'withdrawn', request: PromotionRequest | null = row.request): Promise<void> {
  await endPromotion(tx, row.id, { state }, { userId: by.userId, at: new Date(env.now()) })
  await tellWhoeverAsked(env, tx, by.userId, row, state)
  if (request) await putRequest(tx, row.id, request)
  await record(env, tx, by, 'studio.promotion.ended', row.projectId, { promotionId: row.id, state })
}
