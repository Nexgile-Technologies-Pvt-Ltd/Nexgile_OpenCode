/**
 * Run and Debug (issue #22, KR-13): debug a Node and a Python script from the editor through the
 * Debug Adapter Protocol — a breakpoint set in the gutter, F5, the call stack, expandable
 * variables, stepping, and the program's output in the debug console.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { findSessionDirs } from './support/session-dirs'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const NODE_SCRIPT = [
  'function add(a, b) {',
  '  const pair = { a, b, nested: { deep: true } }',
  '  const total = a + b',
  '  return total',
  '}',
  "console.log('sum is', add(2, 3))",
  '',
].join('\n')

const PYTHON_SCRIPT = [
  'def add(a, b):',
  '    pair = {"a": a, "b": b, "nested": {"deep": True}}',
  '    total = a + b',
  '    return total',
  '',
  'print("sum is", add(2, 3))',
  '',
].join('\n')

function pythonWithDebugpy(): string | null {
  for (const python of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    try {
      execFileSync(python, ['-c', 'import debugpy'], { stdio: 'ignore' })
      return python
    } catch { /* not this one */ }
  }
  return null
}

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.' })
})

test.afterEach(async () => {
  await llm.close()
})

/** Optional screenshots for manual review (KR13_SCREENSHOTS=dir). */
async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.KR13_SCREENSHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await window.screenshot({ path: join(dir, `kr13-${name}.png`) })
}

/** Click the editor's glyph margin (left of the line numbers) on a line. */
async function clickGutter(window: Page, line: number): Promise<void> {
  const editor = window.getByTestId('workbench-code-editor').first()
  const lineNumber = editor.locator('.line-numbers', { hasText: new RegExp(`^${line}$`) })
  const lineBox = await lineNumber.boundingBox()
  const glyphBox = await editor.locator('.glyph-margin').first().boundingBox()
  if (!lineBox || !glyphBox) throw new Error('editor gutter not found')
  await window.mouse.click(glyphBox.x + glyphBox.width / 2, lineBox.y + lineBox.height / 2)
}

/** A variable's row (scopes and variables are buttons when they expand) */
const variable = (window: Page, name: string) =>
  window.getByTestId('debug-variables').locator(`[data-testid="debug-variable"][data-name="${name}"]`).first()

async function openScriptAndDebug(window: Page, profile: { configDir: string }, name: string, content: string) {
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  // The script, in this chat's folder (the one whose transcript has its prompt; an empty chat may still be on disk).
  const sessionDir = findSessionDirs(profile.configDir).find(dir => readFileSync(join(dir, 'session.jsonl'), 'utf-8').includes('Hello there'))
  expect(sessionDir).toBeTruthy()
  const scriptPath = join(sessionDir!, name)
  writeFileSync(scriptPath, content)

  // Open it in the editor from the session's files.
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText(name, { exact: true }).click()
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: new RegExp(name.replace('.', '\\.')) })).toHaveAttribute('aria-selected', 'true')
  await expect(workbench.locator('.view-lines')).toContainText('sum is')

  // Cmd/Ctrl+Shift+D shows Run and Debug in the editor's side panel.
  await window.keyboard.press(`${MOD}+Shift+D`)
  await expect(window.getByTestId('workbench-side-panel')).toHaveAttribute('data-side-view', 'debug')
  await expect(window.getByTestId('workbench-activity').getByRole('button', { name: 'Run and Debug' })).toHaveAttribute('aria-pressed', 'true')
  const view = window.getByTestId('debug-view')
  await expect(view).toBeVisible()
  await expect(view.getByRole('combobox', { name: 'Launch configuration' })).toContainText(`Run current file (${name})`)

  // A breakpoint on line 3, by clicking the gutter.
  await clickGutter(window, 3)
  await expect(workbench.locator('.nexgile-bp-glyph')).toHaveCount(1)
  await expect(view.getByTestId('debug-breakpoint')).toHaveText(new RegExp(`${name.replace('.', '\\.')}\\s*line 3`))

  // F5 starts debugging and stops on the breakpoint.
  await window.keyboard.press('F5')
  const status = view.getByTestId('debug-status')
  await expect(status).toHaveAttribute('data-status', 'stopped', { timeout: 60_000 })
  await expect(status).toHaveText('Paused on breakpoint')
  await expect(workbench.getByTestId('workbench-code-editor').first()).toHaveAttribute('data-debug-line', '3')
  await expect(workbench.locator('.nexgile-debug-line')).toHaveCount(1)
  // The call stack shows the function.
  const topFrame = view.getByTestId('debug-frame').first()
  await expect(topFrame).toContainText('add')
  await expect(topFrame).toContainText(`${name}:3`)
  await expect(topFrame).toHaveAttribute('aria-current', 'true')
  return { view, workbench, status, scriptPath }
}

