/**
 * UIK-1 (#1866): the switch of the new screens and the page bar, on a project's Settings page, on the local stack.
 *
 * - Off, the page has the top it had before: name, key, role, search, the agent's button. On, one line of 38 pixels with the name,
 *   the state, one fact, the people, two buttons and the three dots; off again, the top of before.
 * - From 320 to 1920 pixels nothing wraps, nothing lies over another and nothing scrolls sideways; what has no room is in the menu
 *   with the same words. axe finds nothing serious, light and dark, with the menu closed and open.
 * - The agent's drawer takes room from the bar: the fact goes first. Closed again, the focus is back at its button.
 * - By keyboard alone: every button and entry, Escape back to the dots. The keys of the search and of the agent work as before.
 * - What the menu holds does what it did: the history, the link, Archive with its question. A Viewer has no Archive.
 * - The answer about switches fails or does not know this one: the screens of before. It comes 3 seconds late: a waiting state.
 * - Somebody of another organisation: 404, with the switch on or off.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { allowClipboard, pasteElsewhere } from '../support/clipboard.ts'
import { startInInterFont } from '../support/font.ts'
import { closeMenu } from '../support/menu.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const PROJECT = { name: 'Checkout and payments of the shop', key: 'PAY' }

const bar = (page: Page) => page.locator('[data-page-bar]')
const dots = (page: Page) => page.locator('[data-page-bar-menu]')
const menu = (page: Page) => page.locator('[data-page-bar-entries]')
const entry = (page: Page, id: string) => menu(page).locator(`[data-bar-entry="${id}"]`)
const settings = (page: Page) => page.locator('[data-project-settings]')
const before = (page: Page) => page.locator('.specs-project-heading')
const drawer = (page: Page) => page.locator('[data-agent-drawer]')

/** The parts in the line from left to right, and what is wrong with their boxes. */
const line = (page: Page) =>
  page.evaluate(() => {
    const own = document.querySelector<HTMLElement>('[data-page-bar]')!
    const box = own.getBoundingClientRect()
    const wrong: string[] = []
    if (box.height !== 38) wrong.push(`${box.height} high`)
    if (own.scrollWidth > own.clientWidth) wrong.push(`${own.scrollWidth} wide in ${own.clientWidth}`)
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push('the page scrolls sideways')
    const parts = [...own.querySelectorAll<HTMLElement>('[data-bar-part]')].map((part) => ({ name: part.dataset.barPart!, rect: part.getBoundingClientRect() })).filter(({ rect }) => rect.width > 0)
    parts.forEach(({ name, rect }, index) => {
      if (rect.top < box.top || rect.bottom > box.bottom || rect.left < box.left || rect.right > box.right + 0.5) wrong.push(`${name} stands outside`)
      if (index > 0 && rect.left < parts[index - 1]!.rect.right - 0.5) wrong.push(`${name} lies over ${parts[index - 1]!.name}`)
    })
    return { parts: parts.map(({ name }) => name), wrong }
  })

async function openMenu(page: Page): Promise<void> {
  await dots(page).click()
  await expect(menu(page)).toBeVisible()
}

/** Escape in the drawer. From its close button: this organisation has no AI yet, so there is no question box. */
async function leaveDrawer(page: Page): Promise<void> {
  await drawer(page).locator('[data-agent-drawer-close]').focus()
  await page.keyboard.press('Escape')
}

