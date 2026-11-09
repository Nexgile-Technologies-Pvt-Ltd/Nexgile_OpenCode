/**
 * Specs (E5-1): spec storage, the Specs panel, starting a spec from the panel's "+" or the
 * composer's agent picker, the Review button, the `#spec` context provider and the Spec agent.
 *
 * Rows: KR-65 (storage), KR-18 (Specs panel), KR-66 (start from "+" or chat, Feature / Bug),
 * KR-73 (Review button), KR-63 (`#spec` context), KR-27 (built-in Spec agent).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'

const REPLY = 'I wrote the first spec document.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

/** The agent's turns: streaming chat requests other than title generation (its own short system prompt). */
const chatRequests = () => llm.requests.filter(r => r.body?.stream === true && !systemPromptText(r.body).startsWith('Reply with ONLY'))

/** The `.nexgile/specs/<name>` folder of a spec, wherever the app's project root is in the profile. */
function findSpecDir(roots: string[], name: string): string | null {
  for (const root of roots) {
    if (!existsSync(root)) continue
    const entries = readdirSync(root, { recursive: true }) as string[]
    const suffix = join('.nexgile', 'specs', name)
    const match = entries.find(entry => String(entry).endsWith(suffix))
    if (match) return join(root, String(match))
  }
  return null
}

/** Start a new chat from the sidebar. */
async function newChat(window: Page): Promise<void> {
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

test('starts a feature spec from the Specs panel "+", lists it, shows its documents and reviews one', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  // KR-18: "Specs" in the sidebar's Customize menu opens the Specs panel (empty at first)
  await openCustomizeEntry(window, 'Specs')
  const panel = window.locator('[data-list-role="specs"]')
  await expect(window.getByText('No specs yet')).toBeVisible()

  // KR-66: "+" asks Feature or Bug, a name and a description
  await window.getByRole('button', { name: 'New spec' }).first().click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByRole('radio', { name: /Feature/ })).toHaveAttribute('aria-checked', 'true')
  await dialog.getByRole('textbox', { name: 'Spec name' }).fill('Dark mode toggle')
  await dialog.getByRole('textbox', { name: 'Description' }).fill('Add a dark mode switch to the settings page')
  await dialog.getByRole('button', { name: 'Create spec' }).click()

  // KR-65: the spec folder holds requirements.md, design.md and tasks.md
  await expect.poll(() => findSpecDir(roots, 'dark-mode-toggle')).not.toBeNull()
  const specDir = findSpecDir(roots, 'dark-mode-toggle')!
  for (const file of ['requirements.md', 'design.md', 'tasks.md']) {
    expect(existsSync(join(specDir, file)), file).toBe(true)
  }
  expect(existsSync(join(specDir, 'bugfix.md'))).toBe(false)
  expect(readFileSync(join(specDir, 'requirements.md'), 'utf-8')).toContain('Add a dark mode switch to the settings page')

  // KR-27: a new session runs as the Spec agent; its first prompt asks it to write the spec
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  await expect(window.getByRole('button', { name: 'Agent', exact: true })).toHaveAttribute('data-agent', 'spec')
  const writeTurn = chatRequests().find(r => lastUserText(r.body).includes('Write the feature spec'))
  expect(writeTurn).toBeDefined()
  expect(systemPromptText(writeTurn!.body)).toContain('<spec_agent>')
  // The prompt's [spec:dark-mode-toggle] mention brings the spec's documents along
  expect(allMessagesText(writeTurn!.body)).toContain('<spec_context name="dark-mode-toggle"')

  // KR-18: the spec is listed in the panel; opening it shows its documents as tabs
  await openCustomizeEntry(window, 'Specs')
  const row = panel.locator('[data-spec-name="dark-mode-toggle"]')
  await expect(row).toBeVisible()
  await row.click()
  const tabs = window.getByRole('tablist', { name: 'Spec documents' })
  await expect(tabs.getByRole('tab', { name: 'Requirements' })).toBeVisible()
  await expect(tabs.getByRole('tab', { name: 'Tasks' })).toBeVisible()
  await expect(window.getByText('Add a dark mode switch to the settings page').first()).toBeVisible()
  await tabs.getByRole('tab', { name: 'Design' }).click()
  await expect(tabs.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true')

  // KR-73: the floating Review button asks the Spec agent to review the shown document
  const before = chatRequests().length
  await window.getByRole('button', { name: 'Review' }).click()
  await expect.poll(() => chatRequests().slice(before).some(r => lastUserText(r.body).includes('Review and refine the Design document')), { timeout: 90_000 }).toBe(true)
  const reviewTurn = chatRequests().slice(before).find(r => lastUserText(r.body).includes('Review and refine the Design document'))!
  expect(systemPromptText(reviewTurn.body)).toContain('<spec_agent>')
  expect(allMessagesText(reviewTurn.body)).toContain('design.md')
  await expect(window.getByRole('button', { name: 'Agent', exact: true })).toHaveAttribute('data-agent', 'spec')

  expect(pageErrors).toEqual([])
})

