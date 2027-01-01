/** The rule about SSH into workspaces (CLI-4) in an organisation's export. Who was connected is in the audit log. */
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>

export const TUNNEL_TABLE_FILES: Record<string, TableFile> = {
  tunnel_rules: {
    columns: ['org_id', 'is_on', 'own_keys', 'revision', 'updated_at', 'updated_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_tunnel_rules')<Row>`
      select org_id, is_on, own_keys, revision, updated_at, updated_by from tunnel_rules where org_id = ${tx.orgId} and ${after === null} limit ${limit}`,
  },
}
