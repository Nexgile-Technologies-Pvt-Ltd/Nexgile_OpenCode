/**
 * What stays because of a signature (SGN-11): the spec, the API contracts and the project it was given in are not purged
 * (`specs.purge`, ../jobs.ts), however long ago somebody deleted them, and a release that holds a signed approval is not
 * deleted. Only the deletion of the organisation takes signatures with it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'

type Sql = Pick<OrgTx, 'fragment'>

/** Conditions of the purge, over a project `p`, a spec `s` and a document `d`. */
export const signedProject = (tx: Sql) => tx.fragment`exists (select 1 from approval_signatures g where g.org_id = p.org_id and g.project_id = p.id)`
export const signedSpec = (tx: Sql) => tx.fragment`exists (select 1 from approval_signatures g where g.org_id = s.org_id and g.spec_id = s.id)`
export const signedContract = (tx: Sql) =>
  tx.fragment`(d.spec_id is not null and exists (select 1 from approval_signatures g where g.org_id = d.org_id and g.spec_id = d.spec_id and g.contracts @> jsonb_build_array(jsonb_build_object('documentId', d.id::text))))`

/** Whether something was signed in the project, so that it stays stored. */
export async function isSignedIn(tx: OrgTx, projectId: string): Promise<boolean> {
  const signed = await tx.named('specs.signatures.of_project')`select 1 from approval_signatures where org_id = ${tx.orgId} and project_id = ${projectId} limit 1`
  return signed.length > 0
}

/** A guard of `deleteRelease`: 409 `release_signed` when one of the approvals the release holds is signed. */
export async function keepSignedRelease(tx: OrgTx, release: { id: string }): Promise<void> {
  const [signed] = await tx.named('specs.signatures.of_release')`
    select 1 from spec_release_approvals r join approval_signatures g on g.org_id = r.org_id and g.approval_id = r.approval_id where r.org_id = ${tx.orgId} and r.release_id = ${release.id} limit 1`
  if (signed) throw new ApiError('release_signed')
}

const FORGET_AFTER_MS = 86_400_000

/** Deletes the requests to sign that ended a day ago: they name a person and what they were about to sign. */
export async function forgetRequests(db: Db, nowMs: number): Promise<number> {
  const rows = await db.system('retention.sweep', (tx) => tx.named('specs.signing.forget')`delete from approval_signing_requests where expires_at < ${new Date(nowMs - FORGET_AFTER_MS)} returning id`, { name: 'specs.signing.forget' })
  return rows.length
}
