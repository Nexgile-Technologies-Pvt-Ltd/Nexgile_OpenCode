/**
 * WEB-12 (#482) step 11: the keyboard-only journey, in the three desktop projects. A signed-in owner, from the first
 * Tab to a reply, with no mouse or touch event: every pointer, mouse and touch event the pages see is counted (in the
 * tab's sessionStorage, so a navigation keeps the count) and the count must stay 0.
 *
 * - The first Tab reaches "Skip to main content", shown while focused, and Enter moves the focus into `main`.
 * - New workspace on the Agents home with Tab, Space and Enter (type-ahead finds the repository), then the trust step.
 * - A new chat with the web's New Chat key (Alt+N, `apps/web/src/host/hotkey-defaults.ts`); Enter sends and the
 *   model's reply arrives.
 * - The search palette with Ctrl or Cmd+K: arrows move in it and Escape closes it; Tab is its Compose key, a new chat
 *   with the query in the box, which takes the focus. Then Settings with Ctrl or Cmd+, : Tab stays inside it and
 *   Escape closes it.
 * - An invalid form (New organisation with no name) sends the focus to its first invalid field.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { allMessagesText } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { animationsDone } from './support/waits.ts'
import { addModelConnection, deleteWorkspaces } from './support/workspace.ts'

const POINTER_COUNT = 'nexgile.e2e.pointerEvents'

/** Counts every pointer, mouse and touch event the tab's pages see, across navigations. */
async function countPointerEvents(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript((key) => {
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'contextmenu']) {
      window.addEventListener(type, (event) => {
        const seen = JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[]
        seen.push(`${type} on ${(event.target as Element | null)?.tagName ?? '?'}`)
        sessionStorage.setItem(key, JSON.stringify(seen))
      }, true)
    }
  }, POINTER_COUNT)
  return () => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[], POINTER_COUNT)
}

/** Presses Tab until `target` has the focus (at most `max` times); fails naming where the focus went. */
async function tabTo(page: Page, target: Locator, max = 60, key = 'Tab'): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate(el => el === document.activeElement).catch(() => false)) return
    await page.keyboard.press(key)
  }
  const at = await page.evaluate(() => {
    const el = document.activeElement
    return el ? `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 60)}"` : 'nothing'
  })
  throw new Error(`${max} presses of ${key} did not reach ${target}; the focus is on ${at}`)
}

/** Whether the focus is inside `scope`. */
const focusInside = (scope: Locator) => scope.evaluate(el => el.contains(document.activeElement))

