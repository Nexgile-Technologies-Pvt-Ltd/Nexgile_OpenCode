/**
 * The composer by keyboard: what a person types is sent as they typed it (operators and
 * command line options mean something in code), and the folder menu can be used without a mouse.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel } from './support/chat'

const REPLY = 'Noted.'
const TYPED = 'Run npm test -- --filter fares, put <!-- depot --> in it, then a != b, x => y, p -> q, i <- 1, String... names.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

const newChat = (window: Page) => window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New\b/ }).click()

test('dashes, arrows and operators reach the agent as they were typed', async ({ launch }) => {
  const { window } = await launch()
  await setUpFakeModel(window, llm)
  await sendPrompt(window, TYPED)
  await expect(window.getByText(REPLY).first()).toBeVisible({ timeout: 90_000 })
  expect(llm.requests.map(request => lastUserText(request.body)).join('\n')).toContain(TYPED)
})

test('the folder menu opens on its folders, and Enter does what the focused button says', async ({ launch, profile }) => {
  const depot = join(profile.home, 'projects', 'depot')
  mkdirSync(depot, { recursive: true })
  const { app, window } = await launch()
  await setUpFakeModel(window, llm)
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog
  }, depot)
  const menuButton = window.getByRole('button', { name: 'Work in Folder' })
  await menuButton.click()
  await window.getByText('Choose Folder...').click()
  await expect(window.getByRole('button', { name: 'depot', exact: true })).toBeVisible()

  // The next chat offers the folder. The menu does not open on the button that takes it off the list
  await sendPrompt(window, 'Hello')
  await newChat(window)
  // The new chat puts the cursor into its message box, a moment later on a slow computer (a Mac of GitHub): Enter would go there
  await expect(window.getByRole('textbox', { name: 'Describe a task or ask a question' })).toBeFocused()
  await menuButton.focus()
  await window.keyboard.press('Enter')
  const remove = window.getByRole('button', { name: 'Remove depot' })
  await expect(remove).toBeAttached()
  await expect(window.locator('[cmdk-root]')).toBeFocused()

  // Tab reaches the button, which shows itself then; a button below the list keeps its own Enter
  await window.keyboard.press('Tab')
  await expect(remove).toBeFocused()
  await expect(remove).toHaveCSS('opacity', '1')
  await window.keyboard.press('Tab')
  await window.keyboard.press('Tab')
  await expect(window.getByTestId('add-folder-to-session')).toBeFocused()
  await window.keyboard.press('Enter')
  await expect(window.getByTestId('session-folders-dialog')).toBeVisible()
  // The dialog opens while the menu closes. A press in the moment between the two belongs to neither, and no person is
  // that fast: wait until the menu is gone and the page has nothing left to draw
  await expect(window.locator('[cmdk-root]')).toHaveCount(0)
  await window.evaluate(() => new Promise<void>(resolve => requestIdleCallback(() => resolve())))
  await window.keyboard.press('Escape')
  await expect(menuButton).toBeVisible()

  // Enter on the list takes the highlighted folder
  await menuButton.focus()
  await window.keyboard.press('Enter')
  await expect(window.locator('[cmdk-root]')).toBeFocused()
  await window.keyboard.press('Enter')
  await expect(window.getByRole('button', { name: 'depot', exact: true })).toBeVisible()
})
