/**
 * Published creations (SHW-3) in an organisation's export: which pages are out, their versions (the files are under `objects/published_page/`), whom they are
 * for, what is kept with them, and the rules. An address is not in it, because it opens the page for whoever has it. Neither is who opened a page: the
 * product tells nobody more than how many came.
 */
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
const from = (after: Row | null, key: string): string | null => (after ? (after[key] as string) : null)

export const PUBLICATION_TABLE_FILES: Record<string, TableFile> = {
  publications: {
    columns: [
      'org_id', 'id', 'workspace_id', 'creation_id', 'title', 'type', 'audience', 'visitors_write', 'asks_model', 'version', 'rows_rev', 'rows_bytes', 'link_visits', 'link_visited_at', 'created_by', 'created_at', 'published_at',
      'expires_at', 'ended_at', 'end_reason', 'revision',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_publications')<Row>`
      select org_id, id, workspace_id, creation_id, title, type, audience, visitors_write, asks_model, version, rows_rev::float8 as rows_rev, rows_bytes, link_visits, link_visited_at, created_by, created_at, published_at,
        expires_at, ended_at, end_reason, revision
      from publications where org_id = ${tx.orgId} and (${from(after, 'id')}::uuid is null or id > ${from(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  publication_versions: {
    columns: ['org_id', 'publication_id', 'n', 'object_id', 'size_bytes', 'sha256', 'declares', 'needs', 'published_by', 'published_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_publication_versions')<Row>`
      select org_id, publication_id, n, object_id, size_bytes, sha256, array_to_json(declares) as declares, array_to_json(needs) as needs, published_by, published_at from publication_versions
      where org_id = ${tx.orgId} and (${from(after, 'publication_id')}::uuid is null or (publication_id, n) > (${from(after, 'publication_id')}::uuid, ${after ? Number(after.n) : 0}::int))
      order by publication_id, n limit ${limit}`,
  },
  publication_people: {
    columns: ['org_id', 'publication_id', 'user_id', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_publication_people')<Row>`
      select org_id, publication_id, user_id, created_at from publication_people
      where org_id = ${tx.orgId} and (${from(after, 'publication_id')}::uuid is null or (publication_id, user_id) > (${from(after, 'publication_id')}::uuid, ${from(after, 'user_id')}::uuid))
      order by publication_id, user_id limit ${limit}`,
  },
  publication_rows: {
    columns: ['org_id', 'publication_id', 'collection', 'id', 'n', 'data', 'bytes', 'is_visitors', 'updated_at', 'written_by', 'user_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_publication_rows')<Row>`
      select org_id, publication_id, collection, id, n::float8 as n, data, bytes, is_visitors, updated_at, written_by, user_id from publication_rows
      where org_id = ${tx.orgId} and (${from(after, 'publication_id')}::uuid is null
        or (publication_id, collection collate "C", id collate "C") > (${from(after, 'publication_id')}::uuid, ${from(after, 'collection')}::text collate "C", ${from(after, 'id')}::text collate "C"))
      order by publication_id, collection collate "C", id collate "C" limit ${limit}`,
  },
  publication_rules: {
    columns: ['org_id', 'reach', 'days', 'asks_model', 'revision', 'updated_at', 'updated_by'],
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_publication_rules')<Row>`select org_id, reach, days, asks_model, revision, updated_at, updated_by from publication_rules where org_id = ${tx.orgId}`,
  },
}
