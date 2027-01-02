/**
 * DOC-3's structured architecture on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Components: a service design `billing` with a ```component BillingService block, a ```model Invoice block and a
 *   ```model Payment block whose field has no type. Each shows as a card above its source; Payment's card says
 *   "Line 3: Field 1: The field has no type." and the stored Markdown is what was seeded, byte for byte (AC2); typing
 *   the type fixes it. In the overview, `#B` opens the picker of the registry's names (axe finds no serious issue in
 *   it), Enter writes `[#BillingService](<web app>/o/<org>/specs/DRG/design/components/BillingService)`, shown as a
 *   chip with the defining document; `C#x` and `#1` open nothing. The chip leads to the component's page, which lists
 *   the defining document and, under Mentioned in, the overview (AC1); back and reload keep the chip. A second
 *   document defining `billingservice` makes both cards, the component's page and the Design page warn. A viewer reads
 *   the cards and the page, and `#` opens nothing; a person of another organisation and a signed-out request are
 *   refused.
 * - Categories and decisions: an owner adds "Integrations" with its starting text in Project settings (empty, too long
 *   and a name taken in another case are refused; a double click adds one; other scripts and emoji are kept); an editor
 *   does not see the tab, and makes a document of the category, which starts with the starting text (AC3). Three
 *   decisions are listed on the Design page in date order, one without a date by the day it was made (AC4). Renaming
 *   the category renames its group; deleting it (from another tab while the first edits it) keeps the document under
 *   No category. At 320 px nothing scrolls sideways.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { showTab } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'

const KEY = 'DRG'
const VIEWER = 'registry-viewer@acme.test'
const EDITOR = 'registry-editor@acme.test'

const FRONT = (scope: string) => ['---', 'inclusion: manual', 'kind: system-design', `scope: ${scope}`, '---', ''].join('\n')
const BILLING = [
  FRONT('service'),
  '# Billing service',
  '',
  '## Components',
  '',
  '```component',
  'name: BillingService',
  'responsibility: Charges cards and keeps invoices',
  'interfaces:',
  '  - POST /charges',
  'depends_on: [Ledger]',
  'owner: Payments team 🚀',
  '```',
  '',
  '```model',
  'name: Invoice',
  'fields:',
  '  - name: id',
  '    type: uuid',
  '  - name: total',
  '    type: money',
  '    note: Tax included',
  '```',
  '',
  '```model',
  'name: Payment',
  'fields:',
  '  - name: amount',
  '```',
  '',
].join('\n')
const OVERVIEW = [FRONT('overview'), '# Overview', '', 'Write here:', ''].join('\n')
const PAYMENTS = [FRONT('module'), '# Payments module', '', '```component', 'name: billingservice', 'responsibility: The old one', '```', '', 'Notes:', ''].join('\n')

const designPage = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/design`
const card = (page: Page, name: string) => page.locator('[data-spec-editor-content] [data-design-block]').filter({ has: page.locator('.spec-design-block-name', { hasText: new RegExp(`^${name}$`) }) })
const picker = (page: Page) => page.locator('[data-mention-picker]')
const query = (page: Page) => page.locator('[data-mention-query]')
const componentHref = (team: SpecsTeam, name: string) => `${stack.web}/o/${team.orgSlug}/specs/${KEY}/design/components/${name}`

async function designDoc(team: SpecsTeam, projectId: string, name: string, title: string, scope: 'overview' | 'service' | 'module' | 'decision', markdown: string | null): Promise<string> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name, title, scope } })
  if (markdown !== null) await seedDocument(team, doc.id, markdown)
  return doc.id
}

async function openDesignDoc(page: Page, team: SpecsTeam, name: string): Promise<void> {
  await page.goto(`${designPage(team)}/${name}`)
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

/** Nothing of the page scrolls sideways (the 320 px check). */
async function fitsWidth(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test('components: cards with errors as typed, # mentions across documents, the component page, a name defined twice; viewers and other organisations', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Registry', key: KEY, visibility: 'organisation' })
  const billing = await designDoc(team, project.id, 'billing', 'Billing service', 'service', BILLING)
  const overview = await designDoc(team, project.id, 'overview', 'Overview', 'overview', OVERVIEW)

  await test.step('each block is a card above its source; the malformed one shows its error, stored as typed (AC2)', async () => {
    await openDesignDoc(page, team, 'billing')
    const service = card(page, 'BillingService')
    await expect(service).toHaveAttribute('data-design-block', 'component')
    await expect(service).toHaveAttribute('data-design-block-state', 'ok')
    await expect(service.locator('.spec-design-block-kind')).toHaveText(en('specs.designDocs.blocks.kind.component'))
    await expect(service.locator('.spec-design-block-body')).toContainText('Charges cards and keeps invoices')
    await expect(service.locator('.spec-design-block-body')).toContainText('POST /charges')
    await expect(service.locator('.spec-design-block-body')).toContainText('Payments team 🚀')
    // the source stays, editable, under the card
    await expect(service.locator('.spec-design-block-source')).toContainText('name: BillingService')
    const invoice = card(page, 'Invoice')
    await expect(invoice.locator('tbody tr')).toHaveCount(2)
    await expect(invoice.locator('tbody tr').nth(1)).toHaveText(/total\s*money\s*Tax included/)
    const payment = card(page, 'Payment')
    await expect(payment).toHaveAttribute('data-design-block-state', 'error')
    await expect(payment.locator('[data-design-block-error]')).toHaveText(['Line 3: Field 1: The field has no type.'])
    await expectNoSeriousViolations(page, { include: '[data-design-block]' })
    await editorContent(page).screenshot({ path: test.info().outputPath('cards.png') })
    expect(await storedMarkdown(team, billing)).toBe(BILLING)
    // typing the type fixes it, and the fence is stored as typed
    await caretAtEndOf(page, '- name: amount')
    await page.keyboard.press('Enter')
    await page.keyboard.type('    type: money')
    await expect(payment).toHaveAttribute('data-design-block-state', 'ok')
    await expect(payment.locator('[data-design-block-error]')).toHaveCount(0)
    await untilStored(team, billing, md => md.includes('  - name: amount\n    type: money\n```'), 'the fixed block')
  })

  await test.step('# then a letter opens the registry picker; Enter writes #BillingService, shown as a chip', async () => {
    // the registry is read again after the revision: the component list on the Design page has the three names
    await expect.poll(async () => (await clientOf(team).call('specs.designDocs.components', { params: { orgId: team.orgId, projectId: project.id } })).items.map(i => i.name).sort(), { timeout: 30_000 }).toEqual(['BillingService', 'Invoice', 'Payment'])
    await openDesignDoc(page, team, 'overview')
    await caretAtEndOf(page, 'Write here:')
    // inside a word, or before a digit: text
    await page.keyboard.type(' C#x and #1 ')
    await holds(() => picker(page).count(), 0, 500, 'no picker after C# or #1')
    await page.keyboard.type('#B')
    await expect(picker(page)).toHaveAttribute('data-mention-picker', 'component')
    await expect(query(page)).toBeFocused()
    await expect(query(page)).toHaveValue('B')
    await query(page).fill('billing')
    const first = page.locator('[data-mention-choice]').first()
    await expect(first).toHaveAttribute('data-mention-choice', 'component')
    await expect(first).toContainText('BillingService')
    await expect(first).toContainText(en('specs.mentions.picker.definedIn', { title: 'Billing service' }))
    await expectNoSeriousViolations(page, { include: '[data-mention-picker]' })
    await picker(page).screenshot({ path: test.info().outputPath('component-picker.png') })
    await query(page).press('Enter')
    await expect(picker(page)).toHaveCount(0)
    await expect(editorContent(page)).toBeFocused()
    const chip = page.locator('[data-mention-chip="component"]')
    await expect(chip).toContainText(`Billing service · ${en('specs.designDocs.blocks.kind.component')}`)
    const stored = await untilStored(team, overview, md => md.includes(`#1 [#BillingService](${componentHref(team, 'BillingService')})`), 'the component link')
    expect(stored).toContain('Write here: C#x and #1 ')
  })

  await test.step("the chip leads to the component's page: the defining document, and the overview under Mentioned in (AC1)", async () => {
    await page.locator('[data-mention-chip="component"]').click()
    await expect(page).toHaveURL(new RegExp(`/design/components/BillingService$`))
    await expect(page.locator(`[data-component-definition="${billing}"]`)).toContainText('Billing service')
    await expect(page.locator(`[data-component-definition="${billing}"]`)).toContainText('Charges cards and keeps invoices')
    await showTab(page, 'connections')
    await expect(page.locator(`[data-mentioned-in-section="component"] [data-mentioned-in="${overview}"]`)).toBeVisible({ timeout: 30_000 })
    await expectNoSeriousViolations(page)
    // back, then reload: the chip again
    await page.goBack()
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-mention-chip="component"]')).toHaveCount(1)
    await page.reload()
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-mention-chip="component"]')).toContainText('Billing service')
  })

  await test.step('a second document defines billingservice: both cards, the page and the Design page warn', async () => {
    await designDoc(team, project.id, 'payments', 'Payments module', 'module', PAYMENTS)
    await openDesignDoc(page, team, 'payments')
    const other = card(page, 'billingservice')
    // the registry's BillingService of billing: a warning at once
    await expect(other).toHaveAttribute('data-design-block-duplicate', '')
    await expect(other.locator('.spec-design-block-warning')).toHaveText(en('specs.designDocs.blocks.duplicate', { name: 'billingservice' }))
    // a revision puts it in the registry
    await caretAtEndOf(page, 'Notes:')
    await page.keyboard.type(' none.')
    await expect.poll(async () => (await clientOf(team).call('specs.designDocs.components', { params: { orgId: team.orgId, projectId: project.id } })).items.filter(i => i.duplicate).length, { timeout: 30_000 }).toBe(2)
    await openDesignDoc(page, team, 'billing')
    await expect(card(page, 'BillingService')).toHaveAttribute('data-design-block-duplicate', '')
    await page.goto(`${designPage(team)}/components/BillingService`)
    await expect(page.locator('[data-component-definition]')).toHaveCount(2)
    await expect(page.locator('[data-component-duplicate]')).toHaveText(en('specs.designDocs.component.duplicate_other', { count: 2 }))
    await page.locator('main').screenshot({ path: test.info().outputPath('component-page.png') })
    await page.goto(`${designPage(team)}?view=text`)
    const row = page.locator('[data-design-components] [data-design-component="BillingService"]')
    await expect(row.locator('[data-design-component-duplicate]')).toHaveText(en('specs.designDocs.page.definedTimes_other', { count: 2 }))
    await expect(page.locator('[data-design-components] [data-design-component]')).toHaveCount(3)
    await expectNoSeriousViolations(page)
    await page.locator('[data-design-components]').screenshot({ path: test.info().outputPath('design-page-components.png') })
  })

  await test.step('a viewer reads the cards and the page; # opens nothing in their read-only editor', async () => {
    const viewer = team.people[VIEWER]!.page
    await openDesignDoc(viewer, team, 'billing')
    await expect(card(viewer, 'Invoice').locator('tbody tr')).toHaveCount(2)
    await editorContent(viewer).click()
    await viewer.keyboard.type(' #B')
    await holds(() => picker(viewer).count(), 0, 500, "no picker in a viewer's document")
    expect(await storedMarkdown(team, billing)).not.toContain(' #B')
    await viewer.goto(`${designPage(team)}/components/BillingService`)
    await expect(viewer.locator('[data-component-definition]')).toHaveCount(2)
  })

  await test.step('another organisation and a signed-out request are refused', async () => {
    consoleGuard.allow(/status of 40[134]/)
    const outsider = await signedInRequestContext('member@globex.test')
    try {
      for (const path of [`spec-projects/${project.id}/design-components`, `spec-projects/${project.id}/design-components/BillingService`, `spec-projects/${project.id}/design-categories`]) {
        const response = await outsider.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/${path}`)
        expect([403, 404], path).toContain(response.status())
        expect(await response.text()).not.toContain('BillingService')
      }
    } finally {
      await outsider.request.dispose()
    }
    const signedOut = await page.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/design-components`, { headers: { cookie: '' } })
    expect([401, 403]).toContain(signedOut.status())
  })
})

