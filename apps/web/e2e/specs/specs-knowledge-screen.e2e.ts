/**
 * KNW-1: Knowledge: the files of a project in a tree, and what is open beside it (a fresh organisation per test).
 *
 * - Somebody adds five files with the button, sees them being read, opens one, moves it with the menu, by dragging and with the keyboard,
 *   and finds a sentence of it. The address shows the same after a reload and in a second tab.
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { connectModel } from './support/connect-model.ts'
import { dragOnto } from './support/drag.ts'
import { GONE_FILE } from './support/knowledge-page.ts'
import { aboutOf, barAction, barTitle, DESK, dialogOf, expectLines, fileOf, folderPageOf, homeOf, knowledgeShop, md, READ_MS, rowAction, rowOf, stripOf } from './support/knowledge-shop.ts'
import { showTab } from './support/side-panel.ts'
import { expect, openShown, reloadShown, test } from './support/specs-fixtures.ts'

test('five files are added, read, opened, moved in three ways, and found by a sentence', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(GONE_FILE)
  await page.setViewportSize(DESK)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const names = ['Ann.md', 'Bo.md', 'Cy.md', 'Prices.md', 'Returns.md']
  await openShown(page, team, shop.path, homeOf(page))

  await test.step('a page with no file says how the first one gets here', async () => {
    await expect(barTitle(page)).toHaveText('Knowledge')
    await expect(barTitle(page)).toBeFocused()
    await expect(homeOf(page)).toContainText('Give the agent something to read')
    await expect(page.locator('[data-knowledge-tree-empty]')).toHaveText('No files yet.')
    await expectNoSeriousViolations(page)
    const chooser = page.waitForEvent('filechooser')
    await homeOf(page).getByRole('button', { name: 'Add files' }).click()
    await (await chooser).setFiles(names.map((name) => md(name, name === 'Prices.md' ? 'A turquoise ladder costs four euros a day.' : 'Nothing special.')))
  })

  await test.step('they are read, and say so', async () => {
    await expect(stripOf(page)).toContainText('5 files added.')
    await expect(page.locator('[data-knowledge-added-reading]')).toHaveCount(0, { timeout: READ_MS })
    await expect(page.locator('[data-knowledge-reading]')).toHaveCount(0, { timeout: 15_000 })
    await expectLines(page, ['Ours', ...names.map((name) => `  ${name}`)])
    await expect(page.locator('[data-knowledge-said]')).toContainText('Ready')
  })

  await test.step('a new folder opens as a page, and the file goes into it with the menu', async () => {
    await page.locator('[data-tree-add-button]').click()
    await page.locator('[data-tree-add="folder"]').click()
    await page.locator('[data-knowledge-name]').fill('Interviews')
    await page.locator('[data-knowledge-name-save]').click()
    await expect(folderPageOf(page)).toBeVisible()
    await expect(page).toHaveURL(/\?folder=[0-9a-f-]{36}$/)
    await expect(barTitle(page)).toHaveText('Interviews')
    await expect(page.locator('[data-knowledge-folder-empty]')).toBeVisible()
    await rowOf(page, 'Ann.md').getByRole('link').click()
    await expect(barTitle(page)).toHaveText('Ann.md')
    await expect(rowOf(page, 'Ann.md')).toHaveAttribute('aria-current', 'page')
    await barAction(page, 'Move…')
    await dialogOf(page, 'knowledge-move').getByText('Interviews').click()
    await page.locator('[data-knowledge-move-save]').click()
    await expect(dialogOf(page, 'knowledge-move')).toHaveCount(0)
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '  Bo.md', '  Cy.md', '  Prices.md', '  Returns.md'])
    await expect(aboutOf(page)).toContainText('Interviews')
  })

  await test.step('what is asked beside a file is about it, and beside no file about all of Knowledge', async () => {
    // the box is there once a model is connected
    await connectModel(team)
    await reloadShown(page, team, fileOf(page))
    const about = page.locator('[data-agent-chip-label]')
    await showTab(page, 'agent')
    await expect(about).toHaveText(await barTitle(page).innerText())
    await rowOf(page, 'Cy.md').getByRole('link').click()
    await expect(about).toHaveText('Cy.md')
    await expect(page.locator('[data-agent-chip]')).toHaveAttribute('data-agent-chip', 'knowledgeFile')
    await page.getByRole('link', { name: 'Knowledge', exact: true }).click()
    await expect(about).toHaveText('Knowledge')
    await page.goBack()
    await expect(about).toHaveText('Cy.md')
  })

  await test.step('the four tabs of a document: a file has versions, and no comments', async () => {
    await showTab(page, 'comments')
    await expect(page.locator('[data-knowledge-no-comments]')).toBeVisible()
    // who keeps Comments open beside every document finds what is about the file here
    await reloadShown(page, team, fileOf(page))
    await expect(aboutOf(page)).toBeVisible()
    await showTab(page, 'comments')
    await page.locator('[data-knowledge-no-comments]').getByRole('button', { name: 'About this file' }).click()
    await expect(aboutOf(page)).toBeVisible()
    await showTab(page, 'history')
    await expect(page.locator('[data-frame-page="history"] [data-knowledge-versions]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  await test.step('by dragging, and with the keyboard', async () => {
    const prices = (await shop.files()).find(({ name }) => name === 'Prices.md')!.id
    await dragOnto(rowOf(page, 'Bo.md'), rowOf(page, 'Interviews'))
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '    Bo.md', '  Cy.md', '  Prices.md', '  Returns.md'])
    await rowOf(page, 'Cy.md').focus()
    await page.keyboard.press('Alt+ArrowRight')
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '    Bo.md', '    Cy.md', '  Prices.md', '  Returns.md'])
    await expect(rowOf(page, 'Cy.md')).toBeFocused()
    await page.keyboard.press('Alt+ArrowUp')
    await expect(rowOf(page, 'Cy.md')).toBeFocused()
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '    Cy.md', '    Bo.md', '  Prices.md', '  Returns.md'])
    await page.keyboard.press('Alt+ArrowLeft')
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '    Bo.md', '  Cy.md', '  Prices.md', '  Returns.md'])
    const isLast = page.waitForResponse((answer) => answer.url().endsWith('/tree/moves') && answer.request().postData()!.includes(prices))
    await rowAction(page, 'Cy.md', 'Move down')
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '    Bo.md', '  Prices.md', '  Cy.md', '  Returns.md'])
    expect((await isLast).status()).toBe(200)
    // the order is kept, for everybody
    await reloadShown(page, team, fileOf(page))
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '    Bo.md', '  Prices.md', '  Cy.md', '  Returns.md'])
  })

  await test.step('a sentence is found, and its passage opens', async () => {
    await page.locator('[data-tree-filter-button]').click()
    await expect(page.locator('[data-tree-search]')).toBeFocused()
    await page.locator('[data-tree-search]').fill('turquoise ladder')
    await expect(page).toHaveURL(/\?q=turquoise(%20|\+)ladder$/)
    await expect(page.locator('[data-tree-found]')).toHaveText('No file has these words in its name.')
    await expect(page.locator('[data-knowledge-search-page="done"]')).toContainText('costs four euros a day')
    await expect(page.locator('[data-tree-search]')).toBeFocused()
    await page.locator('[data-knowledge-search-page]').getByRole('link', { name: 'Prices.md' }).click()
    await expect(barTitle(page)).toHaveText('Prices.md')
    await expect(page.locator('[data-passage-mark]').first()).toContainText('turquoise')
    // back to what was found
    await page.goBack()
    await expect(page.locator('[data-knowledge-search-page="done"]')).toContainText('costs four euros a day')
    await expect(page.locator('[data-tree-search]')).toHaveValue('turquoise ladder')
    await page.locator('[data-tree-search]').fill('')
    await expect(homeOf(page)).toBeVisible()
    await expect(page).toHaveURL(/\/knowledge$/)
  })

  await test.step('words that are in no text, while the names of the files cannot be read: nobody says that nothing matches', async () => {
    consoleGuard.allow(/status of 500/)
    const names = /\/knowledge\?(?=.*query=)(?=.*limit=8\b)/
    await page.route(names, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
    // the search by meaning finds something for every word
    const passages = /\/knowledge\/search\?/
    await page.route(passages, (route) => route.fulfill({ json: { hits: [] } }))
    await page.locator('[data-tree-search]').fill('quokka')
    const found = page.locator('[data-knowledge-search-page="done"]')
    const unread = found.locator('[data-specs-problem="specs.project.notRead.fileNames"]')
    await expect(unread).toBeVisible()
    await expect(found).toContainText('0 passages found')
    await expect(found.locator('[data-nothing-found]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.unroute(names)
    await unread.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(found.locator('[data-nothing-found]')).toBeVisible()
    await expect(unread).toHaveCount(0)
    await page.unroute(passages)
    await page.locator('[data-tree-search]').fill('')
    await expect(homeOf(page)).toBeVisible()
  })

  await test.step('a text is shown as it looks too, and the next file begins with its text alone', async () => {
    const look = page.locator('[data-knowledge-look-toggle]')
    await rowOf(page, 'Ann.md').getByRole('link').click()
    await expect(look).toHaveAttribute('aria-expanded', 'false')
    await look.click()
    await expect(look).toHaveAttribute('aria-expanded', 'true')
    await rowOf(page, 'Prices.md').getByRole('link').click()
    await expect(barTitle(page)).toHaveText('Prices.md')
    await expect(look).toHaveAttribute('aria-expanded', 'false')
  })

  await test.step('the same address in a second tab shows the same', async () => {
    await rowOf(page, 'Bo.md').getByRole('link').click()
    await expect(barTitle(page)).toHaveText('Bo.md')
    const second = await page.context().newPage()
    await openShown(second, team, page.url(), fileOf(second))
    await expect(barTitle(second)).toHaveText('Bo.md')
    await expectLines(second, ['Ours', '  Interviews', '    Ann.md', '    Bo.md', '  Prices.md', '  Cy.md', '  Returns.md'])
    await expect(rowOf(second, 'Bo.md')).toHaveAttribute('aria-current', 'page')
    // what the one deletes is gone in the other too, when somebody looks at it again
    await barAction(second, 'Delete')
    await second.locator('[data-knowledge-delete-confirm]').click()
    await expect(folderPageOf(second)).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('[data-knowledge-file-gone]')).toBeVisible({ timeout: 15_000 })
    await expect(barTitle(page)).toHaveText('Bo.md')
    await expectLines(page, ['Ours', '  Interviews', '    Ann.md', '  Prices.md', '  Cy.md', '  Returns.md'])
    await second.close()
    await page.getByRole('link', { name: 'See all files' }).click()
    await expect(homeOf(page)).toBeVisible()
  })
})
