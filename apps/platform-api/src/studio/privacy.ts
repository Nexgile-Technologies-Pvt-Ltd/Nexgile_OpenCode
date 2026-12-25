/**
 * What a person's own export has of Studio (OPS-07; docs/privacy/data-inventory.md): the list of the versions that they made,
 * `studio-versions.json`: when, in which project, and the sentence they wrote; and what they decided about the entries of business maps,
 * `studio-decisions.json` (ONT-6). The files and the entries belong to the organisation, whose export has them
 * (privacy/export-studio-tables.ts).
 */
import { registerExportPart, type ExportPartContext } from '../privacy/index.ts'

export const STUDIO_EXPORT_PART = 'studio'

interface VersionRow {
  org_id: string
  project_id: string
  title: string
  version: number
  made_by: string
  created_at: Date
  message: string
}

interface DecisionRow {
  org_id: string
  project_id: string
  title: string
  kind: string
  entry_id: string
  decision: string
  decided_at: Date
  note: string
  version: number | null
}

export async function studioPersonalPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('studio.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'studio.export_orgs' },
  )
  const versions: VersionRow[] = []
  const decisions: DecisionRow[] = []
  for (const { org_id } of orgs) {
    versions.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_mine')<VersionRow>`
          select v.org_id, v.project_id, p.title, v.version, v.made_by, v.created_at, v.message
          from studio_versions v join studio_projects p on p.org_id = v.org_id and p.id = v.project_id
          where v.org_id = ${tx.orgId} and v.created_by = ${ctx.userId} order by v.created_at, v.project_id, v.version`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    decisions.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_decisions')<DecisionRow>`
          select d.org_id, d.project_id, p.title, d.kind, d.entry_id, d.decision, d.decided_at, d.note, d.version
          from studio_map_decisions d join studio_projects p on p.org_id = d.org_id and p.id = d.project_id
          where d.org_id = ${tx.orgId} and d.person_id = ${ctx.userId} order by d.decided_at, d.id`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'studio-versions.json',
    versions.map((v) => ({ orgId: v.org_id, projectId: v.project_id, project: v.title, version: v.version, madeBy: v.made_by, createdAt: new Date(v.created_at).toISOString(), message: v.message })),
  )
  ctx.count('studioVersions', versions.length)
  ctx.archive.addRedactedJson(
    'studio-decisions.json',
    decisions.map((d) => ({ orgId: d.org_id, projectId: d.project_id, project: d.title, entry: `${d.kind}/${d.entry_id}`, decision: d.decision, decidedAt: new Date(d.decided_at).toISOString(), note: d.note, version: d.version })),
  )
  ctx.count('studioDecisions', decisions.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerStudioExportPart(): void {
  if (registered) return
  registerExportPart('personal', STUDIO_EXPORT_PART, studioPersonalPart)
  registered = true
}
