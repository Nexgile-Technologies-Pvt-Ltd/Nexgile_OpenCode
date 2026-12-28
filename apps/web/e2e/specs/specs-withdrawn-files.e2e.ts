/**
 * TRC-3 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): a file whose original no longer counts,
 * marked by hand (what a connected source reports itself is in `apps/platform-api/test/knowledge-sharepoint.integration.ts`
 * and `knowledge-confluence.integration.ts`).
 *
 * - The file is marked with a reason and a note by keyboard alone; its row says since when, why and by whom, the search
 *   shows it after the files that count, a reader sees the same and no button, and it counts again with one press. axe
 *   and 320 px.
 * - The page "Sources to check" asks for each requirement that rests on it whether it still holds: still right, another
 *   source for its place, the source taken away. The Sources tab asks the same. Once the file counts again nothing is asked.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const OLD = 'Refund policy 2025.md'
const NEW = 'Refund policy 2026.md'
const PERIOD = 'A refund is asked for within 14 days of the purchase.'
const GIFT = 'A gift is refunded to the giver, never to the person who got it.'
const PAID = 'Shipping is paid back in full.'
const PERIOD_NOW = 'A refund is asked for within 30 days of the purchase.'
const policy = (...sentences: string[]) => `# Refund policy\n\n${sentences.join('\n\n')}\n`
const NOTE = 'Ana: the policy of 2026 counts now. قديم'

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Refunds of the shop.', '',
  '### Requirement 1: Refunds', '', '**User Story:** As a buyer, I want my money back, so that I can order again.', '', '#### Acceptance Criteria', '',
  '1. WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.',
  '2. WHEN the order is a gift THE SYSTEM SHALL pay the refund to the giver.',
  '3. WHEN a refund is paid THE SYSTEM SHALL pay the shipping back too.', '',
].join('\n')

const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const entries = (page: Page) => page.locator('[data-check-source]')
const entry = (page: Page, criterion: string) => entries(page).filter({ has: page.locator('[data-check-place]', { hasText: `Criterion ${criterion}` }) })
const action = (item: Locator, name: string) => item.locator(`[data-check-action="${name}"]`)
const said = (page: Page) => page.locator('[data-check-said]')
const today = () => new Date().toLocaleDateString('en', { dateStyle: 'medium' })

async function press(target: Locator): Promise<void> {
  await target.focus()
  await target.press('Enter')
}

async function narrow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** A file of the project, Ready. */
async function upload(team: SpecsTeam, projectId: string, name: string, text: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const made = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(made.url, { method: 'PUT', headers: made.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return made.fileId
}

test('marked as withdrawn with a note by keyboard, last in the search, a reader sees it only, and it counts again', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Refunds', key: 'WDR' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await upload(team, project.id, OLD, policy(PERIOD, GIFT, PAID))
  await upload(team, project.id, NEW, policy(PERIOD_NOW, GIFT))
  const { page } = team.people[EDITOR]!
  const path = `${specsPaths.project(team.orgSlug, project.key)}/knowledge`
  await openShown(page, team, path, panel(page))

  await test.step('the form: the first reason has the focus, Escape gives it back, over 500 characters cannot be saved', async () => {
    const open = row(page, OLD).locator('[data-knowledge-withdraw="open"]')
    await expect(open).toHaveAccessibleName(`Mark as withdrawn: ${OLD}`)
    await press(open)
    const form = row(page, OLD).locator('[data-knowledge-withdraw-form]')
    await expect(form.locator('[data-knowledge-withdraw-reason]').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(open).toBeFocused()

    await page.keyboard.press('Enter')
    await form.locator('[data-knowledge-withdraw-reason="no_longer_applies"]').focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    const note = form.locator('[data-knowledge-withdraw-note]')
    await expect(note).toBeFocused()
    await note.fill('x'.repeat(501))
    await expect(form.locator('[data-knowledge-withdraw-used]')).toContainText('501 of 500')
    await expect(form.locator('[data-knowledge-withdraw-save]')).toBeDisabled()
    await note.fill(NOTE)
    await expectNoSeriousViolations(page)
    await narrow(page)
    await press(form.locator('[data-knowledge-withdraw-save]'))
    await expect(form).toHaveCount(0)
    await expect(row(page, OLD).locator('[data-knowledge-withdraw="undo"]')).toBeFocused()
  })

  const mark = (on: Page) => row(on, OLD).locator('[data-knowledge-file-withdrawn]')
  await test.step('its row says since when, why, by whom, and the note', async () => {
    await expect(mark(page).locator('[data-knowledge-withdrawn]')).toHaveText(`Withdrawn on ${today()}`)
    await expect(mark(page)).toContainText('It no longer applies.')
    await expect(mark(page).locator('[data-knowledge-withdrawn-by]')).toHaveText(/^Marked by .+\.$/)
    await expect(mark(page).locator('[data-knowledge-withdrawn-note]')).toHaveText(NOTE)
    await expect(row(page, NEW).locator('[data-knowledge-withdrawn]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await narrow(page)
  })

  await test.step('the search shows it after the file that counts, with the badge', async () => {
    await page.locator('[data-knowledge-search]').fill('gift refunded giver')
    await page.keyboard.press('Enter')
    const hits = page.locator('[data-knowledge-hit]')
    await expect(hits).toHaveCount(2)
    await expect(hits.first()).toContainText(NEW)
    await expect(hits.first().locator('[data-knowledge-withdrawn]')).toHaveCount(0)
    await expect(hits.last()).toContainText(OLD)
    await expect(hits.last().locator('[data-knowledge-withdrawn]')).toHaveText(`Withdrawn on ${today()}`)
    await expectNoSeriousViolations(page)
  })

  await test.step('somebody who only reads sees the same and has no button', async () => {
    const reader = team.people[VIEWER]!.page
    await openShown(reader, team, path, panel(reader))
    await expect(mark(reader)).toContainText('It no longer applies.')
    await expect(reader.locator('[data-knowledge-withdraw]')).toHaveCount(0)
  })

  await test.step('it counts again with one press, and stays so after a reload', async () => {
    await openShown(page, team, path, panel(page))
    await press(row(page, OLD).locator('[data-knowledge-withdraw="undo"]'))
    await expect(row(page, OLD).locator('[data-knowledge-withdraw="open"]')).toBeFocused()
    await expect(mark(page)).toHaveCount(0)
    await page.reload()
    await expect(row(page, OLD).locator('[data-knowledge-withdraw="open"]')).toBeVisible()
    await expect(mark(page)).toHaveCount(0)
  })
})

test('the requirements that rest on it are asked about: still right, another source, the source taken away; nothing once it counts again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' }, 'WDS')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const client = clientOf(team)
  const fileId = await upload(team, target.project.id, OLD, policy(PERIOD, GIFT, PAID))
  await upload(team, target.project.id, NEW, policy(PERIOD_NOW, GIFT))
  for (const [i, quote] of [PERIOD, GIFT, PAID].entries()) {
    await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: `1.${i + 1}`, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })
  }
  const listed = page.locator('[data-sources-to-check-page]')
  const path = `${specsPaths.project(team.orgSlug, target.project.key)}/sources-to-check`
  await openShown(page, team, path, listed)
  await expect(page.locator('[data-check-empty]')).toContainText('Nothing to check.')

  const set = (withdrawn: { reason: 'archived' } | null) => client.call('specs.knowledge.withdrawal.set', { params: { orgId: team.orgId, fileId }, body: { withdrawn } })
  await set({ reason: 'archived' })
  await openShown(page, team, path, entries(page).first())
  await expect(entries(page)).toHaveCount(3)
  await expect(page.locator('[data-check-counts]')).toContainText('3 sources changed, were withdrawn, or end.')
  const question = `The source was withdrawn on ${today()}. Does this still hold?`
  for (const [criterion, quote] of [['1.1', PERIOD], ['1.2', GIFT], ['1.3', PAID]] as const) {
    await expect(entry(page, criterion).locator('[data-source-withdrawn="to_check"]')).toContainText(question)
    await expect(entry(page, criterion).locator('[data-source-withdrawn="to_check"]')).toContainText('The original was archived.')
    await expect(entry(page, criterion).locator('[data-check-quote]')).toHaveText(quote)
  }
  await expectNoSeriousViolations(page)
  await narrow(page)

  await test.step('somebody who only reads sees the question and has no button', async () => {
    const reader = team.people[VIEWER]!.page
    await openShown(reader, team, path, entries(reader).first())
    await expect(entry(reader, '1.1')).toContainText(question)
    await expect(reader.locator('[data-check-action]')).toHaveCount(0)
  })

  await test.step('another source is chosen for the place, by keyboard', async () => {
    await press(action(entry(page, '1.1'), 'replace'))
    const dialog = page.locator('[data-settings-dialog="add-source"]')
    await expect(dialog.getByRole('heading', { name: 'Choose another source' })).toBeVisible()
    await expect(dialog.locator('[data-add-place="1.1"]')).toContainText('Criterion 1.1')
    await expect(dialog.locator('[data-add-field="place"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-add-field="file"]').focus()
    await page.keyboard.type('2026')
    await press(dialog.locator('[data-choices="file"] button[data-choice]').filter({ hasText: NEW }))
    await expect(dialog.locator('[data-add-field="quote"]')).toBeFocused()
    await page.keyboard.type('30 days')
    await expect(dialog.locator('[data-choices-list="1"]')).toContainText(PERIOD_NOW)
    await dialog.locator('input[type="radio"][data-choice]').focus()
    await page.keyboard.press('Space')
    await press(dialog.locator('[data-add-submit]'))
    await expect(dialog).toHaveCount(0)
    await expect(said(page)).toHaveText('Criterion 1.1 has another source now.')
    await expect(entry(page, '1.1')).toHaveCount(0)
    const { items } = await client.call('specs.sources.list', { params: { orgId: team.orgId, documentId }, query: {} })
    expect(items.filter((s) => s.anchor === '1.1').map((s) => [s.name, s.quote])).toEqual([[NEW, PERIOD_NOW]])
  })

  await test.step('still right, although the file stays withdrawn', async () => {
    await press(action(entry(page, '1.2'), 'confirm'))
    const dialog = page.locator('[data-settings-dialog="source-still-right"]')
    await expect(dialog).toContainText('The file stays withdrawn.')
    await press(dialog.locator('[data-check-confirm]'))
    await expect(dialog).toHaveCount(0)
    await expect(said(page)).toBeFocused()
    await expect(entry(page, '1.2')).toHaveCount(0)
    await expect(entries(page)).toHaveCount(1)
  })

  await test.step('the Sources tab asks what is still open, and says it of the one that was looked at', async () => {
    await openDocument(page, team, target, 'requirements')
    await expect(page.locator('[data-workflow-phase="requirements"] [data-step-changed-sources="1"]')).toHaveText('1 source to check')
    await openPanel(page, 'sources')
    const source = (criterion: string) => page.locator('[data-sources-panel] li').filter({ has: page.locator(`[data-source-group="${criterion}"]`) }).locator('[data-source-withdrawn]')
    await expect(source('1.3')).toHaveAttribute('data-source-withdrawn', 'to_check')
    await expect(source('1.3')).toContainText(question)
    await expect(source('1.2')).toHaveAttribute('data-source-withdrawn', 'said')
    await expect(source('1.1')).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  await test.step('the file counts again: nothing is asked any more', async () => {
    await set(null)
    await openShown(page, team, path, listed)
    await expect(page.locator('[data-check-empty]')).toContainText(en('specs.sourcesToCheck.empty'))
  })
})
