/**
 * Smart intent detection (issue #93, Kiro KR-33): the app tells a question apart from a
 * request to act before the agent acts. A question is answered without changes: the message
 * is marked, and in Guarded or Execute mode any change in that turn asks first. A request to
 * act runs as before. The switch in Settings > AI turns it off.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { newChat, sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'

let llm: ToolCallLlmServer

test.beforeEach(async () => {
  llm = await startToolCallLlmServer({
    rules: [
      // Both run a command Guarded mode lets through without a prompt.
      { match: 'is the release folder missing', tool: 'bash', arguments: { command: 'mkdir -p intent-question-dir' } },
      { match: 'create the release folder', tool: 'bash', arguments: { command: 'mkdir -p intent-action-dir' } },
      { match: 'does the cache folder hold', tool: 'bash', arguments: { command: 'mkdir -p intent-off-dir' } },
    ],
  })
})

test.afterEach(async () => {
  await llm.close()
})

const QUESTION_CHIP = 'Question · answered without changes'

/** Settings → AI, and the smart intent detection switch. */
async function intentSwitch(window: Page) {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'AI Provider', exact: true }).click()
  const row = window.locator('div', { hasText: /^Smart intent detection/ }).filter({ has: window.getByRole('switch') }).last()
  return row.getByRole('switch')
}

test('answers a question without changes, runs a request to act, and can be turned off (KR-33)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await expect(window.getByRole('button', { name: 'Permissions: Guarded' })).toBeVisible()

  // A question: the message is marked, the agent is told to answer, and its command asks first
  // although Guarded mode would run it.
  await sendMessage(window, 'Why is the release folder missing?')
  await expect(visible(window.getByTestId('user-message-intent'))).toHaveText(QUESTION_CHIP, { timeout: 30_000 })
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByText('Execute: mkdir -p intent-question-dir'))).toBeVisible()
  await visible(window.getByRole('button', { name: 'Deny' })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).first()).toBeVisible({ timeout: 60_000 })
  // The agent's own request (it offers tools), not the title request that quotes the message.
  const questionRequest = llm.requests.find((body: any) => Array.isArray(body?.tools) && JSON.stringify(body).includes('Why is the release folder missing'))
  expect(JSON.stringify(questionRequest)).toContain('reads as a question')

  // A request to act in the same session: no mark, no prompt, the command runs.
  await sendMessage(window, 'Please create the release folder')
  await expect(window.getByText(/TOOL RESULT:/).nth(1)).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Permission required')).toBeHidden()
  await expect(window.getByTestId('user-message-intent')).toHaveCount(1)
  expect(llm.toolResults.some(result => /denied/i.test(result))).toBe(true)
  expect(llm.toolResults.some(result => !/denied/i.test(result))).toBe(true)
  const actionRequest = [...llm.requests].reverse().find((body: any) => Array.isArray(body?.tools) && JSON.stringify(body).includes('create the release folder'))
  expect(actionRequest).toBeDefined()
  expect(JSON.stringify(actionRequest?.messages?.at(-1) ?? {})).not.toContain('reads as a question')

  // Turn it off in Settings > AI: the choice is saved, and a question runs like any message.
  const toggle = await intentSwitch(window)
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8'))
  expect(config.intentDetection).toBe(false)
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  await newChat(window)
  await sendMessage(window, 'What does the cache folder hold?')
  await expect(window.getByText(/TOOL RESULT:/).first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Permission required')).toBeHidden()
  await expect(window.getByTestId('user-message-intent')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
