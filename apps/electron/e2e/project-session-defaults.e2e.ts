/**
 * Per-project model defaults (PRJ-09, issue #211).
 *
 * Project Settings → General → New sessions choose the AI connection, model, thinking level and
 * permission mode that "New session in {project}" starts with. A session outside the project
 * keeps the workspace's defaults, and a change to the project's defaults leaves the sessions that
 * exist alone.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

interface SessionLike { id: string; llmConnection?: string; model?: string; thinkingLevel?: string; permissionMode?: string; projectId?: string }

const sessions = (window: Page) => window.evaluate(async () => {
  const api = (window as unknown as { electronAPI: { getSessions(): Promise<SessionLike[]> } }).electronAPI
  return (await api.getSessions()).map(s => ({ id: s.id, llmConnection: s.llmConnection, model: s.model, thinkingLevel: s.thinkingLevel, permissionMode: s.permissionMode, projectId: s.projectId }))
})

/** Picks an option of one of the New sessions menus. */
async function choose(window: Page, menu: string, option: string): Promise<void> {
  const block = window.getByTestId('project-session-defaults')
  await block.getByRole('button', { name: menu, exact: true }).click()
  await window.getByRole('dialog').getByRole('button', { name: option, exact: true }).click()
  await expect(window.getByRole('dialog')).toHaveCount(0)
}

test('"New session in {project}" starts with the project\'s defaults; changing them leaves existing sessions alone (PRJ-09)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()

  // A second AI connection (profile) with two models.
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  const base = config.llmConnections[0]
  config.llmConnections.push({ ...base, slug: 'deep-thinker', name: 'Deep thinker', models: ['deep-large', 'deep-small'], defaultModel: 'deep-large' })
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  const { window, pageErrors } = await launch()
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  await window.getByRole('button', { name: /^Start from scratch/ }).click()
  await window.getByPlaceholder('Project name').fill('Research')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Research' })).toBeVisible()
  await window.getByRole('button', { name: 'Settings', exact: true, pressed: false }).filter({ hasText: 'Settings' }).click()

  // New sessions: all four start on the workspace's defaults.
  const block = window.getByTestId('project-session-defaults')
  await expect(block).toBeVisible()
  await expect(block).toContainText('New sessions')
  await expect(block.getByRole('button', { name: 'AI connection', exact: true })).toContainText('The workspace default')
  await expect(block.getByRole('button', { name: 'Model', exact: true })).toBeDisabled()

  await choose(window, 'AI connection', 'Deep thinker')
  await expect(block.getByRole('button', { name: 'Model', exact: true })).toBeEnabled()
  await expect(block.getByRole('button', { name: 'Model', exact: true })).toContainText('The connection\'s default model')
  await choose(window, 'Model', 'Deep small')
  await choose(window, 'Thinking level', 'High')
  await choose(window, 'Permissions', 'Explore')
  await expect(block.getByRole('button', { name: 'Model', exact: true })).toContainText('Deep small')
  await expect(block.getByRole('button', { name: 'Permissions', exact: true })).toContainText('Explore')
  await block.scrollIntoViewIfNeeded()
  await screenshot(window, 'prj09-1-settings')

  // New session in Research: it starts with the project's defaults.
  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  await window.getByRole('button', { name: 'New session in Research' }).filter({ hasText: 'New session in Research' }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  let all = await sessions(window)
  const inProject = all.filter(s => s.projectId)
  expect(inProject).toHaveLength(1)
  const firstSession = inProject[0]!
  expect(firstSession).toMatchObject({ llmConnection: 'deep-thinker', model: 'deep-small', thinkingLevel: 'high', permissionMode: 'safe' })
  // The composer shows them: the model and thinking level, and the permission mode.
  await expect(window.getByRole('button', { name: 'deep-small High', exact: true })).toBeVisible()
  await expect(window.getByRole('button', { name: 'Permissions: Explore', exact: true })).toBeVisible()
  // A message, so the session stays (an empty one is removed when you leave it).
  await sendPrompt(window, 'Hello')
  await expect(transcriptMessage(window, 'Done.')).toBeVisible({ timeout: 30_000 })
  await screenshot(window, 'prj09-2-new-session')

  // A session outside the project keeps the workspace's defaults.
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await expect(window.getByRole('button', { name: /^Permissions: / })).toBeVisible()
  await expect(window.getByRole('button', { name: 'Permissions: Explore', exact: true })).toHaveCount(0)
  await expect(window.getByRole('button', { name: 'deep-small High', exact: true })).toHaveCount(0)
  await screenshot(window, 'prj09-3-outside-project')

  // Change the project's defaults: back to the workspace's connection, Low, Execute.
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: /^Research .+·/ }).click()
  await expect(window.getByRole('heading', { name: 'Research' })).toBeVisible()
  await window.getByRole('button', { name: 'Settings', exact: true, pressed: false }).filter({ hasText: 'Settings' }).click()
  await choose(window, 'AI connection', 'The workspace default')
  await choose(window, 'Thinking level', 'Low')
  await choose(window, 'Permissions', 'Execute')
  await expect(block.getByRole('button', { name: 'Model', exact: true })).toBeDisabled()
  await screenshot(window, 'prj09-4-settings-changed')

  await window.getByTestId('project-tabs').getByRole('button', { name: 'Sessions', exact: true }).click()
  all = await sessions(window)
  await window.getByRole('button', { name: 'New session in Research' }).filter({ hasText: 'New session in Research' }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await expect.poll(async () => (await sessions(window)).length).toBe(all.length + 1)
  const after = await sessions(window)
  const second = after.find(s => !all.some(a => a.id === s.id))!
  expect(second).toMatchObject({ thinkingLevel: 'low', permissionMode: 'allow-all' })
  await expect(window.getByRole('button', { name: 'Permissions: Execute', exact: true })).toBeVisible()
  expect(second.llmConnection).not.toBe('deep-thinker')
  // The first session is as it was.
  expect(after.find(s => s.id === firstSession.id)).toMatchObject({ llmConnection: 'deep-thinker', model: 'deep-small', thinkingLevel: 'high', permissionMode: 'safe' })
  await screenshot(window, 'prj09-5-second-session')
  expect(pageErrors).toEqual([])
})
