/**
 * Code editor beside the chat (issue #18, E2-1).
 *
 * Covers KR-09 (editor with highlighting, line numbers, folding, tabs, split, save),
 * KR-26 (send an editor selection to chat with Cmd/Ctrl+L and Cmd/Ctrl+Shift+L),
 * KR-58 (`#code`), KR-60 (`#current`) and KR-40 (chat in an editor tab with a live status dot).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { agentTurnRequests, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { findSessionDirs } from './support/session-dirs'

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

  // Folding: fold the function body and its lines disappear. The editor's keys, as in VS Code: Ctrl+Shift+[ and ],
  // and on macOS Cmd+Option+[ and ] (Cmd+Shift+[ there is the previous tab)
  const FOLD = process.platform === 'darwin' ? 'Meta+Alt' : 'Control+Shift'
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press(`${FOLD}+BracketLeft`)
  await expect.poll(() => editorText(window)).not.toContain('return greeting')
  await window.keyboard.press(`${FOLD}+BracketRight`)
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
  // So does one made while the editor was closed.
  const toggleEditor = window.getByRole('button', { name: 'Toggle editor' })
  await toggleEditor.click()
  await expect(workbench).toBeHidden()
  writeFileSync(filePath, SAMPLE.replace('answer = 42', 'answer = 44'))
  await toggleEditor.click()
  await expect.poll(() => editorText(window)).toContain('answer = 44')

  // Split view: the same file in a second group.
  await workbench.getByRole('button', { name: 'Split editor right' }).click()
  await expect(workbench.getByTestId('workbench-group')).toHaveCount(2)
  await expect.poll(() => editorText(window, 1)).toContain('answer = 44')
  // The keyboard closes a tab with Delete.
  await workbench.getByTestId('workbench-group').nth(1).getByRole('tab', { name: /sample\.ts/ }).focus()
  await window.keyboard.press('Delete')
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
  // The agent's turn: the next-message suggestion asked beside it quotes the same words, cut short
  await expect.poll(() => agentTurnRequests(llm.requests, '<context provider="code"').length).toBeGreaterThan(0)
  const codeRequest = agentTurnRequests(llm.requests, 'What does this do?').pop()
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
  await expect.poll(() => agentTurnRequests(llm.requests, 'provider="current"').length).toBeGreaterThan(0)
  const tokenText = lastUserText(agentTurnRequests(llm.requests, 'provider="current"').pop()!.body)
  expect(tokenText).toContain('export function greet')
  expect(tokenText).toMatch(/<context provider="code"[^>]*lines="6"/)
  expect(tokenText).toContain('export const answer = 44')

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

test('unsaved edits survive a change on disk, a dirty tab asks before closing, binary files are refused (KR-09 corner cases)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  const [sessionDir] = findSessionDirs(profile.configDir)
  const filePath = join(sessionDir!, 'notes.ts')
  writeFileSync(filePath, 'export const source = "disk"\n')
  writeFileSync(join(sessionDir!, 'blob.txt'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x0d, 0xff, 0x00, 0x10]))

  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('notes.ts', { exact: true }).click()
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  await expect.poll(() => editorText(window)).toContain('source = "disk"')

  // Unsaved edit, then the file changes on disk: the edit is kept and the user decides
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press(`${MOD}+End`)
  await window.keyboard.type('// mine')
  await expect(workbench.getByTestId('tab-dirty')).toBeVisible()
  writeFileSync(filePath, 'export const source = "agent"\n')
  await expect(workbench.getByText('This file changed on disk while you had unsaved edits.')).toBeVisible()
  await expect.poll(() => editorText(window)).toContain('// mine')

  // "Keep my version" writes the user's text over the disk change
  await workbench.getByRole('button', { name: 'Keep my version' }).click()
  await expect.poll(() => readFileSync(filePath, 'utf-8')).toContain('// mine')
  await expect(workbench.getByText('This file changed on disk while you had unsaved edits.')).toBeHidden()
  await expect(workbench.getByTestId('tab-dirty')).toBeHidden()

  // Again, but "Reload from disk" takes the disk version and drops the edit
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press(`${MOD}+End`)
  await window.keyboard.type(' and more')
  await expect(workbench.getByTestId('tab-dirty')).toBeVisible()
  writeFileSync(filePath, 'export const source = "agent again"\n')
  await workbench.getByRole('button', { name: 'Reload from disk' }).click()
  await expect.poll(() => editorText(window)).toContain('source = "agent again"')
  await expect.poll(() => editorText(window)).not.toContain('and more')
  await expect(workbench.getByTestId('tab-dirty')).toBeHidden()

  // A save, and typing on at once: the save is the editor's own, so no change on disk is reported
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press(`${MOD}+End`)
  await window.keyboard.type('// saved')
  await window.keyboard.press(`${MOD}+s`)
  await expect.poll(() => readFileSync(filePath, 'utf-8')).toContain('// saved')
  await window.keyboard.type(' and typed on')
  await window.waitForTimeout(1_000)
  await expect(workbench.getByText('This file changed on disk while you had unsaved edits.')).toBeHidden()
  await expect.poll(() => editorText(window)).toContain('// saved and typed on')
  await window.keyboard.press(`${MOD}+s`)
  await expect(workbench.getByTestId('tab-dirty')).toBeHidden()

  // Closing a tab with unsaved edits asks first; cancelling keeps it, confirming closes without saving
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press(`${MOD}+End`)
  await window.keyboard.type('// never saved')
  await expect(workbench.getByTestId('tab-dirty')).toBeVisible()
  const confirm = window.getByTestId('confirm-dialog')
  await workbench.getByRole('tab', { name: /notes\.ts/ }).focus()
  await window.keyboard.press('Delete')
  await expect(confirm).toContainText('Discard unsaved changes to notes.ts?')
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(workbench.getByRole('tab', { name: /notes\.ts/ })).toBeVisible()
  await workbench.getByRole('tab', { name: /notes\.ts/ }).focus()
  await window.keyboard.press('Delete')
  await confirm.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(workbench.getByRole('tab', { name: /notes\.ts/ })).toHaveCount(0)
  expect(readFileSync(filePath, 'utf-8')).not.toContain('never saved')

  // A text-named file with binary content opens as a notice, never as garbage text that could be saved back
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('blob.txt', { exact: true }).click()
  await window.keyboard.press('Escape')
  await expect(window.getByText("This file is binary and can't be shown in the editor.")).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('a file in an older character set keeps it; a character it has not is refused in words, and the notice goes with the save that works', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })
  const [sessionDir] = findSessionDirs(profile.configDir)
  const german = join(sessionDir!, 'fahrt.properties')
  writeFileSync(german, Buffer.from('fahrt.preis=5,00 \u0080 f\u00fcr Versp\u00e4tung\n', 'latin1'))
  // "　ファイル　遅延": its full-width spaces end in 0x40, the space of a mainframe file
  const japanese = [0x81, 0x40, 0x83, 0x74, 0x83, 0x40, 0x83, 0x43, 0x83, 0x8b, 0x81, 0x40, 0x92, 0x78, 0x89, 0x84, 0x0a]
  writeFileSync(join(sessionDir!, 'chien.txt'), Buffer.from([...japanese, ...japanese]))
  const open = async (name: string) => {
    await window.getByRole('button', { name: 'Session info' }).click()
    await window.getByText(name, { exact: true }).click()
    await window.keyboard.press('Escape')
  }

  await open('chien.txt')
  await expect.poll(() => editorText(window)).toContain('ファイル　遅延')
  await expect(window.getByText('Shift JIS', { exact: true })).toBeVisible()

  await open('fahrt.properties')
  const workbench = window.getByTestId('workbench')
  await expect.poll(() => editorText(window)).toContain('5,00 € für Verspätung')
  // The empty line at the end, by the mouse: on a Mac, Cmd+Down right after a click moved nothing ("Verspäzusatz=Größetung", run 53134048404)
  await workbench.locator('.view-line').last().click()
  await expect(window.getByText('Ln 2, Col 1', { exact: true })).toBeVisible()
  await window.keyboard.type('zusatz=Größe✓')
  await window.keyboard.press(`${MOD}+s`)
  const refused = window.getByText('Not saved: this file is in Windows-1252, which has no ✓. Take the characters out, or change the file to UTF-8 first.')
  await expect(refused).toBeVisible()
  await window.keyboard.press(`${MOD}+s`)
  await expect(refused).toHaveCount(1)
  await window.keyboard.press('Backspace')
  await window.keyboard.press(`${MOD}+s`)
  await expect(refused).toHaveCount(0)
  await expect.poll(() => readFileSync(german, 'latin1')).toBe('fahrt.preis=5,00 \u0080 f\u00fcr Versp\u00e4tung\nzusatz=Gr\u00f6\u00dfe')

  // Replace leaves the file alone and says why, in place of asking whether to replace nothing
  await window.keyboard.press(`${MOD}+Shift+F`)
  const view = window.getByTestId('search-view')
  await view.getByTestId('search-query').fill('fahrt.preis')
  await view.getByRole('button', { name: 'Toggle replace' }).click()
  await view.getByTestId('search-replacement').fill('preis ✓')
  await expect(view.getByTestId('search-status')).toHaveText('1 result in 1 file')
  await view.getByRole('button', { name: 'Replace all' }).click()
  await expect(window.getByText("A file was left alone: its character set (Windows-1252) doesn't have a character of the replacement.")).toBeVisible()
  await expect(window.getByRole('dialog', { name: 'Replace in files' })).toHaveCount(0)
  await view.getByTestId('search-query').fill('no such words')
  await expect(view.getByTestId('search-status')).toHaveText('No results found.Files over 5 MB are not searched.')
  expect(pageErrors).toEqual([])
})

test('with more tabs than fit, the open tab is in view and the buttons beside the tabs keep one line (KR-09 corner cases)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  const [sessionDir] = findSessionDirs(profile.configDir)
  const names = ['a-file-with-a-rather-long-name.ts', 'b-file-with-a-rather-long-name.ts', 'c-file-with-a-rather-long-name.ts', 'd-file-with-a-rather-long-name.ts']
  for (const name of names) writeFileSync(join(sessionDir!, name), SAMPLE)

  const workbench = window.getByTestId('workbench')
  for (const name of names) {
    await window.getByRole('button', { name: 'Session info' }).click()
    await window.getByText(name, { exact: true }).last().click()
    await window.keyboard.press('Escape')
    // The strip does not hold all four: each newly opened one is scrolled into it
    await expect(workbench.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
    await expect(workbench.getByRole('tab', { name })).toBeInViewport({ ratio: 0.99 })
  }

  const closeOthers = await workbench.getByRole('button', { name: 'Close others' }).evaluate((button) => {
    const range = document.createRange()
    range.selectNodeContents(button)
    return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size
  })
  expect(closeOthers, 'lines of the "Close others" button').toBe(1)
  expect(pageErrors).toEqual([])
})
