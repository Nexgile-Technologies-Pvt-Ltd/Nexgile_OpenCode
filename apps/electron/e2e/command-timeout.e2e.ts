/**
 * KR-44: Settings has a timeout for the agent's terminal commands. A command
 * that runs past it is stopped and the agent is told it timed out; the setting
 * applies to a session that is already running and survives a restart.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { showAiAdvanced } from './support/settings-dialog'
import { setUpFakeModel, sendPrompt, transcriptMessage } from './support/chat'
import { startFakeLlmServer, messageText, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'

const REPLY = 'Hello from the fake model.'
const TRIGGER = 'Run the slow build'
// Would print its marker after 30 s; the 3-second timeout must stop it first.
const SLOW_COMMAND = 'sleep 30; echo slow-command-finished'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: toolCallsOnPrompt({ [TRIGGER]: [{ name: 'bash', arguments: { command: SLOW_COMMAND } }] }),
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** Opens the Settings dialog on its AI page, with its Advanced sections (Terminal commands) shown, and returns the dialog. */
async function openAiSettings(window: Page): Promise<Locator> {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /^AI\b/ }).click()
  await showAiAdvanced(window)
  await expect(dialog.getByText('Command timeout', { exact: true })).toBeVisible()
  return dialog
}

async function closeSettings(window: Page): Promise<void> {
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(window.getByRole('dialog')).toBeHidden()
}

/** The Command timeout row's select button (shows the chosen option). */
const timeoutSelect = (scope: Locator) =>
  scope.getByText('Command timeout', { exact: true }).locator('xpath=ancestor::*[.//button][1]').getByRole('button').first()

test('KR-44: a terminal command that runs past the timeout set in Settings is stopped and the agent is told', async ({ launch, profile }) => {
  const first = await launch()
  const { window } = first
  // Onboarding lands on a new session; chat once so the session is already running.
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Say hello please')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })

  // Settings → AI → Terminal commands: the 2-minute default, changed to a custom 3 seconds.
  const settings = await openAiSettings(window)
  await expect(timeoutSelect(settings)).toHaveText(/2 minutes/)
  await timeoutSelect(settings).click()
  await window.getByRole('button', { name: /^Custom Any time/ }).click()
  const seconds = settings.getByLabel('Timeout (seconds)')
  await seconds.fill('3')
  await seconds.press('Enter')
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).terminalCommandTimeoutSeconds).toBe(3)
  await closeSettings(window)

  // Back in the running session; Execute mode so the agent may run the command.
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()

  const started = Date.now()
  await sendPrompt(window, TRIGGER)
  const reply = transcriptMessage(window, /^Tool result:/)
  await expect(reply).toBeVisible({ timeout: 25_000 })
  // Stopped well before the command's 30 s, and the agent was told why.
  expect(Date.now() - started).toBeLessThan(25_000)
  await expect(reply).toContainText('Command timed out after 3 seconds')

  // The model received the timeout as the bash tool's result, with the setting that caused it.
  const toolResult = messageText(llm.requests
    .flatMap(r => (Array.isArray(r.body?.messages) ? r.body.messages : []))
    .find((m: any) => m?.role === 'tool'))
  expect(toolResult).toContain('Command timed out after 3 seconds')
  expect(toolResult).toContain('terminal command timeout of 3 seconds')
  expect(toolResult).toContain('no longer running')
  expect(toolResult).not.toContain('slow-command-finished')
  // The fake model echoes it, so the reply in the transcript shows it too.
  await expect(window.getByText(/terminal command timeout of 3 seconds/)).toBeVisible()
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // After a restart Settings still shows the 3-second timeout.
  const second = await launch()
  const reopened = await openAiSettings(second.window)
  await expect(timeoutSelect(reopened)).toHaveText(/Custom/)
  await expect(reopened.getByLabel('Timeout (seconds)')).toHaveValue('3')
  expect(second.pageErrors).toEqual([])
})
