/**
 * The pages of a project (`ProjectFrame.tsx`), as a person reaches them. As many tabs as fit stand in the row, always with the one of the open
 * page; the others are in its menu More, and are on the page only while that menu is open. How many fit depends on the width, on the length of
 * their names, on what is switched on and on the agent's drawer beside them. So a test that goes to one, or asks who has it, asks here.
 *
 * - `projectTabs(page)`: all of them, `{ id, path }`, in the order of the page. It leaves the menu closed.
 * - `goToProjectTab(page, id)`: presses this one, in the row or in the menu.
 * - `expectProjectTab(page, id)` and `expectNoProjectTab(page, id)`: whether the person has it.
 *
 * The tab of the open page is always in the row: `[data-project-tab="…"][aria-current="page"]` finds it.
 */
import type { Locator, Page } from '@playwright/test'
import { expect } from './specs-fixtures.ts'

export interface ProjectTabLink {
  id: string
  path: string
}

const row = (page: Page) => page.locator('[data-project-tabs]')
const more = (page: Page) => row(page).locator('button[aria-haspopup="menu"]')
const menu = (page: Page) => page.locator('[role="menu"]').filter({ has: page.locator('[data-project-tab]') })
const linksIn = (place: Locator): Promise<ProjectTabLink[]> =>
  place.locator('[data-project-tab]').evaluateAll((all) => all.map((e) => ({ id: e.getAttribute('data-project-tab')!, path: (e as HTMLAnchorElement).pathname })))

async function openMore(page: Page): Promise<void> {
  if ((await menu(page).count()) > 0) return
  await more(page).click({ timeout: 5_000 })
  await expect(menu(page)).toBeVisible()
}

async function closeMore(page: Page): Promise<void> {
  if ((await menu(page).count()) > 0) await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
}

export async function projectTabs(page: Page): Promise<ProjectTabLink[]> {
  await expect(row(page)).toBeVisible({ timeout: 30_000 })
  // the row first: until it knows its width it has all of them, and no menu
  const tabs = await linksIn(row(page))
  if ((await more(page).count()) === 0) return tabs
  await openMore(page)
  const inMenu = await linksIn(menu(page))
  await closeMore(page)
  return [...tabs, ...inMenu.filter((tab) => !tabs.some((t) => t.id === tab.id))]
}

const ids = async (page: Page) => (await projectTabs(page)).map((tab) => tab.id)

export async function goToProjectTab(page: Page, id: string): Promise<void> {
  await expectProjectTab(page, id)
  if ((await row(page).locator(`[data-project-tab="${id}"]`).count()) === 0) await openMore(page)
  await page.locator(`:is([data-project-tabs], [role="menu"]) [data-project-tab="${id}"]`).click()
}

export async function expectProjectTab(page: Page, id: string, timeout = 15_000): Promise<void> {
  await expect(async () => expect(await ids(page), `the project has the tab ${id}`).toContain(id)).toPass({ timeout })
}

export async function expectNoProjectTab(page: Page, id: string, timeout = 15_000): Promise<void> {
  await expect(async () => expect(await ids(page), `the project has no tab ${id}`).not.toContain(id)).toPass({ timeout })
}