test('starts a bug spec from the chat with the Spec agent, then adds it to another chat with #spec', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  // KR-27 / KR-66: the composer's agent picker lists the built-in agents; Spec asks Feature or Bug
  const agentButton = window.getByRole('button', { name: 'Agent', exact: true })
  await expect(agentButton).toHaveAttribute('data-agent', 'default')
  await agentButton.click()
  const picker = window.getByRole('listbox', { name: 'Agent' })
  await expect(picker.getByRole('option', { name: /Default/ })).toBeVisible()
  await picker.getByRole('option', { name: /^Spec/ }).click()
  await expect(agentButton).toHaveAttribute('data-agent', 'spec')
  await window.getByRole('radiogroup', { name: 'Spec type' }).getByRole('radio', { name: /Bug/ }).click()
  await expect(window.getByRole('radio', { name: /Bug/ })).toHaveAttribute('aria-checked', 'true')
  await window.keyboard.press('Escape')

  // The first message is the spec request: the server creates a bugfix spec from it
  await sendPrompt(window, 'Login fails when the password is empty')
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const requestTurn = chatRequests().find(r => lastUserText(r.body).includes('Login fails when the password is empty'))
  expect(requestTurn).toBeDefined()
  expect(systemPromptText(requestTurn!.body)).toContain('<spec_agent>')
  expect(allMessagesText(requestTurn!.body)).toContain('<spec_request type="bugfix"')

  // KR-65: a bugfix spec holds bugfix.md (not requirements.md), design.md and tasks.md
  const specName = 'login-fails-when-the-password-is'
  await expect.poll(() => findSpecDir(roots, specName)).not.toBeNull()
  const specDir = findSpecDir(roots, specName)!
  for (const file of ['bugfix.md', 'design.md', 'tasks.md']) {
    expect(existsSync(join(specDir, file)), file).toBe(true)
  }
  expect(existsSync(join(specDir, 'requirements.md'))).toBe(false)

  // KR-18: the panel lists it as a Bug spec
  await openCustomizeEntry(window, 'Specs')
  await expect(window.locator('[data-list-role="specs"]').locator(`[data-spec-name="${specName}"]`)).toContainText('Bug')

  // KR-63: in a new (default agent) chat, `#spec` offers the specs; the chosen one's documents go with the message
  await newChat(window)
  await expect(window.getByRole('button', { name: 'Agent', exact: true })).toHaveAttribute('data-agent', 'default')
  await composer(window).click()
  await window.keyboard.type('#spec')
  await window.getByRole('option', { name: new RegExp(specName) }).click()
  await window.keyboard.type('What is the root cause?')
  const before = chatRequests().length
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => chatRequests().slice(before).some(r => lastUserText(r.body).includes('What is the root cause?')), { timeout: 90_000 }).toBe(true)
  const contextTurn = chatRequests().slice(before).find(r => lastUserText(r.body).includes('What is the root cause?'))!
  const text = allMessagesText(contextTurn.body)
  expect(text).toContain(`<spec_context name="${specName}" type="bugfix"`)
  expect(text).toContain('Current Behaviour')
  // The default agent does not get the Spec agent's instructions
  expect(systemPromptText(contextTurn.body)).not.toContain('<spec_agent>')

  expect(pageErrors).toEqual([])
})
