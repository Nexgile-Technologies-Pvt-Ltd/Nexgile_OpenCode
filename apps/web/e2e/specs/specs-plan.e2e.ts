/**
 * Epic, story and task (docs/specs/work-items.md), on the local stack with a fresh organisation per test:
 *
 * - The Plan page of a spec before its approval: the requirements as stories, the steps of tasks.md under them, and what the
 *   approval is going to make. The owner approves from there with the keyboard; the work items appear without a reload.
 * - Afterwards: the state of an item moves its story and the epic; a Viewer reads the same page without the buttons; 320 px
 *   wide without a sideways scroll; axe.
 * - The project's Epics view: a spec opens to its stories, items without a spec are counted apart, the ways to see the items
 *   lead there and back.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { liesOver } from './support/lies-over.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, createProject, documentCalled, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { aboveList } from './support/work-items.ts'

const VIEWER = 'viewer@acme.test'

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Customers send things back without calling us.', '', '## Requirements', '',
  '### Requirement 1: A customer opens a return', '', '**User Story:** As a customer, I want to open a return, so that I need not call.', '', '#### Acceptance Criteria', '',
  '1. WHEN a customer opens an order THE SYSTEM SHALL offer a return for 30 days', '2. THE SYSTEM SHALL say until when', '',
  '### Requirement 2: The money goes back', '', '**User Story:** As a customer, I want my money back, so that I trust the shop.', '', '#### Acceptance Criteria', '',
  '1. WHEN the parcel arrives THE SYSTEM SHALL pay the money back', '',
  '### Requirement 3: A report of all returns', '', '**User Story:** As a manager, I want a report, so that I see what comes back.', '', '#### Acceptance Criteria', '', '1. THE SYSTEM SHALL count the returns of a month', '',
].join('\n')
const TASKS = [
  '# Implementation Plan', '',
  '- [ ] 1. Offer the return on the order', '  - _Requirements: 1.1, 1.2_',
  '- [ ] 2. Pay the money back', '  - [ ] 2.1 Listen for the parcel', '    - _Requirements: 2.1_', '  - [ ] 2.2 Send the payment', '    - _Requirements: 2.1_', '    - _Depends: 2.1_',
  '- [ ]* 3. Tidy up the old form', '',
].join('\n')

const planPath = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/plan`
const story = (page: Page, id: string) => page.locator(`[data-plan-story="${id}"]`)
const task = (page: Page, id: string) => page.locator(`[data-plan-task="${id}"]`)
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

async function approve(team: SpecsTeam, target: EditorSpec, phase: 'requirements' | 'design' | 'tasks') {
  const at = { orgId: team.orgId, specId: target.spec.id }
  const view = await clientOf(team).call('specs.approvals.get', { params: at })
  await clientOf(team).call('specs.phases.approve', { params: { ...at, phase }, body: { revision: view.phases.find(p => p.phase === phase)!.revision! } })
}

test('a spec becomes an epic with its stories and tasks, from the approval to the last item, and stands among the project’s epics', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' }, 'RET')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await seedDocument(team, target.documents.tasks!, TASKS)
  await approve(team, target, 'requirements')
  await approve(team, target, 'design')

  // Beside the documents: what the approval is going to make
  await openShown(page, team, specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'), page.locator('[data-editor-ready="true"]'))
  await (await inDocumentMenu(page, '[data-plan-tab-link]')).click()
  await expect(page).toHaveURL(url => url.pathname === planPath(team, target))
  await expect(page.locator('[data-plan-tab-link]').first()).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-plan-story]')).toHaveCount(3)
  await expect(story(page, '1')).toContainText('A customer opens a return')
  await expect(story(page, '1')).toContainText(en('specs.plan.fromWithCriteria_other', { id: '1', count: 2 }))
  await expect(story(page, '2').locator('[data-plan-task]')).toHaveCount(2)
  await expect(task(page, '2.2')).toContainText(en('specs.plan.partOf', { step: '2. Pay the money back' }))
  await expect(task(page, '2.2')).toContainText(en('specs.plan.noItem'))
  await expect(story(page, '3')).toContainText(en('specs.plan.noTask'))
  await expect(page.locator('[data-plan-others] [data-plan-task]')).toHaveCount(1)
  await expect(page.locator('[data-plan-total]')).toHaveText('1 epic, 3 stories, 4 tasks')
  await expect(page.locator('[data-plan-uncovered]')).toHaveText(en('specs.plan.uncovered_one', { count: 1 }))
  await expectNoSeriousViolations(page)

  // A story closes and opens with the keyboard
  const toggle = story(page, '2').getByRole('button')
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(task(page, '2.1')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(task(page, '2.1')).toBeVisible()

  // Somebody who may not approve reads what the plan waits for
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, planPath(team, target), viewer.locator('[data-plan-tree]'))
  await expect(viewer.locator('[data-plan-waits-approval]')).toHaveText(en('specs.plan.waitsApproval', { file: documentCalled('tasks') }))
  await expect(viewer.locator('[data-plan-approve], [data-plan-make]')).toHaveCount(0)

  // The owner approves from here; the items arrive on both pages without a reload
  await page.locator('[data-plan-approve]').press('Enter')
  const dialog = page.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog.locator('[data-approve-summary]')).toContainText(documentCalled('tasks'))
  await dialog.locator('[data-approve-confirm]').press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-plan-task][data-status="ready"]')).toHaveCount(4, { timeout: 30_000 })
  await expect(page.locator('[data-plan-approve], [data-plan-make]')).toHaveCount(0)
  await expect(task(page, '2.2').locator('[data-plan-waits]')).toHaveText(en('specs.plan.waitsFor', { keys: 'RET-3' }))
  await expect(viewer.locator('[data-plan-task][data-status="ready"]')).toHaveCount(4, { timeout: 30_000 })

  // One item is done, another begun: the story and the epic say how far they are
  const client = clientOf(team)
  const set = async (key: string, change: { status: 'done' | 'in_progress'; assigneeId?: string }) => {
    const { version } = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
    await client.call('specs.workItems.update', { params: { orgId: team.orgId, key }, body: { version, ...change } })
  }
  await set('RET-3', { status: 'done' })
  await set('RET-4', { status: 'in_progress', assigneeId: team.owner.userId })
  await expect(story(page, '2').locator('[data-plan-progress]')).toHaveText(en('specs.plan.doneOf_other', { done: 1, count: 2 }), { timeout: 30_000 })
  await expect(page.locator('.plan-epic [data-plan-progress]')).toHaveText(en('specs.plan.doneOf_other', { done: 1, count: 4 }))
  await expect(task(page, '2.2').locator('[data-plan-waits]')).toHaveCount(0)
  await expect(task(page, '2.2').locator('[data-plan-status]')).toHaveText(en('specs.workItems.status.inProgress'))
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 780 })
  await noOverflow(page)
  await expectNoSeriousViolations(page)

  // The list and the panel stand beside the plan and leave it less room than a small window has: no story runs under the column beside it
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await liesOver(page), `at ${width} pixels`).toEqual([])
    const fold = story(page, '2').getByRole('button')
    await fold.click()
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await fold.click()
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
  }

  // The project's epics: this one with its stories, and what belongs to no spec
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Renew the certificate' } })
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/items`, page.locator('[data-view-kind="epics"], [data-page-bar-menu]').first())
  await (await aboveList(page, '[data-view-kind="epics"]')).click()
  const epic = page.locator(`[data-epic="${target.spec.slug}"]`)
  await expect(epic.locator('[data-plan-progress]')).toHaveText(en('specs.plan.doneOf_other', { done: 1, count: 4 }))
  await expect(page.locator('[data-epics-alone] [data-plan-progress]')).toHaveText(en('specs.plan.doneOf_one', { done: 0, count: 1 }))
  await epic.getByRole('button').press('Enter')
  await expect(epic.locator('[data-plan-story]')).toHaveCount(3)
  await expectNoSeriousViolations(page)
  await set('RET-4', { status: 'done' })
  await expect(epic.locator('[data-plan-story="2"] [data-plan-progress]')).toHaveText(en('specs.plan.doneOf_other', { done: 2, count: 2 }), { timeout: 30_000 })
  await page.setViewportSize({ width: 320, height: 780 })
  await noOverflow(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await epic.getByRole('link', { name: target.spec.title, exact: true }).click()
  await expect(page).toHaveURL(url => url.pathname === planPath(team, target))
  await task(page, '1').getByRole('link').click()
  await expect(page.locator('[data-work-item]')).toHaveAttribute('data-work-item', 'RET-1')
  await page.goBack()
  await expect(page.locator('[data-plan-tree]')).toBeVisible()
})

test('a project without a spec says where one begins', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Empty', key: 'EMP' })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/items/epics`, page.locator('[data-epics-empty]'))
  await page.getByRole('link', { name: en('specs.plan.epics.emptyLink') }).click()
  await expect(page).toHaveURL(url => url.pathname === (HAS_NEW_SCREENS ? `${specsPaths.project(team.orgSlug, project.key)}/new` : `/o/${team.orgSlug}/specs/start`))
})
