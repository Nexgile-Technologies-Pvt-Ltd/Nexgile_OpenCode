/**
 * What stands behind the app's own links and its Delete questions in a cloud workspace (#1123).
 *
 * - "Add Skill" (and every other "tell the agent" box that starts a chat) opens a new chat with the message sent. It
 *   once went through a `nexgilecode://` link that only the desktop app follows, so the message was lost.
 * - "Open in new window" opens a tab on that page, a settings page as the dialog over the chats, and a tab opened for a
 *   new chat starts one.
 * - A link in an answer gets a chat ready but never sends its text or gives the chat full rights, and never deletes.
 * - Deleting an AI connection asks first, in the app's own dialog; Cancel keeps it.
 *
 * Needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces, settled } from './support/workspace.ts'
import { holds } from './support/waits.ts'

const SKILL = 'A skill that knows how our base stations are named'
const LINK_TEXT = 'Say hello from the link'
const routeOf = (url: string) => new URL(url).searchParams.get('route') ?? ''

test.describe('links and questions of the workspace app', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('Add Skill starts a chat, a new window is a tab, a link sends nothing by itself, and Delete asks', async ({ page, context, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(300_000)
    // The app logs the refused deletion of the only connection
    consoleGuard.allow(/^Failed to delete connection: /)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const go = (route: string) => page.evaluate((to) => {
      globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: to }, bubbles: true }))
    }, route)
    const openLink = (url: string) => page.evaluate(link => (globalThis as unknown as { electronAPI: { openUrl(url: string): Promise<void> } }).electronAPI.openUrl(link), url)
    const messageBox = page.locator('[contenteditable="true"]').first()

    await go('skills')
    await page.getByRole('button', { name: en('sidebarMenu.addSkill'), exact: true }).click()
    await page.getByRole('dialog').getByRole('textbox').fill(SKILL)
    await page.keyboard.press('Enter')
    await expect.poll(() => routeOf(page.url()), { message: 'the new chat' }).toMatch(/\/session\//)
    await expect(page.getByText(SKILL).first()).toBeVisible()
    const chat = routeOf(page.url())

    // "Open in new window" of the page's ··· menu
    await go('skills')
    await expect.poll(() => routeOf(page.url())).toMatch(/^skills/)
    const opened = context.waitForEvent('page')
    await openLink('nexgilecode://settings/shortcuts?window=focused')
    const tab = await opened
    expect(routeOf(tab.url())).toBe('settings/shortcuts')
    // Settings opens over the app: the page once, in its dialog, and an ordinary view behind it
    await expect(tab.getByRole('dialog', { name: en('sidebar.settings') })).toBeVisible({ timeout: 60_000 })
    await expect.poll(() => routeOf(tab.url()), { message: 'the view behind the settings' }).toMatch(/^allSessions/)
    await tab.close()

    // A link of a page or an answer: the text waits, and the chat keeps the workspace's mode
    await openLink(`nexgilecode://action/new-session?input=${encodeURIComponent(LINK_TEXT)}&send=true&mode=allow-all`)
    await expect.poll(() => routeOf(page.url()), { message: 'the chat the link got ready' }).toMatch(/\/session\//)
    expect(routeOf(page.url())).not.toBe(chat)
    await expect(messageBox).toContainText(LINK_TEXT)
    await holds(async () => (await fakeModel.requests()).filter(r => JSON.stringify(r.body).includes(LINK_TEXT)).length, 0, 2_000, 'messages the link sent by itself')
    const id = routeOf(page.url()).split('/').pop()!
    expect(await page.evaluate(async (sessionId) => {
      const api = (globalThis as unknown as { electronAPI: { getSessionMessages(id: string): Promise<{ permissionMode?: string } | null> } }).electronAPI
      return (await api.getSessionMessages(sessionId))?.permissionMode
    }, id)).not.toBe('allow-all')
    await openLink(`nexgilecode://action/delete-session/${id}`)
    await expect(page.getByText(en('toast.linkActionRefused'))).toBeVisible()

    // The only AI connection stays; with a second one Delete asks first: Cancel keeps it, the answer Delete takes it away
    await go('settings/ai')
    // The connection's row: the page's own ··· menu stands in none
    const rows = page.locator('[data-layout="settings-row"]').filter({ has: page.getByRole('button', { name: en('common.more') }) })
    const pickDelete = async (row: ReturnType<typeof rows.first>) => {
      await row.getByRole('button', { name: en('common.more') }).click()
      await page.getByRole('menuitem', { name: en('common.delete'), exact: true }).click()
    }
    await expect(rows).toHaveCount(1)
    await pickDelete(rows.first())
    await expect(page.getByText(en('settings.ai.profiles.cannotDeleteOnlyProfile'))).toBeVisible()
    await expect(rows).toHaveCount(1)
    await page.evaluate(async ({ baseUrl, model }) => {
      const api = (globalThis as unknown as { electronAPI: { setupLlmConnection(setup: unknown): Promise<{ success: boolean; error?: string }> } }).electronAPI
      const added = await api.setupLlmConnection({ slug: 'pi-api-key-2', credential: 'e2e-fake-model-key', baseUrl, defaultModel: model, models: [model], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' } })
      if (!added.success) throw new Error(added.error)
    }, { baseUrl: fakeModel.baseUrl, model: fakeModel.model })
    await expect(rows).toHaveCount(2)
    const question = page.getByRole('dialog').filter({ hasText: en('dialog.confirmDelete.connection') })
    await pickDelete(rows.last())
    await expect(question).toBeVisible()
    await question.getByRole('button', { name: en('common.cancel') }).click()
    await expect(question).toHaveCount(0)
    await expect(rows).toHaveCount(2)
    await pickDelete(rows.last())
    await question.getByRole('button', { name: en('common.delete'), exact: true }).click()
    await expect(rows).toHaveCount(1)
    await settled(page)
  })
})
