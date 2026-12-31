/**
 * WLK-4 (#2286): what opens beside a page is as much code as the page itself, so it comes a moment after the page, or with the press. Here
 * it is late, or it does not come.
 *
 * - The code of a work item is still on its way: the sheet opens at once with what the row knows, and the next item, another width and
 *   closing work; the last item that was opened is the one that shows.
 * - The network is away as somebody opens one: the sheet says so and the list beside it stays; with the network it is there without a press.
 * - The same for everything connected, from its button in the head of a page and from an address; and beside a wide sheet, where that button goes
 *   into the menu of the bar, it has the focus again afterwards.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

const sheet = (page: Page) => page.locator('[data-side-sheet]')
const row = (page: Page, key: string) => page.locator(`[data-work-item-row="${key}"]`)
const link = (page: Page, key: string) => row(page, key).locator('[data-work-item-title]')
const text = (page: Page, key: string, is: 'loading' | 'ready') => page.locator(`[data-side-sheet="item:${key}"] [data-item-sheet-text="${is}"]`)
const offline = (page: Page) => sheet(page).locator('[data-specs-problem="specs.project.errors.offline"]')
const connections = (page: Page) => page.locator('[data-connections-button]')

/** The code of these files waits for `letGo`, from now on and also when it is asked for again. */
async function holdBack(page: Page, files: RegExp): Promise<{ letGo(): void; asked(): number }> {
  let [letGo, asked] = [() => undefined as void, 0]
  const until = new Promise<void>((resolve) => { letGo = resolve })
  await page.route(files, async (route) => {
    asked += 1
    await until
    await route.continue().catch(() => undefined)
  })
  return { letGo: () => letGo(), asked: () => asked }
}

test('the code of a work item comes late, or not at all: its sheet opens at once, and is whole as soon as it can be', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  for (const title of ['Merge the baskets', 'Send the receipt', 'Count the stock']) await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title } })
  const list = `${specsPaths.project(team.orgSlug, 'SHOP')}/items?sort=key`
  // a tab of its own: its console may say what goes wrong here on purpose
  const context = await team.owner.page.context().browser()!.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()

  await test.step('late: the row\'s words at once, the next item, away and back', async () => {
    const code = await holdBack(page, /\/WorkItemContent[-.\w]*\.(?:js|tsx)/)
    await page.goto(list)
    await link(page, 'SHOP-1').click()
    await expect(text(page, 'SHOP-1', 'loading')).toContainText('Merge the baskets')
    await expect(text(page, 'SHOP-1', 'loading')).toContainText(en('specs.workItems.page.loading'))
    await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(row(page, 'SHOP-1').locator('[data-cell="title"]')).toBeFocused()
    await link(page, 'SHOP-1').click()
    await page.keyboard.press('j')
    await expect(text(page, 'SHOP-2', 'loading')).toContainText('Send the receipt')
    code.letGo()
    await expect(text(page, 'SHOP-2', 'ready').locator('[data-item-title]')).toBeVisible()
    // asked for once, however often it was opened
    expect(code.asked()).toBe(1)
    await page.keyboard.press('j')
    await expect(text(page, 'SHOP-3', 'ready')).toContainText('Count the stock')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  await test.step('not at all: the sheet says that there is no network, the list stays, and with the network it is there', async () => {
    const code = await holdBack(page, /\/WorkItemContent[-.\w]*\.(?:js|tsx)/)
    await page.goto(list)
    await expect(row(page, 'SHOP-3')).toBeVisible()
    await context.setOffline(true)
    code.letGo()
    await link(page, 'SHOP-3').click()
    await expect(offline(page)).toBeVisible({ timeout: 20_000 })
    await expect(row(page, 'SHOP-1')).toBeVisible()
    await context.setOffline(false)
    await expect(text(page, 'SHOP-3', 'ready')).toContainText('Count the stock', { timeout: 30_000 })
    await expect(offline(page)).toHaveCount(0)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
  await context.close()
})

test('the code of everything connected comes late, or not at all: the sheet opens at once, closes, and is whole as soon as it can be', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  const gifts = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', name: 'gifts', title: 'Gift wrapping and greeting cards' } })
  await seedDocument(team, gifts.id, '# Gifts\n\n## Requirements\n\n- REQ-GIF-001: The system shall wrap a gift.\n')
  const at = `${specsPaths.project(team.orgSlug, 'SHOP')}/features/gifts`
  const context = await team.owner.page.context().browser()!.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const nothing = page.locator('[data-connections-empty="0"]')

  await test.step('late: the sheet waits, closes with the focus where it was, and opens again', async () => {
    const code = await holdBack(page, /\/ConnectionsSheet[-.\w]*\.(?:js|tsx)/)
    await page.goto(at)
    await connections(page).click()
    await expect(sheet(page)).toHaveAttribute('data-sheet-is', 'loading')
    await expect(sheet(page)).toContainText(en('specs.connections.titleLoading'))
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(connections(page)).toBeFocused()
    await connections(page).click()
    code.letGo()
    await expect(nothing).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(connections(page)).toBeFocused()
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  await test.step('beside a wide sheet the bar has no room for the button: it has the focus again as soon as it is back', async () => {
    const edge = page.locator('[data-sheet-edge]')
    await page.setViewportSize({ width: 1280, height: 900 })
    await connections(page).click()
    await expect(nothing).toBeVisible()
    await edge.press('ArrowLeft')
    await expect(sheet(page)).toHaveAttribute('data-sheet-width', 'wide')
    await expect(connections(page), 'it is in the menu of the bar').toBeHidden()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(connections(page)).toBeFocused()
    // the width is kept: the next one is wide from the start
    await connections(page).press('Enter')
    await expect(connections(page)).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(connections(page)).toBeFocused()
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  await test.step('not at all, from an address that somebody sent: it says so, and comes with the network', async () => {
    await connections(page).click()
    await expect(nothing).toBeVisible()
    // whoever opens it has not been here before: a browser that has the code already does not ask for it
    const theirs = await context.browser()!.newContext({ storageState: await context.storageState(), viewport: { width: 1440, height: 900 } })
    const other = await theirs.newPage()
    let isLost = true
    await other.route(/\/ConnectionsSheet[-.\w]*\.(?:js|tsx)/, async (route) => {
      if (!isLost) return route.continue()
      await theirs.setOffline(true)
      await route.abort('internetdisconnected')
    })
    await other.goto(page.url())
    await expect(offline(other)).toBeVisible({ timeout: 20_000 })
    await expectNoSeriousViolations(other, { include: '[data-side-sheet]' })
    isLost = false
    await theirs.setOffline(false)
    await expect(other.locator('[data-connections-empty="0"]')).toBeVisible({ timeout: 30_000 })
    // the sheet was drawn anew with its code: the bar beside it holds what has room there, and nothing of it is under the sheet
    await expect.poll(() => other.locator('[data-page-bar]').evaluate((bar) => bar.scrollWidth - bar.clientWidth)).toBeLessThanOrEqual(0)
    await theirs.close()
  })
  await context.close()
})
