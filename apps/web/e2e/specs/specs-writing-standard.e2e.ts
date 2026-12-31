/**
 * GRN-9's writing standard and stable requirement IDs on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`).
 *
 * - The setting: the owner opens Project settings, Templates: the Writing standard is numbered without sections; Stable
 *   IDs, Terminology and Behaviour and rules mark it changed, Discard takes them back, Save keeps them (after a reload
 *   too), and the built-in Requirements template on the same tab shows `REQ-{{prefix}}-001` and both sections. axe.
 * - What follows it: a new spec "Checkout" starts with `REQ-CHK-001` and both sections; in its editor, Insert
 *   requirement adds `REQ-CHK-002` after it, before Behaviour and rules, its title selected so typing names it; Insert
 *   EARS criterion under REQ-CHK-001 names criterion AC-CHK-001.4, and under REQ-CHK-002 AC-CHK-002.2; the stored
 *   document says so; a task naming AC-CHK-002.1 covers it in the traceability, one naming AC-CHK-009.1 is SPEC102.
 * - A requirement moved above the first keeps its ID, and Insert requirement then gives the next after the highest; in a
 *   document without any requirement it takes the project's form, and text typed right after the press is kept whole.
 * - Rights and corner cases: a project Viewer and Editor read the standard with every control off, and the API refuses
 *   their save with 403; a save the network drops says so and keeps the choice; two tabs (the second save keeps what
 *   the first changed, and both show it); keyboard only (after Save or Discard the focus stays on the chosen ID style); 320 px with
 *   axe; a project with the default standard still writes "Requirement 1".
 */
import type { Page } from '@playwright/test'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { builtInTemplate } from '@nexgile/spec-model/templates'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { en } from '../support/session-checks.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorMarkdown, openDocument, seedDocument, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'

const VIEWER = 'viewer@acme.test'
const EDITOR = 'editor@acme.test'
const STABLE_ALL = { requirementIds: 'stable', terminology: true, behaviourRules: true } as const

const templatesPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/templates?tab=change`
const section = (page: Page) => page.locator('[data-writing-standard]')
const idStyle = (page: Page, style: string) => page.locator(`[data-writing-standard-id-style="${style}"]`)
const sectionBox = (page: Page, key: string) => page.locator(`[data-writing-standard-section="${key}"]`)
const save = (page: Page) => page.locator('[data-writing-standard-save]')
const templateText = (page: Page) => page.locator('[data-template-text]')

async function openTemplates(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await page.goto(templatesPath(team, key))
  await expect(section(page)).toBeVisible()
  await expect(templateText(page)).toBeVisible()
}

async function editorTarget(team: SpecsTeam, projectId: string, name: string): Promise<EditorSpec> {
  const spec = await createSpec(team, projectId, { name, type: 'feature' })
  const project = await clientOf(team).call('specs.projects.get', { params: { orgId: team.orgId, projectId } })
  return { project, spec, documents: Object.fromEntries(spec.documents.map(d => [d.kind, d.id])) } as EditorSpec
}

test('stable IDs and both sections: the setting, a new spec, Insert requirement and Insert EARS criterion take the next free ID, and the traceability counts AC IDs', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Standard', key: 'STD' })

  // the setting: numbered without sections until changed
  await openTemplates(page, team, 'STD')
  await expect(section(page)).toHaveAttribute('data-writing-standard-ids', 'numbered')
  await expect(idStyle(page, 'numbered')).toBeChecked()
  await expect(sectionBox(page, 'terminology')).not.toBeChecked()
  await expect(sectionBox(page, 'behaviourRules')).not.toBeChecked()
  await expect(save(page)).toBeDisabled()
  await expect(templateText(page)).toHaveValue(builtInTemplate('spec-requirements'))
  await expect(page.locator('[data-template-placeholders]')).toContainText(en('specs.project.templates.prefixPlaceholder', { prefixPlaceholder: '{{prefix}}' }))
  await expectNoSeriousViolations(page)

  // choose, discard, choose again (by keyboard for the radio), save
  await idStyle(page, 'stable').check()
  await sectionBox(page, 'terminology').check()
  await expect(save(page)).toBeEnabled()
  await page.locator('[data-writing-standard-discard]').click()
  await expect(idStyle(page, 'numbered')).toBeChecked()
  await expect(sectionBox(page, 'terminology')).not.toBeChecked()
  await expect(save(page)).toBeDisabled()
  await idStyle(page, 'numbered').focus()
  await page.keyboard.press('ArrowDown')
  await expect(idStyle(page, 'stable')).toBeChecked()
  await sectionBox(page, 'terminology').check()
  await sectionBox(page, 'behaviourRules').check()
  // a double click saves once
  await save(page).dblclick()
  await expect(page.getByText(en('specs.project.writingStandard.saved'))).toBeVisible()
  await expect(section(page)).toHaveAttribute('data-writing-standard-ids', 'stable')
  await expect(save(page)).toBeDisabled()
  // the built-in Requirements template on screen follows it
  await expect(templateText(page)).toHaveValue(builtInTemplate('spec-requirements', STABLE_ALL))
  await page.reload()
  await expect(idStyle(page, 'stable')).toBeChecked()
  await expect(sectionBox(page, 'terminology')).toBeChecked()
  await expect(sectionBox(page, 'behaviourRules')).toBeChecked()
  await expect(templateText(page)).toHaveValue(builtInTemplate('spec-requirements', STABLE_ALL))
  await expectNoSeriousViolations(page)
  // the double click saved once: one activity row
  const activity = await clientOf(team).call('specs.activity.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  expect(activity.items.filter(e => e.verb === 'specs.writing_standard.updated')).toHaveLength(1)

  // a new spec starts with REQ-CHK-001, Terminology and Behaviour and rules
  const target = await editorTarget(team, project.id, 'Checkout')
  const requirementsId = target.documents.requirements!
  const first = await storedMarkdown(team, requirementsId)
  expect(first).toBe(buildStarterDocument('requirements', 'Checkout', undefined, 'feature', undefined, undefined, { standard: STABLE_ALL }))
  expect(first).toContain('### REQ-CHK-001: <requirement title>')

  // Insert requirement: REQ-CHK-002 after REQ-CHK-001, before Behaviour and rules, its title selected
  await openDocument(page, team, target, 'requirements')
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Refunds')
  await expect.poll(async () => editorMarkdown(page, 'requirements')).toContain('### REQ-CHK-002: Refunds\n')
  const withTwo = await editorMarkdown(page, 'requirements')
  expect(withTwo.indexOf('### REQ-CHK-002: Refunds')).toBeGreaterThan(withTwo.indexOf('### REQ-CHK-001'))
  expect(withTwo.indexOf('### REQ-CHK-002: Refunds')).toBeLessThan(withTwo.indexOf('## Behaviour and rules'))

  // Insert EARS criterion under REQ-CHK-001: criterion AC-CHK-001.4
  await caretAtEndOf(page, 'WHILE <state> THE <system> SHALL <response>')
  await runDocumentAction(page, 'insert-ears')
  const dialog = page.locator('[data-insert-ears]')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-insert-ears-where]')).toHaveAttribute('data-insert-ears-id', 'AC-CHK-001.4')
  await expect(dialog.locator('[data-insert-ears-where]')).toHaveText(en('specs.productDocs.insertEars.whereId', { id: 'AC-CHK-001.4', requirement: 'REQ-CHK-001: <requirement title>' }))
  await dialog.locator('[data-ears-pattern="ubiquitous"]').click()
  await dialog.locator('[data-ears-field="system"]').fill('system')
  await dialog.locator('[data-ears-field="response"]').fill('accept cards and vouchers')
  await expectNoSeriousViolations(page, { include: '[data-insert-ears]' })
  await dialog.locator('[data-insert-ears-submit]').click()
  await expect(dialog).toHaveCount(0)
  expect(await editorMarkdown(page, 'requirements')).toContain('3. WHILE <state> THE <system> SHALL <response>\n4. THE system SHALL accept cards and vouchers\n')

  // under REQ-CHK-002 (one criterion so far): AC-CHK-002.2
  await caretAtEndOf(page, 'Refunds')
  await runDocumentAction(page, 'insert-ears')
  await expect(dialog.locator('[data-insert-ears-where]')).toHaveAttribute('data-insert-ears-id', 'AC-CHK-002.2')
  await dialog.locator('[data-ears-pattern="event"]').click()
  await dialog.locator('[data-ears-field="trigger"]').fill('a refund is asked for')
  await dialog.locator('[data-ears-field="system"]').fill('system')
  await dialog.locator('[data-ears-field="response"]').fill('show the refund within 2 seconds')
  await dialog.locator('[data-insert-ears-submit]').click()
  const stored = await untilStored(team, requirementsId, md => md.includes('2. WHEN a refund is asked for THEN THE system SHALL show the refund within 2 seconds'), 'the second criterion of REQ-CHK-002')
  expect(stored).toContain('### REQ-CHK-002: Refunds')

  // a task naming AC-CHK-002.1 covers it; one naming AC-CHK-009.1 is not a criterion
  await seedDocument(team, target.documents.tasks!, '# Implementation Plan: Checkout\n\n- [ ] 1. Refunds\n  - _Requirements: AC-CHK-002.1, AC-CHK-009.1_\n')
  const trace = await clientOf(team).call('specs.traceability.get', { params: { orgId: team.orgId, specId: target.spec.id } })
  expect(trace.criteria.map(c => c.id)).toEqual(['AC-CHK-001.1', 'AC-CHK-001.2', 'AC-CHK-001.3', 'AC-CHK-001.4', 'AC-CHK-002.1', 'AC-CHK-002.2'])
  expect(trace.criteria.find(c => c.id === 'AC-CHK-002.1')!.tasks.map(t => t.id)).toEqual(['1'])
  expect(trace.covered).toBe(1)
  const checks = await clientOf(team).call('specs.checks.get', { params: { orgId: team.orgId, specId: target.spec.id } })
  expect(checks.findings.filter(f => f.code === 'SPEC102').map(f => f.message)).toEqual([expect.stringContaining('AC-CHK-009.1')])
  expect(checks.findings.some(f => f.code === 'SPEC112' || f.code === 'SPEC101' || f.code.startsWith('EARS'))).toBe(false)
})

test('a requirement moved above the first keeps its ID, and Insert requirement then takes the next after the highest; a default project still writes Requirement 1', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Moves', key: 'MOV' })
  await clientOf(team).call('specs.writingStandard.put', { params: { orgId: team.orgId, projectId: project.id }, body: { requirementIds: 'stable', terminology: false, behaviourRules: false } })
  const target = await editorTarget(team, project.id, 'Payments')
  // REQ-PYM-003 written first, as if moved above 001 and 002
  await seedDocument(
    team,
    target.documents.requirements!,
    [
      '# Requirements Document: Payments',
      '',
      '## Requirements',
      '',
      '### REQ-PYM-003: Receipts',
      '',
      '#### Acceptance Criteria',
      '',
      '1. WHEN a payment succeeds THEN THE system SHALL email a receipt',
      '',
      '### REQ-PYM-001: Pay',
      '',
      '#### Acceptance Criteria',
      '',
      '1. THE system SHALL take cards',
      '',
    ].join('\n'),
  )
  await openDocument(page, team, target, 'requirements')
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Refunds')
  const md = await untilStored(team, target.documents.requirements!, m => m.includes('### REQ-PYM-004: Refunds'), 'REQ-PYM-004 after 003 and 001')
  expect(md.indexOf('### REQ-PYM-003: Receipts')).toBeLessThan(md.indexOf('### REQ-PYM-001: Pay'))
  expect(md).not.toContain('REQ-PYM-002')
  const trace = await clientOf(team).call('specs.traceability.get', { params: { orgId: team.orgId, specId: target.spec.id } })
  expect(trace.criteria.map(c => c.id)).toEqual(['AC-PYM-003.1', 'AC-PYM-001.1', 'AC-PYM-004.1'])

  // a document without any requirement takes the project's stable form, its prefix from the title; what is typed right
  // after the press goes into the title whole (the style is read when the action shows, not on the press)
  const bare = await editorTarget(team, project.id, 'Search filters')
  await seedDocument(team, bare.documents.requirements!, '# Requirements Document: Search filters\n\nSome intro.\n')
  const styleRead = page.waitForResponse(r => r.url().endsWith('/writing-standard') && r.request().method() === 'GET')
  await openDocument(page, team, bare, 'requirements')
  await styleRead
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Filter by date')
  await untilStored(team, bare.documents.requirements!, m => m.includes('## REQ-SF-001: Filter by date\n'), 'REQ-SF-001 with its whole title')

  // a project that never saved a standard: Requirement 1, as before; Insert requirement there gives Requirement 2
  const plain = await createProject(team, { name: 'Plain', key: 'PLN' })
  const other = await editorTarget(team, plain.id, 'Sign in')
  expect(await storedMarkdown(team, other.documents.requirements!)).toBe(buildStarterDocument('requirements', 'Sign in', undefined))
  await openDocument(page, team, other, 'requirements')
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Sign out')
  await untilStored(team, other.documents.requirements!, m => m.includes('### Requirement 2: Sign out'), 'Requirement 2 in a numbered project')
})

test('rights and corner cases: a Viewer and an Editor read it with every control off and the API refuses them; a dropped save; two tabs; 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [
    { email: VIEWER, orgRole: 'viewer' },
    { email: EDITOR, orgRole: 'editor' },
  ])
  const project = await createProject(team, { name: 'Rights', key: 'RGT' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await addProjectMember(team, project.id, EDITOR, 'editor')

  for (const email of [VIEWER, EDITOR]) {
    const other = team.people[email]!.page
    await openTemplates(other, team, 'RGT')
    await expect(section(other)).toContainText(en('specs.project.writingStandard.readOnly'))
    await expect(idStyle(other, 'numbered')).toBeChecked()
    await expect(idStyle(other, 'stable')).toBeDisabled()
    await expect(sectionBox(other, 'terminology')).toBeDisabled()
    await expect(other.locator('[data-writing-standard-save]')).toHaveCount(0)
    await expectNoSeriousViolations(other)
    const refused = await clientOf(team, team.people[email]!)
      .call('specs.writingStandard.put', { params: { orgId: team.orgId, projectId: project.id }, body: STABLE_ALL })
      .then(() => 200, (err: { status?: number }) => err.status)
    expect(refused).toBe(403)
  }
  expect(await clientOf(team).call('specs.writingStandard.get', { params: { orgId: team.orgId, projectId: project.id } })).toEqual({ requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'en' })

  // a save the network drops: said, the choice kept, and a retry saves it
  await openTemplates(page, team, 'RGT')
  consoleGuard.allow(OFFLINE_ERRORS)
  await page.route('**/writing-standard', route => (route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.fallback()))
  await idStyle(page, 'stable').check()
  await save(page).click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('specs.project.errors.offline') })).toBeVisible()
  await expect(idStyle(page, 'stable')).toBeChecked()
  await expect(save(page)).toBeEnabled()
  await page.unroute('**/writing-standard')
  await save(page).click()
  await expect(page.getByText(en('specs.project.writingStandard.saved'))).toBeVisible()

  // two tabs: the second saves later and keeps what the first changed meanwhile; the first shows both after a reload
  const second = await page.context().newPage()
  await openTemplates(second, team, 'RGT')
  await expect(idStyle(second, 'stable')).toBeChecked()
  await sectionBox(page, 'terminology').check()
  await save(page).click()
  await expect(page.getByText(en('specs.project.writingStandard.saved'))).toBeVisible()
  await idStyle(second, 'numbered').check()
  await save(second).click()
  await expect(second.getByText(en('specs.project.writingStandard.saved'))).toBeVisible()
  // the second tab had never seen Terminology: its own choice is saved beside it, and it shows both
  await expect(sectionBox(second, 'terminology')).toBeChecked()
  expect(await clientOf(team).call('specs.writingStandard.get', { params: { orgId: team.orgId, projectId: project.id } })).toEqual({ requirementIds: 'numbered', terminology: true, behaviourRules: false, language: 'en' })
  await page.reload()
  await expect(idStyle(page, 'numbered')).toBeChecked()
  await expect(sectionBox(page, 'terminology')).toBeChecked()
  await second.close()

  // keyboard only: Save and Discard turn off once used, and the focus stays in the section on the chosen ID style
  await sectionBox(page, 'behaviourRules').focus()
  await page.keyboard.press('Space')
  await save(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText(en('specs.project.writingStandard.saved'))).toBeVisible()
  await expect(idStyle(page, 'numbered')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(idStyle(page, 'stable')).toBeChecked()
  await page.locator('[data-writing-standard-discard]').focus()
  await page.keyboard.press('Enter')
  await expect(idStyle(page, 'numbered')).toBeChecked()
  await expect(idStyle(page, 'numbered')).toBeFocused()
  expect(await clientOf(team).call('specs.writingStandard.get', { params: { orgId: team.orgId, projectId: project.id } })).toEqual({ requirementIds: 'numbered', terminology: true, behaviourRules: true, language: 'en' })

  // 320 px: the section fits, and axe passes
  await page.setViewportSize({ width: 320, height: 800 })
  await page.reload()
  await expect(section(page)).toBeVisible()
  const overflow = await section(page).evaluate(el => el.scrollWidth > el.clientWidth + 1)
  expect(overflow).toBe(false)
  await expectNoSeriousViolations(page)
})

test('a colleague changes the writing standard while a document is open: the next requirement that is inserted there has the new form', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Follows', key: 'FLW' })
  const target = await editorTarget(team, project.id, 'Search filters')
  await seedDocument(team, target.documents.requirements!, '# Requirements Document: Search filters\n\nSome intro.\n')
  const reads = () => page.waitForResponse(r => r.url().endsWith('/writing-standard') && r.request().method() === 'GET')
  const first = reads()
  await openDocument(page, team, target, 'requirements')
  await first
  const again = reads()
  await clientOf(team).call('specs.writingStandard.put', { params: { orgId: team.orgId, projectId: project.id }, body: { requirementIds: 'stable', terminology: false, behaviourRules: false } })
  await again
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Filter by date')
  await untilStored(team, target.documents.requirements!, m => m.includes('## REQ-SF-001: Filter by date\n'), 'REQ-SF-001 in a document that was open before')
})
