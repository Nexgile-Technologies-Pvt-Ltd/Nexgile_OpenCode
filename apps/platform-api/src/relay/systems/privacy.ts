/**
 * MCH-12 (#2337): which systems in a company's network a person's programs used, in their personal export: the part `inner_systems` writes
 * `systems-used.json`, one entry for each hour of the last 90 days with the system, the workspace (or the database that a chat asked, WIS-4) and how much. The organisation's export has
 * everybody's (privacy/export-tables.ts). The columns it carries are `EXPORTED_COLUMNS.personal.relay_system_uses`.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'

export const INNER_SYSTEMS_EXPORT_PART = 'inner_systems'

interface Row {
  org_id: string
  system_name: string
  data_connection_id: string | null
  workspace_name: string
  first_at: Date
  last_at: Date
  connections: number
  requests: number
  bytes_up: number
  bytes_down: number
}

export async function innerSystemsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('systems.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'systems.export_orgs' },
  )
  const rows: Row[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('systems.export_mine')<Row>`
          select org_id, system_name, data_connection_id, workspace_name, first_at, last_at, connections::float8 as connections, requests::float8 as requests, bytes_up::float8 as bytes_up, bytes_down::float8 as bytes_down
          from relay_system_uses where org_id = ${tx.orgId} and person = ${ctx.userId} order by hour, id`,
        { name: 'systems.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'systems-used.json',
    rows.map((r) => ({
      orgId: r.org_id,
      system: r.system_name,
      ...(r.data_connection_id === null ? { workspace: r.workspace_name } : { database: r.workspace_name }),
      firstAt: new Date(r.first_at).toISOString(),
      lastAt: new Date(r.last_at).toISOString(),
      connections: r.connections,
      requests: r.requests,
      bytesUp: r.bytes_up,
      bytesDown: r.bytes_down,
    })),
  )
  ctx.count('relay_system_uses', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerInnerSystemsExportPart(): void {
  if (registered) return
  registerExportPart('personal', INNER_SYSTEMS_EXPORT_PART, innerSystemsPart)
  registered = true
}
