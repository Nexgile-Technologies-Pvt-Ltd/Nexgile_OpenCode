/**
 * DOC-7's folders of the specification on the local stack (a fresh organisation per test, SPC-16's `specsTeam`;
 * docs/specs/spec-folders.md).
 *
 * - An Editor makes a folder on the Specs tab and moves a spec into it: the row stands in the folder with its number, also
 *   after a reload. The full index has the folder, the spec and, with all headings, a heading of its requirements, and the
 *   page of the spec shows its place. Axe finds no serious issue on the tab and on the index.
 * - A Viewer sees the same folders and numbers, and nothing to make, move or set up.
 * - Set up folders makes a starting structure at once, and the specs of the project stay.
 * - On a screen of 1,440 px the chat stands open beside the Specs tab from the start; closed, it stays closed.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { closeDocumentMenu, inDocumentMenu } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'
import { hasTool, tool } from './support/own-bar.ts'

const EDITOR = 'editor@folders.test'
const VIEWER = 'viewer@folders.test'
const REQUIREMENTS = '# Refunds\n\n## Introduction\n\nMoney goes back.\n\n## Requirements\n\n### Requirement 1: Refund an order\n\n**User Story:** As a customer, I want my money back.\n'

/** The specs of a project: a page of its own. */
const listOf = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/requirements`
const row = (page: Page, title: string) => page.locator('[data-part]').filter({ hasText: title }).first()

test('a folder is made, a spec moves into it, and the index and the page of the spec say where it stands; a Viewer only reads', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Folder shop', key: 'FOL' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const refunds = await createSpec(team, project.id, { name: 'refunds', type: 'feature' })
  await createSpec(team, project.id, { name: 'search', type: 'feature' })
  await seedDocument(team, refunds.documents.find((d) => d.kind === 'requirements')!.id, REQUIREMENTS)
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]
  const specs = listOf(team, 'FOL')

  await test.step('a folder, and a spec moved into it', async () => {
    await editor.goto(specs)
    // a project without folders opens with its latest changes
    await editor.locator('label').filter({ has: editor.locator('[data-specs-view-choice="contents"]') }).click()
    await editor.locator('[data-new-folder]').first().click()
    await editor.getByRole('dialog').getByRole('textbox').first().fill('Money')
    await editor.locator('[data-folder-save]').click()
    await expect(editor.locator('[data-folder-row="Money"]')).toHaveAttribute('data-part-number', '1')

    await row(editor, 'Refunds').locator('[data-part-select]').check()
    await editor.locator('[data-chosen-move]').click()
    await editor.getByRole('dialog').getByRole('radio', { name: 'Money' }).check()
    await editor.locator('[data-move-save]').click()
    await expect(row(editor, 'Refunds')).toHaveAttribute('data-part-number', '1.1')
    await editor.reload()
    await expect(row(editor, 'Refunds')).toHaveAttribute('data-part-number', '1.1')
    await expectNoSeriousViolations(editor)
  })

  await test.step('the full index, down to a heading', async () => {
    await editor.locator('[data-full-index]').first().click()
    const index = editor.locator('[data-full-index-page]')
    await expect(index.locator('[data-index-rows]')).toContainText('Money')
    await expect(index.locator('[data-index-rows]')).toContainText('refunds')
    await index.locator('[data-index-depth]').selectOption({ label: 'With all headings' })
    await expect(index.locator('[data-index-rows]')).toContainText('Refund an order')
    await expectNoSeriousViolations(editor)
  })

  await test.step('the page of the spec says its place', async () => {
    await editor.goto(specsPaths.spec(team.orgSlug, 'FOL', 'refunds'))
    // the tree beside the text shows it, and the page's menu says it in words
    await expect(editor.locator('.document-tree [role="treeitem"][aria-level="2"]')).toContainText('refunds')
    await expect(await inDocumentMenu(editor, '[data-part-place]')).toHaveText(en('specs.frame.menu.belongsTo', { folder: 'Money' }))
    await closeDocumentMenu(editor)
  })

  await test.step('a Viewer reads the same and changes nothing', async () => {
    await viewer.goto(specs)
    await expect(row(viewer, 'Refunds')).toHaveAttribute('data-part-number', '1.1')
    await expect(viewer.locator('[data-part-select]')).toHaveCount(0)
    for (const what of ['[data-new-folder]', '[data-set-up-folders]']) expect(await hasTool(viewer, what), what).toBe(false)
  })
})

test('Set up folders makes a whole structure at once, and what is there stays', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'New shop', key: 'NEW' })
  await createSpec(team, project.id, { name: 'refunds', type: 'feature' })
  const page = team.owner.page
  await page.goto(listOf(team, 'NEW'))
  await (await tool(page, '[data-set-up-folders]')).first().click()
  await page.getByRole('dialog').locator('[data-structure-choice]').first().click()
  await page.locator('[data-set-up-create]').click()
  await expect(page.locator('[data-folder-row]').nth(1)).toBeVisible()
  await expect(row(page, 'Refunds')).toBeVisible()
})

test('among many folders the window in which a spec goes to another one has a field to find it, as high as any other', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Many folders', key: 'MANY' })
  await createSpec(team, project.id, { name: 'refunds', type: 'feature' })
  for (let n = 1; n <= 9; n++) await clientOf(team).call('specs.contents.addFolder', { params: { orgId: team.orgId, projectId: project.id }, body: { name: `Folder ${n}`, parentId: null } })
  const page = team.owner.page
  await page.goto(listOf(team, 'MANY'))
  await row(page, 'Refunds').locator('[data-part-select]').check()
  await page.locator('[data-chosen-move]').click()
  const find = page.getByRole('dialog').getByRole('searchbox')
  expect((await find.boundingBox())!.height).toBeGreaterThanOrEqual(36)
  await find.fill('folder 7')
  await page.getByRole('dialog').getByRole('radio', { name: 'Folder 7' }).check()
  await page.locator('[data-move-save]').click()
  await expect(row(page, 'Refunds')).toHaveAttribute('data-part-number', '7.1')
})

test('the chat stands open beside the Specs tab on a wide screen until the person closes it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Wide shop', key: 'WID' })
  const page = team.owner.page
  const drawer = page.locator('[data-agent-drawer]')
  const specs = listOf(team, 'WID')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(specs)
  await expect(drawer).toBeVisible()
  await page.goto(`${specsPaths.project(team.orgSlug, 'WID')}/items`)
  await expect(page.locator('[data-agent-drawer-toggle]')).toHaveAttribute('aria-expanded', 'false')
  await page.goto(specs)
  await drawer.locator('[data-agent-drawer-close]').click()
  await expect(drawer).toHaveCount(0)
  await page.reload()
  await expect(page.locator('[data-agent-drawer-toggle]')).toHaveAttribute('aria-expanded', 'false')
})
