/**
 * Smart intent detection (issue #93, Kiro KR-33): the app tells a question apart from a
 * request to act before the agent acts. For a question the agent is told to answer rather than
 * act (the message itself carries no mark); the permission mode stays as set, as in Claude Code
 * (it used to drop to Ask for the turn, and Auto and Bypass then asked before every step of
 * "list … and tell me what you found"). The switch in Settings > AI turns it off.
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
    // New chats start in Auto, whose reviewer passes these commands.
    autoModeReview: 'allow',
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

/** Settings → AI, and the smart intent detection switch. */
async function intentSwitch(window: Page) {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'AI Provider', exact: true }).click()
  const row = window.locator('div', { hasText: /^Smart intent detection/ }).filter({ has: window.getByRole('switch') }).last()
  return row.getByRole('switch')
}

test('tells the agent to answer a question, keeps the permission mode, and can be turned off (KR-33)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await expect(window.getByRole('button', { name: 'Permissions: Auto' })).toBeVisible()

  // A question: the agent is told to answer rather than act, and Guarded mode runs its command
  // as it runs any other, without asking. The message shows no "question" line.
  await sendMessage(window, 'Why is the release folder missing?')
  await expect(window.getByText(/TOOL RESULT:/).first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Permission required')).toBeHidden()
  await expect(window.getByText('Question · answered without changes')).toHaveCount(0)
  // The agent's own request (it offers tools), not the title request that quotes the message.
  const questionRequest = llm.requests.find((body: any) => Array.isArray(body?.tools) && JSON.stringify(body).includes('Why is the release folder missing'))
  expect(JSON.stringify(questionRequest)).toContain('reads as a question')

  // A request to act in the same session: no reminder, and the command runs too.
  await sendMessage(window, 'Please create the release folder')
  await expect(window.getByText(/TOOL RESULT:/).nth(1)).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Permission required')).toBeHidden()
  expect(llm.toolResults.length).toBeGreaterThanOrEqual(2)
  expect(llm.toolResults.some(result => /denied/i.test(result))).toBe(false)
  const actionRequest = [...llm.requests].reverse().find((body: any) => Array.isArray(body?.tools) && JSON.stringify(body).includes('create the release folder'))
  expect(actionRequest).toBeDefined()
  expect(JSON.stringify(actionRequest?.messages?.at(-1) ?? {})).not.toContain('reads as a question')

  // Turn it off in Settings > AI: the choice is saved, and a question gets no reminder.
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
  const offRequest = [...llm.requests].reverse().find((body: any) => Array.isArray(body?.tools) && JSON.stringify(body).includes('What does the cache folder hold'))
  expect(JSON.stringify(offRequest?.messages?.at(-1) ?? {})).not.toContain('reads as a question')

  expect(pageErrors).toEqual([])
})
