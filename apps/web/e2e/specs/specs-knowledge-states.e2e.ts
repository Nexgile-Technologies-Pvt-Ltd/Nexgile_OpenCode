/**
 * REG-3 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): whether a file is a draft, valid or
 * replaced.
 *
 * - A Word file with "DRAFT" in its page header looks like a draft, with these words as the evidence. A person confirms
 *   it, takes that back, and says which file counts instead, with the keyboard alone. The search says it too, and a
 *   person who only reads sees the badge and no button.
 * - A requirement that rests on a draft says so at its mark, in the Sources tab and in the Approve dialog.
 */
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const READY_MS = 60_000
/** Made up: its page header is "DRAFT", its text says "not a draft agreement". */
const DRAFT = 'word-draft.docx'
const FIXTURES = join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures')
const PRICE = 'A licence costs 40 euros for each person and year.'

const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const state = (page: Page, name: string) => row(page, name).locator('[data-knowledge-file-state]')
const badge = (page: Page, name: string) => state(page, name).locator('[data-knowledge-state]')
async function press(target: Locator) {
  await target.focus()
  await target.press('Enter')
}

async function upload(page: Page, files: Parameters<Locator['setInputFiles']>[0], names: string[]): Promise<void> {
  await page.locator('[data-knowledge-file-input]').setInputFiles(files)
  for (const name of names) await expect(row(page, name)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READY_MS })
}

test('a page header "DRAFT" is shown with its words, confirmed, taken back and replaced by keyboard; a reader sees it only', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Prices', key: 'PRC' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { page } = team.people[EDITOR]!
  const path = `${specsPaths.project(team.orgSlug, project.key)}/knowledge`
  await openShown(page, team, path, panel(page))
  await upload(page, join(FIXTURES, DRAFT), [DRAFT])
  const agreed = 'Agreed prices 2027.md'
  await upload(page, [{ name: agreed, mimeType: 'text/markdown', buffer: Buffer.from('# Prices\n\nA licence costs 45 euros.\n') }], [agreed])

  await expect(badge(page, DRAFT)).toHaveText('Looks like a draft')
  await expect(state(page, DRAFT)).toContainText('Its page header, footer or watermark says “DRAFT”.')
  // a file that says nothing gets no badge
  await expect(badge(page, agreed)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })

  await test.step('the search and a reader see it', async () => {
    await panel(page).locator('[data-knowledge-search]').fill('licence costs')
    await panel(page).locator('[data-knowledge-search-submit]').click()
    await expect(panel(page).locator('[data-knowledge-hit]').filter({ hasText: DRAFT }).locator('[data-knowledge-state="likely-draft"]')).toBeVisible()
    await expect(panel(page).locator('[data-knowledge-hit]').filter({ hasText: agreed }).locator('[data-knowledge-state]')).toHaveCount(0)
    const reader = team.people[VIEWER]!.page
    await openShown(reader, team, path, panel(reader))
    await expect(badge(reader, DRAFT)).toHaveText('Looks like a draft')
    await expect(state(reader, DRAFT).getByRole('button')).toHaveCount(0)
    await expect(state(reader, agreed)).toHaveCount(0)
  })

  await test.step('confirmed with one press, and undone', async () => {
    await press(state(page, DRAFT).getByRole('button', { name: 'It is a draft' }))
    await expect(badge(page, DRAFT)).toHaveText('Draft')
    await expect(state(page, DRAFT)).toContainText(/Set by .+ for version 1\./)
    // the button is gone: the focus is on what the row says now
    await expect(state(page, DRAFT).locator('p').first()).toBeFocused()
    await press(state(page, DRAFT).locator('[data-knowledge-state-undo]'))
    await expect(badge(page, DRAFT)).toHaveText('Looks like a draft')
  })

  await test.step('replaced by another file, chosen by a part of its name', async () => {
    const change = state(page, DRAFT).locator('[data-knowledge-state-change]')
    await press(change)
    const form = state(page, DRAFT).locator('[data-knowledge-state-form]')
    await expect(form.locator('[data-knowledge-state-choice="draft"]')).toBeFocused()
    await form.locator('[data-knowledge-state-choice="replaced"]').focus()
    await page.keyboard.press('Space')
    await form.locator('[data-knowledge-state-by-query]').focus()
    await page.keyboard.type('agreed')
    await expect(form.getByRole('status')).toContainText('1 file found.')
    // a name that was typed and not chosen is not dropped without a word
    await press(form.locator('[data-knowledge-state-save]'))
    await expect(form.locator('[data-knowledge-state-by-missing]')).toHaveText(en('specs.knowledge.state.by.choose'))
    await expect(form.locator('[data-knowledge-state-by-query]')).toBeFocused()
    await expectNoSeriousViolations(page)
    await press(form.getByRole('button', { name: agreed }))
    await expect(form.locator('[data-knowledge-state-by-missing]')).toHaveCount(0)
    await expect(form.locator('[data-knowledge-state-by-chosen]')).toHaveText(`Replaced by ${agreed}`)
    await press(form.locator('[data-knowledge-state-save]'))
    await expect(form).toHaveCount(0)
    await expect(change).toBeFocused()
    await expect(row(page, DRAFT).locator('[data-knowledge-replaced]')).toContainText(`Replaced by ${agreed}`)
    await expect(badge(page, DRAFT)).toHaveCount(0)
  })

  await test.step('"not a draft" stays said', async () => {
    await press(row(page, DRAFT).getByRole('button', { name: `Let it count again: ${DRAFT}` }))
    await expect(row(page, DRAFT).locator('[data-knowledge-replaced]')).toHaveCount(0)
    await press(state(page, DRAFT).getByRole('button', { name: 'Not a draft' }))
    await expect(badge(page, DRAFT)).toHaveCount(0)
    await expect(state(page, DRAFT)).toContainText(/No draft and not replaced, said .+ for version 1\./)
    await page.reload()
    await expect(state(page, DRAFT)).toContainText(/No draft and not replaced, said .+ for version 1\./)
  })
})

