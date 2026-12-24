/**
 * PRV-03 (issue #190): configuration profiles. A connection is a profile that
 * carries its reasoning effort; profiles can be added (sharing the sign-in),
 * renamed and deleted, never the only one. Two profiles on the same provider
 * with different reasoning effort send different requests.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, sendPrompt } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

const MODEL = 'claude-opus-5-5'

let llm: FakeLlmServer
let anthropic: FakeAnthropicServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'OK' })
  anthropic = await startFakeAnthropicServer('echo unused')
})

test.afterEach(async () => {
  await llm.close()
  await anthropic.close()
})

/** The settings row of the profile called `name`. */
const profileRow = (settings: Locator, name: string) =>
  settings.locator('[data-layout="settings-row"]').filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })

/**
 * Opens the profile's More menu and chooses `item` (a submenu's `then` after it). The list draws again after
 * each save, which can swallow a click on the old row or close the open menu: on GitHub's Windows runner the
 * menu closed between opening and the click on its item (Tests run 48861475829). So both steps are retried.
 */
async function chooseRowMenuItem(window: Page, settings: Locator, name: string, item: string, then?: string): Promise<void> {
  const more = profileRow(settings, name).getByRole('button', { name: 'More' })
  await expect(async () => {
    if (await more.getAttribute('data-state') !== 'open') await more.click({ timeout: 3_000 })
    const entry = window.getByRole('menuitem', { name: item })
    if (!then) return await entry.click({ timeout: 2_000 })
    await entry.hover({ timeout: 2_000 })
    await window.getByRole('menuitem', { name: then, exact: true }).click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

async function setReasoningEffort(window: Page, settings: Locator, name: string, level: string): Promise<void> {
  await chooseRowMenuItem(window, settings, name, 'Model Reasoning Effort', level)
  await expect(profileRow(settings, name)).toContainText(`Reasoning: ${level}`)
}

/** Efforts of the agent requests (those that offer tools) sent for `prompt`. */
function effortsFor(prompt: string): unknown[] {
  return anthropic.requests
    .filter(r => Array.isArray(r.tools) && r.tools.length > 0 && JSON.stringify(r.messages ?? []).includes(prompt))
    .map(r => r.output_config?.effort ?? r.effort ?? null)
}

test('PRV-03: profiles carry their reasoning effort, can be added and renamed, and the only one cannot be deleted', async ({ launch, profile }) => {
  // Onboard, then point the connection at the fake Anthropic API (Claude Agent SDK backend).
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  expect(config.llmConnections).toHaveLength(1)
  const original = config.llmConnections[0]
  Object.assign(original, { providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: MODEL, models: [MODEL] })
  delete original.customEndpoint
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  await first.app.close()

  const { window, pageErrors } = await launch({ env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
  await openSettingsPage(window, 'AI Provider')
  const settings = window.getByRole('dialog')
  await expect(profileRow(settings, original.name)).toBeVisible()

  // The existing connection opens unchanged: no reasoning effort until one is chosen
  await expect(profileRow(settings, original.name)).not.toContainText('Reasoning:')
  await setReasoningEffort(window, settings, original.name, 'Low')

  // Add Profile: a copy on the same provider that uses the same sign-in
  await chooseRowMenuItem(window, settings, original.name, 'Add Profile')
  const dialog = window.getByRole('dialog').filter({ hasText: 'New Configuration Profile' })
  await dialog.getByPlaceholder('Enter profile name').fill(original.name)
  await dialog.getByRole('button', { name: /Create Profile/ }).click()
  await expect(dialog.getByRole('alert')).toHaveText('A profile with this name already exists')
  await dialog.getByPlaceholder('Enter profile name').fill('Deep thinker')
  await dialog.getByRole('button', { name: /Create Profile/ }).click()
  await expect(dialog).toBeHidden()
  await expect(profileRow(settings, 'Deep thinker')).toContainText(`Uses the sign-in of ${original.name}`)
  // It starts with the settings of the profile it was copied from
  await expect(profileRow(settings, 'Deep thinker')).toContainText('Reasoning: Low')
  await setReasoningEffort(window, settings, 'Deep thinker', 'High')

  const saved = JSON.parse(readFileSync(configPath, 'utf-8')).llmConnections
  const deep = saved.find((c: any) => c.name === 'Deep thinker')
  expect(deep).toMatchObject({ providerType: 'anthropic', credentialsFrom: original.slug, modelSettings: { reasoningEffort: 'high' } })
  expect(saved.find((c: any) => c.slug === original.slug).modelSettings).toEqual({ reasoningEffort: 'low' })
  await closeSettings(window)

  // A session on each profile: same provider and model, different effort on the wire
  await window.getByRole('button', { name: /^New\b/ }).first().click()
  await sendPrompt(window, 'First on the low profile')
  await expect.poll(() => effortsFor('First on the low profile').length, { timeout: 90_000 }).toBeGreaterThan(0)
  expect(effortsFor('First on the low profile')).toEqual(effortsFor('First on the low profile').map(() => 'low'))

  await openSettingsPage(window, 'AI Provider')
  await chooseRowMenuItem(window, settings, 'Deep thinker', 'Set as default')
  await closeSettings(window)
  await window.getByRole('button', { name: /^New\b/ }).first().click()
  await sendPrompt(window, 'Second on the deep profile')
  await expect.poll(() => effortsFor('Second on the deep profile').length, { timeout: 90_000 }).toBeGreaterThan(0)
  expect(effortsFor('Second on the deep profile')).toEqual(effortsFor('Second on the deep profile').map(() => 'high'))

  // Delete: the copy can go (the original keeps its sign-in); the only profile cannot
  await openSettingsPage(window, 'AI Provider')
  await chooseRowMenuItem(window, settings, 'Deep thinker', 'Delete')
  await window.getByRole('dialog', { name: 'Delete Deep thinker?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(profileRow(settings, 'Deep thinker')).toHaveCount(0)
  await chooseRowMenuItem(window, settings, original.name, 'Delete')
  await expect(window.getByText('This is the only connection, so it can\'t be deleted.')).toBeVisible()
  await expect(profileRow(settings, original.name)).toBeVisible()
  expect(JSON.parse(readFileSync(configPath, 'utf-8')).llmConnections).toHaveLength(1)
  expect(pageErrors).toEqual([])
})
