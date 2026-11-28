/**
 * The pages of the sidebar's Toolkit menu (Sources, Skills, Specs, Automations, Hooks, Steering)
 * have a × in their list header that goes back to the chat that was open.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

function route(window: Page): Promise<string | null> {
  return window.evaluate(() => new URL(location.href).searchParams.get('route'))
}

test('each Toolkit page closes back to the chat that was open', async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'Hello from the agent.' })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await sendPrompt(window, 'Say hello')
  await expect(transcriptMessage(window, 'Hello from the agent.')).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => route(window)).toMatch(/^allSessions\/session\//)
  const chat = (await route(window))!

  const close = window.getByTestId('customize-close')
  for (const entry of ['Sources', 'Skills', 'Specs', 'Automations', 'Hooks', 'Steering']) {
    await openCustomizeEntry(window, entry)
    await expect(close).toBeVisible()
    await expect(close).toHaveAccessibleName('Close')
    if (entry === 'Skills') {
      const dir = process.env.E2E_SCREENSHOT_DIR
      if (dir) await window.screenshot({ path: join(dir, 'customize-close-skills.png') })
    }
    await close.click()
    await expect.poll(() => route(window)).toBe(chat)
    await expect(close).toHaveCount(0)
    await expect(transcriptMessage(window, 'Hello from the agent.')).toBeVisible()
  }
  expect(pageErrors).toEqual([])
})
