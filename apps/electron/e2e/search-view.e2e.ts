/**
 * Search view (issue #20, E2-3): KR-11, find and replace in the files of the session's folder.
 *
 * Search with match case / whole word / regex / include globs, .gitignore respected; a result
 * opens the file at its line; replace one match, all matches in a file, and all results, with
 * a preview to confirm, leaving files with unsaved edits in the editor alone and refreshing
 * open editors.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { findSessionDirs } from './support/session-dirs'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const FILES: Record<string, string> = {
  'src/util.ts': 'export function greet(name: string): string {\n  return `Hello, ${name}`\n}\n\nexport const greeting = \'hi\'\n',
  'src/app.ts': 'import { greet } from \'./util\'\n\nexport function main(): void {\n  console.log(greet(\'world\'))\n}\n',
  'src/extra.ts': 'greet(\'again\')\r\n',
  'notes.md': '# Notes\n\nGreet people politely.\nThe greeter greets.\n',
  // Ignored by .gitignore: never in the results
  'build/out.ts': 'greet()\n',
  '.gitignore': 'build/\n',
}

/** Text of the visible lines of the first code editor (Monaco renders nbsp for spaces). */
async function editorText(window: Page): Promise<string> {
  return ((await window.getByTestId('workbench-code-editor').first().locator('.view-lines').innerText()) ?? '').replace(/ /g, ' ')
}

async function expectNoAxeViolations(window: Page, include: string): Promise<void> {
  await window.waitForTimeout(300)
  const violations = (await scanAccessibility(window, include)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
}

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.' })
})

test.afterEach(async () => {
  await llm.close()
})

