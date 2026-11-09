/**
 * Code editor beside the chat (issue #18, E2-1).
 *
 * Covers KR-09 (editor with highlighting, line numbers, folding, tabs, split, save),
 * KR-26 (send an editor selection to chat with Cmd/Ctrl+L and Cmd/Ctrl+Shift+L),
 * KR-58 (`#code`), KR-60 (`#current`) and KR-40 (chat in an editor tab with a live status dot).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const SAMPLE = [
  'export function greet(name: string): string {',
  '  const greeting = `Hello, ${name}`',
  '  return greeting',
  '}',
  '',
  'export const answer = 42',
  '',
].join('\n')

/** Session data folders under the profile's config dir (each has a session.jsonl). */
function findSessionDirs(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch { return }
    if (entries.includes('session.jsonl')) found.push(dir)
    for (const entry of entries) {
      const full = join(dir, entry)
      try { if (statSync(full).isDirectory()) walk(full, depth + 1) } catch { /* ignore */ }
    }
  }
  walk(root, 0)
  return found
}

/** Text of the visible lines of the first editor showing `name` (Monaco renders nbsp for spaces). */
async function editorText(window: Page, nth = 0): Promise<string> {
  const lines = window.getByTestId('workbench-code-editor').nth(nth).locator('.view-lines')
  return ((await lines.innerText()) ?? '').replace(/ /g, ' ')
}

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Noted.',
    // Prompts containing "slowly" keep the stream open so the chat tab's dot shows "working".
    respond: (body) => (lastUserText(body).includes('slowly') && Array.isArray(body?.tools) ? { text: 'Done slowly.', delayMs: 4000 } : undefined),
  })
})

test.afterEach(async () => {
  await llm.close()
})

