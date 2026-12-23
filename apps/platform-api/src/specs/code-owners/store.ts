/** RPO-12: the rows of the code owners: each repository's CODEOWNERS file as it was read last, and who its owners are here. */
import type { OrgTx } from '@nexgile/db'
import { uuidArray } from '../work-items/rules.ts'

/** The file of one repository. `path` null: it has none; `content` null with a path: it is too large. */
export interface OwnersFileRow {
  repositoryId: string
  commitSha: string
  path: string | null
  blobSha: string | null
  readAt: Date
}

const FILE = (tx: OrgTx) => tx.fragment`f.repository_id as "repositoryId", f.commit_sha as "commitSha", f.path, f.blob_sha as "blobSha", f.read_at as "readAt"`

export async function readFile(tx: OrgTx, repositoryId: string): Promise<OwnersFileRow | null> {
  const [row] = await tx.named('specs.code_owners.file')<OwnersFileRow>`select ${FILE(tx)} from spec_code_owner_files f where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId}`
  return row ?? null
}

export async function readFiles(tx: OrgTx, projectId: string): Promise<OwnersFileRow[]> {
  return tx.named('specs.code_owners.files')<OwnersFileRow>`select ${FILE(tx)} from spec_code_owner_files f where f.org_id = ${tx.orgId} and f.project_id = ${projectId}`
}

/** What these files say, by their blob: only of those that are not known yet, for one can be a megabyte. */
export async function readContents(tx: OrgTx, repositoryIds: readonly string[]): Promise<Array<{ repositoryId: string; content: string | null }>> {
  if (repositoryIds.length === 0) return []
  return tx.named('specs.code_owners.contents')<{ repositoryId: string; content: string | null }>`
    select repository_id as "repositoryId", content from spec_code_owner_files where org_id = ${tx.orgId} and repository_id = any(${uuidArray(repositoryIds)}::uuid[])`
}

/** Writes what was read, unless the repository was disconnected meanwhile. `content` undefined: the same text as before. */
export async function writeFile(tx: OrgTx, row: OwnersFileRow, content: string | null | undefined): Promise<void> {
  if (content === undefined) {
    await tx.named('specs.code_owners.file_seen')`
      update spec_code_owner_files set commit_sha = ${row.commitSha}, read_at = ${row.readAt} where org_id = ${tx.orgId} and repository_id = ${row.repositoryId}`
    return
  }
  await tx.named('specs.code_owners.file_write')`
    insert into spec_code_owner_files (org_id, project_id, repository_id, commit_sha, path, blob_sha, content, read_at)
    select r.org_id, r.project_id, r.id, ${row.commitSha}, ${row.path}, ${row.blobSha}, ${content}, ${row.readAt} from spec_project_repositories r where r.org_id = ${tx.orgId} and r.id = ${row.repositoryId}
    on conflict (org_id, repository_id) do update set commit_sha = excluded.commit_sha, path = excluded.path, blob_sha = excluded.blob_sha, content = excluded.content, read_at = excluded.read_at`
}

/** The people whom somebody chose, by the owner's name in lower case. */
export async function readChosen(tx: OrgTx, projectId: string): Promise<Map<string, string[]>> {
  const rows = await tx.named('specs.code_owners.people')<{ owner: string; userId: string }>`
    select owner, user_id as "userId" from spec_code_owner_people where org_id = ${tx.orgId} and project_id = ${projectId} order by owner, set_at, user_id`
  const out = new Map<string, string[]>()
  for (const { owner, userId } of rows) out.set(owner, [...(out.get(owner) ?? []), userId])
  return out
}

/** The people of one owner, in place of those before. */
export async function writeChosen(tx: OrgTx, projectId: string, owner: string, userIds: readonly string[], setBy: string, at: Date): Promise<void> {
  await tx.named('specs.code_owners.people_clear')`
    delete from spec_code_owner_people where org_id = ${tx.orgId} and project_id = ${projectId} and owner = ${owner} and not (user_id = any(${uuidArray(userIds)}::uuid[]))`
  if (userIds.length === 0) return
  await tx.named('specs.code_owners.people_write')`
    insert into spec_code_owner_people (org_id, project_id, owner, user_id, set_by, set_at)
    select ${tx.orgId}, ${projectId}, ${owner}, w.id, ${setBy}, ${at} from unnest(${uuidArray(userIds)}::uuid[]) as w(id)
    on conflict (org_id, project_id, owner, user_id) do nothing`
}

/** Somebody left the organisation: they are nobody's owner in it any more. */
export async function forgetPerson(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('specs.code_owners.people_forget')`delete from spec_code_owner_people where org_id = ${tx.orgId} and user_id = ${userId}`
}
