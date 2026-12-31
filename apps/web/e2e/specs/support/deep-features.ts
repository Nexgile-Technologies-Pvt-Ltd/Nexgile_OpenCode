/**
 * DPH-1: features with requirements in full depth for the browser tests (a number, a title, a user story, numbered criteria), with
 * `specs.full_depth` on for the team's organisation unless the test says otherwise.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../../support/admin.ts'
import { addProjectMember, clientOf, createProject, openShown, specsPaths, type SpecsTeam } from './specs-fixtures.ts'
import { editorContent } from './spec-editor.ts'

export const EDITOR = 'editor@acme.test'
export const VIEWER = 'viewer@acme.test'

export interface FeaturePage {
  team: SpecsTeam
  projectId: string
  key: string
  id: string
  path: string
}

export async function deepFeature(team: SpecsTeam, { isOn = true, key = 'ORD', title = 'Cancel an order', name = 'cancel-an-order' } = {}): Promise<FeaturePage> {
  await setFlag('specs.full_depth', '--enabled', 'true', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  const project = await createProject(team, { name: `Orders ${key}`, key })
  for (const email of Object.keys(team.people)) await addProjectMember(team, project.id, email, email === VIEWER ? 'viewer' : 'editor')
  return anotherFeature({ team, projectId: project.id, key }, title, name)
}

/** One more feature of the same project. */
export async function anotherFeature(at: Pick<FeaturePage, 'team' | 'projectId' | 'key'>, title: string, name: string): Promise<FeaturePage> {
  const { id } = await clientOf(at.team).call('specs.projectDocs.create', { params: { orgId: at.team.orgId, projectId: at.projectId }, body: { kind: 'feature', title, name } })
  return { team: at.team, projectId: at.projectId, key: at.key, id, path: `${specsPaths.project(at.team.orgSlug, at.key)}/features/${name}` }
}

export const openFeature = (page: Page, at: FeaturePage) => openShown(page, at.team, at.path, page.locator('[data-editor-ready="true"]'))
export const rulesOf = async (at: FeaturePage) => (await clientOf(at.team).call('specs.featureRules.list', { params: { orgId: at.team.orgId, documentId: at.id } })).items
/** The numbers in the margin, in the order of the page. */
export const margin = (page: Page) => editorContent(page).locator('[data-place-number]').evaluateAll((all) => all.map((one) => one.getAttribute('data-number')))

/** A requirement in full depth, as it stands on a page. */
export const deep = (ref: string, title: string, ...criteria: string[]) =>
  `### ${ref}${ref ? ': ' : ''}${title}\n\n**User Story:** As a clerk, I want it, so that it is clear.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
