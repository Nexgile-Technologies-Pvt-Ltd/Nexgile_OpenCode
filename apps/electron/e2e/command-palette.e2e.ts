/**
 * Command palette, Quick Open and Go to line (issue #23, E2-6: KR-14, KR-15).
 *
 * Cmd/Ctrl+Shift+P lists every action with its current shortcut (a user override included) and
 * runs the chosen one; only actions that can run where you are can be run. Cmd/Ctrl+P finds a
 * file in the session's folder (fuzzy, on the path) and opens it in the editor; `>` switches to
 * the commands, `:<line>[:<col>]` and Ctrl+G move the editor's cursor.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { findSessionDirs } from './support/session-dirs'
import { actions } from '@nexgile/app-ui/renderer/actions/definitions.ts'
import { isActionHidden } from '@nexgile/app-ui/renderer/actions/types.ts'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const MAC = process.platform === 'darwin'
const SCREENSHOTS = process.env.KR14_SCREENSHOTS

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.' })
})

test.afterEach(async () => {
  await llm.close()
})

const palette = (window: Page) => window.getByTestId('command-palette')
const paletteInput = (window: Page) => palette(window).getByRole('combobox')

/** Light or dark, from the class the theme puts on <html>. */
const themeMode = (window: Page) => window.evaluate(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'))

async function screenshot(window: Page, name: string): Promise<void> {
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, `kr14-${name}.png`) })
}

