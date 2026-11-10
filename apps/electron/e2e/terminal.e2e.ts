/**
 * Integrated terminal (#29): each session has a PTY terminal (node-pty + xterm.js) that starts in
 * the session's folder, and `#terminal` adds its recent output to the prompt (Kiro KR-55).
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'

const REPLY = 'Hello from the fake model.'

/** A command whose output differs from its own text, so seeing the output proves the shell ran it. */
const COMMAND = process.platform === 'win32'
  ? 'Write-Output ("nexgile-" + (6*7))'
  : 'echo "nexgile-$((6*7))"'
const OUTPUT = 'nexgile-42'

/** The slice of the app's preload API this test calls (the e2e project doesn't see the app's types) */
interface AppApi {
  terminal: { getOutput(sessionId: string): Promise<{ cwd: string; text: string } | null> }
  getSessions(): Promise<Array<{ id: string; workingDirectory?: string; sessionFolderPath?: string }>>
}
type AppWindow = { electronAPI: AppApi }

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

const composer = (window: Page) => window.locator('[contenteditable="true"]').first()

/** Text currently drawn in the terminal view (xterm's DOM renderer rows) */
const terminalText = (window: Page) => window.locator('[data-terminal] .xterm-rows')

/** Last path segment (either separator) */
const folderName = (path: string) => path.split(/[\\/]+/).filter(Boolean).pop() ?? path

test('opens a terminal in the session folder, runs commands, and adds its output with #terminal', async ({ launch, profile }) => {
  // A fresh home: keep zsh (macOS) from starting its first-run wizard.
  mkdirSync(profile.home, { recursive: true })
  writeFileSync(join(profile.home, '.zshrc'), '')

  const running = await launch()
  const { window } = running
  await setUpFakeModel(window, llm)

  // A session to attach the terminal to
  await sendPrompt(window, 'Say hello please')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })

  // Title bar button opens the session's terminal under the transcript
  await window.getByRole('button', { name: 'Terminal', exact: true }).click()
  const panel = window.locator('[data-terminal]')
  await expect(panel).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  const sessionId = await panel.getAttribute('data-terminal-session')
  expect(sessionId).toBeTruthy()

  // The shell starts in the session's folder (its working directory, else the session folder)
  const info = await window.evaluate((id) => (globalThis as unknown as AppWindow).electronAPI.terminal.getOutput(id!), sessionId)
  expect(info).not.toBeNull()
  expect(existsSync(info!.cwd) && statSync(info!.cwd).isDirectory()).toBe(true)
  const session = await window.evaluate(async (id) => {
    const sessions = await (globalThis as unknown as AppWindow).electronAPI.getSessions()
    return sessions.find(s => s.id === id) ?? null
  }, sessionId)
  const expectedCwd = session?.workingDirectory && existsSync(session.workingDirectory)
    ? session.workingDirectory
    : session?.sessionFolderPath
  expect(expectedCwd).toBeTruthy()
  expect(info!.cwd.toLowerCase()).toBe(expectedCwd!.toLowerCase())

  // Type a command into the shell; its output shows in the view
  await panel.locator('.xterm').click()
  await window.keyboard.type(COMMAND)
  await window.keyboard.press('Enter')
  await expect(terminalText(window)).toContainText(OUTPUT, { timeout: 30_000 })

  // Ctrl+` hides the panel; the shell keeps running and its screen comes back on reopen
  await panel.locator('.xterm').click()
  await window.keyboard.press('Control+Backquote')
  await expect(panel).toHaveCount(0)
  await window.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(window.locator('[data-terminal]')).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  await expect(terminalText(window)).toContainText(OUTPUT)

  // #terminal: the # menu offers it, and the sent prompt carries the terminal's output
  await composer(window).click()
  await window.keyboard.type('#termi')
  await expect(window.getByRole('option').filter({ hasText: 'terminal' })).toBeVisible()
  await window.keyboard.press('Enter')
  await expect(composer(window)).toHaveText(/^#terminal\s*$/)
  await window.keyboard.type('what did the last command print?')
  const requestsBefore = llm.requests.length
  await window.getByRole('button', { name: 'Send message' }).click()

  const terminalRequest = () => llm.requests.slice(requestsBefore)
    .find(r => r.body?.stream === true && lastUserText(r.body).includes('<context provider="terminal"'))
  await expect.poll(() => !!terminalRequest(), { timeout: 90_000 }).toBe(true)
  const prompt = lastUserText(terminalRequest()!.body)
  expect(prompt).toContain(OUTPUT)
  expect(prompt).toContain(`cwd="${info!.cwd}"`)
  expect(prompt).toContain('status="running"')
  expect(prompt).toContain('what did the last command print?')

  // The transcript shows a compact chip for the terminal, not the raw block
  await expect(window.getByText(`terminal · ${folderName(info!.cwd)}`).first()).toBeVisible()
  await expect(window.getByRole('paragraph').filter({ hasText: '<context provider="terminal"' })).toHaveCount(0)

  expect(running.pageErrors).toEqual([])
})

test('a shell that exits says so, and Enter starts a new one in the same folder (KR-55 corner case)', async ({ launch, profile }) => {
  mkdirSync(profile.home, { recursive: true })
  writeFileSync(join(profile.home, '.zshrc'), '')
  const running = await launch()
  const { window } = running
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Say hello please')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })

  await window.getByRole('button', { name: 'Terminal', exact: true }).click()
  const panel = window.locator('[data-terminal]')
  await expect(panel).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  const sessionId = await panel.getAttribute('data-terminal-session')
  const before = await window.evaluate((id) => (globalThis as unknown as AppWindow).electronAPI.terminal.getOutput(id!), sessionId)

  // The user ends the shell with a non-zero code
  await panel.locator('.xterm').click()
  await window.keyboard.type('exit 3')
  await window.keyboard.press('Enter')
  await expect(panel).toHaveAttribute('data-terminal-state', 'exited', { timeout: 30_000 })
  await expect(terminalText(window)).toContainText('Process exited with code 3')
  await expect(terminalText(window)).toContainText('press Enter to start a new shell')

  // Enter starts a new shell in the same folder, and it runs commands
  await panel.locator('.xterm').click()
  await window.keyboard.press('Enter')
  await expect(panel).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  const after = await window.evaluate((id) => (globalThis as unknown as AppWindow).electronAPI.terminal.getOutput(id!), sessionId)
  expect(after?.cwd).toBe(before?.cwd)
  await panel.locator('.xterm').click()
  await window.keyboard.type(COMMAND)
  await window.keyboard.press('Enter')
  await expect(terminalText(window)).toContainText(OUTPUT, { timeout: 30_000 })
  expect(running.pageErrors).toEqual([])
})
