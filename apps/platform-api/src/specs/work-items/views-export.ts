/**
 * A person's saved views in their personal export (SPC-11, OPS-07's `registerExportPart`): the part `saved_views`
 * writes `saved-views.json`, every view the person owns in each organisation they belong to (personal and shared, of a
 * project or of "My work"), with its name, filters and layout as they were saved.
 *
 * Names and filters are written redacted, as the person typed them. The columns it carries are
 * `EXPORTED_COLUMNS.personal.spec_saved_views` (privacy/export-tables.ts), held equal to the data inventory by
 * privacy/__tests__/export.test.ts.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'

export const SAVED_VIEWS_EXPORT_PART = 'saved_views'

interface ViewRow {
  id: string
  org_id: string
  project_id: string | null
  owner_user_id: string
  name: string
  kind: string
  query: Record<string, unknown>
  layout: Record<string, unknown>
  shared: boolean
  position: number
  created_at: Date
  updated_at: Date
}

const iso = (v: Date): string => new Date(v).toISOString()

/** The part: the person's views, organisation by organisation, oldest first. */
export async function savedViewsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('specs.views.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'specs.views.export_orgs' },
  )
  const views: ViewRow[] = []
  for (const { org_id } of orgs) {
    views.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('specs.views.export_mine')<ViewRow>`
          select id, org_id, project_id, owner_user_id, name, kind, query, layout, shared, position, created_at, updated_at
          from spec_saved_views where org_id = ${tx.orgId} and owner_user_id = ${ctx.userId}
          order by created_at, id`,
        { name: 'specs.views.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'saved-views.json',
    views.map((v) => ({
      id: v.id,
      orgId: v.org_id,
      projectId: v.project_id,
      ownerUserId: v.owner_user_id,
      name: v.name,
      kind: v.kind,
      query: v.query,
      layout: v.layout,
      shared: v.shared,
      position: v.position,
      createdAt: iso(v.created_at),
      updatedAt: iso(v.updated_at),
    })),
  )
  ctx.count('savedViews', views.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerSavedViewsExportPart(): void {
  if (registered) return
  registerExportPart('personal', SAVED_VIEWS_EXPORT_PART, savedViewsPart)
  registered = true
}
