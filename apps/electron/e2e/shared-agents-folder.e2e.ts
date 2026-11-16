/**
 * NAM-02 (#198): custom agents and custom modes share `.nexgile/agents`.
 *
 * One folder holds this app's custom agents (Markdown and JSON) and a mode file the Coding Agent
 * wrote. All of them load without a problem: every file is a mode in the `/` menu's Modes and in
 * Settings → Modes (defined in its agent file), the agent files are agents too (the `/` menu's
 * Agents), with their OpenCode-only fields, and an agent's instructions reach the model when its
 * mode is chosen.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { openSlashMenu, pickMode, slashMenu, slashModeRow } from './support/modes'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { trustFolder } from './support/trust'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Shared folder reply.' })
})

test.afterEach(async () => {
  await llm.close()
})

/** This app's custom agent, with OpenCode-only fields. */
const RELEASE_CHECKER_MD = `---
name: Release checker
description: Checks a release branch before it ships
tools: [read, shell, "@github"]
permissions: { allow: [read], deny: [write] }
resources: ["file://CONTRIBUTING.md"]
welcomeMessage: Name the release branch.
---
RELEASE-BODY-77: check the changelog, the version and the tests.
`

/** Written by the Coding Agent (its README's example). */
const SECURITY_REVIEWER_MD = `---
slug: security-reviewer
name: Security Reviewer
whenToUse: Use for security-focused review of changed files
description: Security-focused independent reviewer
groups:
    - read
    - command
---
You are an independent security reviewer.
`

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

async function agentRequest(text: string): Promise<RecordedRequest> {
  let found: RecordedRequest | undefined
  await expect.poll(() => {
    found = llm.requests.find(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
    return !!found
  }, { timeout: 90_000 }).toBe(true)
  return found!
}

test('NAM-02: agent files and Coding Agent mode files in one folder all load as modes', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const folder = join(profile.home, 'repo')
  const agents = join(folder, '.nexgile', 'agents')
  write(join(agents, 'release-checker.md'), RELEASE_CHECKER_MD)
  write(join(agents, 'json-helper.json'), JSON.stringify({ name: 'JSON helper', description: 'Answers in JSON', prompt: 'Answer in JSON.' }))
  write(join(agents, 'security-reviewer.md'), SECURITY_REVIEWER_MD)

  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await trustFolder(window, folder)
  const [workspaceSlug] = readdirSync(join(profile.configDir, 'workspaces'))
  const workspaceConfigPath = join(profile.configDir, 'workspaces', workspaceSlug!, '.nexgile', 'config.json')
  const config = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  config.defaults = { ...(config.defaults ?? {}), workingDirectory: folder }
  writeFileSync(workspaceConfigPath, JSON.stringify(config, null, 2))
  await startNewSession(window)

  // The agent files are agents in the `/` menu (the Coding Agent's mode file is not)
  await openSlashMenu(window)
  const agentRow = (id: string) => slashMenu(window).locator(`[data-slash-command="agent:${id}"]`)
  await expect(agentRow('release-checker')).toContainText('Release checker')
  await expect(agentRow('json-helper')).toContainText('JSON helper')
  await expect(agentRow('security-reviewer')).toHaveCount(0)

  // Every file is a mode (problems would be listed in Settings → Modes, below)
  await expect(slashModeRow(window, 'release-checker')).toContainText('Release checker')
  await expect(slashModeRow(window, 'release-checker')).toContainText('Checks a release branch before it ships')
  await expect(slashModeRow(window, 'json-helper')).toContainText('JSON helper')
  await expect(slashModeRow(window, 'security-reviewer')).toContainText('Security Reviewer')
  await slashModeRow(window, 'security-reviewer').scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('nam02-slash-menu.png') })
  await window.keyboard.press('Escape')
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await pickMode(window, 'release-checker')

  // The agent's instructions are the mode's
  await sendPrompt(window, 'check release REL_TURN')
  const turn = await agentRequest('REL_TURN')
  expect(systemPromptText(turn.body)).toContain('RELEASE-BODY-77')
  await expect(window.getByText('Shared folder reply.').first()).toBeVisible({ timeout: 60_000 })

  // Settings → Modes: its groups, and the agent file it is read from
  await openSettingsPage(window, 'Modes')
  await expect(window.getByTestId('modes-warning')).toHaveCount(0)
  await expect(window.getByRole('dialog', { name: 'Settings' }).getByRole('alert')).toHaveCount(0)
  await window.getByTestId('mode-select-trigger').click()
  await window.getByTestId('mode-search-input').fill('release')
  await window.getByTestId('mode-option-release-checker').click()
  await expect(window.getByTestId('mode-tools-summary')).toContainText('Read Files')
  await expect(window.getByTestId('mode-tools-summary')).toContainText('Run Commands')
  await expect(window.getByTestId('mode-tools-summary')).not.toContainText('Edit Files')
  await expect(window.getByTestId('mode-defined-in')).toHaveAttribute('data-kind', 'agent')
  await expect(window.getByTestId('mode-defined-in')).toContainText(join(agents, 'release-checker.md'))
  await window.screenshot({ path: test.info().outputPath('nam02-settings-modes.png') })
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
