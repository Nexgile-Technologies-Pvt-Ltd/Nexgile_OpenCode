/** A spec with an epic, two stories and three tasks, approved as far as a test needs it, and the address of its Plan page. */
import { editorSpec, seedDocument, type EditorSpec } from './spec-editor.ts'
import { clientOf, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Customers find their basket again on every device.', '', '## Requirements', '',
  '### Requirement 1: The basket survives sign-in', '', '**User Story:** As a customer, I want to keep my basket, so that I need not search again.', '', '#### Acceptance Criteria', '',
  '1. WHEN a customer signs in THE SYSTEM SHALL keep every item of the basket', '2. THE SYSTEM SHALL add an older basket to the new one', '',
  '### Requirement 2: Prices are checked again', '', '**User Story:** As a customer, I want the right price, so that I trust the shop.', '', '#### Acceptance Criteria', '',
  '1. WHEN a price has changed THE SYSTEM SHALL say so', '',
].join('\n')
const TASKS = [
  '# Implementation Plan', '',
  '- [ ] 1. Save the basket with the customer', '  - _Requirements: 1.1_',
  '- [ ] 2. Add an older basket to the new one', '  - _Requirements: 1.2_', '  - _Depends: 1_',
  '- [ ] 3. Say when a price has changed', '  - _Requirements: 2.1_', '',
].join('\n')

export const planPath = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/plan`

export async function planned(team: SpecsTeam, people: Parameters<typeof editorSpec>[1], key: string, upTo: 'design' | 'tasks'): Promise<EditorSpec> {
  const target = await editorSpec(team, people, key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await seedDocument(team, target.documents.tasks!, TASKS)
  const at = { orgId: team.orgId, specId: target.spec.id }
  for (const phase of ['requirements', 'design', 'tasks'] as const) {
    if (phase === 'tasks' && upTo === 'design') break
    const view = await clientOf(team).call('specs.approvals.get', { params: at })
    await clientOf(team).call('specs.phases.approve', { params: { ...at, phase }, body: { revision: view.phases.find(p => p.phase === phase)!.revision! } })
  }
  return target
}
