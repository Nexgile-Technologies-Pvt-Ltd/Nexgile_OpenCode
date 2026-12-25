/**
 * Studio's tables in an organisation's export (STU-2): every project with all its versions and files, as `tables/studio_*.jsonl`. The
 * types only of export-tables.ts are used here: it takes these in.
 */
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
const id = (after: Row | null, key: string) => (after ? (after[key] as string) : null)
const number = (after: Row | null, key: string) => (after ? (after[key] as number) : null)

export const STUDIO_TABLE_FILES: Record<string, TableFile> = {
  studio_projects: {
    columns: ['id', 'org_id', 'title', 'description', 'version', 'file_count', 'size_bytes', 'stored_bytes', 'created_by', 'created_at', 'updated_at', 'deleted_at', 'deleted_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_projects')<Row>`
      select id, org_id, title, description, version, file_count, size_bytes, stored_bytes::float8 as stored_bytes, created_by, created_at, updated_at, deleted_at, deleted_by
      from studio_projects where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_versions: {
    columns: ['org_id', 'project_id', 'version', 'made_by', 'created_by', 'created_at', 'message', 'based_on', 'joined', 'restored_from', 'file_count', 'size_bytes', 'changed_count'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_versions')<Row>`
      select org_id, project_id, version, made_by, created_by, created_at, message, based_on, joined, restored_from, file_count, size_bytes, changed_count
      from studio_versions where org_id = ${tx.orgId}
        and (${id(after, 'project_id')}::uuid is null or (project_id, version) > (${id(after, 'project_id')}::uuid, ${number(after, 'version')}::int))
      order by project_id, version limit ${limit}`,
  },
  studio_files: {
    columns: ['org_id', 'project_id', 'path', 'from_version', 'to_version', 'content', 'sha256', 'size_bytes'],
    // a file can have 1 MB
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_files')<Row>`
      select org_id, project_id, path, from_version, to_version, content, sha256, size_bytes
      from studio_files where org_id = ${tx.orgId}
        and (${id(after, 'project_id')}::uuid is null
          or (project_id, path, from_version) > (${id(after, 'project_id')}::uuid, ${id(after, 'path')}::text collate "C", ${number(after, 'from_version')}::int))
      order by project_id, path, from_version limit ${limit}`,
  },
}
