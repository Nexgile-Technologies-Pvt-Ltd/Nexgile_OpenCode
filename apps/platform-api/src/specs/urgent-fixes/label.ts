/**
 * Which project a pull request's label records an urgent fix in (IMP-5). A repository may be connected to several
 * projects that all use the label `urgent-fix`, and one night's fix owes one spec: the project whose work items the pull
 * request names (the one with the most, as a drift check chooses), else the first in the order of the keys. A person who
 * wanted another project withdraws it and records it there.
 */
import type { OrgTx } from '@nexgile/db'
import type { UrgentFixSettings } from '@nexgile/platform-client'
import { readOnlyRow } from '../authz.ts'
import { mentionedItems } from '../github/apply.ts'
import { mentionedKeys } from '../github/mentions.ts'
import { hasLabel, urgentFixSettingsOf } from './store.ts'

export interface LabelledProject {
  projectId: string
  key: string
  settings: UrgentFixSettings
}

/**
 * The live projects connected to the repository, in key order, with their settings for urgent fixes. Not the project of
 * a system that was switched off (RPL-9): nobody could write its spec, and the fix would be lost for the others.
 */
export async function projectsOfRepository(tx: OrgTx, repositoryId: string): Promise<LabelledProject[]> {
  const rows = await tx.named('specs.urgent_fixes.projects_of_repository')<{ projectId: string; key: string; settings: unknown }>`
    select p.id as "projectId", p.key, p.settings from spec_project_repositories c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${repositoryId} and p.archived_at is null and not ${readOnlyRow(tx)} order by p.key`
  return rows.map((r) => ({ projectId: r.projectId, key: r.key, settings: urgentFixSettingsOf(r.settings) }))
}

/** The project the labels of a pull request ask for, or null when they ask for none. */
export async function projectOfLabel(tx: OrgTx, projects: readonly LabelledProject[], pr: { labels: readonly string[]; title: string; body: string; headRef?: string }): Promise<LabelledProject | null> {
  const asked = projects.filter((p) => hasLabel(pr.labels, p.settings.label))
  if (asked.length < 2) return asked[0] ?? null
  const { items } = await mentionedItems(tx, mentionedKeys({ title: pr.title, body: pr.body, headRef: pr.headRef ?? '' }), asked)
  const named = (p: LabelledProject) => items.filter((i) => i.projectId === p.projectId).length
  return asked.reduce((best, p) => (named(p) > named(best) ? p : best))
}
