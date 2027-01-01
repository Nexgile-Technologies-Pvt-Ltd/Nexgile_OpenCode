/**
 * DOC-5's document templates on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Edit (criterion 1): the owner opens Project settings, Templates: every type is listed in its group, Requirements
 *   is the built-in text; typing marks it Unsaved, moving to another type and back keeps the text, Discard changes
 *   takes it back, Save marks it Edited. A spec created in the New spec dialog afterwards starts from the template
 *   (title and description filled in); a spec created before keeps the built-in text. axe on the tab.
 * - Reset (criterion 2): Reset to built-in asks again, then shows the built-in text, and the next spec gets the code's
 *   text byte for byte.
 * - Limits and rights: a work item template over 16 KB turns the size line red and Save off; a project Viewer reads
 *   the templates without any control to change them, and the API refuses their save with 403.
 * - Organisation templates (criterion 3): only an organisation owner or admin has the switch; a template saved for the
 *   organisation is copied into a project created afterwards, not into one made before.
 * - Keyboard: the types are buttons in the tab order, and Enter opens one.
 * - Corner cases: a slow save while the person opens another type (the other type keeps its text), typing during a
 *   save (kept, unsaved), a double click (one save), a save the network drops (said, text kept), the UTF-8 limit with
 *   'é', other scripts and emoji in a new spec, two tabs (the last save wins), 320 px with axe, and a save after the
 *   project was archived (not found).
 */
import type { Page } from '@playwright/test'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { builtInTemplate } from '@nexgile/spec-model/templates'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, testBefore as test, type SpecsTeam } from './support/specs-fixtures.ts'
import { storedMarkdown } from './support/spec-editor.ts'

const VIEWER = 'viewer@acme.test'
const REQUIREMENTS = '# Requirements: {{title}}\n\n## Overview\n\n{{description}}\n\n## Terminology\n\n## Requirements\n'

const templatesPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/templates`
const typeButton = (page: Page, type: string) => page.locator(`[data-template-type="${type}"]`)
const text = (page: Page) => page.locator('[data-template-text]')
const state = (page: Page) => page.locator('[data-template-state]')

async function openTemplates(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await page.goto(templatesPath(team, key))
  await expect(page.locator('[data-templates-settings]')).toBeVisible()
  await expect(text(page)).toBeVisible()
}

/** The stored text of a spec's document. */
async function specDocument(team: SpecsTeam, specId: string, kind: string): Promise<string> {
  const spec = await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId } })
  const doc = spec.documents.find(d => d.kind === kind)
  if (!doc) throw new Error(`the spec has no ${kind} document`)
  return storedMarkdown(team, doc.id)
}

test('edit, discard and save a template: the next spec starts from it, an existing spec does not change; Reset to built-in gives the code\'s text back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Templates', key: 'TPL' })
  const before = await createSpec(team, project.id, { name: 'Made before', type: 'feature', description: 'First.' })

  await openTemplates(page, team, 'TPL')
  await expect(page.locator('[data-template-placeholders]')).toContainText(en('specs.project.templates.placeholders', { titlePlaceholder: '{{title}}', descriptionPlaceholder: '{{description}}' }))
  await expect(page.locator('[data-template-type]')).toHaveCount(25) // 19, DOC-3's Decision, RPL-2's three of a data migration, DSI-7's requirements of a feature that uses AI, and MAP-4's design of a feature
  await expect(page.locator('[data-template-list] h3')).toHaveText([en('specs.project.templates.group.spec'), en('specs.project.templates.group.product'), en('specs.project.templates.group.design'), en('specs.project.templates.group.workItem')])
  await expect(typeButton(page, 'spec-requirements')).toHaveAttribute('aria-current', 'true')
  await expect(state(page)).toHaveAttribute('data-template-state', 'built-in')
  await expect(text(page)).toHaveValue(builtInTemplate('spec-requirements'))
  await expect(page.locator('[data-template-save]')).toBeDisabled()
  await expect(page.locator('[data-template-reset]')).toBeDisabled()
  await expectNoSeriousViolations(page)

  // Typing marks it Unsaved; another type and back keeps the text; Discard takes it back
  await text(page).fill(REQUIREMENTS)
  await expect(typeButton(page, 'spec-requirements')).toContainText(en('specs.project.templates.unsaved'))
  await typeButton(page, 'spec-tasks').click()
  await expect(text(page)).toHaveValue(builtInTemplate('spec-tasks'))
  await typeButton(page, 'spec-requirements').click()
  await expect(text(page)).toHaveValue(REQUIREMENTS)
  await page.locator('[data-template-discard]').click()
  await expect(text(page)).toHaveValue(builtInTemplate('spec-requirements'))
  await expect(typeButton(page, 'spec-requirements')).not.toContainText(en('specs.project.templates.unsaved'))

  // Save: Edited in the list and on the editor
  await text(page).fill(REQUIREMENTS)
  await page.locator('[data-template-save]').click()
  await expect(page.getByText(en('specs.project.templates.saved'))).toBeVisible()
  await expect(typeButton(page, 'spec-requirements')).toHaveAttribute('data-template-customised', '')
  await expect(state(page)).toHaveAttribute('data-template-state', 'customised')
  await expect(page.locator('[data-template-save]')).toBeDisabled()
  // a reload shows what was saved
  await page.reload()
  await expect(text(page)).toHaveValue(REQUIREMENTS)
  await expectNoSeriousViolations(page)

  // A new spec through the New spec dialog starts from the template
  await page.goto(`${specsPaths.project(team.orgSlug, 'TPL')}/requirements`)
  await page.locator('[data-new-spec]').click()
  // the button leads to New change, and the dialog stands behind its "More choices"
  await page.locator('[data-more-choices]').click()
  const dialog = page.locator('[data-settings-dialog="new-spec"]')
  await dialog.getByLabel(en('specs.project.newSpec.name'), { exact: true }).fill('Dark mode')
  await dialog.getByLabel(en('specs.project.newSpec.description'), { exact: true }).fill('Switch themes at night.')
  await dialog.getByRole('button', { name: en('specs.project.newSpec.create') }).click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.spec(team.orgSlug, 'TPL', 'dark-mode')}`)
  const specs = await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  const dark = specs.items.find(s => s.slug === 'dark-mode')!
  expect(await specDocument(team, dark.id, 'requirements')).toBe('# Requirements: Dark mode\n\n## Overview\n\nSwitch themes at night.\n\n## Terminology\n\n## Requirements\n')
  // the spec made before is as it was, and the other documents keep the built-in text
  expect(await specDocument(team, before.id, 'requirements')).toBe(buildStarterDocument('requirements', 'Made before', 'First.'))
  expect(await specDocument(team, dark.id, 'design')).toBe(buildStarterDocument('design', 'Dark mode', undefined))

  // Reset to built-in asks again, then the next spec gets the code's text
  await openTemplates(page, team, 'TPL')
  await page.locator('[data-template-reset]').click()
  await expect(page.getByText(en('specs.project.templates.resetHint'))).toBeVisible()
  await page.locator('[data-template-reset-confirm]').click()
  await expect(page.getByText(en('specs.project.templates.resetDone'))).toBeVisible()
  await expect(text(page)).toHaveValue(builtInTemplate('spec-requirements'))
  await expect(state(page)).toHaveAttribute('data-template-state', 'built-in')
  await expect(typeButton(page, 'spec-requirements')).not.toHaveAttribute('data-template-customised', '')
  const after = await createSpec(team, project.id, { name: 'After reset', type: 'feature' })
  expect(await specDocument(team, after.id, 'requirements')).toBe(buildStarterDocument('requirements', 'After reset', undefined))
})

