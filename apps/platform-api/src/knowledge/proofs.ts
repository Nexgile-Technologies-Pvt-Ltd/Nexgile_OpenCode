/**
 * JSY-5: knowledge files that prove what a person took over into a document's history (`spec_past_versions`,
 * specs/past-versions/store.ts). Such a file is not deleted, and the version of it that is the proof is not cleaned up,
 * so that the original stays as it was. A person's decision to hide the personal data in a file still replaces it; the
 * entry keeps the name and the sum the file had.
 */
import type { OrgTx } from '@nexgile/db'

/** How many entries these files prove; while there is one, the file is not deleted. */
export async function provenBy(tx: OrgTx, fileIds: readonly string[]): Promise<number> {
  const [row] = await tx.named('specs.past_versions.proven_by')<{ n: number }>`
    select count(*)::int as n from spec_past_versions where org_id = ${tx.orgId} and proof_file_id = any(${`{${fileIds.join(',')}}`}::uuid[]) and state = 'taken_over'`
  return row?.n ?? 0
}

/** The versions of a file that prove an entry: no cleaning takes them. */
export async function provenVersions(tx: OrgTx, fileId: string): Promise<Set<number>> {
  const rows = await tx.named('specs.past_versions.proven_versions')<{ version: number }>`
    select distinct proof_file_version as version from spec_past_versions where org_id = ${tx.orgId} and proof_file_id = ${fileId} and state = 'taken_over'`
  return new Set(rows.map((r) => r.version))
}

/** What is only proposed goes with its file. */
export async function forgetProposalsOf(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('specs.past_versions.forget_proposals')`delete from spec_past_versions where org_id = ${tx.orgId} and proof_file_id = ${fileId} and state = 'proposed'`
}
