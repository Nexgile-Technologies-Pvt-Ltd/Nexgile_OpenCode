/**
 * EVR-6 in the desktop app: the hint under the box of a first message is off until a person turns it on in
 * Settings > Input. Then it asks for the folder, offers a form, and what stays empty in the form is not sent.
 * The web app's side, and everything else about the line, is apps/web/e2e/prompt-hints.e2e.ts.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'

/** Longer than the pause after which a hint comes. */
const NO_HINT_MS = 1_300
let llm: FakeLlmServer

test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: 'Noted.' }) })
test.afterEach(async () => { await llm.close() })

const newChat = (window: Page) => window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New\b/ }).click()
const box = (window: Page) => window.locator('[contenteditable="true"]').first()
const hint = (window: Page) => window.locator('[data-prompt-hint]')

test('off at first; on in Settings it asks for the folder, then for what is missing, and only filled lines are sent', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const depot = join(profile.home, 'projects', 'depot')
  mkdirSync(depot, { recursive: true })
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog
  }, depot)
  await box(window).click()
  await window.keyboard.type('fix login', { delay: 15 })
  const until = Date.now() + NO_HINT_MS
  await expect.poll(async () => await hint(window).count() > 0 || Date.now() > until, { timeout: 10_000 }).toBe(true)
  expect(await hint(window).count(), 'off until it is turned on').toBe(0)

  await window.keyboard.press('ControlOrMeta+,')
  await window.getByRole('button', { name: 'Input', exact: true }).first().click()
  const row = window.getByRole('switch', { name: 'Hints for a first message' })
  await expect(row).toHaveAttribute('aria-checked', 'false')
  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'true')
  await window.screenshot({ path: test.info().outputPath('settings.png') })
  await window.keyboard.press('Escape')

  await newChat(window)
  await expect(box(window)).toBeFocused()
  await window.keyboard.type('fix login page', { delay: 15 })
  await expect(hint(window)).toHaveAttribute('data-prompt-hint', 'repository')
  await window.screenshot({ path: test.info().outputPath('folder.png') })
  await window.locator('[data-prompt-hint-insert]').click()
  await window.getByText('Choose Folder...').click()
  await expect(window.getByRole('button', { name: 'depot', exact: true })).toBeVisible()
  await expect(hint(window)).toHaveAttribute('data-prompt-hint', '')
  await box(window).click()
  await window.keyboard.press('End')
  await window.keyboard.type(' now', { delay: 15 })
  await expect(hint(window)).toHaveAttribute('data-prompt-hint', 'problem')
  await window.screenshot({ path: test.info().outputPath('hint.png') })
  await window.locator('[data-prompt-hint-insert]').click()
  await window.keyboard.type('the page stays empty')
  await window.keyboard.press('Enter')
  await expect(window.getByText('Noted.').first()).toBeVisible({ timeout: 90_000 })
  const asked = llm.requests.map(request => lastUserText(request.body)).join('\n')
  expect(asked).toContain('fix login page now\n\nWhat goes wrong: the page stays empty')
  expect(asked).not.toContain('What should happen instead:')
  // From the second message on, there is none
  await expect(hint(window)).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