test.describe('the keyboard-only journey', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('skip link, a workspace made and trusted, a chat sent with Enter, the palettes and Settings, an invalid form: no pointer event', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(600_000)
    const cue = `Hello from the keyboard ${randomBytes(3).toString('hex')}`
    const model = await scriptedModel(body => (allMessagesText(body).includes(cue) ? { content: 'Here is the answer.' } : undefined), { reply: 'OK.' })
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const pointerEvents = await countPointerEvents(page)

    // The first Tab: the skip link, shown while focused; Enter moves the focus into main
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 2, name: en('cloud.agents.empty.title') })).toBeVisible()
    await page.keyboard.press('Tab')
    const skip = page.getByRole('link', { name: en('web.a11y.skipToMain') })
    await expect(skip).toBeFocused()
    const box = await skip.boundingBox()
    expect(box && box.width > 1 && box.height > 1 && box.y >= 0, `the skip link shows while focused: ${JSON.stringify(box)}`).toBe(true)
    await page.keyboard.press('Enter')
    expect(await page.locator('#main').evaluate(main => main.contains(document.activeElement))).toBe(true)

    // New workspace: Tab to it, Enter; the repository with type-ahead and Space; Create with Enter
    await tabTo(page, page.getByRole('button', { name: en('cloud.agents.newWorkspace') }))
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/new$`))
    const repo = page.getByRole('checkbox', { name: `${installed.account}/hello-world` })
    await expect(repo).toBeVisible()
    await tabTo(page, page.locator('[data-repository-list] input[type="checkbox"]').first())
    await page.keyboard.press('h')
    await expect(repo).toBeFocused()
    await page.keyboard.press('Space')
    await expect(repo).toBeChecked()
    await expect(page.getByLabel(en('cloud.newWorkspace.name.label'))).toHaveValue('hello-world')
    await tabTo(page, page.getByRole('button', { name: en('cloud.newWorkspace.create') }))
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))

    // The app opens by itself; the model connection (an RPC, as onboarding sends it) and a reload
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 120_000 })
    await addModelConnection(page, model)
    await page.reload()
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })

    // New Chat with the web's key; the composer has the focus; Enter sends; the reply arrives
    await page.keyboard.press('Alt+n')
    const composer = page.locator('[contenteditable="true"]').first()
    await expect(composer).toBeFocused({ timeout: 30_000 })
    await page.keyboard.type(cue)
    await page.keyboard.press('Enter')
    await expect(page.getByText('Here is the answer.').first()).toBeVisible({ timeout: 60_000 })

    // Tab walks the message box's own controls one by one, and Shift+Tab goes back to the one before: the permission
    // mode and the model were out of reach without a mouse, since Tab went from zone to zone
    const permissions = page.getByRole('button', { name: /^Permissions: / })
    await tabTo(page, permissions, 12)
    const mode = await permissions.getAttribute('aria-label')
    await page.keyboard.press('Shift+Tab')
    await expect(permissions).not.toBeFocused()
    await expect(permissions).toHaveAttribute('aria-label', mode!)
    await page.keyboard.press('Tab')
    await expect(permissions).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menu')).toBeVisible()
    // The menu hears Escape from the moment that it takes the focus, sooner than a person can press it. On a busy machine that is more than a picture or two after
    // it shows, and it is fully there by then
    await page.waitForFunction(() => document.querySelector('[role="menu"]')?.contains(document.activeElement))
    await animationsDone(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)

    // In a low window, as with the terminal open below the message box, every mode of the permissions can still be reached:
    // the first ones stood above the top edge of the window
    const size = page.viewportSize()!
    await page.setViewportSize({ width: size.width, height: 440 })
    await permissions.press('Enter')
    const modes = page.locator('[data-slot="popover-content"]').filter({ hasText: en('mode.permissionMode') })
    await expect(modes).toBeVisible()
    await expect.poll(async () => { const at = await modes.boundingBox(); return !!at && at.y >= 0 && at.y + at.height <= 440 }).toBe(true)
    await page.keyboard.press('Home')
    await expect(modes.getByText(en('mode.ask'), { exact: true })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(modes).toHaveCount(0)
    await page.setViewportSize(size)

    // The search palette: focused on its box, arrows move with the focus kept there, Escape closes. Tab is the
    // palette's own Compose key (its hint row, `SearchPalette.tsx`): it closes the palette and starts a new chat
    // with the query in the box, which takes the focus, so Tab never lands on the page behind the palette
    const searchBox = page.getByRole('textbox', { name: en('searchPalette.placeholder'), exact: true })
    const results = page.getByRole('listbox', { name: en('searchPalette.results') })
    await page.keyboard.press('ControlOrMeta+k')
    await expect(results).toBeVisible()
    await expect(searchBox).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(searchBox).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(results).toHaveCount(0)
    const draft = `Drafted from search ${randomBytes(3).toString('hex')}`
    await page.keyboard.press('ControlOrMeta+k')
    await expect(searchBox).toBeFocused()
    await page.keyboard.type(draft)
    await page.keyboard.press('Tab')
    await expect(results).toHaveCount(0)
    await expect(composer).toBeFocused({ timeout: 30_000 })
    await expect(composer).toContainText(draft)

    // Settings with Ctrl or Cmd+, : Tab stays inside, Escape closes
    await page.keyboard.press('ControlOrMeta+,')
    const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
    await expect(settings).toBeVisible()
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      expect(await focusInside(settings), `Tab ${i + 1} stays in Settings`).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)

    // An invalid form: Enter on Create organisation with no name puts the focus on the name, marked invalid
    await page.goto('/orgs/new')
    const name = page.getByLabel(en('web.orgs.create.name'), { exact: true })
    await expect(name).toBeVisible()
    await tabTo(page, page.getByRole('button', { name: en('web.orgs.create.submit') }))
    await page.keyboard.press('Enter')
    await expect(name).toBeFocused()
    await expect(name).toHaveAttribute('aria-invalid', 'true')

    expect(await pointerEvents(), 'no pointer, mouse or touch event in the whole journey').toEqual([])
  })
})
