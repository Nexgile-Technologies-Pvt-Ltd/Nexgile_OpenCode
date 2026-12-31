/**
 * The places of a project, as a person reaches them (SHL-1, `ProjectMenu.tsx`): eight stand in the menu beside the page, the features and
 * the product documents are pages of Requirements, and the others stand on the page All tools. So a test that goes to one, or asks who has
 * it, asks here, by the name the place has in the menu.
 *
 * - `projectTabs(page)`: all of them, `{ id, path }`, in the order of the page. It leaves the page as it is: what stands on another page is
 *   read in a tab of its own.
 * - `goToProjectTab(page, id)`: presses this one, wherever it stands.
 * - `expectProjectTab(page, id)` and `expectNoProjectTab(page, id)`: whether the person has it.
 * - `expectOpenTab(page, id)`: the page says that it belongs to this one.
 * - `openNewSpec(page)`: on the page with the list of specs, the dialog New spec with its types, templates and features.
 */
import type { Page } from '@playwright/test'
import { expect } from './specs-fixtures.ts'

export interface ProjectTabLink {
  id: string
  path: string
}

/** The menu beside the page, and on a phone the line that opens it. */
const sideMenu = (page: Page) => page.locator('nav[data-project-menu]')
const phoneLine = (page: Page) => page.locator('[data-project-menu-open]')
/** The start of the project and the ways to other places: none of them is a place to work at. */
const NO_TABS = new Set(['home', 'tools', 'getStarted'])
/** The three places that Requirements holds. */
const REQUIREMENTS = new Set(['specs', 'features', 'product'])

async function openSideMenu(page: Page): Promise<void> {
  await expect(sideMenu(page).or(phoneLine(page)).first()).toBeVisible({ timeout: 30_000 })
  if (!(await phoneLine(page).isVisible()) || (await sideMenu(page).count()) > 0) return
  await phoneLine(page).click()
  await expect(sideMenu(page)).toBeVisible()
}

const placesIn = (page: Page, links: string, name: string): Promise<ProjectTabLink[]> =>
  page.locator(links).evaluateAll((all, attribute) => all.map((e) => ({ id: e.closest(`[${attribute}]`)!.getAttribute(attribute)!, path: (e as HTMLAnchorElement).pathname })), name)

export async function projectTabs(page: Page): Promise<ProjectTabLink[]> {
  await openSideMenu(page)
  const isPhone = await phoneLine(page).isVisible()
  const all = await placesIn(page, 'nav[data-project-menu] a[data-place]', 'data-place')
  if (isPhone) await page.locator('[data-project-menu-close]').click()
  const places = all.filter(({ id }) => !NO_TABS.has(id))
  // All tools also leads out of the project, to a page of the organisation: that is no place of the project
  const home = all.find(({ id }) => id === 'home')?.path ?? ''
  const elsewhere = [
    { path: all.find(({ id }) => id === 'specs')?.path, ready: '[data-requirements-nav]', links: '[data-requirements-nav-link]', name: 'data-requirements-nav-link' },
    { path: all.find(({ id }) => id === 'tools')?.path, ready: '[data-tool]', links: '[data-tool] a', name: 'data-tool' },
  ]
  const other = await page.context().newPage()
  try {
    for (const { path, ready, links, name } of elsewhere) {
      if (!path) continue
      await other.goto(path)
      // somebody with a part of the project may have no features and no product documents, and then there are no links between the three
      await expect(other.locator(`${ready}, [data-spec-list-section]`).first()).toBeVisible({ timeout: 30_000 })
      places.push(...(await placesIn(other, links, name)).filter(({ id, path: at }) => at.startsWith(home) && !places.some((p) => p.id === id)))
    }
  } finally {
    await other.close()
  }
  return places
}

const ids = async (page: Page) => (await projectTabs(page)).map((tab) => tab.id)

/** In the menu, or with two presses: Requirements and its page, All tools and the tool. */
export async function goToProjectTab(page: Page, id: string): Promise<void> {
  const inMenu = (place: string) => sideMenu(page).locator(`[data-place="${place}"]`)
  await openSideMenu(page)
  if ((await inMenu(id).count()) > 0) return inMenu(id).click()
  const isRequirement = REQUIREMENTS.has(id)
  await inMenu(isRequirement ? 'specs' : 'tools').click()
  await page.locator(isRequirement ? `[data-requirements-nav-link="${id}"]` : `[data-tool="${id}"] a`).click({ timeout: 30_000 })
}

export async function expectProjectTab(page: Page, id: string, timeout = 15_000): Promise<void> {
  await expect(async () => expect(await ids(page), `the project has the tab ${id}`).toContain(id)).toPass({ timeout })
}

export async function expectNoProjectTab(page: Page, id: string, timeout = 15_000): Promise<void> {
  await expect(async () => expect(await ids(page), `the project has no tab ${id}`).not.toContain(id)).toPass({ timeout })
}

/** Features and Product are marked in the links of Requirements; a page of one of them, a feature for one, only in the menu. */
export async function expectOpenTab(page: Page, id: string): Promise<void> {
  const place = page.locator(`[data-requirements-nav-link="${id}"]`)
  await expect(sideMenu(page).locator(`[data-place="${REQUIREMENTS.has(id) ? 'specs' : id}"]`)).toHaveAttribute('aria-current', 'page')
  if ((await place.count()) > 0) await expect(place).toHaveAttribute('aria-current', 'page')
}

/** The dialog New spec. One page begins every change (HLP-2), and its last line leads to the dialog. */
export async function openNewSpec(page: Page): Promise<void> {
  await page.locator('[data-new-spec]').first().click()
  await page.locator('[data-more-choices]').click()
}
