/**
 * What somebody writes right after Alt+N, while the workspace still makes the new chat and the chat before is on the
 * screen (packages/app-ui/src/renderer/components/app-shell/input/typed-ahead.ts): the new chat gets every letter, and
 * the chat before keeps its own draft, the last letters of it too, and gets none of the new ones.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const routeOf = (page: Page) => new URL(page.url()).searchParams.get('route') ?? ''

test.describe('words written right after Alt+N', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('stand whole in the new chat, wherever the focus was, and the chat before keeps its own draft', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await expect(page.getByTestId('project-name-menu')).toBeVisible({ timeout: 60_000 })
    const projectPage = page.url()
    const box = page.locator('[contenteditable="true"]').first()

    /** Asks for a chat and writes at once, `delay` ms a letter. Answers where the chat before is and where the new one. */
    const askAndType = async (words: string, delay: number, ask: () => Promise<void> = () => page.keyboard.press('Alt+n')): Promise<{ before: string; after: string }> => {
      const before = page.url()
      const route = routeOf(page)
      await ask()
      await page.keyboard.type(words, { delay })
      await expect.poll(() => routeOf(page), { timeout: 30_000 }).not.toBe(route)
      return { before, after: page.url() }
    }

    await test.step('with the focus on nothing', async () => {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await askAndType('From nowhere', 30)
      await expect(box).toHaveText('From nowhere')
      await expect(box).toBeFocused()
    })

    await test.step('out of the box of a chat whose last letters were not saved yet', async () => {
      // No pause before Alt+N: the box saves its draft only some moments after the last key
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('The draft of this chat')
      const { before, after } = await askAndType('Words of the next chat', 15)
      await expect(box).toHaveText('Words of the next chat')
      // The next letters follow, in the same box
      await page.keyboard.type(', and more')
      await expect(box).toHaveText('Words of the next chat, and more')

      await page.goto(before)
      await expect(box).toHaveText('The draft of this chat', { timeout: 60_000 })
      await page.goto(after)
      await expect(box).toHaveText('Words of the next chat, and more', { timeout: 60_000 })
    })

    await test.step('asked for in the menu, and in a new panel', async () => {
      await page.getByRole('button', { name: en('menu.craftMenu') }).first().click()
      const item = page.getByRole('menuitem', { name: new RegExp(`^${en('menu.newChat')}`) })
      await askAndType('By the menu', 15, async () => {
        await item.click()
        await expect(item).toHaveCount(0)
      })
      await expect(box).toHaveText('By the menu')
      await askAndType('Beside the other', 15, () => page.keyboard.press('Alt+Shift+n'))
      const beside = page.locator('[contenteditable="true"]').last()
      await expect(beside).toHaveText('Beside the other')
      await expect(beside).toBeFocused()
      await expect(box).toHaveText('By the menu')
    })

    await test.step('on the page of a project', async () => {
      await page.goto(projectPage)
      await page.getByTestId('project-threads-button').click({ timeout: 60_000 })
      const button = page.getByTestId('threads-panel-new-chat')
      await askAndType('From the project', 15, () => button.click())
      await expect(box).toHaveText('From the project')
      await expect(box).toBeFocused()
    })

    await test.step('a command opens its list there', async () => {
      await askAndType('/', 0)
      const last = page.locator('[contenteditable="true"]').last()
      await expect(last).toHaveText('/')
      await expect(page.getByRole('listbox').first()).toBeVisible()
    })
  })
})
