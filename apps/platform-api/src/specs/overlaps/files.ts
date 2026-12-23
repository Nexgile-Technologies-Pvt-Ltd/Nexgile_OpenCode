/** The files that a spec's design names under **Modules and Files** (IMP-6, `spec_design_files`), with the repository each is in. */
import type { OrgTx } from '@nexgile/db'
import { filesOfDesign } from '@nexgile/spec-model/spec-overlaps'
import { connectionsByName } from '../design-docs/link-repository.ts'

interface FileRow {
  position: number
  named: string | null
  repositoryId: string | null
  path: string
}

/** Reads the design again, and notes at `at` that it was read once; true when its files, or where they are, changed. */
export async function readDesignFiles(tx: OrgTx, spec: { id: string; projectId: string }, at: Date): Promise<boolean> {
  const [design] = await tx.named('specs.overlaps.design')<{ markdown: string }>`
    select markdown from spec_documents where org_id = ${tx.orgId} and spec_id = ${spec.id} and kind = 'design' and deleted_at is null`
  await tx.named('specs.overlaps.design_read')`update specs set design_files_at = ${at} where org_id = ${tx.orgId} and id = ${spec.id} and design_files_at is null`
  const files = design ? filesOfDesign(design.markdown) : []
  const named = await repositoriesByName(tx, spec.projectId, [...new Set(files.flatMap((f) => (f.repository ? [f.repository] : [])))])
  const own = files.some((f) => !f.repository) ? await ownRepository(tx, spec.projectId) : null
  const rows = files.map((f, position): FileRow => ({ position, named: f.repository, repositoryId: f.repository ? (named.get(f.repository.toLowerCase()) ?? null) : own, path: f.path }))
  const before = await tx.named('specs.overlaps.design_files')<FileRow>`
    select position, named_repository as named, git_repository_id as "repositoryId", path from spec_design_files where org_id = ${tx.orgId} and spec_id = ${spec.id} order by position`
  const same = (a: FileRow, b: FileRow | undefined) => b !== undefined && a.path === b.path && a.named === b.named && a.repositoryId === b.repositoryId
  if (before.length === rows.length && rows.every((r, i) => same(r, before[i]))) return false
  await tx.named('specs.overlaps.design_files_clear')`delete from spec_design_files where org_id = ${tx.orgId} and spec_id = ${spec.id}`
  if (rows.length > 0) {
    await tx.named('specs.overlaps.design_files_write')`
      insert into spec_design_files (org_id, project_id, spec_id, position, named_repository, git_repository_id, path)
      select ${tx.orgId}, ${spec.projectId}, ${spec.id}, r.position, r.named, r."repositoryId", r.path
      from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as r(position int, named text, "repositoryId" uuid, path text)`
  }
  return true
}

/** The repository a design's paths without a name are in: the project's first connected one, as for its links. */
async function ownRepository(tx: OrgTx, projectId: string): Promise<string | null> {
  const [row] = await tx.named('specs.overlaps.own_repository')<{ id: string }>`
    select git_repository_id as id from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at, id limit 1`
  return row?.id ?? null
}

async function repositoriesByName(tx: OrgTx, projectId: string, names: readonly string[]): Promise<Map<string, string>> {
  const connections = await connectionsByName(tx, projectId, names)
  if (connections.size === 0) return new Map()
  const rows = await tx.named('specs.overlaps.connected')<{ id: string; repositoryId: string }>`
    select id, git_repository_id as "repositoryId" from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId}`
  const repositoryOf = new Map(rows.map((r) => [r.id, r.repositoryId]))
  return new Map([...connections].flatMap(([name, id]) => (repositoryOf.has(id) ? [[name, repositoryOf.get(id)!] as const] : [])))
}
