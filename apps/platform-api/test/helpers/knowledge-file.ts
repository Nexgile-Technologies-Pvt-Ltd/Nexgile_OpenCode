/** A converted knowledge file as rows, for tests that quote its words (TRC-1): no object store and no converter runs. */
import type { SQL } from 'bun'

export interface KnowledgeFileRows {
  orgId: string
  /** Null: a file of the organisation. */
  projectId: string | null
  name: string
  createdBy: string
  /** The text of the current version, by the headings above each piece. */
  chunks: ReadonlyArray<{ path: string[]; text: string }>
  /** The versions there are, the current one last (by default version 1, uploaded now); `sha256` of its bytes (zeros by default). */
  versions?: ReadonlyArray<{ version: number; uploadedAt?: Date; sha256?: string }>
  /** Markdown by default. */
  contentType?: string
}

/** Adds the file with its versions and the pieces of the current one; answers its id. */
export async function addKnowledgeFile(sql: SQL, f: KnowledgeFileRows): Promise<string> {
  const id = crypto.randomUUID()
  const versions = f.versions ?? [{ version: 1 }]
  const current = versions[versions.length - 1]!.version
  await sql`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, created_at)
    values (${id}, ${f.orgId}, ${f.projectId}, ${f.name}, 'file', ${current}, 'ready', ${f.createdBy}, ${versions[0]!.uploadedAt ?? new Date()})`
  for (const v of versions) {
    const objectId = crypto.randomUUID()
    await sql`
      insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
      values (${objectId}, ${f.orgId}, 'knowledge', 'objects', ${`orgs/${f.orgId}/knowledge/${objectId}`}, ${`knowledge_file:${id}`}, ${f.name}, ${f.contentType ?? 'text/markdown'}, 10, decode(${'0'.repeat(64)}, 'hex'), 'ready', ${f.createdBy}, now())`
    await sql`
      insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by, uploaded_at)
      values (${f.orgId}, ${id}, ${v.version}, ${objectId}, ${f.contentType ?? 'text/markdown'}, 10, ${v.sha256 ?? '0'.repeat(64)}, ${f.createdBy}, ${v.uploadedAt ?? new Date()})`
  }
  for (const [i, c] of f.chunks.entries()) {
    await sql`
      insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
      values (${f.orgId}, ${id}, ${current}, ${f.projectId}, ${i}, (select coalesce(array_agg(v), '{}') from jsonb_array_elements_text((${{ v: c.path }}::jsonb) -> 'v') as t(v)), ${c.path.join(' > ')}, ${c.text})`
  }
  return id
}

/** Makes the file a copy that only these people may open at its source (SRC-6). */
export async function readByOnly(sql: SQL, { orgId, projectId, fileId, people }: { orgId: string; projectId: string | null; fileId: string; people: readonly string[] }): Promise<void> {
  const [sourceId, listId] = [crypto.randomUUID(), crypto.randomUUID()]
  await sql`insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule) values (${sourceId}, ${orgId}, ${projectId}, 'library', ${`Library ${sourceId}`}, 'people')`
  await sql`insert into knowledge_reader_lists (id, org_id, source_id, digest, layers) values (${listId}, ${orgId}, ${sourceId}, sha256(${listId}::text::bytea), 1)`
  for (const userId of people) {
    const id = crypto.randomUUID()
    await sql`insert into knowledge_principals (id, org_id, source_id, kind, external_id, user_id) values (${id}, ${orgId}, ${sourceId}, 'person', ${userId}, ${userId})`
    await sql`insert into knowledge_list_readers (org_id, list_id, layer, principal_id) values (${orgId}, ${listId}, 1, ${id})`
  }
  await sql`update knowledge_files set source_id = ${sourceId}, external_id = ${fileId}, source_state = 'current', access_state = 'mirrored', readers_id = ${listId} where id = ${fileId} and org_id = ${orgId}`
}