test('edits a session file in the editor and sends selections and files to chat', async ({ launch, profile }) => {
  const first = await launch()
  const { window } = first
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  // A file in the session's folder, as the agent or an attachment would leave it.
  const [sessionDir] = findSessionDirs(profile.configDir)
  expect(sessionDir).toBeTruthy()
  const filePath = join(sessionDir!, 'sample.ts')
  writeFileSync(filePath, SAMPLE)

  // Files open in the editor from the session file tree (KR-09).
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('sample.ts', { exact: true }).click()
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  await expect(workbench).toBeVisible()
  await expect(workbench.getByRole('tab', { name: /sample\.ts/ })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => editorText(window)).toContain('export function greet')

  // Syntax highlighting (tokens get theme classes) and line numbers.
  await expect(workbench.locator('.view-lines span[class*="mtk"]').first()).toBeVisible()
  await expect(workbench.locator('.line-numbers').first()).toBeVisible()

  // Folding: fold the function body and its lines disappear.
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press(`${MOD}+Shift+BracketLeft`)
  await expect.poll(() => editorText(window)).not.toContain('return greeting')
  await window.keyboard.press(`${MOD}+Shift+BracketRight`)
  await expect.poll(() => editorText(window)).toContain('return greeting')

  // Edit and save: the tab shows unsaved changes until saved, then the file on disk changes.
  await window.keyboard.press(`${MOD}+End`)
  await window.keyboard.type('// edited in Nexgile')
  await expect(workbench.getByTestId('tab-dirty')).toBeVisible()
  await window.keyboard.press(`${MOD}+s`)
  await expect(workbench.getByTestId('tab-dirty')).toBeHidden()
  await expect.poll(() => readFileSync(filePath, 'utf-8')).toContain('// edited in Nexgile')

  // A change on disk (e.g. by the agent) shows up in the open, unmodified editor.
  writeFileSync(filePath, SAMPLE.replace('answer = 42', 'answer = 43'))
  await expect.poll(() => editorText(window)).toContain('answer = 43')

  // Split view: the same file in a second group.
  await workbench.getByRole('button', { name: 'Split editor right' }).click()
  await expect(workbench.getByTestId('workbench-group')).toHaveCount(2)
  await expect.poll(() => editorText(window, 1)).toContain('answer = 43')
  await workbench.getByTestId('workbench-group').nth(1).getByRole('button', { name: 'Close tab' }).click()
  await expect(workbench.getByTestId('workbench-group')).toHaveCount(1)

  // Cmd/Ctrl+L adds the selection to the focused chat as a chip (KR-26).
  await workbench.locator('.view-line').nth(1).click()
  // Monaco's Home goes to the first non-blank character, a second Home to column 1.
  await window.keyboard.press('Home')
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+ArrowDown')
  await window.keyboard.press('Shift+ArrowDown')
  await window.keyboard.press(`${MOD}+l`)
  const chip = window.getByTestId('chat-context-chip')
  await expect(chip).toHaveText(/sample\.ts:2-3/)
  await window.keyboard.type('What does this do?')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(chip).toHaveCount(0)
  await expect.poll(() => llm.requests.some(r => r.body?.stream && lastUserText(r.body).includes('<context provider="code"'))).toBe(true)
  const codeRequest = llm.requests.filter(r => r.body?.stream && lastUserText(r.body).includes('What does this do?')).pop()
  const codeText = lastUserText(codeRequest!.body)
  expect(codeText).toContain('lines="2-3"')
  expect(codeText).toContain('const greeting = `Hello, ${name}`')
  expect(codeText).toContain('return greeting')
  expect(codeText).not.toContain('export const answer')
  // The transcript shows the compact label, not the raw block.
  await expect(window.getByText('sample.ts:2-3').first()).toBeVisible()

  // `#current` attaches the whole active file (KR-60); `#code` the selection (KR-58).
  await workbench.locator('.view-line').nth(5).click()
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+End')
  await sendPrompt(window, 'Review #current and explain #code ')
  await expect.poll(() => llm.requests.some(r => r.body?.stream && lastUserText(r.body).includes('provider="current"'))).toBe(true)
  const tokenText = lastUserText(llm.requests.filter(r => r.body?.stream && lastUserText(r.body).includes('provider="current"')).pop()!.body)
  expect(tokenText).toContain('export function greet')
  expect(tokenText).toMatch(/<context provider="code"[^>]*lines="6"/)
  expect(tokenText).toContain('export const answer = 43')

  // Cmd/Ctrl+Shift+L starts a new chat with the selection attached (KR-26).
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+End')
  await window.keyboard.press(`${MOD}+Shift+l`)
  await expect(window.getByTestId('chat-context-chip')).toHaveText(/sample\.ts:1/)
  await expect(window.locator('[data-session-id] > button')).toHaveCount(2)

  // Chat in an editor tab with a live status dot (KR-40).
  await window.locator('[data-session-id] > button').nth(1).click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Open in' }).hover()
  await window.getByRole('menuitem', { name: 'Editor tab' }).click()
  const chatTab = workbench.getByRole('tab').filter({ has: window.getByTestId('chat-tab-status') })
  await expect(chatTab).toHaveAttribute('aria-selected', 'true')
  const chatPane = workbench.getByTestId('workbench-chat-tab')
  await expect(transcriptMessage(chatPane, 'Hello there')).toBeVisible()
  await chatPane.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Please answer slowly')
  await chatPane.getByRole('button', { name: 'Send message' }).click()
  await expect(chatTab.getByTestId('chat-tab-status')).toHaveAttribute('data-status', 'working')
  await expect(chatTab.getByTestId('chat-tab-status')).not.toHaveAttribute('data-status', 'working', { timeout: 30_000 })
  await expect(transcriptMessage(chatPane, 'Done slowly.')).toBeVisible()

  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // The editor layout (open tabs) survives a restart.
  const second = await launch()
  const reopened = second.window.getByTestId('workbench')
  await expect(reopened.getByRole('tab', { name: /sample\.ts/ })).toBeVisible()
  await expect(reopened.getByRole('tab').filter({ has: second.window.getByTestId('chat-tab-status') })).toBeVisible()
  expect(second.pageErrors).toEqual([])
})
