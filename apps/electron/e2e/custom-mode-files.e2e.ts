/**
 * MSH-06 (#112): mode files written for the Coding Agent, read as modes.
 *
 * - The Coding Agent README's `.nexgile/agents/security-reviewer.md`, written while the app runs,
 *   is listed in the `/` menu's "Modes" as "🔍 Security Reviewer" without a restart, with the read
 *   and command groups; editing the file updates the list; its `rules-<slug>/` folder reaches the
 *   system prompt.
 * - One of this app's agent files (`tools: [read, shell]`) in the same folder still loads as an agent
 *   (the `/` menu's "Agents") and, since NAM-02, as a mode too.
 * - A `.roomodes` mode is listed and marked as another tool's file in Settings → Modes.
 * - In a folder that is not trusted, a mode's `model:` is ignored, with a warning in Settings → Modes.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { trustFolder } from './support/trust'
import { composerForm, openSlashMenu, slashMenu, slashModeRow } from './support/modes'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Mode reply.' })
})

test.afterEach(async () => {
  await llm.close()
})

/** The Coding Agent README's example (README.md "Custom Agents"). */
const SECURITY_REVIEWER_MD = `---
slug: security-reviewer
name: 🔍 Security Reviewer
whenToUse: Use for security-focused review of changed files
description: Security-focused independent reviewer
groups:
    - read
    - command
---

You are an independent security reviewer. SECURITY-BODY-31: read the diff for unsanitized inputs.
`

const OPENCODE_AGENT_MD = `---
name: Diff checker
description: Checks diffs for bugs
tools: [read, shell]
---
You are a meticulous code reviewer.
`

/** Close the `/` menu opened only to look at it, and empty the composer. */
async function closeSlashMenu(window: Page): Promise<void> {
  await window.keyboard.press('Escape')
  await expect(slashMenu(window)).toHaveCount(0)
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
}

/** The text of a mode's `/` menu row once `/typed` is in the composer ('' when not listed), menu closed after. */
async function slashModeRowText(window: Page, typed: string, slug: string): Promise<string> {
  await openSlashMenu(window, typed)
  const row = slashModeRow(window, slug)
  const text = (await row.count()) ? (await row.textContent()) ?? '' : ''
  await closeSlashMenu(window)
  return text
}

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

