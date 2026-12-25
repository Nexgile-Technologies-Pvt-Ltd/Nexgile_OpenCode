/**
 * What a person's own export has of Studio (OPS-07; docs/privacy/data-inventory.md): the list of the versions that they made,
 * `studio-versions.json`: when, in which project, and the sentence they wrote; and what they decided about the entries of business maps,
 * `studio-decisions.json` (ONT-6); and in which settled cases they said who was right, `studio-test-decisions.json` (EVL-4), without the
 * cases. The files, the entries and the cases belong to the organisation, whose export has them (privacy/export-studio-tables.ts).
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

interface TestDecisionRow {
  org_id: string
  project_id: string
  title: string
  tests: string
  case_id: string
  who_was_right: string | null
  decided_at: Date
  note: string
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
  const tests: TestDecisionRow[] = []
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
    tests.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_test_decisions')<TestDecisionRow>`
          select c.org_id, c.project_id, p.title, s.title as tests, c.case_id, c.who_was_right, c.decided_at, c.note
          from studio_test_cases c join studio_test_sets s on s.org_id = c.org_id and s.id = c.set_id join studio_projects p on p.org_id = c.org_id and p.id = c.project_id
          where c.org_id = ${tx.orgId} and c.decided_by = ${ctx.userId} order by c.decided_at, c.set_id, c.case_id`,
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
  ctx.archive.addRedactedJson(
    'studio-test-decisions.json',
    tests.map((d) => ({ orgId: d.org_id, projectId: d.project_id, project: d.title, set: d.tests, case: d.case_id, whoWasRight: d.who_was_right, decidedAt: new Date(d.decided_at).toISOString(), note: d.note })),
  )
  ctx.count('studioTestDecisions', tests.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerStudioExportPart(): void {
  if (registered) return
  registerExportPart('personal', STUDIO_EXPORT_PART, studioPersonalPart)
  registered = true
}