test('a work item template over 16 KB cannot be saved; a project Viewer reads the templates and cannot change them', async ({ page, browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Limits', key: 'LIM' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')

  await openTemplates(page, team, 'LIM')
  await typeButton(page, 'work-item').click()
  await expect(text(page)).toHaveValue('')
  await text(page).fill('a'.repeat(16 * 1024 + 1))
  await expect(text(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('[data-template-save]')).toBeDisabled()
  // not "16.0 KB of 16 KB", which looks as if it fitted
  await expect(page.getByText(en('specs.project.templates.tooLong', { kb: 16 }), { exact: true })).toBeVisible()
  await text(page).fill('## Why {{title}}\n')
  await page.locator('[data-template-save]').click()
  await expect(typeButton(page, 'work-item')).toHaveAttribute('data-template-customised', '')
  // a work item made without a description starts from it
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Export CSV' } })
  expect(item.description.purpose).toBe('## Why Export CSV\n')

  // The Viewer: the tab, the text, no controls, and a 403 from the API
  const viewer = team.people[VIEWER]!
  await openTemplates(viewer.page, team, 'LIM')
  await expect(viewer.page.getByText(en('specs.project.templates.readOnly'))).toBeVisible()
  await expect(text(viewer.page)).toHaveAttribute('readonly', '')
  await expect(viewer.page.locator('[data-template-save]')).toHaveCount(0)
  await expect(viewer.page.locator('[data-template-reset]')).toHaveCount(0)
  await expect(viewer.page.locator('[data-template-scope-picker]')).toHaveCount(0)
  await typeButton(viewer.page, 'work-item').click()
  await expect(text(viewer.page)).toHaveValue('## Why {{title}}\n')
  const refused = await viewer.page.request.put(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/templates/work-item`, { data: { markdown: 'x' } })
  expect(refused.status()).toBe(403)
  await expectNoSeriousViolations(viewer.page)
})

test('an organisation template is copied into projects created afterwards; the keyboard reaches and opens every type', async ({ page, browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Older', key: 'OLD' })

  await openTemplates(page, team, 'OLD')
  await page.locator('[data-template-scope-option="org"]').check()
  await expect(page.locator('[data-templates-settings]')).toHaveAttribute('data-template-scope', 'org')
  await expect(page.getByText(en('specs.project.templates.scope.orgHint'))).toBeVisible()
  await typeButton(page, 'spec-tasks').click()
  await expect(text(page)).toHaveValue(builtInTemplate('spec-tasks'))
  await text(page).fill('# Plan for {{title}}\n\n- [ ] 1. Agree the scope\n')
  await page.locator('[data-template-save]').click()
  await expect(page.getByText(en('specs.project.templates.savedOrg'))).toBeVisible()
  await expectNoSeriousViolations(page)

  // the project made before keeps the built-in text
  await page.locator('[data-template-scope-option="project"]').check()
  await typeButton(page, 'spec-tasks').click()
  await expect(state(page)).toHaveAttribute('data-template-state', 'built-in')

  // a project made afterwards has it as its own
  const newer = await createProject(team, { name: 'Newer', key: 'NEW' })
  await openTemplates(page, team, 'NEW')
  await expect(typeButton(page, 'spec-tasks')).toHaveAttribute('data-template-customised', '')
  const spec = await createSpec(team, newer.id, { name: 'Billing', type: 'feature' })
  expect(await specDocument(team, spec.id, 'tasks')).toBe('# Plan for Billing\n\n- [ ] 1. Agree the scope\n')

  // keyboard: Tab reaches the type buttons, Enter opens one
  await typeButton(page, 'spec-requirements').focus()
  await page.keyboard.press('Tab')
  await expect(typeButton(page, 'spec-design')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(typeButton(page, 'spec-design')).toHaveAttribute('aria-current', 'true')
  await expect(text(page)).toHaveValue(builtInTemplate('spec-design'))
})

test('corner cases: a slow save while the person moves on, typing during a save, a double click, a failed save, other scripts and emoji, two tabs, an archived project, 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // the dropped save below is a network error, and the save to the archived project a 404, which browsers log
  consoleGuard.allow(/ERR_FAILED|Failed to fetch|status of 404/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Corners', key: 'CRN' })
  const templateUrl = (type: string) => `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/templates/${type}`
  await openTemplates(page, team, 'CRN')

  // A slow save, and the person opens another type before it ends: the other type keeps its own text, the saved one
  // is marked Edited, and coming back shows what was saved.
  await page.route(templateUrl('spec-requirements'), async route => {
    if (route.request().method() === 'PUT') await new Promise(resolve => setTimeout(resolve, 1_500))
    await route.continue()
  })
  await text(page).fill('# Slow {{title}}\n')
  await page.locator('[data-template-save]').click()
  await typeButton(page, 'spec-design').click()
  await expect(text(page)).toHaveValue(builtInTemplate('spec-design'))
  await expect(typeButton(page, 'spec-requirements')).toHaveAttribute('data-template-customised', '', { timeout: 10_000 })
  await expect(text(page)).toHaveValue(builtInTemplate('spec-design'))
  await expect(state(page)).toHaveAttribute('data-template-state', 'built-in')
  await expect(page.getByText(en('specs.project.templates.saved'))).toHaveCount(0)
  await typeButton(page, 'spec-requirements').click()
  await expect(text(page)).toHaveValue('# Slow {{title}}\n')
  await expect(typeButton(page, 'spec-requirements')).not.toContainText(en('specs.project.templates.unsaved'))

  // Typing while a save is on its way stays, still unsaved; what was saved is the text at the click.
  await text(page).fill('# Saved {{title}}\n')
  await page.locator('[data-template-save]').click()
  // the caret at the end of the text: after fill() Firefox leaves it on the first line, where End stops
  await text(page).evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(box.value.length, box.value.length))
  await text(page).pressSequentially('More.')
  await expect(page.getByText(en('specs.project.templates.saved'))).toBeVisible({ timeout: 10_000 })
  await expect(text(page)).toHaveValue('# Saved {{title}}\nMore.')
  await expect(typeButton(page, 'spec-requirements')).toContainText(en('specs.project.templates.unsaved'))
  const stored = await clientOf(team).call('specs.templates.get', { params: { orgId: team.orgId, projectId: project.id, type: 'spec-requirements' } })
  expect(stored.markdown).toBe('# Saved {{title}}\n')
  await page.unroute(templateUrl('spec-requirements'))

  // A double click saves once.
  const puts: string[] = []
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().includes('/templates/')) puts.push(request.url())
  })
  await text(page).fill('# Once {{title}}\n')
  await page.locator('[data-template-save]').dblclick()
  await expect(page.getByText(en('specs.project.templates.saved'))).toBeVisible()
  expect(puts).toHaveLength(1)

  // A save the network drops says so and keeps the text; the next one works.
  await page.route(templateUrl('spec-tasks'), route => (route.request().method() === 'PUT' ? route.abort() : route.continue()))
  await typeButton(page, 'spec-tasks').click()
  await text(page).fill('# Tasks {{title}}\n')
  await page.locator('[data-template-save]').click()
  await expect(page.getByText(en('specs.project.errors.offline'))).toBeVisible()
  await expect(text(page)).toHaveValue('# Tasks {{title}}\n')
  await expect(typeButton(page, 'spec-tasks')).toContainText(en('specs.project.templates.unsaved'))
  await page.unroute(templateUrl('spec-tasks'))
  await page.locator('[data-template-save]').click()
  await expect(page.getByText(en('specs.project.templates.saved'))).toBeVisible()

  // Other scripts and emoji: the limit counts UTF-8 bytes (8,192 'é' are the work item's 16 KB, one more byte is too
  // many), and the text is copied into the new spec as it is.
  await typeButton(page, 'work-item').click()
  await text(page).fill('é'.repeat(8_192))
  await expect(text(page)).not.toHaveAttribute('aria-invalid', 'true')
  await text(page).fill('é'.repeat(8_192) + 'a')
  await expect(text(page)).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('[data-template-save]')).toBeDisabled()
  await page.locator('[data-template-discard]').click()
  const world = '# {{title}} 🚀\n\nÜberblick · 日本語 · مرحبا · Ελληνικά\n\n{{description}}\n'
  await typeButton(page, 'spec-requirements').click()
  await text(page).fill(world)
  await page.locator('[data-template-save]').click()
  await expect(page.getByText(en('specs.project.templates.saved'))).toBeVisible()
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature', description: 'Bezahlen 💳 in einem Schritt' })
  expect(await specDocument(team, spec.id, 'requirements')).toBe('# Checkout 🚀\n\nÜberblick · 日本語 · مرحبا · Ελληνικά\n\nBezahlen 💳 in einem Schritt\n')

  // Two tabs: the second one is told that the text changed and keeps its own; saved again, it replaces the other.
  const second = await page.context().newPage()
  await openTemplates(second, team, 'CRN')
  await typeButton(second, 'product-users').click()
  await typeButton(page, 'product-users').click()
  // written before the first saves: a tab that nobody wrote in yet takes the new text when somebody comes back to it
  await text(second).fill('# Second tab\n')
  await text(page).fill('# First tab\n')
  await page.locator('[data-template-save]').click()
  await expect(page.getByText(en('specs.project.templates.saved'))).toBeVisible()
  consoleGuard.allow(/status of 409/)
  await second.locator('[data-template-save]').click()
  await expect(second.getByText(en('specs.project.templates.changedMeanwhile'))).toBeVisible()
  await expect(text(second)).toHaveValue('# Second tab\n')
  await second.locator('[data-template-save]').click()
  await expect(second.getByText(en('specs.project.templates.saved'))).toBeVisible()
  await page.reload()
  await typeButton(page, 'product-users').click()
  await expect(text(page)).toHaveValue('# Second tab\n')
  await second.close()

  // 320 px wide: no horizontal scroll, the text and Save reachable.
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(text(page)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.locator('[data-template-save]').scrollIntoViewIfNeeded()
  await expect(page.locator('[data-template-save]')).toBeInViewport()
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  // The project archived meanwhile: the save is refused as not found, and nothing is stored.
  await text(page).fill('# After the archive\n')
  await clientOf(team).call('specs.projects.delete', { params: { orgId: team.orgId, projectId: project.id } })
  await page.locator('[data-template-save]').click()
  await expect(page.getByText(en('specs.project.errors.notFound'))).toBeVisible()
})