test('categories with starting text, the decision log in date order; editors, viewers, 320 px and two tabs', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  // a name taken answers 409, saving a category deleted meanwhile 404, and the failed list 500, which the browser logs
  consoleGuard.allow(/status of (40[49]|500)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Registry', key: KEY, visibility: 'organisation' })
  // the organisation gives everyone Viewer in the project: the editor is made one in it
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const settings = `${specsPaths.settings(team.orgSlug, KEY)}/design-categories`
  const STARTING = '## Systems\n\n_Each outside system: who owns it, and how we call it._'
  const form = (p: Page) => p.locator('[data-design-category-form="add"]')

  await test.step('an owner adds Integrations with its starting text; empty, too long and taken names are refused', async () => {
    await page.goto(settings)
    await expect(page.locator('[data-design-categories-none]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await form(page).locator('[data-design-category-save]').click()
    await expect(form(page).getByRole('alert')).toHaveText(en('specs.designCategories.nameRequired'))
    await form(page).locator('[data-design-category-field="name"]').fill('x'.repeat(61))
    await form(page).locator('[data-design-category-save]').click()
    await expect(form(page).getByRole('alert')).toHaveText(en('specs.designCategories.nameRule', { max: 60 }))
    await form(page).locator('[data-design-category-field="name"]').fill('Integrations')
    await form(page).locator('[data-design-category-field="startingText"]').fill(STARTING)
    // a double click adds one
    await form(page).locator('[data-design-category-save]').dblclick()
    await expect(page.locator('[data-design-category="Integrations"]')).toContainText(en('specs.designCategories.documents_other', { count: 0 }))
    await expect(form(page).locator('[data-design-category-field="name"]')).toHaveValue('')
    await form(page).locator('[data-design-category-field="name"]').fill('INTEGRATIONS')
    await form(page).locator('[data-design-category-save]').click()
    await expect(form(page).getByRole('alert')).toHaveText(en('specs.designCategories.nameTaken'))
    await form(page).locator('[data-design-category-field="name"]').fill('Sécurité 🔒 データ')
    await form(page).locator('[data-design-category-save]').click()
    await expect(page.locator('[data-design-category="Sécurité 🔒 データ"]')).toBeVisible()
    const list = await clientOf(team).call('specs.designCategories.list', { params: { orgId: team.orgId, projectId: project.id } })
    expect(list.items.map(c => c.name)).toEqual(['Integrations', 'Sécurité 🔒 データ'])
    expect(list.items[0]!.startingText).toBe(STARTING)
    await expectNoSeriousViolations(page)
  })

  let stripe = ''
  await test.step('an editor has no Design categories tab, and makes a document of the category: it starts with the starting text (AC3)', async () => {
    const editor = team.people[EDITOR]!.page
    await editor.goto(specsPaths.settings(team.orgSlug, KEY))
    await expect(editor.locator('[data-settings-tab]').first()).toBeVisible()
    await expect(editor.locator('[data-settings-tab="design-categories"]')).toHaveCount(0)
    await editor.goto(`${designPage(team)}?view=text`)
    await editor.locator('[data-new-design-doc]').click()
    await editor.locator('[data-new-design-doc-category="Integrations"]').check()
    await editor.locator('[data-new-design-doc-field="name"]').fill('stripe')
    await editor.locator('[data-new-design-doc-field="title"]').fill('Stripe')
    await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="new-design-doc"]' })
    await editor.locator('[data-create-design-doc]').click()
    await expect(editor).toHaveURL(/\/design\/stripe$/)
    await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect(editorContent(editor)).toContainText('Each outside system: who owns it, and how we call it.')
    const docs = await clientOf(team).call('specs.designDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
    stripe = docs.items.find(d => d.name === 'stripe')!.id
    expect(await storedMarkdown(team, stripe)).toBe(`${FRONT('category').replace('scope: category\n', 'scope: category\ncategory: "Integrations"\n')}\n# Stripe\n\n${STARTING}\n`)
    await editor.goto(`${designPage(team)}?view=text`)
    await expect(editor.locator('[data-design-category-group="Integrations"] [data-design-doc="stripe"]')).toBeVisible()
  })

  await test.step('decisions are listed in date order; one without a date by the day it was made (AC4)', async () => {
    const decision = (title: string, status: string, date: string) => [FRONT('decision'), `# ${title}`, '', '## Context', '', 'Why.', '', '## Status', '', status, '', '## Date', '', date, ''].join('\n')
    await designDoc(team, project.id, 'use-postgres', 'Use PostgreSQL', 'decision', decision('Use PostgreSQL', 'Accepted', '2026-03-01'))
    await designDoc(team, project.id, 'drop-redis', 'Drop Redis', 'decision', decision('Drop Redis', '**Superseded** by use-postgres', '2025-11-20'))
    await designDoc(team, project.id, 'cache-later', 'Cache later', 'decision', decision('Cache later', 'Proposed', '_soon_'))
    // a new decision from the dialog: Proposed, dated today
    await page.goto(`${designPage(team)}?view=text`)
    await page.locator('[data-new-design-doc]').click()
    await page.locator('[data-new-design-doc-scope="decision"]').check()
    await page.locator('[data-new-design-doc-field="name"]').fill('adopt-yjs')
    await page.locator('[data-new-design-doc-field="title"]').fill('Adopt Yjs')
    await page.locator('[data-create-design-doc]').click()
    await expect(page).toHaveURL(/\/design\/adopt-yjs$/)
    // The editor is there before the page is left: Firefox says "Error" about a part of the app that it no longer loads
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await page.goto(`${designPage(team)}?view=text`)
    const log = page.locator('[data-design-scope="decision"] [data-decision]')
    await expect(log).toHaveCount(4)
    const names = await log.evaluateAll(els => els.map(e => e.getAttribute('data-decision')))
    // the seeded documents were made today, like adopt-yjs: by date, then by when they were made
    expect(names).toEqual(['drop-redis', 'use-postgres', 'cache-later', 'adopt-yjs'])
    await expect(page.locator('[data-decision="drop-redis"] [data-decision-status]')).toHaveText('Superseded by use-postgres')
    await expect(page.locator('[data-decision="cache-later"]')).toContainText(en('specs.designDocs.page.noDate'))
    await expect(page.locator('[data-decision="adopt-yjs"] [data-decision-status]')).toHaveText('Proposed')
    await expectNoSeriousViolations(page)
    await page.locator('[data-design-scope="decision"]').screenshot({ path: test.info().outputPath('design-page-decisions.png') })
  })

  await test.step('a viewer sees the categories and the decision log, but neither the tab nor New design document', async () => {
    const viewer = team.people[VIEWER]!.page
    await viewer.goto(`${designPage(team)}?view=text`)
    await expect(viewer.locator('[data-design-category-group="Integrations"] [data-design-doc="stripe"]')).toBeVisible()
    await expect(viewer.locator('[data-design-scope="decision"] [data-decision]')).toHaveCount(4)
    await expect(viewer.locator('[data-new-design-doc]')).toHaveCount(0)
    const refused = await viewer.request.post(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/design-categories`, { data: { name: 'Viewer', startingText: '' }, headers: { 'idempotency-key': `e2e-viewer-${project.id}` } })
    expect([403, 404]).toContain(refused.status())
  })

  await test.step('keyboard only: add, edit and delete a category; a failed list says so and Retry reads it again', async () => {
    await page.route(/\/api\/v1\/orgs\/[^/]+\/spec-projects\/[^/]+\/design-categories$/, route => (route.request().method() === 'GET' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'boom' } }) }) : route.fallback()))
    await page.goto(settings)
    const problem = page.locator('[data-specs-problem]')
    await expect(problem).toBeVisible()
    await page.unroute(/\/api\/v1\/orgs\/[^/]+\/spec-projects\/[^/]+\/design-categories$/)
    await problem.getByRole('button', { name: en('specs.project.retry') }).press('Enter')
    await expect(page.locator('[data-design-category="Integrations"]')).toBeVisible()
    // add: name, Tab, starting text, Tab, Enter on Add
    await form(page).locator('[data-design-category-field="name"]').focus()
    await page.keyboard.type('Keyboard')
    await page.keyboard.press('Tab')
    await expect(form(page).locator('[data-design-category-field="startingText"]')).toBeFocused()
    await page.keyboard.type('Typed text')
    await page.keyboard.press('Tab')
    await expect(form(page).locator('[data-design-category-save]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-design-category="Keyboard"]')).toContainText('Typed text')
    // edit: Enter on Edit, the name field, Enter saves
    await page.locator('[data-design-category-edit="Keyboard"]').focus()
    await page.keyboard.press('Enter')
    const edit = page.locator('[data-design-category-form="edit"] [data-design-category-field="name"]')
    await edit.focus()
    await page.keyboard.press('End')
    await page.keyboard.type(' 2')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-design-category="Keyboard 2"]')).toBeVisible()
    // delete: Enter on Delete, then on the dialog's Delete; Escape first closes it and changes nothing
    await page.locator('[data-design-category-delete="Keyboard 2"]').focus()
    await page.keyboard.press('Enter')
    const dialog = page.locator('[data-settings-dialog="delete-design-category"]')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-design-category-delete="Keyboard 2"]')).toBeFocused()
    await page.keyboard.press('Enter')
    await dialog.getByRole('button', { name: en('specs.designCategories.delete') }).focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-design-category="Keyboard 2"]')).toHaveCount(0)
  })

  await test.step('at 320 px the settings tab and the Design page fit', async () => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto(settings)
    await expect(page.locator('[data-design-category="Integrations"]')).toBeVisible()
    await fitsWidth(page)
    await page.screenshot({ path: test.info().outputPath('categories-320.png') })
    await page.goto(`${designPage(team)}?view=text`)
    await expect(page.locator('[data-design-scope="decision"]')).toBeVisible()
    await fitsWidth(page)
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('renaming the category renames its group; deleted from another tab while edited, its document stays under No category', async () => {
    await page.goto(settings)
    await page.locator('[data-design-category-edit="Integrations"]').click()
    const edit = page.locator('[data-design-category-form="edit"]')
    await edit.locator('[data-design-category-field="name"]').fill('Integrations & APIs')
    await edit.locator('[data-design-category-save]').click()
    await expect(page.locator('[data-design-category="Integrations & APIs"]')).toContainText(en('specs.designCategories.documents_one', { count: 1 }))
    await page.goto(`${designPage(team)}?view=text`)
    await expect(page.locator('[data-design-category-group="Integrations & APIs"] [data-design-doc="stripe"]')).toBeVisible()
    // tab one edits it; tab two deletes it meanwhile: tab one says so and keeps what was typed until it is closed
    await page.goto(settings)
    await page.locator('[data-design-category-edit="Integrations & APIs"]').click()
    const second = await page.context().newPage()
    await second.goto(settings)
    await second.locator('[data-design-category-delete="Integrations & APIs"]').click()
    const confirm = second.locator('[data-settings-dialog="delete-design-category"]')
    await expect(confirm).toContainText('Documents in this category: 1.')
    await expectNoSeriousViolations(second, { include: '[data-settings-dialog="delete-design-category"]' })
    await confirm.getByRole('button', { name: en('specs.designCategories.delete') }).click()
    await expect(second.locator('[data-design-category="Integrations & APIs"]')).toHaveCount(0)
    await second.close()
    await page.locator('[data-design-category-form="edit"] [data-design-category-field="name"]').fill('Integrations again')
    await edit.locator('[data-design-category-save]').click()
    await expect(edit).toContainText(en('specs.designCategories.deletedMeanwhile'))
    await expect(edit.locator('[data-design-category-field="name"]')).toHaveValue('Integrations again')
    await edit.getByRole('button', { name: en('specs.project.cancel') }).click()
    await expect(edit).toHaveCount(0)
    await expect(page.locator('[data-design-category]')).toHaveCount(1)
    await page.goto(`${designPage(team)}?view=text`)
    await expect(page.locator('[data-design-category-group=""] [data-design-doc="stripe"]')).toBeVisible()
    await expect(page.locator('[data-design-category-group=""] h2')).toHaveText(en('specs.designDocs.page.noCategory'))
    // the document's text did not change
    expect(await storedMarkdown(team, stripe)).toContain('category: "Integrations"')
  })
})

test('the page of a component with a name like a file opens from a link, in a new tab and after a reload (#2545)', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Registry', key: KEY, visibility: 'organisation' })
  const names = ['Basket.Service', 'Orders.js', 'Prices.map']
  const blocks = names.flatMap((name) => ['```component', `name: ${name}`, `responsibility: What ${name} does`, '```', ''])
  await designDoc(team, project.id, 'basket', 'Basket', 'service', [FRONT('service'), '# Basket', '', `See [#${names[0]}](${componentHref(team, names[0]!)}).`, '', ...blocks, 'Notes:', ''].join('\n'))
  const isShown = (on: Page, name: string) => expect(on.locator('[data-component-definition]')).toContainText(`What ${name} does`, { timeout: 30_000 })

  await openDesignDoc(page, team, 'basket')
  // a revision reads the mentions
  await caretAtEndOf(page, 'Notes:')
  await page.keyboard.type(' none.')
  await page.locator('[data-mention-chip="component"]').click({ timeout: 30_000 })
  await isShown(page, names[0]!)
  for (const name of names) {
    const tab = await page.context().newPage()
    expect((await tab.goto(componentHref(team, name)))?.status(), name).toBe(200)
    await isShown(tab, name)
    await tab.reload()
    await isShown(tab, name)
    await tab.close()
  }
})
