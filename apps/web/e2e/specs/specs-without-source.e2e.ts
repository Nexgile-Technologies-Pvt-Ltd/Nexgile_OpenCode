/**
 * TRC-7 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): the requirements that nobody named a
 * source for.
 *
 * - A project that does not ask for sources: its home has the number and the way to the rest, the list says so, and the
 *   document, its checks and its approval say nothing.
 * - The switch in the writing standard; then a warning in the Checks tab and a filter in the Sources tab, **Add source**
 *   from both (one by keyboard alone), the number and the warning follow at once, also on the page of somebody who only
 *   reads; the last source taken away brings the warning back; the Approve dialog counts and nobody is kept from
 *   approving. The same number in the tab, on the home, in the list and in the API. axe and 320 px.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorArea, editorSpec, openDocument, seedDocument, storedMarkdown } from './support/spec-editor.ts'

const VIEWER = 'viewer@acme.test'
const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Refunds of the shop.', '',
  ...['Ask for a refund', 'Refund a gift', 'Rückzahlung prüfen'].flatMap((title, i) => [
    `### Requirement ${i + 1}: ${title}`, '', '**User Story:** As a buyer, I want my money back, so that I can order again.', '', '#### Acceptance Criteria', '',
    `1. WHEN a buyer asks for thing ${i + 1} THE SYSTEM SHALL answer within one day.`, '2. WHEN the answer is no THE SYSTEM SHALL say why.', '',
  ]),
].join('\n')

const tab = (page: Page, name: 'checks' | 'sources') => page.locator(`[data-side-panel-tab="${name}"]`)
const findings = (page: Page) => page.locator('[data-check-code="SPEC_NO_SOURCE"]')
const coverage = (page: Page) => page.locator('[data-source-coverage]')
const missing = (page: Page) => page.locator('[data-without-source]')
const heading = (page: Page) => page.locator('#spec-sources-heading')

async function narrow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** Fills the open form with a statement and adds it; the place is the one it was opened for. */
async function addStatement(page: Page, place: string, words: string): Promise<void> {
  const dialog = page.locator('[data-settings-dialog="add-source"]')
  await expect(dialog.locator('[data-add-field="place"]')).toHaveValue(place)
  await dialog.locator('[data-add-kind="statement"]').check()
  await dialog.locator('[data-add-field="statement"]').fill(words)
  await dialog.locator('[data-add-submit]').press('Enter')
  await expect(dialog).toHaveCount(0)
}

const setUp = async (team: SpecsTeam) => {
  const target = await editorSpec(team, { [VIEWER]: 'viewer' }, 'WOS')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  await clientOf(team).call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: '2.1', target: { kind: 'statement', statement: 'Decided by the head of support.' } } }, { idempotencyKey: randomUUID() })
  const project = specsPaths.project(team.orgSlug, target.project.key)
  const inApi = async () => {
    const { counts, items } = await clientOf(team).call('specs.sources.without', { params: { orgId: team.orgId, projectId: target.project.id }, query: {} })
    return `${counts.withSource}/${counts.requirements} ${items.map((i) => i.anchor).join(',')}`
  }
  return { target, documentId, project, list: `${project}/requirements-without-source`, inApi }
}

const home = (page: Page): Locator => page.locator('[data-home-sources]')

