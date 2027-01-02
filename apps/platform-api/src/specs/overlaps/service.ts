/**
 * **We have agreed** (IMP-6): a person who may edit the spec, and may see the other one, says how the two were settled.
 * The pair is quiet while the wordings of the shared rules are the ones it was said for (`agreed_key`). Either side may
 * change it or take it back.
 */
import type { OrgTx, SpecRow } from '@nexgile/db'
import type { AgreeOverlapBody, SpecOverlap } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { visibleProjectKeys } from '../project-requests/store.ts'
import { getSpecRow, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { openSpecs, overlapsOf, pairsOf } from './store.ts'

/** The projects of `ids` that the person may view. */
export const seenBy = (tx: OrgTx, userId: string) => async (ids: string[]): Promise<ReadonlySet<string>> => new Set((await visibleProjectKeys(tx, userId, ids)).keys())

export async function liveSpec(tx: OrgTx, specId: string): Promise<SpecRow> {
  const spec = await getSpecRow(tx, specId)
  if (!spec) throw new ApiError('not_found')
  return spec
}

/** `agreement` null takes back what was agreed. 404 for a pair that shares nothing any more, 403 while the person may not see the other spec. */
export async function setAgreement(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor & { userId: string }, ids: { specId: string; overlapId: string }, agreement: AgreeOverlapBody | null): Promise<{ spec: SpecRow; overlap: SpecOverlap }> {
  const spec = await liveSpec(tx, ids.specId)
  const read = async () => (await overlapsOf(tx, spec, seenBy(tx, actor.userId), ids.overlapId))[0]
  const [pair] = await pairsOf(tx, spec.id, { id: ids.overlapId, lock: true })
  const now = await read()
  if (!pair || !now) throw new ApiError('not_found')
  if (!now.other) throw new ApiError('forbidden', 'Someone who may see both specs has to say what was agreed.')
  if (agreement && agreement.key !== now.key) throw new ApiError('conflict', 'The wording of a shared rule changed meanwhile.', { details: { reason: 'wording_changed' } })
  if (agreement ? pair.agreedHow === agreement.how && pair.agreedKey === agreement.key : !pair.agreedAt) return { spec, overlap: now }
  if (agreement) refuseOverwriting({ how: pair.agreedHow }, { how: agreement.how }, agreement.was)
  await tx.named('specs.overlaps.agree')`
    update spec_overlaps set agreed_at = ${agreement ? new Date(ctx.now()) : null}::timestamptz, agreed_by = ${agreement ? actor.userId : null}::uuid,
      agreed_how = ${agreement?.how ?? null}::text, agreed_key = ${agreement?.key ?? null}::text, reopened_at = null
    where org_id = ${tx.orgId} and id = ${pair.id}`
  const other = (await openSpecs(tx, [pair.otherId])).get(pair.otherId)
  const after = await read()
  // one of the two specs, or its project, was taken away a moment ago
  if (!other || !after) throw new ApiError('not_found')
  const sides = [{ id: spec.id, projectId: spec.projectId, otherId: other.id }, ...(other.projectId === spec.projectId ? [] : [{ id: other.id, projectId: other.projectId, otherId: spec.id }])]
  for (const side of sides) {
    await recordSpecsEvent(tx, ctx, {
      projectId: side.projectId,
      verb: agreement ? 'specs.overlap.agreed' : 'specs.overlap.agreement_withdrawn',
      objectType: 'spec_overlap',
      objectId: pair.id,
      specId: side.id,
      ...eventActor(actor),
      data: { project_id: side.projectId, spec_id: side.id, other_spec_id: side.otherId },
      meta: actor.meta,
    })
  }
  return { spec, overlap: after }
}
