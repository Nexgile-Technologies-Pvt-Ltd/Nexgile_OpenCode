/**
 * A search that opens from a menu takes the keyboard: what is typed next goes into it (dev168, #1112).
 *
 * 1. The filter menu of the list of chats: Search opens "Search titles and content..." and the words land there (#1264).
 * 2. Settings > AI Provider > Add Connection: the open provider list is filtered by what is typed, in the Settings dialog
 *    too (#1263).
 */
import { expect, test } from '@playwright/test'
import { startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server'
import { FAKE_LLM_PORT, openWorkspace, REPLY } from './support'

let llm: FakeLlmServer

test.beforeAll(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, port: FAKE_LLM_PORT })
})

test.afterAll(async () => {
  await llm?.close()
})

test('Search in the filter menu of the chats: the typed words arrive in its field', async ({ page }) => {
  test.setTimeout(300_000)
  await openWorkspace(page, llm)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Archived', exact: true }).click()
  await page.getByRole('button', { name: 'Filter Chats' }).click()
  await page.getByRole('menuitem', { name: 'Search', exact: true }).click()
  const field = page.getByPlaceholder('Search titles and content...')
  await expect(field).toBeFocused()
  await page.keyboard.type('hello')
  await expect(field).toHaveValue('hello')
})

test('Add Connection in Settings: the provider list is filtered by what is typed', async ({ page }) => {
  test.setTimeout(300_000)
  await openWorkspace(page, llm, 'settings/ai')
  await page.getByTestId('add-connection').click()
  await page.getByTestId('api-provider').click()
  await expect(page.getByRole('menu').getByPlaceholder('Search providers')).toBeFocused()
  await page.keyboard.type('compatible')
  await expect(page.getByRole('menu').locator('[data-provider]')).toHaveCount(1)
  await expect(page.getByRole('menu').locator('[data-provider="key:custom"]')).toBeVisible()
})
