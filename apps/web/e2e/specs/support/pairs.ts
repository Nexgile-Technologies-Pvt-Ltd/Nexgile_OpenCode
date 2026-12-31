/** DPH-7: a project from before a feature had one page: features, and for each a spec of the same name that holds its requirements. */
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { seedDocuments } from './spec-editor.ts'
import { clientOf, createProject, createSpec, type SpecsTeam } from './specs-fixtures.ts'

export interface PairMade {
  title: string
  featureId: string
  featureName: string
  specId: string
  slug: string
  requirementsId: string
  designId: string
  tasksId: string
}

export const nameOf = (title: string): string => title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').slice(0, 50).replaceAll(/^-|-$/g, '')

/** What an earlier Get started wrote into the page of the feature. */
export const pageOf = (title: string) => `# ${title}\n\n## Overview\n\nWhat ${title.toLowerCase()} is for.\n\n## Requirements\n\n- The requirements come from its spec once it is done.\n`
export const requirementsOf = (title: string, more = '') =>
  `# Requirements\n\n## Introduction\n\n${title} saves the bookkeeper an hour a day.\n${more}\n## Requirements\n\n### Requirement 1: Read an invoice\n\n**User Story:** As a bookkeeper, I want ${title.toLowerCase()} to read an invoice, so that I do not type it.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice arrives THEN the system SHALL read its number\n2. IF the number is missing THEN the system SHALL ask the bookkeeper\n\n### Requirement 2: Say what is wrong\n\n**User Story:** As a bookkeeper, I want to see what is wrong, so that I can repair it.\n\n#### Acceptance Criteria\n\n1. IF the sum is wrong THEN the system SHALL say by how much\n`

/** A project with a pair for each title. A person makes 30 documents an hour, and a spec counts too: at most ten. */
export async function projectWithPairs(team: SpecsTeam, key: string, titles: readonly string[], { specTitle = (title: string) => title, featureName = nameOf, more = () => '' }: { specTitle?(title: string): string; featureName?(title: string, n: number): string; more?(title: string): string } = {}): Promise<{ project: SpecProjectDetail; pairs: PairMade[] }> {
  const project = await createProject(team, { name: 'Invoice matching', key })
  const pairs: PairMade[] = []
  for (const [n, title] of titles.entries()) {
    const feature = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: featureName(title, n), title } })
    const spec = await createSpec(team, project.id, { name: specTitle(title), type: 'feature' })
    const document = (kind: string) => spec.documents.find((d) => d.kind === kind)!.id
    pairs.push({ title, featureId: feature.id, featureName: feature.name, specId: spec.id, slug: spec.slug, requirementsId: document('requirements'), designId: document('design'), tasksId: document('tasks') })
  }
  await seedDocuments(team, pairs.flatMap((p) => [{ document: p.featureId, markdown: pageOf(p.title) }, { document: p.requirementsId, markdown: requirementsOf(p.title, more(p.title)) }]), { links: true })
  return { project, pairs }
}
