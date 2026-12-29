/** Two people at the same thing: Olivia at the page, Adam through the API (`specs-two-people.e2e.ts`, `specs-open-forms.e2e.ts`). */
import type { Page } from '@playwright/test'
import { clientOf, createProject, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

export const KEY = 'BOTH'
export const ADAM = 'adam@e2e-two.test'
export const SUE = 'sue@e2e-two.test'

/** Olivia's page, Adam's API, and a project of theirs. */
export async function both(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Shop', key: KEY })
  // the browser's own note about the answer that says somebody was faster
  team.owner.consoleGuard.allow('the server responded with a status of 409')
  return { page: team.owner.page, adam: clientOf(team, team.people[ADAM]), at: { orgId: team.orgId, projectId: project.id }, base: specsPaths.project(team.orgSlug, KEY) }
}
export const dialog = (page: Page) => page.locator('dialog[open]')
/** What stands there now, as somebody else saved it. */
export const told = (page: Page) => page.locator('[data-saved-meanwhile]')
