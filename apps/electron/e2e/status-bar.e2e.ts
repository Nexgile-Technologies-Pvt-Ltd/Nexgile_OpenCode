/**
 * Status bar (issue #24, E2-7): the focused session's git branch, the problems in the workspace
 * (opening the Problems view, #28), the agent's state and the editor's file and cursor (KR-16), and the sandbox and
 * network state agent commands run with (KR-132, from #11).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'

const REPLY = 'Hello from the fake model.'

/** Valid JSON on line 1, a missing comma (an error) on line 3 */
const BROKEN_JSON = '{\n  "name": "demo"\n  "version": 1\n}\n'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A repository on branch `main` with one commit, then a changed and a new file. */
function createRepository(home: string): string {
  const repo = join(home, 'project')
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.name', 'E2E Test')
  git(repo, 'config', 'user.email', 'e2e@example.com')
  writeFileSync(join(repo, 'README.md'), '# Project\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'chore: initial commit')
  writeFileSync(join(repo, 'README.md'), '# Project\n\nUsage: run it.\n')
  writeFileSync(join(repo, 'broken.json'), BROKEN_JSON)
  return repo
}

interface SandboxStatusLike { active: boolean; enabled: boolean; refusing: boolean; network: string }
type AppWindow = { electronAPI: { getSandboxStatus(): Promise<SandboxStatusLike | null> } }

const sandboxStatus = (window: Page) =>
  window.evaluate(() => (globalThis as unknown as AppWindow).electronAPI.getSandboxStatus())

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: body => (lastUserText(body).includes('slowly') && Array.isArray(body?.tools) ? { content: 'Done slowly.', delayMs: 4000 } : undefined),
  })
})

test.afterEach(async () => {
  await llm.close()
})

test('KR-16 / KR-132: shows branch, problems, agent state, file and cursor, and the sandbox state', async ({ launch, profile }) => {
  const repo = createRepository(profile.home)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)

  await expect(window.getByRole('contentinfo', { name: 'Status bar' })).toBeVisible()
  // (By test id: a modal dialog hides the rest of the window from the accessibility tree)
  const bar = window.getByTestId('status-bar')

  // Sandbox: off by default, so commands run on this computer
  const sandbox = bar.getByTestId('status-bar-sandbox')
  await expect(sandbox).toHaveAttribute('data-sandbox', 'off')
  await expect(sandbox).toHaveText('No sandbox')

  // Work in the repository: the folder picker returns it
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, repo)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByText('Choose Folder...').click()
  await expect(window.getByText('project', { exact: true }).first()).toBeVisible()
  await sendPrompt(window, 'Say hello please')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })

  // Branch with changes; it opens Source Control
  const branch = bar.getByTestId('status-bar-branch')
  await expect(branch).toHaveAttribute('data-branch', 'main', { timeout: 30_000 })
  await expect(branch).toHaveAttribute('data-changes', '2')
  await expect(branch).toHaveText(/main\*/)
  await branch.click()
  const pane = window.getByRole('region', { name: 'Source Control' })
  await expect(pane).toBeVisible()

  // A new branch shows up without reopening anything
  git(repo, 'checkout', '-q', '-b', 'feature/status')
  await window.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
  await expect(branch).toHaveAttribute('data-branch', 'feature/status', { timeout: 15_000 })

  // Agent state: idle after the reply, working during a turn, idle again after it
  const agent = bar.getByTestId('status-bar-agent')
  await expect(agent).toHaveAttribute('data-agent', 'idle')
  await expect(agent).toHaveText('Agent idle')
  await sendPrompt(window, 'Please answer slowly')
  await expect(agent).toHaveAttribute('data-agent', 'working')
  await expect(agent).toHaveText('Agent working')
  await expect(transcriptMessage(window, 'Done slowly.')).toBeVisible({ timeout: 60_000 })
  await expect(agent).toHaveAttribute('data-agent', 'idle')

  // Problems: none until a file with an error is open in the editor
  const problems = bar.getByTestId('status-bar-problems')
  await expect(problems).toHaveAttribute('data-errors', '0')
  await pane.getByRole('button', { name: 'Open broken.json' }).click()
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: /broken\.json/ })).toBeVisible()
  await expect(problems).not.toHaveAttribute('data-errors', '0', { timeout: 30_000 })

  // File, cursor and language of the editor
  await expect(bar.getByTestId('status-bar-file')).toHaveText('broken.json')
  await expect(bar.getByTestId('status-bar-language')).toHaveText('JSON')
  await expect(bar.getByTestId('status-bar-cursor')).toHaveText('Ln 1, Col 1')

  // The problems item opens the Problems view (#28), whose row jumps to the error
  await problems.click()
  const view = window.getByTestId('problems-view')
  await expect(view).toBeVisible()
  await expect(view.getByTestId('problems-file')).toContainText('broken.json')
  const first = view.getByTestId('problems-item').first()
  await expect(first).toContainText('[3, ')
  await first.click()
  await expect(bar.getByTestId('status-bar-cursor')).toHaveText(/^Ln 3, Col \d+$/)

  // Moving the cursor and selecting update the status bar
  await window.keyboard.press('Shift+End')
  await expect(bar.getByTestId('status-bar-cursor')).toHaveText(/^Ln 3, Col \d+ \(\d+ selected\)$/)

  // Fixing the file clears the problem
  await window.keyboard.press('Home')
  await window.keyboard.press('Home')
  await window.keyboard.press('ArrowUp')
  await window.keyboard.press('End')
  await window.keyboard.type(',')
  await expect(problems).toHaveAttribute('data-errors', '0', { timeout: 30_000 })
  await expect(problems).toHaveAttribute('data-warnings', '0')

  // Closing the editor hides the file part
  await window.keyboard.press('ControlOrMeta+E')
  await expect(workbench).toBeHidden()
  await expect(bar.getByTestId('status-bar-file')).toHaveCount(0)

  // Sandbox: the item opens Settings > App; turning the sandbox on and choosing Limited shows there
  await sandbox.click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('switch', { name: /^Run agent commands in a sandbox/ }).click()
  await dialog.getByRole('radio', { name: 'Limited' }).click()
  await expect.poll(async () => (await sandboxStatus(window))?.enabled).toBe(true)
  const status = (await sandboxStatus(window))!
  if (status.active) {
    // A sandbox exists on this computer (bubblewrap, Seatbelt or WSL2)
    await expect(sandbox).toHaveAttribute('data-sandbox', 'on')
    await expect(sandbox).toHaveAttribute('data-network', status.network)
    await expect(sandbox).toHaveText(`Sandbox · Network: ${status.network === 'limited' ? 'Limited' : 'Blocked'}`)
  } else {
    await expect(sandbox).toHaveAttribute('data-sandbox', status.refusing ? 'refusing' : 'unavailable')
  }
  await dialog.getByRole('switch', { name: /^Run agent commands in a sandbox/ }).click()
  await expect(sandbox).toHaveAttribute('data-sandbox', 'off')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toBeHidden()

  expect(pageErrors).toEqual([])
})
