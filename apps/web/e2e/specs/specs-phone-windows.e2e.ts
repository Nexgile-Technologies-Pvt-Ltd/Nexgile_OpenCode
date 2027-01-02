/**
 * SHL-6 (#1883): what opens over the pages of a project on a phone (390 pixels, with a finger): the menus, the windows, the side tabs of a
 * document and the agent.
 *
 * - It opens every menu of the header and of the pages, each line of a menu that opens a window (its words end with "…"), and the windows
 *   behind the buttons of `BUTTONS`. A new menu, or a new line in one, is so looked at without a line here.
 * - In each of them everything that can be pressed answers on 44 by 44 pixels, nothing stands beside the window, axe finds nothing serious in
 *   light and dark, and Escape closes it. With the keyboard of an iPhone over the lower half, each of its fields and its last button are in sight.
 * - The menu of the project closes by its X, and the agent makes way for the page that comes next.
 *
 * The pages themselves are looked at in `specs-every-page.e2e.ts`.
 */
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { behindKeyboard, withKeyboardOver } from '@nexgile/ui/phone-keyboard'
import { failingViolations, scanAccessibility } from '../support/axe.ts'
import { sideways } from '../support/sideways.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { connectModel } from './support/connect-model.ts'
import { openStill } from './support/measure.ts'
import { expect, isInDepth, specsPaths, test } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const OVER = 'dialog[open], [role="dialog"], [role="menu"], [role="listbox"]'
/** The menus are looked at once each. What names one is the data attribute that is only for it. */
const MENUS = '[aria-haspopup="menu"], [aria-haspopup="dialog"], [aria-haspopup="listbox"]'

/** The lines in the menu of a document that open a window. */
const DOCUMENT_LINES = ['Share', 'Reopen', 'Name this version', 'Ask another project', 'Approval settings', 'Choose quality targets', 'AI behaviour', 'Insert a shared requirement', 'For other projects', 'Download as Word or PDF', 'Rename', 'Move to another folder']

/** The pages with menus, and the words of buttons in them, or of entries in the menu of their bar, that open a window. */
const pagesOf = (shop: BigProject): Record<string, readonly string[]> => ({
  '/requirements': ['Copy project', 'Set up folders'],
  [`/s/${shop.specs[0]!.slug}/requirements`]: [],
  '/design/checkout-service': [],
  '/items': ['New item'],
  [`/items/${shop.items[9]}`]: [],
  '/tests': ['Import'],
  '/tests/cases/1': ['Delete test case'],
  '/feedback': [],
  [`/feedback/themes/${shop.themes[0]}`]: [],
  '/automations': [],
  '/skills': ['New skill'],
  '/open-points': ['Add open point'],
  '/releases': ['New release or baseline', 'Delete'],
  '/changes': ['Settings'],
  '/history': [],
  '/settings/general': ['Archive project'],
  '/settings/members': ['Remove', 'Set a deputy'],
  '/topics': ['Choose the kind of system'],
  '/demands': ['New list'],
})

/** Opens them one after the other, and keeps what is wrong with each. */
class Windows {
  readonly problems: string[] = []
  readonly looked = new Set<string>()
  private readonly done = new Set<string>()
  constructor(private readonly page: Page) {}

  private isNew(name: string): boolean {
    return !this.done.has(name) && this.done.add(name) !== null
  }

  private top(): Locator {
    return this.page.locator(OVER).filter({ visible: true }).last()
  }