async function setUp(team: SpecsTeam) {
  const project = await createProject(team, PROJECT)
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  return { project, url: specsPaths.settings(team.orgSlug, project.key, 'general') }
}
const PEOPLE = [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const

test.describe('the page bar on the settings of a project', () => {
  test('off: the top of before; on: one line; off again; the same in a second tab and after a reload', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [...PEOPLE])
    const { url } = await setUp(team)

    await setNewScreens(team, false)
    await openShown(page, team, url, settings(page))
    await expect(before(page)).toContainText(PROJECT.name)
    await expect(before(page).locator('[data-agent-drawer-toggle]')).toBeVisible()
    await expect(bar(page)).toHaveCount(0)

    await setNewScreens(team, true)
    await reloadShown(page, team, bar(page))
    await expect(before(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('specs.project.settings.label'))
    await expect(bar(page).locator('[data-bar-part="people"]')).toHaveAttribute('data-people', '3')
    await expect(bar(page)).toContainText(`${PROJECT.name} (${PROJECT.key})`)
    expect(await line(page)).toEqual({ parts: ['title', 'state', 'fact', 'people', 'search', 'agent', 'menu'], wrong: [] })
    expect(await bar(page).locator('[data-bar-action]').count()).toBe(2)

    const second = await page.context().newPage()
    await openShown(second, team, url, bar(second))
    // The people come with an answer of their own
    await expect.poll(() => line(second)).toEqual(await line(page))
    await second.close()

    // The page that is open changes over by itself: the switch is asked for again within a minute
    await setNewScreens(team, false)
    await expect(before(page)).toBeVisible({ timeout: 90_000 })
    await expect(bar(page)).toHaveCount(0)
  })

  test('from 320 to 1920 pixels, light and dark: one line, nothing lost, nothing serious for axe', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [...PEOPLE])
    const { url } = await setUp(team)
    await setNewScreens(team, true)
    await openShown(page, team, url, bar(page))
    await expect(bar(page).locator('[data-people="3"]')).toBeAttached()

    const fact = await bar(page).locator('[data-bar-part="fact"]').textContent()
    for (const width of [320, 390, 640, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(async () => (await line(page)).wrong, `${width} pixels`).toEqual([])
      await openMenu(page)
      // Read with the menu open: while the window grows, the bar takes a part back a moment later
      await expect(async () => {
        const { parts } = await line(page)
        expect(parts.slice(0, 2), `${width} pixels`).toEqual(['title', 'state'])
        for (const id of ['search', 'agent']) expect(await entry(page, id).count(), `${id} at ${width} pixels`).toBe(parts.includes(id) ? 0 : 1)
        const about = menu(page).locator('[data-about]')
        const said = Object.fromEntries(await about.evaluateAll((lines) => lines.map((node) => [(node as HTMLElement).dataset.about, node.textContent])))
        if (!parts.includes('fact')) expect(said.fact).toBe(fact)
        if (!parts.includes('people')) expect(said.people).toContain(en('specs.pageBar.settings.people'))
      }).toPass({ timeout: 10_000 })
      await closeMenu(menu(page))
    }

    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await expect.poll(async () => (await line(page)).wrong).toEqual([])
        await expectNoSeriousViolations(page)
        await openMenu(page)
        // On a phone the menu keeps the focus and the page behind it is hidden from a screen reader, as behind each dialog
        await expectNoSeriousViolations(page, width === 390 ? { include: '[data-page-bar-entries]' } : {})
        await closeMenu(menu(page))
      }
    }
  })

  test('the agent beside the page takes room: the fact goes first; closed, all is back and the focus with it', async ({ page, browser, specsTeam }) => {
    const team = await specsTeam(browser, [...PEOPLE])
    const { url } = await setUp(team)
    await setNewScreens(team, true)
    // Which part leaves the line at which width depends on the letters
    await startInInterFont(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url, bar(page))
    const all = ['title', 'state', 'fact', 'people', 'search', 'agent', 'menu']
    await expect.poll(async () => (await line(page)).parts).toEqual(all)

    const button = bar(page).locator('[data-bar-action="agent"]')
    await button.click()
    await expect(drawer(page)).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    // 1290 pixels for the page and the drawer, and 170 for the side menu of the project
    await page.setViewportSize({ width: 1460, height: 900 })
    await drawer(page).locator('[data-agent-drawer-resize]').focus()
    const gone: string[] = []
    for (let press = 0; press < 40; press += 1) {
      await page.keyboard.press('ArrowLeft')
      await expect.poll(async () => (await line(page)).wrong).toEqual([])
      const { parts } = await line(page)
      gone.push(...all.filter((part) => !parts.includes(part) && !gone.includes(part)))
    }
    expect(gone).toEqual(['fact', 'people'])

    // With large letters its own button leaves the line too; it is back, and has the focus, when the drawer closes
    const letters = (size: string) => page.evaluate((value) => void (document.documentElement.style.fontSize = value), size)
    await letters('24px')
    await expect(button).toBeHidden()
    await leaveDrawer(page)
    await expect(drawer(page)).toBeHidden()
    await expect(button).toBeFocused()
    await letters('')
    await expect.poll(async () => (await line(page)).parts).toEqual(all)

    // Opened again and the page loaded again, the drawer is still there; closed, the focus goes to the button of the bar
    await button.click()
    await expect(drawer(page)).toBeVisible()
    await reloadShown(page, team, bar(page))
    await expect(drawer(page)).toBeVisible()
    await leaveDrawer(page)
    await expect(drawer(page)).toBeHidden()
    await expect(button).toBeFocused()
  })

  test('by keyboard alone; the keys of the search and of the agent work as on the screens of before', async ({ page, browser, specsTeam }) => {
    const team = await specsTeam(browser, [...PEOPLE])
    const { project, url } = await setUp(team)
    await setNewScreens(team, true)
    await openShown(page, team, url, bar(page))
    await bar(page).locator('[data-bar-action="search"]').focus()
    await page.keyboard.press('Tab')
    await expect(bar(page).locator('[data-bar-action="agent"]')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dots(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(entry(page, 'home')).toBeFocused()
    await page.keyboard.press('End')
    await expect(entry(page, 'archive')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(entry(page, 'home')).toBeFocused()
    await page.keyboard.press('h')
    await expect(entry(page, 'history')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(dots(page)).toBeFocused()

    await page.keyboard.press('Alt+KeyJ')
    await expect(drawer(page)).toBeVisible()
    await leaveDrawer(page)
    await expect(drawer(page)).toBeHidden()
    await expect(dots(page)).toBeFocused()

    await page.keyboard.press('Control+Shift+KeyF')
    await expect(page).toHaveURL(/\/specs\/search\?/)
    expect(new URL(page.url()).searchParams.get('q')).toContain(`project:${project.key}`)
    await page.goBack()

    await dots(page).focus()
    await page.keyboard.press('Enter')
    await expect(entry(page, 'home')).toBeFocused()
    await page.keyboard.press('h')
    await expect(entry(page, 'history')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/specs/${project.key}/history$`))
  })

  test('the menu does what the page did: the link, Archive once with its question; a Viewer has no Archive', async ({ page, browser, specsTeam }) => {
    const team = await specsTeam(browser, [...PEOPLE])
    const { project, url } = await setUp(team)
    await setNewScreens(team, true)
    await openShown(page, team, url, bar(page))
    await allowClipboard(page)
    await openMenu(page)
    await entry(page, 'copy').click()
    await expect(page.getByText(en('specs.pageBar.settings.copied'))).toBeVisible()
    expect(await pasteElsewhere(page)).toBe(page.url())

    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, specsPaths.settings(team.orgSlug, project.key), bar(viewer))
    await openMenu(viewer)
    await expect(entry(viewer, 'home')).toBeVisible()
    await expect(entry(viewer, 'archive')).toHaveCount(0)
    await closeMenu(menu(viewer))

    await openMenu(page)
    await entry(page, 'archive').click()
    const question = page.getByRole('dialog')
    await expect(question).toHaveCount(1)
    await expect(question).toContainText(PROJECT.name)
    await page.keyboard.press('Escape')
    await expect(question).toHaveCount(0)
    await expect(dots(page)).toBeFocused()

    // Every answer takes three seconds, and the person presses twice: archived once
    let sent = 0
    await page.route(`**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}`, async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      sent += 1
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue()
    })
    await openMenu(page)
    await entry(page, 'archive').click()
    const confirm = question.getByRole('button', { name: en('specs.project.archive.button') })
    await confirm.dblclick()
    await expect(question).toContainText(en('specs.project.archive.archiving'))
    await expect(page).toHaveURL(new RegExp(`${specsPaths.home(team.orgSlug)}$`), { timeout: 15_000 })
    expect(sent).toBe(1)
  })

  test('the answer about switches fails, or does not know this one: the screens of before; late: a waiting state first', async ({ page, browser, consoleGuard, specsTeam }) => {
    test.setTimeout(120_000)
    const team = await specsTeam(browser, [...PEOPLE])
    const { url } = await setUp(team)
    await setNewScreens(team, true)

    // An older server, and the read of the switches fails
    consoleGuard.allow(/Failed to load resource/)
    await page.route('**/api/v1/me', async (route) => {
      const response = await route.fetch()
      const me = (await response.json()) as { productFlags?: Record<string, Record<string, boolean>> }
      for (const flags of Object.values(me.productFlags ?? {})) delete flags['specs.new_screens']
      await route.fulfill({ response, json: me })
    })
    await page.route('**/flags', (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Unavailable', requestId: 'e2e' } } }))
    await openShown(page, team, url, settings(page))
    await expect(before(page)).toContainText(PROJECT.name)
    await expect(bar(page)).toHaveCount(0)
    await page.unrouteAll({ behavior: 'wait' })

    // Late: never the screens of before for a moment, once the switch is known with the session
    await page.route('**/api/v1/me', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue()
    })
    await page.goto(url, { waitUntil: 'commit' })
    await expect(page.getByRole('status').or(page.locator('[aria-busy="true"]')).first()).toBeVisible()
    await expect(bar(page)).toBeVisible({ timeout: 20_000 })
    await expect(before(page)).toHaveCount(0)
    await page.unrouteAll({ behavior: 'wait' })
  })

  test('somebody of another organisation gets 404 for the project and for the switches of the organisation', async ({ browser, specsTeam }) => {
    const team = await specsTeam(browser, [...PEOPLE])
    const { project } = await setUp(team)
    await setNewScreens(team, true)
    const { request } = await signedInRequestContext('member@globex.test')
    try {
      for (const path of [`/spec-projects/${project.id}`, `/spec-projects/${project.id}/members`, '/flags']) {
        const answer = await request.get(`/api/v1/orgs/${team.orgId}${path}`)
        expect([path, answer.status()]).toEqual([path, 404])
        expect(await answer.text()).not.toContain(PROJECT.name)
      }
    } finally {
      await request.dispose()
    }
    expect((await clientOf(team).call('specs.projects.get', { params: { orgId: team.orgId, projectId: project.id } })).name).toBe(PROJECT.name)
  })
})