test('a requirement that rests on a draft says so at its mark, in its sources and before the approval', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team: SpecsTeam = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'RST')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, ['# Requirements Document', '', '## Introduction', '', 'Prices of the shop.', '', '### Requirement 1: Price', '', '**User Story:** As a buyer, I want to see the price, so that I can decide.', '', '#### Acceptance Criteria', '', '1. WHEN a buyer opens a product THE SYSTEM SHALL show 40 euros.', '2. WHEN a buyer pays THE SYSTEM SHALL send an invoice.', ''].join('\n'))
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/knowledge`, panel(page))
  await upload(page, join(FIXTURES, DRAFT), [DRAFT])
  const fileId = (await row(page, DRAFT).getAttribute('data-knowledge-file'))!
  const client = clientOf(team)
  await client.call('specs.knowledge.state.set', { params: { orgId: team.orgId, fileId }, body: { state: 'draft' } })
  await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: '1.1', target: { kind: 'knowledge', fileId, quote: PRICE } } }, { idempotencyKey: randomUUID() })

  await openDocument(page, team, target, 'requirements')
  const mark = page.locator('[data-spec-editor-content] [data-source-mark="1.1"]')
  await expect(mark).toHaveAttribute('data-doubtful', '')
  await expect(mark).toHaveAccessibleName(/\(Draft\)$/)
  await press(mark)
  await expect(page.locator('[data-sources-panel] [data-source-kind="knowledge"] [data-knowledge-state="draft"]')).toHaveText('Draft')
  await expectNoSeriousViolations(page)

  await pressStep(page, 'requirements', 'approve')
  const dialog = page.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog.locator('[data-approve-rests-on="draft"]')).toHaveText('1 requirement rests on a draft')
  await expectNoSeriousViolations(page)
  // it keeps nobody from approving
  await expect(dialog.locator('[data-approve-confirm]')).toBeEnabled()
})
