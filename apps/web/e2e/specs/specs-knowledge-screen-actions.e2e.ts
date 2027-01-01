/**
 * KNW-1: every action of the Knowledge page, each tried once (a fresh organisation per test). What the windows and
 * forms do in detail is told by the other `specs-knowledge-*.e2e.ts` files: they are the same ones.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { savedText } from './support/document-files.ts'
import { GONE_FILE } from './support/knowledge-page.ts'
import { addFiles, aboutOf, barAction, barTitle, DESK, dialogOf, expectLines, fileOf, fixture, folderPageOf, giveName, homeOf, knowledgeShop, md, menuOf, openRowMenu, READ_MS, rowAction, rowOf, stripOf, type KnowledgeShop } from './support/knowledge-shop.ts'
import { showTab } from './support/side-panel.ts'
import { clientOf, expect, openShown, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const said = (page: Page) => page.locator('[data-knowledge-said]').first()
const open = (page: Page, name: string) => rowOf(page, name).getByRole('link').click()
const moveTo = async (page: Page, folder: string) => {
  await dialogOf(page, 'knowledge-move').getByText(folder, { exact: true }).click()
  await page.locator('[data-knowledge-move-save]').click()
}
const start = async (page: Page, team: SpecsTeam, shop: KnowledgeShop) => {
  await page.setViewportSize(DESK)
  await openShown(page, team, shop.path, homeOf(page))
}

test('folders: made, named, moved and deleted from the row and from their page', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // a name that is taken, and a folder that is not empty
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await start(page, team, shop)
  await homeOf(page).getByRole('button', { name: 'Write a page' }).click()
  await page.keyboard.press('Escape')
  await expect(dialogOf(page, 'knowledge-note')).toHaveCount(0)

  await page.locator('[data-tree-add-button]').click()
  await expect.poll(() => menuOf(page), 'the line of the designs comes once they are read').toEqual(['Add files', 'Add a folder of files', 'New page', 'New folder', 'Clickable designs', 'New page only for you', 'Add files only for you'])
  await page.locator('[data-tree-add="folder"]').click()
  // a name that cannot be is told at the field
  await giveName(page, 'a/b')
  await expect(dialogOf(page, 'knowledge-folder')).toContainText('Give the folder a name of up to')
  await giveName(page, 'Research')
  await expect(barTitle(page)).toHaveText('Research')
  await expect(barTitle(page)).toBeFocused()
  await expectNoSeriousViolations(page)

  await test.step('one in it, five levels deep and no more', async () => {
    for (const name of ['Two', 'Three', 'Four', 'Five']) {
      await barAction(page, 'New folder')
      await expect(dialogOf(page, 'knowledge-folder')).toContainText('It goes in Research')
      await giveName(page, name)
      await expect(barTitle(page)).toHaveText(name)
    }
    await expectLines(page, ['Ours', '  Research', '    Two', '      Three', '        Four', '          Five'])
    await page.locator('[data-bar-part="menu"]').click()
    expect(await menuOf(page)).toEqual(['Add a folder of files', 'New page', 'Rename', 'Move…', 'Make a copy', 'Delete'])
    await page.keyboard.press('Escape')
    await openRowMenu(page, 'Five')
    expect(await menuOf(page)).toEqual(expect.arrayContaining(['Add files', 'New page', 'Rename']))
    expect(await menuOf(page)).not.toContain('New folder')
    await page.keyboard.press('Escape')
  })

  await test.step('another name, from the row and from the page', async () => {
    await rowAction(page, 'Five', 'Rename')
    await expect(page.locator('[data-knowledge-name]')).toHaveValue('Five')
    await giveName(page, 'Old notes')
    await expect(barTitle(page)).toHaveText('Old notes')
    await rowAction(page, 'Research', 'New folder')
    await giveName(page, 'Two')
    await expect(dialogOf(page, 'knowledge-folder')).toContainText('Another folder there has this name.')
    await giveName(page, 'Second')
    await expect(barTitle(page)).toHaveText('Second')
    await expectLines(page, ['Ours', '  Research', '    Second', '    Two', '      Three', '        Four', '          Old notes'])
  })

  await test.step('into another one: not into itself, not deeper than there is room', async () => {
    await openRowMenu(page, 'Three')
    await page.getByRole('menuitem', { name: 'Move…', exact: true }).click()
    const places = dialogOf(page, 'knowledge-move').locator('[data-knowledge-move-places] label')
    await expect(places).toHaveText(['The top level', 'Research', 'Second', 'TwoIt is here now'])
    await expect(page.locator('[data-knowledge-move-save]')).toBeDisabled()
    await moveTo(page, 'The top level')
    await expectLines(page, ['Ours', '  Research', '    Second', '    Two', '  Three', '    Four', '      Old notes'])
    await rowAction(page, 'Two', 'Move…')
    await moveTo(page, 'Old notes')
    await expectLines(page, ['Ours', '  Research', '    Second', '  Three', '    Four', '      Old notes', '        Two'])
    await rowAction(page, 'Research', 'Move…')
    await expect(dialogOf(page, 'knowledge-move').locator('label').filter({ hasText: 'Too deep' })).toHaveText(['TwoToo deep'])
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
  })

  await test.step('deleted: with what is in it, and how much that is stands there before', async () => {
    await rowAction(page, 'Three', 'Delete')
    await expect(dialogOf(page, 'knowledge-delete')).toContainText('This also deletes what is below it: 3 folders.')
    await page.keyboard.press('Escape')
    // the page of the folder is left for the one above it
    await barAction(page, 'Delete')
    await page.locator('[data-knowledge-delete-confirm]').click()
    await expect(barTitle(page)).toHaveText('Research')
    await expect(barTitle(page)).toBeFocused()
    await expect(said(page)).toContainText('Second was deleted.')
    await expectLines(page, ['Ours', '  Research', '  Three', '    Four', '      Old notes', '        Two'])
  })

  await test.step('files go into the folder that is open, or whose menu was pressed', async () => {
    await addFiles(page, [md('Here.md')])
    await expectLines(page, ['Ours', '  Research', '    Here.md', '  Three', '    Four', '      Old notes', '        Two'])
    const chooser = page.waitForEvent('filechooser')
    await rowAction(page, 'Two', 'Add files')
    await (await chooser).setFiles([md('Deep.md')])
    await expect(rowOf(page, 'Deep.md')).toHaveAttribute('aria-level', '6')
    await expect(folderPageOf(page).getByRole('link', { name: 'Here.md' })).toBeVisible()
  })
})

test('a file: another name, its text, its versions, another place, deleted, and deleted for legal reasons', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 409/)
  consoleGuard.allow(GONE_FILE)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await shop.folder('Prices')
  await start(page, team, shop)
  await addFiles(page, [md('Ladders.md', 'A ladder costs four euros a day.'), md('Saws.md'), md('Drills.md')])

  await test.step('named', async () => {
    await open(page, 'Ladders.md')
    await expect(page.locator('[data-bar-part="fact"]')).toContainText('Added by')
    await expect(fileOf(page)).toContainText('A ladder costs four euros a day.')
    await barAction(page, 'Rename')
    await expect(page.locator('[data-knowledge-name]')).toHaveValue('Ladders')
    await expect(dialogOf(page, 'knowledge-rename')).toContainText('Its ending .md stays.')
    await giveName(page, 'Saws')
    await expect(dialogOf(page, 'knowledge-rename')).toContainText('This name is taken here')
    await giveName(page, 'Long ladders')
    await expect(barTitle(page)).toHaveText('Long ladders.md')
    await expect(rowOf(page, 'Long ladders.md')).toBeVisible()
    await expect(said(page)).toContainText('Ladders.md is called Long ladders.md now.')
  })

  await test.step('a second version, compared with the first, and each of them taken away', async () => {
    await addFiles(page, [md('Long ladders.md', 'A ladder costs five euros a day.')])
    await expect(fileOf(page)).toContainText('five euros', { timeout: READ_MS })
    await expect(aboutOf(page).locator('[data-knowledge-fact="version"]')).toContainText('2')
    await showTab(page, 'history')
    const versions = page.locator('[data-frame-page="history"] [data-knowledge-versions]')
    await expect(versions.getByRole('link', { name: 'Download Long ladders.md, version 1' })).toBeVisible()
    await versions.getByRole('button', { name: /Compare with now/ }).click()
    const compared = page.getByRole('dialog').filter({ hasText: 'What changed in Long ladders.md' })
    await expect(compared).toContainText('four')
    await expect(compared).toContainText('five')
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    // nobody else opened it yet, so its first action is to keep it private: the download is among the others (KNW-3)
    const file = await savedText(page, () => barAction(page, 'Download'))
    expect([file.name, new TextDecoder().decode(file.bytes)]).toEqual(['Long ladders.md', '# Long ladders\n\nA ladder costs five euros a day.\n'])
    await expect(barTitle(page)).toHaveText('Long ladders.md')
    await showTab(page, 'connections')
  })

  await test.step('moved from its page and from its row', async () => {
    await barAction(page, 'Move…')
    await moveTo(page, 'Prices')
    await expect(aboutOf(page).locator('[data-knowledge-fact="folder"]')).toContainText('Prices')
    await rowAction(page, 'Saws.md', 'Move…')
    await moveTo(page, 'Prices')
    await expectLines(page, ['Ours', '  Prices', '    Long ladders.md', '    Saws.md', '  Drills.md'])
  })

  await test.step('deleted: the folder it was in opens, and the file is gone everywhere', async () => {
    await rowAction(page, 'Drills.md', 'Delete')
    await expect(dialogOf(page, 'knowledge-delete')).toContainText('Delete Drills.md?')
    await expect(dialogOf(page, 'knowledge-delete')).toContainText('You can bring it back for 30 days.')
    await dialogOf(page, 'knowledge-delete').getByRole('button', { name: 'Cancel' }).click()
    await rowAction(page, 'Drills.md', 'Delete')
    await page.locator('[data-knowledge-delete-confirm]').click()
    await expectLines(page, ['Ours', '  Prices', '    Long ladders.md', '    Saws.md'])
    // what is open stays open
    await expect(barTitle(page)).toHaveText('Long ladders.md')
    await expect(said(page)).toContainText('Drills.md was deleted.')
    await barAction(page, 'Delete')
    await page.locator('[data-knowledge-delete-confirm]').click()
    await expect(barTitle(page)).toHaveText('Prices')
    await expect(barTitle(page)).toBeFocused()
    await expectLines(page, ['Ours', '  Prices', '    Saws.md'])
  })

  await test.step('for legal reasons: from its page, and offered where one deletes', async () => {
    await rowAction(page, 'Saws.md', 'Delete')
    await page.locator('[data-knowledge-erase]').click()
    const legal = page.getByRole('dialog').filter({ hasText: 'Delete Saws.md for legal reasons?' })
    await expect(legal).toContainText('It is gone at once and for everyone.')
    await expectNoSeriousViolations(page)
    await legal.getByRole('button', { name: 'Delete for good' }).click()
    await expect(page.locator('[data-knowledge-erased]')).toContainText('Saws.md was deleted for legal reasons.')
    await expect(page.locator('[data-knowledge-erased]')).toBeFocused()
    await expect(page.locator('[data-knowledge-erased-show]')).toHaveAttribute('href', /settings\/knowledge#/)
    await expectLines(page, ['Ours', '  Prices'])
    expect(await shop.files()).toEqual([])
  })
})

test('what people say of a file stands beside it, and the tree says it with one sign', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await knowledgeShop(team, { [EDITOR]: 'editor' })
  await clientOf(team).call('specs.knowledgeLabels.create', { params: { orgId: team.orgId }, body: { name: 'Interview', origin: 'own', rule: 'allow' } })
  await start(page, team, shop)
  await addFiles(page, [md('Prices.md', 'A ladder costs four euros a day.'), md('New prices.md', 'It is nine euros now.'), fixture('checkout-screen.png', 'image/png')])
  await open(page, 'Prices.md')
  await showTab(page, 'connections')
  const about = aboutOf(page)

  await test.step('its language', async () => {
    await about.locator('[data-knowledge-language-change]').click()
    await about.locator('[data-knowledge-language-choice]').selectOption('de')
    await about.locator('[data-knowledge-language-save]').click()
    await expect(about.locator('[data-knowledge-language]')).toContainText('German')
  })
  await test.step('who keeps it', async () => {
    await about.locator('[data-knowledge-owner-change]').click()
    await about.locator('[data-knowledge-owner-form] [data-person-input]').fill('Eddie')
    await about.locator('[data-person-option]').click()
    await about.locator('[data-knowledge-owner-save]').click()
    await expect(about.locator('[data-knowledge-file-owner]')).toContainText('Eddie Editor')
  })
  await test.step('its label', async () => {
    await about.locator('[data-knowledge-file-label-change]').click()
    await about.locator('[data-knowledge-file-label-choice]').selectOption({ index: 1 })
    await about.locator('[data-knowledge-file-label-save]').click()
    await expect(about.locator('[data-knowledge-file-label]')).toContainText('Interview')
  })
  await test.step('how much it counts', async () => {
    await about.locator('[data-knowledge-trust-change]').click()
    await about.locator('[data-knowledge-trust-choice="approved"]').check()
    await about.locator('[data-knowledge-trust-save]').click()
    await expect(about.locator('[data-knowledge-file-trust]')).toContainText('Approved')
    await expect(page.locator('[data-bar-part="fact"]')).toContainText('Checked by Olivia Owner')
  })
  await test.step('until when it holds: over since yesterday, and the tree says so', async () => {
    await about.locator('[data-knowledge-days-change]').click()
    await about.locator('[data-knowledge-days-field="to"]').fill('2026-01-31')
    await about.locator('[data-knowledge-days-save]').click()
    await expect(rowOf(page, 'Prices.md').locator('.tree-sign')).toHaveAttribute('title', 'May be out of date')
    await about.locator('[data-knowledge-days-undo]').click()
    await expect(rowOf(page, 'Prices.md').locator('.tree-sign')).toHaveCount(0)
  })
  await test.step('replaced by another file, and it counts again', async () => {
    await about.locator('[data-knowledge-state-change]').click()
    await about.locator('[data-knowledge-state-choice="replaced"]').check()
    await about.locator('[data-knowledge-state-by-query]').fill('new')
    await about.locator('[data-knowledge-state-form]').getByRole('button', { name: 'New prices.md' }).click()
    await about.locator('[data-knowledge-state-save]').click()
    await expect(fileOf(page).locator('[data-knowledge-replaced]')).toContainText('Replaced by New prices.md')
    await expect(rowOf(page, 'Prices.md').locator('.tree-sign')).toHaveAttribute('title', 'May be out of date')
    await expectNoSeriousViolations(page)
    await fileOf(page).getByRole('button', { name: 'Let it count again: Prices.md' }).click()
    await expect(fileOf(page).locator('[data-knowledge-replaced]')).toHaveCount(0)
    await expect(rowOf(page, 'Prices.md').locator('.tree-sign')).toHaveCount(0)
  })
  await test.step('it does not hold any more, and does', async () => {
    await about.locator('[data-knowledge-withdraw="open"]').click()
    await about.locator('[data-knowledge-withdraw-reason="no_longer_applies"]').check()
    await about.locator('[data-knowledge-withdraw-save]').click()
    await expect(rowOf(page, 'Prices.md').locator('.tree-sign')).toHaveAttribute('title', 'May be out of date')
    await about.locator('[data-knowledge-withdraw="undo"]').click()
    await expect(rowOf(page, 'Prices.md').locator('.tree-sign')).toHaveCount(0)
  })
  await test.step('what a picture shows', async () => {
    await open(page, 'checkout-screen.png')
    await expect(aboutOf(page).locator('[data-knowledge-description="none"]')).toBeVisible()
    await barAction(page, 'Describe the picture')
    await expect(page.locator('[data-knowledge-describe-text]')).toBeFocused()
    await page.locator('[data-knowledge-describe-text]').fill('The page where one pays')
    await page.locator('[data-knowledge-describe-save]').click()
    await expect(aboutOf(page).locator('[data-knowledge-description="given"]')).toContainText('The page where one pays')
    await expect(fileOf(page)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READ_MS })
    await expect(fileOf(page).locator('img').first()).toBeVisible({ timeout: 20_000 })
    await expectNoSeriousViolations(page)
  })
  await test.step('the filter shows who has no owner', async () => {
    await page.locator('[data-tree-filter-button]').click()
    await page.locator('[data-tree-only]').selectOption({ label: 'No owner' })
    await expectLines(page, ['checkout-screen.png', 'New prices.md'])
    await expect(page.locator('[data-tree-found]')).toHaveText('2 files')
    // the filter stays while one goes through its files
    await open(page, 'New prices.md')
    await expect(barTitle(page)).toHaveText('New prices.md')
    await expectLines(page, ['checkout-screen.png', 'New prices.md'])
  })
})
