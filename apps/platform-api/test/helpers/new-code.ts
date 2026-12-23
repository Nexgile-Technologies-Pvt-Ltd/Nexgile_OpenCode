/** A folder of new code (RPO-8) written straight into its table, for the suites that need an id of one. */
import type { OrgTx } from '@nexgile/db'

export async function newCodeFolder(
  tx: OrgTx,
  f: { projectId: string; repositoryId: string; folder: string; files: readonly string[]; now: number; more?: number; leftOut?: { by: string; reason: string } },
): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(f.now)
  await tx.named('tests.new_code')`
    insert into uncovered_code (id, org_id, project_id, repository_id, folder, files, more_files, first_commit, first_seen_at, last_added_at, left_out_at, left_out_by, left_out_reason)
    values (${id}, ${tx.orgId}, ${f.projectId}, ${f.repositoryId}, ${f.folder}, (select array_agg(value) from jsonb_array_elements_text(${JSON.stringify(f.files)}::text::jsonb)), ${f.more ?? 0},
            ${'c'.repeat(40)}, ${at}, ${at}, ${f.leftOut ? at : null}, ${f.leftOut?.by ?? null}, ${f.leftOut?.reason ?? null})`
  return id
}
