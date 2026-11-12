/**
 * MSH-04 (issue #110): mode picker, `/slug` switching and profile per mode, in the running app.
 *
 * - The picker has the Coding Agent's layout: a search box, rows with name and description and a
 *   "Modes" footer; typing narrows the list and Enter picks the first match.
 * - Typing `/deb` lists Debug first under "Modes"; Enter switches the session to Debug.
 * - Switching Code → Plan → Code restores each mode's last profile (two profiles on the fake
 *   model, told apart by the model each request names), before and during a conversation.
 * - With "Lock profile across modes" on, the profile does not change with the mode.
 * - The agent picker (custom agents) still works.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, sendPrompt } from './support/setup'
import { closeSettings, openSettingsPage, showAiAdvanced } from './support/settings-dialog'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Mode reply.' })
})

test.afterEach(async () => {
  await llm.close()
})

const modeChip = (window: Page) => window.getByRole('button', { name: /^Mode: / })
/** The composer's model menu button, which names the model of the session's profile. */
const modelButton = (window: Page, model: string) => window.getByRole('button', { name: modelName(model) })
/** A model id as the app shows it ("planner-model" or "Planner model"). */
const modelName = (model: string) => new RegExp(`^${model.replace('-', '[- ]')}\\b`, 'i')

async function pickModeBySearch(window: Page, query: string, slug: string): Promise<void> {
  await modeChip(window).click()
  await window.getByRole('textbox', { name: 'Search modes' }).fill(query)
  await window.keyboard.press('Enter')
  await expect(modeChip(window)).toHaveAttribute('data-mode', slug)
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

test('MSH-04: mode picker, /slug switching and profile per mode', async ({ launch, profile }) => {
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
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'code')
  await expect(modelButton(window, 'fake-model')).toBeVisible()

  // The picker: search box, name + description rows, "Modes" footer; no match → "No results found"
  await modeChip(window).click()
  const search = window.getByRole('textbox', { name: 'Search modes' })
  await expect(search).toBeFocused()
  await expect(window.locator('[data-mode-picker]')).toContainText('Modes')
  await expect(window.locator('[data-mode-option="debug"]')).toContainText('Debug')
  await search.fill('zzzz')
  await expect(window.locator('[data-mode-no-results]')).toHaveText('No results found')
  await search.fill('review')
  await expect(window.locator('[data-mode-option]').first()).toHaveAttribute('data-mode-option', 'reviewer')
  await window.keyboard.press('Escape')

  // The Coding Agent's hint with the next / previous mode shortcuts (on the "Modes" title while the
  // search box takes the hint's place)
  const nextKeys = process.platform === 'darwin' ? '⌘ + ⌥ + .' : 'Ctrl + Alt + .'
  const previousKeys = process.platform === 'darwin' ? '⌘ + ⌥ + ⇧ + .' : 'Ctrl + Alt + Shift + .'
  await modeChip(window).click()
  await expect(window.locator('[data-mode-footer-title]')).toHaveAttribute('title',
    `Specialized personas that tailor Nexgile's behavior. Permissions are set separately. ${nextKeys} for next mode, ${previousKeys} for previous mode`)
  await window.keyboard.press('Escape')

  // `/deb`: Debug first under "Modes"; Enter switches the session to Debug
  await composer(window).click()
  await window.keyboard.type('/deb')
  const slashMenu = window.getByRole('listbox', { name: 'Slash commands' })
  await expect(slashMenu.getByRole('option').first()).toHaveAttribute('data-slash-command', 'mode:debug')
  await expect(slashMenu.getByRole('option', { selected: true })).toContainText('/debug')
  await expect(slashMenu).toContainText('Modes')
  await window.keyboard.press('Enter')
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'debug')
  await expect(composer(window)).toHaveText('')

  // Next Mode / Previous Mode from the keyboard: away from Debug and back
  await window.keyboard.press('ControlOrMeta+Alt+Period')
  await expect(modeChip(window)).not.toHaveAttribute('data-mode', 'debug')
  // The mode listed after Debug (it, too, remembers the profile it ran on)
  const afterDebug = (await modeChip(window).getAttribute('data-mode'))!
  await window.keyboard.press('ControlOrMeta+Alt+Shift+Period')
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'debug')

  // Plan, then the Planner profile picked in the composer's model menu: Plan remembers it
  await pickModeBySearch(window, 'plan', 'plan')
  await modelButton(window, 'fake-model').click()
  await window.getByRole('menuitem', { name: /Planner/ }).hover()
  await window.getByRole('menuitem', { name: modelName('planner-model') }).click()
  await expect(modelButton(window, 'planner-model')).toBeVisible()
  await expect.poll(modeProfiles).toEqual({ code: original.slug, debug: original.slug, [afterDebug]: original.slug, plan: 'planner' })

  // Code → Plan → Code before the first message: each mode's last profile
  await pickModeBySearch(window, 'code', 'code')
  await expect(modelButton(window, 'fake-model')).toBeVisible()
  await pickModeBySearch(window, 'plan', 'plan')
  await expect(modelButton(window, 'planner-model')).toBeVisible()

  // …and in a conversation: Plan's message goes to Planner, Code's to the original profile
  await sendPrompt(window, 'first in plan PLAN_TURN')
  expect((await agentRequest('PLAN_TURN')).body.model).toBe('planner-model')
  await expect(window.getByText('Mode reply.').first()).toBeVisible({ timeout: 60_000 })
  await pickModeBySearch(window, 'code', 'code')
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
  await pickModeBySearch(window, 'plan', 'plan')
  await expect(modelButton(window, 'fake-model')).toBeVisible()
  await window.waitForTimeout(500)
  await expect(modelButton(window, 'fake-model')).toBeVisible()
  await sendPrompt(window, 'locked in plan LOCKED_TURN')
  expect((await agentRequest('LOCKED_TURN')).body.model).toBe('fake-model')

  // The agent picker (custom agents) still works next to the mode picker
  const agentChip = window.getByRole('button', { name: /^Agent: / })
  await agentChip.click()
  await window.locator('[data-agent-option="spec"]').click()
  await expect(agentChip).toHaveAttribute('data-agent', 'spec')
  await expect(modeChip(window)).toHaveAttribute('data-mode', 'plan')

  await window.screenshot({ path: test.info().outputPath('mode-picker.png') })
  expect(pageErrors).toEqual([])
})
