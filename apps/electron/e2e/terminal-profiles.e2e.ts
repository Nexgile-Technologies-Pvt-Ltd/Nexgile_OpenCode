/**
 * Default terminal profile (#32, KR-43): Settings → AI → Terminal commands lists the shells
 * installed on this machine (on Windows PowerShell, Command Prompt, Git Bash and WSL). The chosen
 * profile runs the agent's commands in new chats and is the shell of new integrated terminals;
 * "Automatic" goes back to the built-in choice.
 *
 * Runs on every OS: Command Prompt on Windows, sh elsewhere (both differ visibly from the
 * automatic choice: PowerShell / bash).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { showAiAdvanced } from './support/settings-dialog'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { startFakeLlmServer, messageText, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'

const WINDOWS = process.platform === 'win32'
const REPLY = 'Hello from the fake model.'
const PROFILE = WINDOWS ? { id: 'cmd', label: 'Command Prompt' } : { id: 'sh', label: 'sh' }
/** Prints which shell ran it: `ver` exists only in cmd.exe; $BASH_VERSION only in bash. */
const COMMAND = WINDOWS
  ? 'echo shell-check & ver'
  : 'echo "shell-check zero=$0 bash=${BASH_VERSION:-none}"'
// macOS's /bin/sh is bash 3.2 in POSIX mode, so $BASH_VERSION is set there too (macOS e2e, run 48471393456): $0 tells
// sh from the automatic bash
const IN_PROFILE = WINDOWS ? /Microsoft Windows/ : process.platform === 'darwin' ? /shell-check zero=\S*\/sh bash=/ : /shell-check zero=\S*sh bash=none/
const IN_AUTOMATIC = WINDOWS ? /shell-check/ : /shell-check zero=\S*bash bash=\d/

interface AppApi {
  terminal: { getOutput(sessionId: string): Promise<{ shell: string; text: string } | null> }
}
type AppWindow = { electronAPI: AppApi }

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: toolCallsOnPrompt({ 'Which shell': [{ name: 'bash', arguments: { command: COMMAND } }] }),
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** Settings → AI, with its Advanced sections (Terminal commands) shown. */
async function openAiSettings(window: Page): Promise<Locator> {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /^AI\b/ }).click()
  await showAiAdvanced(window)
  await expect(dialog.getByText('Default terminal profile', { exact: true })).toBeVisible()
  return dialog
}

async function closeSettings(window: Page): Promise<void> {
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(window.getByRole('dialog')).toBeHidden()
}

const profileSelect = (scope: Locator) =>
  scope.getByText('Default terminal profile', { exact: true }).locator('xpath=ancestor::*[.//button][1]').getByRole('button').first()

async function chooseProfile(window: Page, configDir: string, option: RegExp, id: string | undefined) {
  const settings = await openAiSettings(window)
  await profileSelect(settings).click()
  await window.getByRole('button', { name: option }).click()
  await expect.poll(() => JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).defaultTerminalProfile).toBe(id)
  await closeSettings(window)
}

async function useExecuteMode(window: Page) {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

/** Asks the agent to run COMMAND and returns the bash tool's result the model received. */
async function runAgentCommand(window: Page): Promise<string> {
  const before = llm.requests.length
  await sendPrompt(window, 'Which shell runs your commands?')
  // Execute still asks in a folder the user has not trusted (#15): allow the command.
  const allow = window.getByRole('button', { name: 'Yes', exact: true }).filter({ visible: true }).first()
  const toolResult = transcriptMessage(window, /^Tool result:/)
  await expect(allow.or(toolResult)).toBeVisible({ timeout: 90_000 })
  if (await allow.isVisible()) await allow.click()
  await expect(toolResult).toBeVisible({ timeout: 90_000 })
  const toolMessage = llm.requests.slice(before)
    .flatMap(r => (Array.isArray(r.body?.messages) ? r.body.messages : []))
    .find((m: any) => m?.role === 'tool')
  return messageText(toolMessage)
}

/** The agent request of the latest run (it carries the system prompt and the tools). */
function lastAgentRequest(): any {
  return [...llm.requests].reverse().find(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0)?.body
}

const systemPrompt = (body: any) => messageText((body?.messages ?? []).find((m: any) => m?.role === 'system'))
const bashTool = (body: any) => (body?.tools ?? []).find((t: any) => (t?.function?.name ?? t?.name) === 'bash')

async function openTerminalShell(window: Page): Promise<string> {
  await window.getByRole('button', { name: 'Terminal', exact: true }).click()
  const panel = window.locator('[data-terminal]')
  await expect(panel).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  const sessionId = await panel.getAttribute('data-terminal-session')
  const info = await window.evaluate((id) => (globalThis as unknown as AppWindow).electronAPI.terminal.getOutput(id!), sessionId)
  return info!.shell
}

test('KR-43: agent commands and new terminals use the default terminal profile from Settings', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Say hello please')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })

  // Settings lists the installed shells; Automatic is the default.
  const settings = await openAiSettings(window)
  await expect(profileSelect(settings)).toHaveText(/Automatic/)
  await profileSelect(settings).click()
  for (const name of WINDOWS ? [/^Windows PowerShell/, /^Command Prompt/] : [/^bash/, /^sh/]) {
    await expect(window.getByRole('button', { name })).toBeVisible()
  }
  await window.keyboard.press('Escape')
  await closeSettings(window)

  // Choose the profile; a new chat's agent commands run in it.
  await chooseProfile(window, profile.configDir, new RegExp(`^${PROFILE.label}`), PROFILE.id)
  await startNewSession(window)
  await useExecuteMode(window)
  const result = await runAgentCommand(window)
  expect(result).toMatch(IN_PROFILE)
  // The agent is told which shell it is writing for, and the tool says so too.
  const body = lastAgentRequest()
  expect(systemPrompt(body)).toContain(`The user's default terminal profile is **${PROFILE.label}**`)
  expect(JSON.stringify(bashTool(body))).toContain(`Execute a ${PROFILE.label} command (the user's default terminal profile)`)

  // A new terminal starts the profile's shell.
  const shell = await openTerminalShell(window)
  expect(shell.toLowerCase()).toMatch(WINDOWS ? /cmd\.exe$/ : /\/sh$/)

  // Back to Automatic: a new chat runs bash (PowerShell/Git Bash setup on Windows) again.
  await chooseProfile(window, profile.configDir, /^Automatic/, undefined)
  await startNewSession(window)
  await useExecuteMode(window)
  expect(await runAgentCommand(window)).toMatch(IN_AUTOMATIC)
  expect(systemPrompt(lastAgentRequest())).not.toContain("The user's default terminal profile is")

  expect(pageErrors).toEqual([])
})
