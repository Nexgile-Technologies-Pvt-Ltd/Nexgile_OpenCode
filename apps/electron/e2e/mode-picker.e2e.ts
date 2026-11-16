/**
 * MSH-04 (issue #110): choosing a mode with `/`, Next / Previous Mode and profile per mode, in the
 * running app. The composer has no mode button; its form carries the chat's mode
 * (`data-composer-mode`).
 *
 * - The `/` menu's "Modes" section lists the modes in picker order, with name and description
 *   (hidden modes are not listed); typing narrows it, and no match closes the menu.
 * - Typing `/deb` lists Debug first under "Modes"; Enter switches the session to Debug.
 * - Next Mode / Previous Mode from the keyboard step to the listed mode after / before.
 * - Switching Code → Plan → Code restores each mode's last profile (two profiles on the fake
 *   model, told apart by the model each request names), before and during a conversation.
 * - With "Lock profile across modes" on, the profile does not change with the mode.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, sendPrompt } from './support/setup'
import { closeSettings, openSettingsPage, showAiAdvanced } from './support/settings-dialog'
import { composerForm, openSlashMenu, pickMode, slashMenu, slashModeRow } from './support/modes'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Mode reply.' })
})

test.afterEach(async () => {
  await llm.close()
})

/** The composer's model menu button, which names the model of the session's profile. */
const modelButton = (window: Page, model: string) => window.getByRole('button', { name: modelName(model) })
/** A model id as the app shows it ("planner-model" or "Planner model"). */
const modelName = (model: string) => new RegExp(`^${model.replace('-', '[- ]')}\\b`, 'i')