  /** What is open now, and away with it. */
  async look(what: string): Promise<void> {
    const { page, problems } = this
    const over = this.top()
    await expect(over, what).toBeVisible()
    // what a window asks the server for changes its size
    await expect(over.locator('[aria-busy="true"]'), what).toHaveCount(0)
    await over.evaluate((one) => one.setAttribute('data-e2e-over', ''))
    for (const one of await missedByThumb(page, '[data-e2e-over]')) problems.push(`${what}: too small for a thumb: ${one}`)
    for (const one of await sideways(page)) problems.push(`${what}: wider than the window: ${one}`)
    for (const one of await behindKeyboard(page)) problems.push(`${what}: with the keyboard open: ${one}`)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.waitForFunction((isDark) => document.documentElement.classList.contains('dark') === isDark, colorScheme === 'dark')
      for (const one of failingViolations(await scanAccessibility(page))) problems.push(`${what}: axe, ${colorScheme}: ${one.id}: ${one.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)
    }
    // a search field that begins with words, as the one for a table (.csv), is emptied by the first Escape
    if (await page.evaluate(() => document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'search' && document.activeElement.value !== '')) await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-e2e-over]').filter({ visible: true }), `${what} after Escape`).toHaveCount(0)
    this.looked.add(what)
  }

  /** The menus in `within` that were not open yet, and the windows behind their lines. */
  async lookAtMenus(where: string, within: Locator): Promise<void> {
    const menus = within.locator(MENUS).filter({ visible: true })
    // which of them are new here: by the attribute, or else by the words
    const names = await menus.evaluateAll((all) => all.map((one) => [...one.attributes].filter(({ name }) => /^data-(?!state|side|align|unread)/.test(name)).map(({ name }) => name).join(' ') || (one.textContent ?? '').trim()))
    for (const [at, name] of names.entries()) {
      if (!this.isNew(name)) continue
      const opener = menus.nth(at)
      await opener.click()
      const lines = (await this.top().locator('[role^="menuitem"]').allTextContents()).map((one) => one.trim()).filter((one) => one.endsWith('…'))
      await this.look(`${where}: ${name}`)
      for (const line of lines) {
        if (!this.isNew(`line ${line}`)) continue
        await opener.click()
        await this.top().locator('[role^="menuitem"]').filter({ hasText: line }).first().click()
        await this.look(`${where}: ${name}: ${line}`)
      }
    }
  }
}

async function onPhone(browser: Browser, shop: BigProject): Promise<BrowserContext> {
  const context = await browser.newContext({ storageState: await shop.team.owner.page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await withKeyboardOver(context)
  return context
}

test('on a phone every menu and window is made for a thumb, stays in the window, is sound for axe and closes with Escape', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  await connectModel(shop.team)
  const base = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const context = await onPhone(browser, shop)
  const page = await context.newPage()
  const windows = new Windows(page)
  let isInApp = false
  for (const [path, buttons] of Object.entries(pagesOf(shop))) {
    await openStill(page, base + path, { inApp: isInApp })
    isInApp = true
    await windows.lookAtMenus(path, page.locator('body'))
    for (const words of path.startsWith('/s/') ? DOCUMENT_LINES : []) {
      await page.locator('[data-page-bar-menu]').filter({ visible: true }).click()
      await page.getByRole('menuitem', { name: words, exact: true }).click()
      await windows.look(`${path}: ${words}`)
    }
    for (const words of buttons) {
      const button = page.locator('#main').getByRole('button', { name: words, exact: true }).or(page.locator('#main button').filter({ hasText: new RegExp(`^${words}$`) })).filter({ visible: true })
      // what the page has no button for is an entry in the menu of its bar
      if ((await button.count()) > 0) await button.first().click()
      else {
        await page.locator('[data-page-bar-menu]').filter({ visible: true }).click()
        await page.getByRole('menuitem', { name: words, exact: true }).click()
      }
      await windows.look(`${path}: ${words}`)
    }
  }
  console.log(`[phone windows] ${windows.looked.size} menus and windows, ${windows.problems.length} problems\n${windows.problems.join('\n')}\n${[...windows.looked].join('\n')}`)
  expect(windows.problems).toEqual([])
  await context.close()
})

test('on a phone the menu of the project closes by its X, the side tabs are made for a thumb, and the agent makes way for the next page', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const shop = await buildBigProject(browser, specsTeam)
  await connectModel(shop.team)
  const base = specsPaths.project(shop.team.orgSlug, shop.project.key)
  const spec = `/s/${shop.specs[0]!.slug}/requirements`
  const context = await onPhone(browser, shop)
  const page = await context.newPage()
  await openStill(page, `${base}/requirements`)

  // the X lies over the name of the project, and only one of them can be pressed there
  const menu = page.locator('[data-project-menu-drawer]')
  await page.locator('[data-project-menu-open]').tap()
  await expect(menu).toBeVisible()
  await page.locator('[data-project-menu-close]').tap()
  await expect(menu).toHaveCount(0)
  await expect(page.locator('[data-project-menu-open]')).toBeFocused()

  await openStill(page, base + spec, { inApp: true })
  const open = page.locator('[data-frame-open]').filter({ visible: true })
  const close = page.locator('[data-frame-close-panel]').filter({ visible: true })
  const agent = page.locator('[data-agent-drawer]').filter({ visible: true })
  await open.tap()
  const tabs = page.locator('[data-frame-tab]').filter({ visible: true })
  // the agent is the last of them, and stays open
  const all = [...((await isInDepth(shop.team)) ? ['depth'] : []), 'comments', 'connections', 'history', 'agent']
  await expect(tabs).toHaveCount(all.length)
  for (const which of all) {
    await page.locator(`[data-frame-tab="${which}"]`).tap()
    await expect(page.locator(`[data-frame-tab="${which}"]`)).toHaveAttribute('aria-selected', 'true')
    if (which === 'agent') await expect(agent.locator('[data-chat-question]')).toBeVisible()
    expect(await missedByThumb(page), which).toEqual([])
    expect(await sideways(page), which).toEqual([])
  }
  // the menus of its question box: the model, the skills, what can be named
  const windows = new Windows(page)
  await windows.lookAtMenus('the agent', agent)
  console.log(`[phone windows] ${[...windows.looked].join('\n')}`)
  expect(windows.problems).toEqual([])

  // Back: the list, and not the agent over it
  await page.goBack()
  await expect(page).toHaveURL((url) => url.pathname === `${base}/requirements`)
  await expect(agent).toHaveCount(0)
  await expect(page.locator('#main h1')).toBeVisible()
  // its panel closed, and on to another place by the menu
  await openStill(page, base + spec, { inApp: true })
  await open.tap()
  await page.locator('[data-frame-tab="agent"]').tap()
  await expect(agent).toHaveCount(1)
  await close.tap()
  await page.locator('[data-project-menu-open]').tap()
  await menu.locator('[data-place="items"]').tap()
  await expect(page).toHaveURL((url) => url.pathname === `${base}/items`)
  await expect(agent).toHaveCount(0)
  // open when the page is loaded again: the page first
  await openStill(page, base + spec, { inApp: true })
  await open.tap()
  await page.locator('[data-frame-tab="agent"]').tap()
  await expect(agent).toHaveCount(1)
  await openStill(page, `${base}/items`)
  await expect(agent).toHaveCount(0)
  // on a computer it stands there again, as it was left
  await page.setViewportSize({ width: 1440, height: 900 })
  await openStill(page, `${base}/items`)
  await expect(agent).toHaveCount(1)
  await context.close()
})
