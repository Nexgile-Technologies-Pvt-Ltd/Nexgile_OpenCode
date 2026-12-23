/** Two open specs that change the same feature (IMP-6), without the job that finds them: for the role matrix and the isolation suite. */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { createSpec, type SpecsChangeActor, type SpecsContext } from '../../src/specs/store.ts'

/** The key of a pair that shares no rule: an area, which has no wording that could change. */
export const AREA_KEY = createHash('sha256').update('[]').digest('hex')

export async function anOverlap(
  tx: OrgTx,
  sctx: SpecsContext,
  owner: SpecsChangeActor,
  at: { projectId: string; specId: string; featureId: string; agreedHow?: string },
): Promise<{ overlapId: string; otherId: string }> {
  const { spec } = await createSpec(tx, sctx, owner, at.projectId, { name: 'The other one', type: 'feature', flow: 'quick' })
  await tx.named('tests.overlap_feature')`
    insert into spec_feature_links (org_id, project_id, spec_id, document_id, created_by) values (${tx.orgId}, ${at.projectId}, ${spec.id}, ${at.featureId}, ${owner.userId})`
  const id = Bun.randomUUIDv7()
  const how = at.agreedHow ?? null
  await tx.named('tests.overlap')`
    insert into spec_overlaps (id, org_id, spec_a, spec_b, level, agreed_at, agreed_by, agreed_how, agreed_key)
    values (${id}, ${tx.orgId}, least(${at.specId}::uuid, ${spec.id}::uuid), greatest(${at.specId}::uuid, ${spec.id}::uuid), 'area',
            case when ${how}::text is null then null else now() end, case when ${how}::text is null then null else ${owner.userId}::uuid end, ${how}, case when ${how}::text is null then null else ${AREA_KEY} end)`
  return { overlapId: id, otherId: spec.id }
}