test('runs actions, opens files and goes to a line from the palette', async ({ launch, profile }) => {
  // A user shortcut for Toggle Theme: the palette shows it instead of the default.
  mkdirSync(profile.configDir, { recursive: true })
  writeFileSync(join(profile.configDir, 'keybindings.json'), '[\n  { "key": "mod+alt+t", "command": "app.toggleTheme" }\n]\n')

  const { app, window, pageErrors } = await launch()
  // A laptop-sized window (1280x680, as on a 1080p screen at 150%): line 42 is below the fold
  // when the file opens, so the editor has to scroll to it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 680))
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  // A long file in the session's folder, as the agent would leave it.
  const [sessionDir] = findSessionDirs(profile.configDir)
  expect(sessionDir).toBeTruthy()
  const lines = Array.from({ length: 300 }, (_, i) => `export const line${i + 1} = ${i + 1}`)
  writeFileSync(join(sessionDir!, 'kr14-target.ts'), `${lines.join('\n')}\n`)
  writeFileSync(join(sessionDir!, 'other-notes.md'), '# Notes\n')

  // ── Command palette ──
  await window.keyboard.press(`${MOD}+Shift+P`)
  await expect(paletteInput(window)).toBeFocused()
  await expect(paletteInput(window)).toHaveValue('>')
  const commands = palette(window).getByRole('listbox', { name: 'Commands' })
  await expect(commands).toBeVisible()
  // Every action of the registry is listed, but for those of a part that is not here: All work comes with a sign-in to the cloud.
  const here = Object.values(actions).filter(action => !isActionHidden(action, { threads: true, allWork: false }))
  expect(here.length).toBeLessThan(Object.keys(actions).length)
  await expect(commands.getByRole('option')).toHaveCount(here.length)
  // One that can't run here (a single panel) is listed but disabled.
  await expect(commands.locator('[data-action-id="panel.focusNext"]')).toHaveAttribute('aria-disabled', 'true')
  await screenshot(window, 'commands')

  await window.keyboard.type('toggle theme')
  const first = commands.getByRole('option').first()
  await expect(first).toHaveAttribute('data-action-id', 'app.toggleTheme')
  await expect(first).toHaveAttribute('aria-selected', 'true')
  // The user's shortcut, as keycaps.
  const keys = await first.getByTestId('command-shortcut').locator('kbd').allInnerTexts()
  expect(keys).toEqual(MAC ? ['⌘', '⌥', 'T'] : ['Ctrl', 'Alt', 'T'])
  await screenshot(window, 'commands-filtered')
  const before = await themeMode(window)
  await window.keyboard.press('Enter')
  await expect(palette(window)).toBeHidden()
  await expect.poll(() => themeMode(window)).not.toBe(before)

  // ── Go to line with no editor open ──
  await window.keyboard.press('Control+g')
  await expect(paletteInput(window)).toBeFocused()
  await expect(paletteInput(window)).toHaveValue(':')
  await expect(palette(window).getByRole('status')).toHaveText('Open a file in the editor to go to a line.')
  await window.keyboard.press('Escape')
  await expect(palette(window)).toBeHidden()

  // ── Quick Open ──
  await window.keyboard.press(`${MOD}+P`)
  await expect(paletteInput(window)).toBeFocused()
  await expect(paletteInput(window)).toHaveValue('')
  const files = palette(window).getByRole('listbox', { name: 'Files' })
  await expect(files.getByRole('option', { name: /kr14-target\.ts/ })).toBeVisible()
  // `>` switches to the commands, deleting it back to the files.
  await window.keyboard.type('>')
  await expect(palette(window).getByRole('listbox', { name: 'Commands' })).toBeVisible()
  await window.keyboard.press('Backspace')
  await expect(files).toBeVisible()

  // Fuzzy on the path, and `:line` opens the file at that line.
  await window.keyboard.type('krtgt:42')
  await expect(files.getByRole('option').first()).toContainText('kr14-target.ts')
  await expect(files.getByRole('option', { name: /other-notes/ })).toHaveCount(0)
  await screenshot(window, 'quick-open')
  await window.keyboard.press('Enter')
  await expect(palette(window)).toBeHidden()
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: /kr14-target\.ts/ })).toHaveAttribute('aria-selected', 'true')
  const editor = workbench.getByTestId('workbench-code-editor')
  const activeLine = editor.locator('.line-numbers.active-line-number')
  await expect(activeLine).toHaveText('42')
  // The status bar's cursor agrees
  const cursor = window.getByTestId('status-bar-cursor')
  await expect(cursor).toHaveText('Ln 42, Col 1')
  await expect(editor.locator('.view-lines')).toContainText('export const line42 = 42')

  // ── Go to line (Ctrl+G) ──
  await window.keyboard.press('Control+g')
  await expect(paletteInput(window)).toBeFocused()
  await expect(paletteInput(window)).toHaveValue(':')
  await expect(palette(window).getByRole('status')).toHaveText('Type a line number between 1 and 301.')
  await window.keyboard.type('250')
  await expect(palette(window).getByRole('option')).toHaveText(/Go to line 250/)
  await screenshot(window, 'go-to-line')
  await window.keyboard.press('Enter')
  await expect(palette(window)).toBeHidden()
  await expect(activeLine).toHaveText('250')
  await expect(cursor).toHaveText('Ln 250, Col 1')
  await expect(activeLine).toBeVisible()
  await expect(editor.locator('.view-lines')).toContainText('export const line250 = 250')
  // The editor has focus at that line: typing lands there.
  await window.keyboard.press('Home')
  await window.keyboard.type('// here ')
  await expect(editor.locator('.view-lines')).toContainText('// here export const line250 = 250')

  // `:line:col` typed in Quick Open goes to a line in the open editor too.
  await window.keyboard.press(`${MOD}+P`)
  // Type only once the palette has the keyboard (the editor had it a moment ago)
  await expect(paletteInput(window)).toBeFocused()
  await expect(paletteInput(window)).toHaveValue('')
  await window.keyboard.type(':7:4')
  // The results follow the typing a moment later (the file list shows until then)
  await expect(palette(window).getByRole('listbox', { name: 'Go to Line' }).getByRole('option')).toHaveText(/Go to line 7, column 4/)
  await window.keyboard.press('Enter')
  await expect(activeLine).toHaveText('7')
  await expect(cursor).toHaveText('Ln 7, Col 4')
  await screenshot(window, 'after-go-to-line')

  expect(pageErrors).toEqual([])
})