test('finds and replaces text in the session folder', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  const [sessionDir] = findSessionDirs(profile.configDir)
  expect(sessionDir).toBeTruthy()
  const file = (rel: string) => join(sessionDir!, rel)
  for (const [rel, content] of Object.entries(FILES)) {
    mkdirSync(join(file(rel), '..'), { recursive: true })
    writeFileSync(file(rel), content)
  }

  // Cmd/Ctrl+Shift+F opens the Search view with its input focused.
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.press(`${MOD}+Shift+F`)
  const view = window.getByTestId('search-view')
  await expect(view).toBeVisible()
  const queryInput = view.getByTestId('search-query')
  await expect(queryInput).toBeFocused()
  // Its icon closes the view, and opens it with the input focused again
  const icon = window.locator('button[data-side-view="search"]')
  await icon.click()
  await expect(view).toBeHidden()
  await icon.click()
  await expect(queryInput).toBeFocused()
  const status = view.getByTestId('search-status')

  // Case-insensitive by default; build/ is ignored by .gitignore, session.jsonl is not searched.
  await queryInput.fill('greet')
  await expect(status).toHaveText('8 results in 4 files')
  await expect(view.getByTestId('search-file')).toHaveText([/^notes\.md/, /^app\.ts\s*src/, /^extra\.ts/, /^util\.ts/])
  await window.screenshot({ path: '/tmp/claude-0/kr11-search-results.png' })

  const matchCase = view.getByRole('button', { name: 'Match case' })
  const wholeWord = view.getByRole('button', { name: 'Match whole word' })
  const regex = view.getByRole('button', { name: 'Use regular expression' })
  await matchCase.click()
  await expect(matchCase).toHaveAttribute('aria-pressed', 'true')
  await expect(status).toHaveText('7 results in 4 files')
  await wholeWord.click()
  await expect(status).toHaveText('4 results in 3 files')
  await matchCase.click()
  await expect(status).toHaveText('5 results in 4 files')
  await wholeWord.click()
  await regex.click()
  await queryInput.fill('greet(er|s)\\b')
  await expect(status).toHaveText('2 results in 1 file')
  await queryInput.fill('greet(')
  await expect(status).toContainText('Not a valid regular expression: unclosed')
  await regex.click()
  await expect(status).toHaveText('3 results in 3 files')

  // Include / exclude globs (relative to the folder).
  await queryInput.fill('greet')
  await view.getByRole('button', { name: 'Toggle search details' }).click()
  await view.getByLabel('Files to include').fill('src')
  await expect(status).toHaveText('5 results in 3 files')
  await view.getByLabel('Files to exclude').fill('extra.ts, util.ts')
  await expect(status).toHaveText('2 results in 1 file')
  await view.getByLabel('Files to include').fill('')
  await view.getByLabel('Files to exclude').fill('*.md')
  await expect(status).toHaveText('5 results in 3 files')
  await view.getByLabel('Files to exclude').fill('')

  // Whole-word, case-sensitive `greet` for the rest: util.ts:1, app.ts:1 and 4, extra.ts:1.
  await matchCase.click()
  await wholeWord.click()
  await expect(status).toHaveText('4 results in 3 files')

  // Selecting a result opens the file at that line.
  const workbench = window.getByTestId('workbench')
  await view.getByTestId('search-match').filter({ hasText: 'console.log' }).click()
  await expect(workbench.getByRole('tab', { name: /app\.ts/ })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => editorText(window)).toContain('console.log(greet')
  await expect(workbench.locator('.active-line-number')).toHaveText('4')
  await expect(workbench.locator('.selected-text').first()).toBeVisible()
  await window.screenshot({ path: '/tmp/claude-0/kr11-search-open-at-line.png' })

  // Make app.ts dirty in the editor: replace must leave it alone.
  await workbench.locator('.view-lines').click()
  // The file's start: Ctrl+Home, on macOS Cmd+Up (Cmd+Home does nothing there)
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
  await window.keyboard.type('// draft')
  await window.keyboard.press('Enter')
  await expect(workbench.getByTestId('tab-dirty')).toBeVisible()

  // Replace with a preview of each match.
  await view.getByRole('button', { name: 'Toggle replace' }).click()
  await view.getByTestId('search-replacement').fill('welcome')
  const utilMatch = view.getByTestId('search-match').filter({ hasText: 'export function' })
  await expect(utilMatch.locator('del')).toHaveText('greet')
  await expect(utilMatch.locator('ins')).toHaveText('welcome')
  await expectNoAxeViolations(window, '[data-testid="search-view"]')
  await window.screenshot({ path: '/tmp/claude-0/kr11-search-replace-preview.png' })

  // Replace one match.
  await utilMatch.hover()
  await utilMatch.locator('..').getByTestId('search-replace-match').click()
  await expect.poll(() => readFileSync(file('src/util.ts'), 'utf8')).toBe(FILES['src/util.ts']!.replace('function greet', 'function welcome'))
  await expect(status).toHaveText('3 results in 2 files')

  // Open extra.ts (clean) so the editor's refresh after a replace can be checked.
  await view.getByTestId('search-match').filter({ hasText: 'again' }).click()
  await expect(workbench.getByRole('tab', { name: /extra\.ts/ })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => editorText(window)).toContain("greet('again')")

  // Replace all: a preview to confirm; app.ts has unsaved edits and is left alone.
  await view.getByRole('button', { name: 'Replace all' }).click()
  const dialog = window.getByRole('dialog', { name: 'Replace in files' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Replace 1 result in 1 file with “welcome”?')
  await expect(dialog).toContainText("- greet('again')")
  await expect(dialog).toContainText("+ welcome('again')")
  await expect(dialog).toContainText('A file with unsaved changes in the editor will be left alone.')
  await expectNoAxeViolations(window, '[role="dialog"]')
  await window.screenshot({ path: '/tmp/claude-0/kr11-search-replace-dialog.png' })
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click()
  await expect(dialog).toBeHidden()
  // CRLF kept
  await expect.poll(() => readFileSync(file('src/extra.ts'), 'utf8')).toBe("welcome('again')\r\n")
  expect(readFileSync(file('src/app.ts'), 'utf8')).toBe(FILES['src/app.ts'])
  // The open, clean editor shows the change.
  await expect.poll(() => editorText(window)).toContain("welcome('again')")
  await expect(status).toHaveText('2 results in 1 file')

  // Save app.ts, then replace all in that file from its row.
  await workbench.getByRole('tab', { name: /app\.ts/ }).click()
  await workbench.locator('.view-lines').click()
  await window.keyboard.press(`${MOD}+s`)
  await expect(workbench.getByTestId('tab-dirty')).toBeHidden()
  await view.getByRole('button', { name: 'Search again' }).click()
  const appRow = view.getByTestId('search-file').filter({ hasText: 'app.ts' })
  await appRow.hover()
  await appRow.locator('..').getByTestId('search-replace-file').click()
  await expect(dialog).toContainText('Replace 2 results in 1 file with “welcome”?')
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click()
  await expect.poll(() => readFileSync(file('src/app.ts'), 'utf8')).toBe(
    "// draft\nimport { welcome } from './util'\n\nexport function main(): void {\n  console.log(welcome('world'))\n}\n",
  )
  await expect.poll(() => editorText(window)).toContain("console.log(welcome('world'))")
  await expect(status).toHaveText('No results found.Files over 5 MB are not searched.')
  // A double click replaces once: the second press must not replace in the text that was just written. Both presses come
  // in one step here, because a fast machine draws the button switched off between two real ones
  const pressTwice = (button: Locator) => button.evaluate((element: HTMLElement) => { element.click(); element.click() })
  const notices = window.locator('[data-sonner-toast]')
  await view.getByTestId('search-replacement').fill('again and again')
  await view.getByTestId('search-query').fill('again')
  await expect(status).toHaveText('1 result in 1 file')
  // A warning stays until the person has had time to read it and has gone on, with a press or a key elsewhere (`toast-time.ts`)
  await expect(async () => {
    await view.getByTestId('search-query').press('End')
    await expect(notices).toHaveCount(0, { timeout: 500 })
  }).toPass({ timeout: 60_000 })
  await view.getByTestId('search-match').hover()
  await pressTwice(view.getByTestId('search-replace-match'))
  await expect(status).toHaveText('2 results in 1 file')
  expect(await notices.allInnerTexts()).toEqual(['Replaced 1 result in 1 file'])
  expect(readFileSync(file('src/extra.ts'), 'utf8')).toBe("welcome('again and again')\r\n")
  await expect(notices).toHaveCount(0)
  await view.getByRole('button', { name: 'Replace all' }).click()
  await pressTwice(dialog.getByRole('button', { name: 'Replace', exact: true }))
  await expect(status).toHaveText('4 results in 1 file')
  expect(await notices.allInnerTexts()).toEqual(['Replaced 2 results in 1 file'])
  expect(readFileSync(file('src/extra.ts'), 'utf8')).toBe("welcome('again and again and again and again')\r\n")

  // Ignored and untouched files
  expect(readFileSync(file('build/out.ts'), 'utf8')).toBe('greet()\n')
  expect(readFileSync(file('notes.md'), 'utf8')).toBe(FILES['notes.md'])

  expect(pageErrors).toEqual([])
})
