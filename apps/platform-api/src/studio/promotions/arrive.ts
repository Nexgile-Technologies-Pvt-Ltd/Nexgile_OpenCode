/**
 * One branch is in another one (BLD-9): what is written beside the version that holds both. The same for one that went directly (service.ts) and for a
 * pull request that somebody merged at the host (git/round.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditDetailsOf, AuditAction } from '../../audit/catalogue.ts'
import { mayReleaseProject } from '../branches/check.ts'
import type { BranchActor, BranchEnv } from '../branches/service.ts'
import { keepVersions } from '../projects/sittings.ts'
import { bringApprovals, bringTheRest, type ApprovedWords } from './along.ts'
import { Branches, countAgain } from './branches.ts'
import type { Point } from './history.ts'
import { endPromotion, putRequest, type PromotionRequest, type PromotionRow } from './store.ts'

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
  const approvals = await bringApprovals(tx, source.branch, { id: target, version }, paths, now)
  const { cases } = await bringTheRest(env, tx, source.branch, target, since, now)
  await countAgain(tx, mainId, target)
  await record(env, tx, by, 'studio.promotion.done', mainId, { promotionId: id, from: source.branch, version: source.version, into: target, newVersion: version, changedFiles: paths.length, approvals, cases })
}

/**
 * Who lets it into the target: whoever asked for it, when they may release the project, or whoever said yes and may release it still. `also`: a person who
 * merged it at the host with an account that is linked with theirs here.
 */
export async function letInBy(tx: OrgTx, { targetId, askedBy, answers }: Pick<PromotionRow, 'targetId' | 'askedBy' | 'answers'>, also: string | null = null): Promise<string | null> {
  for (const id of [askedBy, ...answers.filter(({ said }) => said === 'yes').map(({ userId }) => userId), also]) if (id !== null && (await mayReleaseProject(tx, targetId, id))) return id
  return null
}

/** It ended without coming in. What the host still has of it is closed by the job. */
export async function endWithout(env: BranchEnv, tx: OrgTx, by: RecordActor & { userId: string | null }, row: PromotionRow, state: 'closed' | 'withdrawn', request: PromotionRequest | null = row.request): Promise<void> {
  await endPromotion(tx, row.id, { state }, { userId: by.userId, at: new Date(env.now()) })
  if (request) await putRequest(tx, row.id, request)
  await record(env, tx, by, 'studio.promotion.ended', row.projectId, { promotionId: row.id, state })
}
