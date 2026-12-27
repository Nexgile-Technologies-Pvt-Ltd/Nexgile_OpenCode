/**
 * The plan of a spec in the tracker (docs/specs/work-items.md, "The plan in your tracker"), on the local stack and its made-up
 * Jira and Azure DevOps, with a fresh organisation per test:
 *
 * - Before anything may be sent the Plan page is a test: how the first ticket would look, how many there would be, and the
 *   way to where sending starts. Afterwards the approval makes the tickets with the work items, when the person says so.
 * - The epic, its stories and their sub-tasks stand under each other in Jira, and each line of the tree has its link.
 * - What Jira refuses stands there with Jira's words; the rest is made with the next press, and nothing twice.
 * - A Viewer sees the tickets and is asked nothing. In Azure DevOps a task goes under its story as it is.
 * axe on each state, and nothing scrolls sideways at 320 px.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { copiedBoards, ownBoards, pageThere, seenThere, type Boards } from './support/own-azure-boards.ts'
import { connected, copied, order, ownJira, SITE, ticketOf } from './support/own-jira.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.plan.tickets.${key}`, { tracker: 'Jira', ...values })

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

const planPath = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/plan`
const card = (page: Page) => page.locator('[data-plan-tickets]')
const level = (page: Page, name: 'epic' | 'story' | 'task') => page.locator(`[data-plan-tickets-field="${name}"]`)
const chosen = (page: Page, name: 'epic' | 'story' | 'task') => level(page, name).locator('option:checked')
const linkOf = (page: Page, line: string) => page.locator(line).locator('[data-ticket-link]')
const there = (key: string) => ticketOf(key) as Promise<Awaited<ReturnType<typeof ticketOf>> & { parent: string | null }>

async function expectFits(page: Page): Promise<void> {
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 780 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

async function planned(team: SpecsTeam, people: Parameters<typeof editorSpec>[1], key: string, upTo: 'design' | 'tasks'): Promise<EditorSpec> {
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
const start = async (team: SpecsTeam, trackerId: string, token: string) => {
  await clientOf(team).call('specs.trackerSync.update', { params: { orgId: team.orgId, trackerId }, body: { on: true, owners: { title: 'nexgile' } } })
  await clientOf(team).call('specs.trackerSending.start', { params: { orgId: team.orgId, trackerId }, body: { credential: { token } } })
}

test('the approval makes the epic, its stories and their sub-tasks in Jira, too, and a refused one is made later', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await planned(team, { [VIEWER]: 'viewer' }, 'BSK', 'design')
  const nowhere = page.locator('[data-plan-tickets-none]')

  await test.step('without a tracker the page says where one is connected', async () => {
    await openShown(page, team, planPath(team, target), nowhere)
    await expect(nowhere.getByRole('link')).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, 'BSK')}/settings/tickets`)
  })

  const jira = await ownJira(0, ['Epic', 'Story', 'Task', 'Sub-task'])
  const trackerId = await copied(team, target.project.id, await connected(team, jira), jira, 0)

  await test.step('before sending starts it is a test: the first ticket, how many, and the way to Start', async () => {
    await reloadShown(page, team, card(page))
    await expect(card(page)).toContainText(w('test'))
    await expect(card(page).locator('[data-plan-ticket-sample="epic"]')).toContainText(target.spec.title)
    await expect(card(page).locator('[data-plan-ticket-sample]')).toContainText('Customers find their basket again on every device.')
    await expect(page.locator('[data-plan-tickets-go], [data-plan-tickets-also]')).toHaveCount(0)
    await expectFits(page)
    await card(page).getByRole('link', { name: w('start') }).click()
    await expect(page.locator(`[data-tracker-sync="${trackerId}"] [data-mapping-section="sending"]`)).toBeVisible()
    await start(team, trackerId, jira.writerToken)
  })

  await test.step('one choice beside the approval; what each level becomes can be changed', async () => {
    await openShown(page, team, planPath(team, target), page.locator('[data-plan-tickets-also]'))
    await page.locator('[data-plan-tickets-also]').focus()
    await page.keyboard.press('Space')
    await expect(chosen(page, 'epic')).toHaveText('Epic')
    await expect(chosen(page, 'story')).toHaveText('Story')
    await expect(chosen(page, 'task')).toHaveText('Sub-task')
    await expect(page.locator('[data-plan-tickets-count]')).toHaveText(w('count_other', { count: 6 }))
    // without stories a sub-task has nothing to be a part of
    await level(page, 'story').selectOption('')
    await expect(chosen(page, 'task')).toHaveText('Story')
    await expect(page.locator('[data-plan-tickets-count]')).toHaveText(w('count_other', { count: 4 }))
    await level(page, 'story').selectOption({ label: 'Story' })
    await level(page, 'task').selectOption({ label: 'Sub-task' })
    await expectFits(page)
  })

  await test.step('approving makes the work items and then their tickets, each under the one above it', async () => {
    await page.locator('[data-plan-approve]').click()
    await page.locator('[data-settings-dialog="approve-phase"] [data-approve-confirm]').click()
    await expect(card(page).locator('[data-plan-tickets-there="6"]')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('[data-plan-tree] [data-ticket-link], .plan-epic [data-ticket-link]')).toHaveCount(6)
    const epic = (await linkOf(page, '.plan-epic').getAttribute('data-ticket-link'))!
    const first = (await linkOf(page, '[data-plan-story="1"] .plan-story').getAttribute('data-ticket-link'))!
    const step = (await linkOf(page, '[data-plan-task="2"]').getAttribute('data-ticket-link'))!
    await expect(linkOf(page, '.plan-epic')).toHaveAttribute('href', `${SITE}/browse/${epic}`)
    expect(await there(epic)).toMatchObject({ type: 'Epic', title: target.spec.title, parent: null })
    expect(await there(first)).toMatchObject({ type: 'Story', title: 'The basket survives sign-in', parent: epic })
    expect((await there(first)).text).toContain('keep every item of the basket')
    expect(await there(step)).toMatchObject({ type: 'Sub-task', title: 'Add an older basket to the new one', parent: first })
    await expect(card(page)).toContainText(w('titleThere'))
    await expect(card(page).locator('select, button')).toHaveCount(0)
    await expectFits(page)
  })

  await test.step('a Viewer follows the links and is asked nothing', async () => {
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, planPath(team, target), linkOf(viewer, '.plan-epic'))
    await expect(viewer.locator('[data-plan-tickets-go], [data-plan-tickets-also], [data-plan-tickets-field]')).toHaveCount(0)
  })

  await test.step('what Jira refuses says why; the next press makes only that', async () => {
    const words = 'Every ticket needs a <team>.'
    await order('jira', { product: 'cloud', project: jira.key, refuse: { summary: words } })
    await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Tell the shops', specId: target.spec.id, requirementIds: ['2'] } })
    const go = page.locator('[data-plan-tickets-go]')
    await expect(go).toHaveText(w('go_one', { count: 1 }), { timeout: 30_000 })
    await expect(card(page)).toContainText(w('kept_other', { count: 6 }))
    await go.focus()
    await page.keyboard.press('Enter')
    await expect(card(page).locator('[data-plan-tickets-refused="1"]')).toContainText(words, { timeout: 30_000 })
    await expectFits(page)
    await order('jira', { product: 'cloud', project: jira.key, refuse: { summary: null } })
    await go.click()
    await expect(card(page).locator('[data-plan-tickets-there="7"]')).toBeVisible({ timeout: 30_000 })
    await expect(card(page).locator('[data-plan-tickets-refused]')).toHaveCount(0)
  })
})

test('in Azure DevOps the plan becomes a feature with its stories, and each task goes under its story', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const target = await planned(team, {}, 'BSK', 'tasks')
  const boards: Boards = await ownBoards('Agile')
  await start(team, await copiedBoards(team, target.project.id, boards, 0), boards.tokens.writer)
  await openShown(page, team, planPath(team, target), page.locator('[data-plan-tickets-go]'))
  await expect(chosen(page, 'epic')).toHaveText('Feature')
  await expect(chosen(page, 'story')).toHaveText('User Story')
  await expect(chosen(page, 'task')).toHaveText('Task')
  await page.locator('[data-plan-tickets-go]').click()
  await expect(card(page).locator('[data-plan-tickets-there="6"]')).toBeVisible({ timeout: 60_000 })
  const numberOf = async (line: string) => Number((await linkOf(page, line).getAttribute('data-ticket-link'))!.slice(1))
  const [epic, story, task] = [await numberOf('.plan-epic'), await numberOf('[data-plan-story="2"] .plan-story'), await numberOf('[data-plan-task="3"]')]
  await expect(linkOf(page, '.plan-epic')).toHaveAttribute('href', pageThere(boards, epic))
  expect(await seenThere(boards, epic)).toMatchObject({ type: 'Feature', title: target.spec.title, parent: null })
  expect(await seenThere(boards, story)).toMatchObject({ type: 'User Story', title: 'Prices are checked again', parent: epic })
  expect(await seenThere(boards, task)).toMatchObject({ type: 'Task', title: 'Say when a price has changed', parent: story })
  await expectNoSeriousViolations(page)
})
