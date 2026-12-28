/**
 * The places of a project, as a person reaches them, on the screens of before and on the new ones (`setNewScreens`).
 *
 * Before (`ProjectFrame.tsx`), as many tabs as fit stand in a row, always with the one of the open page; the others are in its menu More, and
 * are on the page only while that menu is open. On the new screens (SHL-1, `ProjectMenu.tsx`) eight places stand in the menu beside the page,
 * the features and the product documents are pages of Requirements, and the others stand on the page All tools. So a test that goes to one, or
 * asks who has it, asks here, by the name the place had as a tab.
 *
 * - `projectTabs(page)`: all of them, `{ id, path }`, in the order of the page. It leaves the page as it is: the menu More closed, and what
 *   stands on another page is read in a tab of its own.
 * - `goToProjectTab(page, id)`: presses this one, wherever it stands.
 * - `expectProjectTab(page, id)` and `expectNoProjectTab(page, id)`: whether the person has it.
 * - `expectOpenTab(page, id)`: the page says that it belongs to this one: by its tab, which is always in the row, or in the menu.
 * - `openNewSpec(page)`: on the page with the list of specs, the dialog New spec with its types, templates and features.
 */
import type { Locator, Page } from '@playwright/test'
import { closeMenu } from '../../support/menu.ts'
import { expect, HAS_NEW_SCREENS } from './specs-fixtures.ts'

export interface ProjectTabLink {
  id: string
  path: string
}

const row = (page: Page) => page.locator('[data-project-tabs]')
const more = (page: Page) => row(page).locator('button[aria-haspopup="menu"]')
const menu = (page: Page) => page.locator('[role="menu"]').filter({ has: page.locator('[data-project-tab]') })
const linksIn = (place: Locator): Promise<ProjectTabLink[]> =>
  place.locator('[data-project-tab]').evaluateAll((all) => all.map((e) => ({ id: e.getAttribute('data-project-tab')!, path: (e as HTMLAnchorElement).pathname })))

/** The new screens: the menu beside the page, and on a phone the line that opens it. */
const sideMenu = (page: Page) => page.locator('nav[data-project-menu]')
const phoneLine = (page: Page) => page.locator('[data-project-menu-open]')
/** What is new in the menu, or a way to other places: none of them was a tab. */
const NO_TABS = new Set(['home', 'tools', 'getStarted'])
/** The three tabs that Requirements holds. */
const REQUIREMENTS = new Set(['specs', 'features', 'product'])

async function openMore(page: Page): Promise<void> {
  if ((await menu(page).count()) > 0) return
  await more(page).click({ timeout: 5_000 })
  await expect(menu(page)).toBeVisible()
}

async function openSideMenu(page: Page): Promise<void> {
  if (!(await phoneLine(page).isVisible()) || (await sideMenu(page).count()) > 0) return
  await phoneLine(page).click()
  await expect(sideMenu(page)).toBeVisible()
}

const placesIn = (page: Page, links: string, name: string): Promise<ProjectTabLink[]> =>
  page.locator(links).evaluateAll((all, attribute) => all.map((e) => ({ id: e.closest(`[${attribute}]`)!.getAttribute(attribute)!, path: (e as HTMLAnchorElement).pathname })), name)

/** Whether this project shows the new screens to the person. Waits until the page says so. */
async function isNew(page: Page): Promise<boolean> {
  await expect(row(page).or(sideMenu(page)).or(phoneLine(page)).first()).toBeVisible({ timeout: 30_000 })
  return (await row(page).count()) === 0
}

async function newPlaces(page: Page): Promise<ProjectTabLink[]> {
  const isPhone = await phoneLine(page).isVisible()
  await openSideMenu(page)
  const all = await placesIn(page, 'nav[data-project-menu] a[data-place]', 'data-place')
  if (isPhone) await page.locator('[data-project-menu-close]').click()
  const places = all.filter(({ id }) => !NO_TABS.has(id))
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
      places.push(...(await placesIn(other, links, name)).filter(({ id }) => !places.some((p) => p.id === id)))
    }
  } finally {
    await other.close()
  }
  return places
}

export async function projectTabs(page: Page): Promise<ProjectTabLink[]> {
  if (await isNew(page)) return newPlaces(page)
  // the row first: until it knows its width it has all of them, and no menu
  const tabs = await linksIn(row(page))
  if ((await more(page).count()) === 0) return tabs
  await openMore(page)
  const inMenu = await linksIn(menu(page))
  await closeMenu(menu(page))
  return [...tabs, ...inMenu.filter((tab) => !tabs.some((t) => t.id === tab.id))]
}

const ids = async (page: Page) => (await projectTabs(page)).map((tab) => tab.id)

export async function goToProjectTab(page: Page, id: string): Promise<void> {
  if (await isNew(page)) return goToPlace(page, id)
  await expectProjectTab(page, id)
  if ((await row(page).locator(`[data-project-tab="${id}"]`).count()) === 0) await openMore(page)
  await page.locator(`:is([data-project-tabs], [role="menu"]) [data-project-tab="${id}"]`).click()
}

/** In the menu, or with two presses: Requirements and its page, All tools and the tool. */
async function goToPlace(page: Page, id: string): Promise<void> {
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

/** On the new screens Features and Product are marked in the links of Requirements; a page of one of them, a feature for one, only in the menu. */
export async function expectOpenTab(page: Page, id: string): Promise<void> {
  const [mark, place] = (await isNew(page))
    ? [page.locator(`nav[data-project-menu] [data-place="${REQUIREMENTS.has(id) ? 'specs' : id}"]`), page.locator(`[data-requirements-nav-link="${id}"]`)]
    : [row(page).locator(`[data-project-tab="${id}"]`), null]
  await expect(mark).toHaveAttribute('aria-current', 'page')
  if (place && (await place.count()) > 0) await expect(place).toHaveAttribute('aria-current', 'page')
}

/** The dialog New spec. On the new screens one page begins every change (HLP-2), and its last line leads to the dialog. */
export async function openNewSpec(page: Page): Promise<void> {
  await page.locator('[data-new-spec]').first().click()
  if (HAS_NEW_SCREENS) await page.locator('[data-more-choices]').click()
}