test('the number and the list, the project’s switch, a source from the warning and from the filter, gone and back, and the approval', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId, project, list, inApi } = await setUp(team)
  const reader = team.people[VIEWER]!.page

  await test.step('nobody asks for sources: the home and the list have the number, the document says nothing', async () => {
    await openShown(page, team, project, home(page))
    await expect(home(page)).toContainText('1 of 3 requirements have a source.')
    await expect(home(page).locator('[data-home-sources-link]')).toHaveText('See the 2 without a source')
    await expectNoSeriousViolations(page)
    await home(page).locator('[data-home-sources-link]').click()
    await expect(page).toHaveURL(new RegExp(`${list}$`))
    await expect(page.locator('[data-without-counts]')).toHaveText('1 of 3 requirements have a source.')
    await expect(missing(page)).toHaveText([/Requirement 1\s*Ask for a refund/, /Requirement 3\s*Rückzahlung prüfen/])
    await expect(page.locator('[data-without-optional]')).toContainText(en('specs.sources.without.optional'))
    expect(await inApi()).toBe('1/3 1,3')
    await expectNoSeriousViolations(page)
    await narrow(page)

    await openDocument(reader, team, target, 'requirements')
    await tab(reader, 'checks').click()
    await expect(reader.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready')
    await expect(findings(reader)).toHaveCount(0)
    await tab(reader, 'sources').click()
    await expect(heading(reader)).toHaveText('Sources (1)')
    await expect(coverage(reader)).toHaveCount(0)
  })

  await test.step('the switch, by keyboard; a reload keeps it', async () => {
    await page.locator('[data-without-optional] a').click()
    const box = page.locator('[data-writing-standard-source-required]')
    await expect(box).not.toBeChecked()
    await box.focus()
    await page.keyboard.press('Space')
    await page.locator('[data-writing-standard-save]').press('Enter')
    await expect(page.locator('[data-writing-standard]')).toContainText(en('specs.project.writingStandard.saved'))
    await expectNoSeriousViolations(page)
    await page.reload()
    await expect(box).toBeChecked()
    // who only reads the project sees it, and cannot change it
    await openShown(reader, team, `${project}/settings/templates`, reader.locator('[data-writing-standard]'))
    await expect(reader.locator('[data-writing-standard-source-required]')).toBeChecked()
    await expect(reader.locator('[data-writing-standard-source-required]')).toBeDisabled()
  })

  await test.step('from the list to the place in the text; the tab has the number', async () => {
    await openShown(page, team, list, missing(page).first())
    await expect(page.locator('[data-without-optional]')).toHaveCount(0)
    await missing(page).nth(1).locator('[data-without-place]').click()
    await expect(editorArea(page)).toHaveAttribute('data-editor-ready', 'true')
    await expect(coverage(page)).toHaveAttribute('data-source-coverage', '1/3')
    const place = (on: Page) => on.locator('[data-spec-editor-content] h3', { hasText: 'Rückzahlung prüfen' })
    await expect.poll(() => page.evaluate(() => document.getSelection()?.anchorNode?.parentElement?.closest('h1, h2, h3')?.textContent ?? '')).toContain('Rückzahlung prüfen')
    await expect(place(page)).toBeInViewport()
    // the same for somebody who only reads
    await openShown(reader, team, list, missing(reader).first())
    await missing(reader).nth(1).locator('[data-without-place]').press('Enter')
    await expect(coverage(reader)).toHaveAttribute('data-source-coverage', '1/3')
    await expect(place(reader)).toBeInViewport()
  })

  await openDocument(reader, team, target, 'requirements')
  await tab(reader, 'checks').click()
  await expect(findings(reader)).toHaveCount(2)
  await expect(reader.locator('[data-check-add-source]')).toHaveCount(0)

  await test.step('Add source from the warning: the warning goes, here and on the other page, without a reload', async () => {
    await tab(page, 'checks').click()
    await expect(findings(page)).toHaveCount(2)
    await expect(findings(page).first()).toContainText('Requirement 1 has no source: neither it nor any of its criteria says where it comes from.')
    await expectNoSeriousViolations(page)
    await page.locator('[data-check-add-source="1"]').click()
    await addStatement(page, '1', 'Asked for by the support team.')
    await expect(heading(page)).toBeFocused()
    await expect(coverage(page)).toHaveAttribute('data-source-coverage', '2/3')
    await tab(page, 'checks').click()
    await expect(findings(page)).toHaveCount(1)
    await expect(findings(reader)).toHaveCount(1)
  })

  await test.step('the filter, by keyboard alone: the last one gets a source', async () => {
    await tab(page, 'sources').click()
    const toggle = page.locator('[data-sources-without-toggle]')
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(missing(page)).toHaveText([/Requirement 3\s*Rückzahlung prüfen/])
    await expectNoSeriousViolations(page)
    await narrow(page)
    await missing(page).locator('[data-without-add]').press('Enter')
    await addStatement(page, '3', 'Asked for by the auditors.')
    await expect(coverage(page)).toHaveText(en('specs.sources.without.all'))
    await expect(heading(page)).toBeFocused()
    await expect(findings(reader)).toHaveCount(0)
    expect(await inApi()).toBe('3/3 ')
  })

  await test.step('the last source of a requirement taken away brings the warning back, and the same number everywhere', async () => {
    await page.locator('li:has(> [data-source-group="3"]) [data-source-remove]').click()
    await page.getByRole('button', { name: en('specs.sources.remove'), exact: true }).last().click()
    await expect(coverage(page)).toHaveAttribute('data-source-coverage', '2/3')
    await expect(findings(reader)).toHaveCount(1)
    await expect(findings(reader)).toContainText('Requirement 3 has no source')
    expect(await inApi()).toBe('2/3 3')
    await openShown(reader, team, project, home(reader))
    await expect(home(reader)).toHaveAttribute('data-home-sources', '2/3')
    await openShown(reader, team, `${list}?document=${documentId}`, missing(reader).first())
    await expect(reader.locator('[data-without-counts]')).toHaveText('2 of 3 requirements have a source.')
    await expect(reader.locator('[data-without-one]')).toBeVisible()
  })

  await test.step('the approval counts it and goes through', async () => {
    const bar = page.locator('[data-workflow-phase="requirements"]')
    await pressStep(page, 'requirements', 'approve')
    const dialog = page.locator('[data-settings-dialog="approve-phase"]')
    await expect(dialog.locator('[data-approve-without-source="1"]')).toHaveText('1 requirement has no source.')
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-approve-confirm]').click()
    await expect(bar).toHaveAttribute('data-state', 'approved')
    // approved: nothing is added here any more, and the list says which document it is
    await expect(page.locator('[data-sources-without-toggle]')).toHaveAttribute('aria-pressed', 'true')
    await expect(missing(page)).toHaveCount(1)
    await expect(page.locator('[data-without-add]')).toHaveCount(0)
    await expect(reader.locator('[data-without-approved]')).toHaveCount(1)
  })
  // the text was never touched
  expect(await storedMarkdown(team, documentId)).toBe(REQUIREMENTS)
})
