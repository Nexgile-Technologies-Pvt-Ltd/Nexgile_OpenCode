/**
 * LST (#2305): the start page of Cowork with the keyboard alone, wide and on a phone. What a button opens there has the focus as soon as it is open, Tab goes on inside
 * it and not behind it, and Escape or Close gives the focus back to the button. Nothing is pressed with a mouse or a finger.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { en } from './support/session-checks.ts'

const isInside = (box: Locator) => box.evaluate((one) => one.contains(document.activeElement))

async function opensByKeyboard(page: Page, button: Locator, box: Locator): Promise<void> {
  await expect(button).toBeVisible()
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(box).toBeVisible()
  await expect.poll(() => isInside(box), { message: 'the focus goes into what was opened' }).toBe(true)
  await page.keyboard.press('Tab')
  expect(await isInside(box), 'the first Tab stays in it').toBe(true)
}

for (const width of [390, 1280]) {
  test(`what a button of a chat opens takes the focus and gives it back, at ${width} pixels`, async ({ page, org }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/o/${org.slug}/agents/open`)
    await hasLoaded(page)
    for (const key of ['cloud.cowork.direct.info', 'sessionDetails.title', 'cloud.cowork.direct.more']) {
      const name = en(key)
      const button = page.locator('.home-chat-heading').getByRole('button', { name, exact: true }).first()
      const box = page.getByRole('dialog', { name, exact: true })
      await opensByKeyboard(page, button, box)
      await page.keyboard.press('Escape')
      await expect(box).toBeHidden()
      await expect(button).toBeFocused()
      // by its own Close, which is the first thing that Tab reaches
      await opensByKeyboard(page, button, box)
      await expect(box.getByRole('button', { name: en('common.close') })).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(box).toBeHidden()
      await expect(button).toBeFocused()
    }
    // the small window above the message box; the message box has the focus again, to go on writing
    const model = page.getByRole('dialog', { name: en('cloud.cowork.direct.model'), exact: true })
    await opensByKeyboard(page, page.getByRole('button', { name: en('cloud.cowork.direct.models'), exact: true }), model)
    await page.keyboard.press('Escape')
    await expect(model).toBeHidden()
    await expect(page.locator('[data-direct-chat] [contenteditable="true"]')).toBeFocused()
  })
}

test('on a phone the list of workspaces comes from below and takes the focus with it', async ({ page, org }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(`/o/${org.slug}/agents/open`)
  await hasLoaded(page)
  const button = page.locator('[data-workspace-switcher="topbar"]')
  const sheet = page.getByRole('dialog', { name: en('workspace.selectWorkspace'), exact: true })
  await opensByKeyboard(page, button, sheet)
  // around once: it never goes behind the sheet
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    expect(await isInside(sheet), `Tab number ${i + 2}`).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(button).toBeFocused()
})

const sideBar = (page: Page) => page.locator('[data-focus-zone="sidebar"]')
const entry = (page: Page, key: Parameters<typeof en>[0]) => sideBar(page).getByRole('button', { name: en(key) }).first()
const menus = (page: Page) => page.getByRole('menu')

/** Tab from the last control of the head of the page: the first buttons are those of the title row. */
async function intoTheSideBar(page: Page, first: Locator): Promise<void> {
  await page.getByRole('navigation', { name: en('web.a11y.organisations') }).getByRole('button').first().focus()
  for (let i = 0; i < 4 && !(await first.evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
}

test('the side bar is one stop on the way with Tab, the arrows go through all of it, and each button beside the entries keeps its own keys', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}/agents/open`)
  await hasLoaded(page)
  const words = page.locator('[data-direct-chat] [contenteditable="true"]')
  await expect(words, 'the message box takes the focus once, when the page is there').toBeFocused()
  await intoTheSideBar(page, entry(page, 'sidebar.new'))
  // every entry once, and no menu opens on the way
  const keys = ['sidebar.new', 'sidebar.search', 'sidebar.projects', 'sidebar.artifacts', 'sidebar.customize', 'sidebar.more', 'sidebar.settings'] as const
  for (const key of keys) {
    await expect(entry(page, key)).toBeFocused()
    await expect(menus(page)).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
  }
  await expect(entry(page, 'sidebar.new'), 'after the last one comes the first').toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(entry(page, 'sidebar.more')).toBeFocused()

  // Tab goes out, and back to where one was
  await page.keyboard.press('Tab')
  await expect(entry(page, 'sidebar.more')).not.toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(entry(page, 'sidebar.more')).toBeFocused()

  // an entry with a menu opens it, and the arrows are the menu's as long as it is open
  await page.keyboard.press('Enter')
  await expect(menus(page)).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => isInside(menus(page))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(entry(page, 'sidebar.more')).toBeFocused()

  // Enter on a button beside the entries is that button's; the entries of the narrow side bar are the same ones
  await sideBar(page).getByRole('button', { name: en('menu.toggleSidebar') }).focus()
  await page.keyboard.press('Enter')
  await expect(sideBar(page)).toHaveAttribute('data-sidebar-collapsed', 'true')
  await intoTheSideBar(page, entry(page, 'sidebar.more'))
  await page.keyboard.press('ArrowDown')
  await expect(entry(page, 'sidebar.settings')).toBeFocused()
  // without a mouse, and with nothing focused, the first Tab goes there as before
  await page.reload()
  await hasLoaded(page)
  await expect(words).toBeFocused()
  await words.blur()
  await page.keyboard.press('Tab')
  await expect(entry(page, 'sidebar.new')).toBeFocused()
})