test('debugs a Node script: breakpoint, call stack, variables, stepping and output', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const { view, workbench, status } = await openScriptAndDebug(window, profile, 'app.js', NODE_SCRIPT)

  // Variables: Local is open; `pair` expands into its properties, and `nested` into its own.
  await expect(variable(window, 'a')).toContainText('2')
  const pair = variable(window, 'pair')
  await expect(pair).toContainText('{a: 2, b: 3, nested: {…}}')
  await pair.getByRole('button', { name: /^pair/ }).click()
  await expect(pair.getByRole('button', { name: /^pair/ })).toHaveAttribute('aria-expanded', 'true')
  const nested = pair.locator('[data-testid="debug-variable"][data-name="nested"]')
  await nested.getByRole('button').first().click()
  await expect(nested.locator('[data-name="deep"]')).toContainText('true')
  await shot(window, 'node-stopped')

  // The debug console evaluates in the stopped frame.
  const evaluate = view.getByRole('textbox', { name: 'Evaluate expression' })
  await evaluate.fill('a * 10')
  await evaluate.press('Enter')
  await expect(view.getByTestId('debug-console-output')).toContainText('20')

  // F10 steps over: the stopped line moves to 4.
  await window.keyboard.press('F10')
  await expect(workbench.getByTestId('workbench-code-editor').first()).toHaveAttribute('data-debug-line', '4')
  await expect(status).toHaveText('Paused on step')
  await expect(variable(window, 'total')).toContainText('5')

  // F5 continues to the end; the output is in the debug console.
  await window.keyboard.press('F5')
  await expect(status).toHaveAttribute('data-status', 'terminated', { timeout: 30_000 })
  await expect(status).toHaveText('Program exited with code 0')
  await expect(view.getByTestId('debug-console-output')).toContainText('sum is 5')
  await expect(workbench.locator('.nexgile-debug-line')).toHaveCount(0)
  await shot(window, 'node-ended')

  // F9 toggles the breakpoint off on the cursor's line.
  await workbench.locator('.view-line').filter({ hasText: 'const total' }).click()
  await window.keyboard.press('F9')
  await expect(workbench.locator('.nexgile-bp-glyph')).toHaveCount(0)
  await expect(view.getByTestId('debug-breakpoint')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})

const python = pythonWithDebugpy()

test('debugs a Python script with debugpy: breakpoint, call stack, variables, stepping and output', async ({ launch, profile }) => {
  test.skip(!python, 'debugpy is not installed for python3 (pip install debugpy)')
  const { window, pageErrors } = await launch()
  const { view, workbench, status } = await openScriptAndDebug(window, profile, 'app.py', PYTHON_SCRIPT)

  // Variables: Locals is open; the dict `pair` expands, and so does its 'nested' entry.
  await expect(variable(window, 'a')).toContainText('2')
  const pair = variable(window, 'pair')
  await pair.getByRole('button', { name: /^pair/ }).click()
  const nested = pair.locator(`[data-testid="debug-variable"][data-name="'nested'"]`)
  await expect(nested).toBeVisible()
  await nested.getByRole('button').first().click()
  await expect(nested.locator(`[data-name="'deep'"]`)).toContainText('True')
  await shot(window, 'python-stopped')

  // F10 steps over: the stopped line moves to 4.
  await window.keyboard.press('F10')
  await expect(workbench.getByTestId('workbench-code-editor').first()).toHaveAttribute('data-debug-line', '4')
  await expect(variable(window, 'total')).toContainText('5')

  // F5 continues to the end; the output is in the debug console.
  await window.keyboard.press('F5')
  await expect(status).toHaveAttribute('data-status', 'terminated', { timeout: 30_000 })
  await expect(view.getByTestId('debug-console-output')).toContainText('sum is 5')
  await shot(window, 'python-ended')

  expect(pageErrors).toEqual([])
})