test('MSH-06: agent files, .roomodes and rules folders load as modes, live', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const folder = join(profile.home, 'repo')
  const untrusted = join(profile.home, 'untrusted-repo')
  mkdirSync(folder, { recursive: true })
  write(join(folder, '.nexgile', 'agents', 'diff-checker.md'), OPENCODE_AGENT_MD)
  write(join(untrusted, '.nexgile', 'agents', 'fast-fixer.md'), '---\nslug: fast-fixer\nname: Fast Fixer\nroleDefinition: You fix things fast.\ngroups: [read, edit]\nmodel: other-model\n---\n')

  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await trustFolder(window, folder)
  const [workspaceSlug] = readdirSync(join(profile.configDir, 'workspaces'))
  const workspaceConfigPath = join(profile.configDir, 'workspaces', workspaceSlug!, '.nexgile', 'config.json')
  const useFolder = (dir: string) => {
    const config = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
    config.defaults = { ...(config.defaults ?? {}), workingDirectory: dir }
    writeFileSync(workspaceConfigPath, JSON.stringify(config, null, 2))
  }
  useFolder(folder)
  await startNewSession(window)

  // This app's agent file next to the mode files is still an agent (the `/` menu's "Agents"),
  // and (NAM-02) a mode too
  await openSlashMenu(window)
  await expect(slashMenu(window).locator('[data-slash-command="agent:diff-checker"]')).toContainText('Diff checker')
  await expect(slashModeRow(window, 'debug')).toBeVisible()
  await expect(slashModeRow(window, 'diff-checker')).toContainText('Diff checker')
  await expect(slashModeRow(window, 'security-reviewer')).toHaveCount(0)
  await closeSlashMenu(window)

  // AC: the README example written while the app runs shows up without a restart
  write(join(folder, '.nexgile', 'agents', 'security-reviewer.md'), SECURITY_REVIEWER_MD)
  await expect.poll(() => slashModeRowText(window, '/security', 'security-reviewer'), { timeout: 15_000 }).toContain('🔍 Security Reviewer')
  await openSlashMenu(window, '/security')
  await expect(slashModeRow(window, 'security-reviewer')).toContainText('Security-focused independent reviewer')
  await slashModeRow(window, 'security-reviewer').click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'security-reviewer')

  // Its rules folder is added to the instructions; the body is the mode's custom instructions
  write(join(folder, '.nexgile', 'rules-security-reviewer', '01-scope.md'), 'RULES-FOLDER-58: only look at changed files.')
  await sendPrompt(window, 'review this SEC_TURN')
  const turn = await agentRequest('SEC_TURN')
  const system = systemPromptText(turn.body)
  // The tag's attributes keep only plain characters, so the emoji is left out there
  expect(system).toContain('<mode slug="security-reviewer" name=" Security Reviewer">')
  expect(system).toContain('SECURITY-BODY-31')
  expect(system).toContain('RULES-FOLDER-58')
  await expect(window.getByText('Mode reply.').first()).toBeVisible({ timeout: 60_000 })

  // Editing the file updates the list without a restart; the chat stays in the mode
  write(join(folder, '.nexgile', 'agents', 'security-reviewer.md'), SECURITY_REVIEWER_MD.replace('name: 🔍 Security Reviewer', 'name: 🔍 Security Auditor'))
  await expect.poll(() => slashModeRowText(window, '/security', 'security-reviewer'), { timeout: 15_000 }).toContain('🔍 Security Auditor')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'security-reviewer')

  // A Roo Code .roomodes mode is listed too
  write(join(folder, '.roomodes'), JSON.stringify({ customModes: [{ slug: 'roo-translator', name: 'Roo Translator', roleDefinition: 'You translate.', groups: ['read'] }] }))
  await expect.poll(() => slashModeRowText(window, '/roo', 'roo-translator'), { timeout: 15_000 }).toContain('Roo Translator')

  // Settings → Modes: the groups, and where each mode is read from
  await openSettingsPage(window, 'Modes')
  await window.getByTestId('mode-select-trigger').click()
  await window.getByTestId('mode-search-input').fill('security')
  await window.getByTestId('mode-option-security-reviewer').click()
  await expect(window.getByTestId('mode-tools-summary')).toHaveText('Read Files, Run Commands')
  await expect(window.getByTestId('mode-defined-in')).toContainText(join(folder, '.nexgile', 'agents', 'security-reviewer.md'))
  await window.getByTestId('mode-select-trigger').click()
  await window.getByTestId('mode-search-input').fill('roo')
  await window.getByTestId('mode-option-roo-translator').click()
  await expect(window.getByTestId('mode-defined-in')).toHaveAttribute('data-kind', 'foreign')
  await expect(window.getByTestId('mode-defined-in')).toContainText("another tool's file")
  await window.screenshot({ path: test.info().outputPath('msh06-settings.png') })
  await closeSettings(window)

  // An untrusted folder: its mode loads (the `/` menu lists it), but its model is ignored, with a
  // warning in Settings → Modes (mode files with problems are listed only there)
  useFolder(untrusted)
  await startNewSession(window)
  await openSlashMenu(window)
  await expect(slashModeRow(window, 'fast-fixer')).toContainText('Fast Fixer')
  await closeSlashMenu(window)
  await openSettingsPage(window, 'Modes')
  await expect(window.getByTestId('modes-folder-untrusted')).toBeVisible()
  await expect(window.getByTestId('modes-warning').first()).toContainText('model "other-model" is ignored because this folder is not trusted')
  await window.screenshot({ path: test.info().outputPath('msh06-settings-untrusted.png') })
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
