/**
 * LRN-4: a person's answers to the proposals of **Improve our skills**, in their personal export: the part `skill_proposals` writes
 * `skill-proposals.json`, what they decided about which proposal, and their reason, and `skill-proposals-recommended.json`, those that they
 * recommended (LRN-5), organisation by organisation. The proposals themselves are the project's, and in the organisation's export
 * (privacy/export-spec-tables.ts).
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.skill_proposals` (privacy/export-tables.ts), held equal to the data
 * inventory by privacy/__tests__/export.test.ts. When an account is deleted, the rows stay without the person.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'

export const SKILL_PROPOSALS_EXPORT_PART = 'skill_proposals'

interface DecidedRow {
  org_id: string
  project_id: string
  kind: string
  name: string
  state: string
  reason: string | null
  decided_at: Date
}

interface RecommendedRow {
  org_id: string
  project_id: string
  proposal_id: string
  created_at: Date
}

/** The part: what the person decided about proposals and which they recommended, oldest first. */
export async function skillProposalsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('specs.skill_proposals.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'specs.skill_proposals.export_orgs' },
  )
  const rows: DecidedRow[] = []
  const recommended: RecommendedRow[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('specs.skill_proposals.export_mine')<DecidedRow>`
          select org_id, project_id, kind, name, state, reason, decided_at from skill_proposals
          where org_id = ${tx.orgId} and decided_by = ${ctx.userId} order by decided_at, id`,
        { name: 'specs.skill_proposals.export', userId: ctx.userId },
      )),
    )
    recommended.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('specs.skill_proposals.export_recommended')<RecommendedRow>`
          select org_id, project_id, proposal_id, created_at from skill_proposal_recommendations
          where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by created_at, proposal_id`,
        { name: 'specs.skill_proposals.export_recommended', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'skill-proposals.json',
    rows.map((r) => ({ orgId: r.org_id, projectId: r.project_id, kind: r.kind, name: r.name, state: r.state, reason: r.reason, decidedAt: new Date(r.decided_at).toISOString() })),
  )
  ctx.count('skill_proposals', rows.length)
  ctx.archive.addRedactedJson(
    'skill-proposals-recommended.json',
    recommended.map((r) => ({ orgId: r.org_id, projectId: r.project_id, proposalId: r.proposal_id, at: new Date(r.created_at).toISOString() })),
  )
  ctx.count('skill_proposal_recommendations', recommended.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerSkillProposalsExportPart(): void {
  if (registered) return
  registerExportPart('personal', SKILL_PROPOSALS_EXPORT_PART, skillProposalsPart)
  registered = true
}