/** Empty the composer (after the `/` menu was opened only to look at it). */
async function clearComposer(window: Page): Promise<void> {
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

/** The first agent request (it offers tools) whose last user message contains `text`. */
async function agentRequest(text: string): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

test('MSH-04: modes in the / menu, /slug switching, Next / Previous Mode and profile per mode', async ({ launch, profile }) => {
  test.setTimeout(360_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()

  // A second profile on the same endpoint and sign-in, running another model
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  expect(config.llmConnections).toHaveLength(1)
  const original = config.llmConnections[0]
  const planner = JSON.parse(JSON.stringify(original).replaceAll('fake-model', 'planner-model'))
  Object.assign(planner, { slug: 'planner', name: 'Planner', credentialsFrom: original.slug })
  config.llmConnections.push(planner)
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  const [workspaceSlug] = readdirSync(join(profile.configDir, 'workspaces'))
  const workspaceConfigPath = join(profile.configDir, 'workspaces', workspaceSlug!, '.nexgile', 'config.json')
  const modeProfiles = () => JSON.parse(readFileSync(workspaceConfigPath, 'utf-8')).modeProfiles

  const { window, pageErrors } = await launch()
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code')
  await expect(modelButton(window, 'fake-model')).toBeVisible()

  // `/`: the "Modes" section, a `/slug` row per mode with its name and description, in picker
  // order; the hidden modes (Explore, Coordinator, Greenfield) are not listed
  await openSlashMenu(window)
  await expect(slashMenu(window).locator('[data-slash-section="session-modes"]')).toHaveText('Modes')
  const modeRows = slashMenu(window).locator('[data-slash-command^="mode:"]')
  const listed = await modeRows.evaluateAll(rows => rows.map(row => row.getAttribute('data-slash-command')!.slice('mode:'.length)))
  expect(listed.slice(0, 11)).toEqual(['plan', 'spec', 'code', 'chat', 'debug', 'spec-bootstrap', 'spec-sync', 'orchestrator', 'tester', 'reviewer', 'shipper'])
  expect(listed.slice(-2)).toEqual(['bugfix', 'quick-spec'])
  for (const hidden of ['explore', 'coordinator', 'greenfield']) expect(listed).not.toContain(hidden)
  await expect(slashModeRow(window, 'debug')).toContainText('/debug')
  await expect(slashModeRow(window, 'debug')).toContainText('Debug')
  await expect(slashModeRow(window, 'debug')).toContainText('Diagnose and fix software issues')

  // Typing narrows it: `/review` lists Reviewer first among the modes; no match closes the menu
  await window.keyboard.type('review')
  await expect(modeRows.first()).toHaveAttribute('data-slash-command', 'mode:reviewer')
  await expect(slashModeRow(window, 'debug')).toHaveCount(0)
  await window.keyboard.type('zzzz')
  await expect(slashMenu(window)).toHaveCount(0)
  await clearComposer(window)
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'code')

  // `/deb`: Debug first under "Modes"; Enter switches the session to Debug
  await openSlashMenu(window, '/deb')
  await expect(slashMenu(window).getByRole('option').first()).toHaveAttribute('data-slash-command', 'mode:debug')
  await expect(slashMenu(window).getByRole('option', { selected: true })).toContainText('/debug')
  await expect(slashMenu(window).locator('[data-slash-section="session-modes"]')).toHaveText('Modes')
  await window.keyboard.press('Enter')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'debug')
  await expect(composer(window)).toHaveText('')

  // Next Mode / Previous Mode from the keyboard (focused composer): to the mode listed after
  // Debug (it, too, remembers the profile it ran on) and back
  await window.keyboard.press('ControlOrMeta+Alt+Period')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'spec-bootstrap')
  await window.keyboard.press('ControlOrMeta+Alt+Shift+Period')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'debug')

  // Plan, then the Planner profile picked in the composer's model menu: Plan remembers it
  await pickMode(window, 'plan')
  await modelButton(window, 'fake-model').click()
  await window.getByRole('menuitem', { name: /Planner/ }).hover()
  await window.getByRole('menuitem', { name: modelName('planner-model') }).click()
  await expect(modelButton(window, 'planner-model')).toBeVisible()
  await expect.poll(modeProfiles).toEqual({ code: original.slug, debug: original.slug, 'spec-bootstrap': original.slug, plan: 'planner' })

  // Code → Plan → Code before the first message: each mode's last profile
  await pickMode(window, 'code')
  await expect(modelButton(window, 'fake-model')).toBeVisible()
  await pickMode(window, 'plan')
  await expect(modelButton(window, 'planner-model')).toBeVisible()

  // …and in a conversation: Plan's message goes to Planner, Code's to the original profile
  await sendPrompt(window, 'first in plan PLAN_TURN')
  expect((await agentRequest('PLAN_TURN')).body.model).toBe('planner-model')
  await expect(window.getByText('Mode reply.').first()).toBeVisible({ timeout: 60_000 })
  await pickMode(window, 'code')
  await expect(modelButton(window, 'fake-model')).toBeVisible()
  await sendPrompt(window, 'then in code CODE_TURN')
  const codeTurn = await agentRequest('CODE_TURN')
  expect(codeTurn.body.model).toBe('fake-model')
  // The conversation went on: the earlier message is in the history the new profile received
  expect(JSON.stringify(codeTurn.body.messages)).toContain('PLAN_TURN')
  await expect(window.getByText('Mode reply.').nth(1)).toBeVisible({ timeout: 60_000 })

  // Settings → AI → Advanced → Profile per mode: the table, then the lock
  await openSettingsPage(window, 'AI Provider')
  await showAiAdvanced(window)
  const settings = window.getByRole('dialog')
  await expect(settings.locator('[data-mode-profile="plan"]')).toContainText('Planner')
  await expect(settings.locator('[data-mode-profile="tester"]')).toContainText('Not set yet')
  await settings.getByRole('switch', { name: 'Lock profile across modes' }).click()
  await expect(settings.locator('[data-mode-profiles-locked]')).toBeVisible()
  await expect.poll(() => JSON.parse(readFileSync(workspaceConfigPath, 'utf-8')).lockProfileAcrossModes).toBe(true)
  await closeSettings(window)

  // Locked: Plan keeps the profile the chat is on
  await pickMode(window, 'plan')
  await expect(modelButton(window, 'fake-model')).toBeVisible()
  await window.waitForTimeout(500)
  await expect(modelButton(window, 'fake-model')).toBeVisible()
  await sendPrompt(window, 'locked in plan LOCKED_TURN')
  expect((await agentRequest('LOCKED_TURN')).body.model).toBe('fake-model')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'plan')

  await window.screenshot({ path: test.info().outputPath('mode-picker.png') })
  expect(pageErrors).toEqual([])
})
