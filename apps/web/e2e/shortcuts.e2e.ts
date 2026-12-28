/**
 * WEB-12 (#482) step 6: the shortcut table of docs/cloud/supported-browsers.md, in Chromium and WebKit. This is the
 * automated stand-in Aryan chose on 9 Dec for the manual check in real Chrome, Edge, Firefox and Safari, which waits on
 * #580. With the focus on a running workspace's page (never on the address bar), each web default is pressed with the
 * keyboard only and the app must act:
 *
 * - Alt+N (⌥N on a Mac): New Chat, its composer focused;
 * - Alt+Shift+N (⌥⇧N): New Chat in Panel, one more panel;
 * - Ctrl+K (⌘K): the search palette;
 * - Ctrl+, (⌘,): Settings, whose Shortcuts page lists the web keys for both New Chat actions, never the desktop's
 *   Ctrl or Cmd+N and T, which the browser keeps.
 *
 * Playwright sends keys straight to the page, so this cannot show what a real browser keeps for itself (that part stays
 * on #580); it shows that the app acts on every key of the table in both engines. Each key prints one
 * `[web-12] shortcut` line for the closing comment.
 *
 * AGT-1 (#637) adds Specs' own key, which needs no workspace: Alt+J (⌥J) on a project's page opens the agent drawer
 * with the focus in its question box, also from inside the spec editor, and pressed again in it closes it and gives the
 * focus back.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { documentText, editorSpec, openDocument } from './specs/support/spec-editor.ts'
import { HAS_NEW_SCREENS, specsPaths, test as specsTest } from './specs/support/specs-fixtures.ts'

/** The engines Aryan named for this check. */
const ENGINES = ['chromium', 'webkit']

/** Whether the page runs as on a Mac (Playwright's Desktop Safari says so; the labels and ControlOrMeta follow it). */
const onMac = (page: Page) => page.evaluate(() => /Mac/.test(navigator.platform))

/** Puts the focus on the page itself, as a person does by clicking an empty spot, without a pointer event. */
async function focusPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    document.body.focus()
  })
}

test.describe('the web shortcut table', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.beforeEach(({}, testInfo) => {
    test.skip(!ENGINES.includes(testInfo.project.name), 'the shortcut table runs in Chromium and WebKit')
  })

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('each web default acts in the app: New Chat, New Chat in Panel, search, Settings; Settings > Shortcuts lists the web keys', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(600_000)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    const engine = test.info().project.name
    const mac = await onMac(page)
    const label = (keys: string, macKeys: string) => (mac ? macKeys : keys)
    const record = (keys: string, action: string) => console.log(`[web-12] shortcut (${engine}): ${keys} → ${action}: the app acted`)

    // Alt+N: a new chat with its composer focused
    await focusPage(page)
    await page.keyboard.press('Alt+n')
    const composer = page.locator('[contenteditable="true"]').first()
    await expect(composer).toBeFocused({ timeout: 30_000 })
    record(label('Alt+N', '⌥N'), 'New Chat')

    // Alt+Shift+N: a new chat in one more panel
    await focusPage(page)
    const panels = page.locator('[data-panel-id]')
    const before = await panels.count()
    await page.keyboard.press('Alt+Shift+n')
    await expect(panels).toHaveCount(before + 1, { timeout: 30_000 })
    record(label('Alt+Shift+N', '⌥⇧N'), 'New Chat in Panel')

    // Ctrl or Cmd+K: the search palette, closed with Escape
    await focusPage(page)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('listbox').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    record(label('Ctrl+K', '⌘K'), 'search')

    // Ctrl or Cmd+, : Settings; its Shortcuts page names the web keys
    await focusPage(page)
    await page.keyboard.press('ControlOrMeta+,')
    const settings = page.getByRole('dialog', { name: en('sidebar.settings') })
    await expect(settings).toBeVisible()
    record(label('Ctrl+,', '⌘,'), 'Settings')
    await settings.getByRole('navigation').getByText(en('settings.shortcuts.title'), { exact: true }).click()
    const newChat = settings.getByTestId('shortcut-app.newChat').locator('[data-shortcut-keys]')
    const inPanel = settings.getByTestId('shortcut-app.newChatInPanel').locator('[data-shortcut-keys]')
    await expect(newChat).toBeVisible()
    const keysOf = async (keys: typeof newChat) => ((await keys.textContent()) ?? '').replace(/\s+/g, '')
    const newChatKeys = await keysOf(newChat)
    const inPanelKeys = await keysOf(inPanel)
    expect(newChatKeys, 'New Chat is on Alt or ⌥ with N').toMatch(/^(⌥|Alt\+?)N$/i)
    expect(inPanelKeys, 'New Chat in Panel is on Alt or ⌥, Shift or ⇧, with N').toMatch(/^(⌥⇧|⇧⌥|Alt\+?Shift\+?|Shift\+?Alt\+?)N$/i)
    for (const keys of [newChatKeys, inPanelKeys]) expect(keys, 'never the desktop\'s Ctrl or Cmd key, which the browser keeps').not.toMatch(/⌘|Ctrl|Cmd/i)
    console.log(`[web-12] shortcut (${engine}): Settings > Shortcuts lists New Chat as ${newChatKeys} and New Chat in Panel as ${inPanelKeys}`)
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)
  })
})

specsTest.describe('Specs: the agent key', () => {
  specsTest.beforeEach(({}, testInfo) => {
    specsTest.skip(!ENGINES.includes(testInfo.project.name), 'the shortcut table runs in Chromium and WebKit')
  })

  specsTest('Alt+J (⌥J) opens the agent on a project page and in the spec editor, and closes it from inside', async ({ browser, specsTeam }) => {
    specsTest.setTimeout(120_000)
    const team = await specsTeam(browser, [])
    const target = await editorSpec(team, {}, 'KJ')
    const page = team.owner.page
    const engine = specsTest.info().project.name
    const mac = await onMac(page)
    const drawer = page.locator('[data-agent-drawer]')
    // no AI connection here: the setup card stands in the question box's place, so the drawer's title has the focus
    // (also when the card replaces the box while it has the focus), never the page's body
    const focusedIn = () => page.evaluate(() => {
      const el = document.activeElement
      return el?.closest('[data-agent-drawer]') ? (el.hasAttribute('data-chat-question') ? 'question' : el.hasAttribute('data-agent-drawer-title') ? 'title' : el.tagName) : 'outside'
    })
    const box = { toBeFocused: () => expect.poll(focusedIn).toBe('title') }
    const toggle = page.locator('[data-agent-drawer-toggle]')

    await page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/items`)
    await expect(toggle).toHaveAttribute('aria-keyshortcuts', 'Alt+J', { timeout: 30_000 })
    // the bar of the new screens has only the words on the button: the key stands in its tip
    if (HAS_NEW_SCREENS) await expect(toggle).toHaveAttribute('title', new RegExp(mac ? '⌥J' : 'Alt\\+J'))
    else await expect(toggle).toContainText(mac ? '⌥J' : 'Alt+J')
    await focusPage(page)
    await page.keyboard.press('Alt+KeyJ')
    await expect(drawer).toBeVisible()
    await box.toBeFocused()
    await page.keyboard.press('Alt+KeyJ')
    await expect(drawer).toHaveCount(0)

    // inside the editor: the key reaches the app before the editor types ∆ (⌥J on a Mac) or anything else
    await openDocument(page, team, target, 'requirements')
    const content = page.locator('[data-spec-editor-content]')
    await content.click()
    const before = await documentText(page)
    await page.keyboard.press('Alt+KeyJ')
    await expect(drawer).toBeVisible()
    await box.toBeFocused()
    expect(await documentText(page)).toBe(before)
    await page.keyboard.press('Alt+KeyJ')
    await expect(drawer).toHaveCount(0)
    await expect(content).toBeFocused()
    console.log(`[agt-1] shortcut (${engine}): ${mac ? '⌥J' : 'Alt+J'} → the agent drawer: the app acted`)
  })
})
