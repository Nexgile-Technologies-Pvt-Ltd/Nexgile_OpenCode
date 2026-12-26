/**
 * Language servers, the Problems view and `#problems` (issue #28, KR-24 / KR-56): a real
 * TypeScript language server reports a type error in a file of the session's folder — a squiggle
 * in the editor, the count in the status bar, a row in the Problems view that jumps to it — and
 * fixing it clears all three. `#problems` sends the current problems to the model. With Pyright
 * installed, errors in Python files that aren't open are listed too.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { composer } from './support/setup'
import { findSessionDirs } from './support/session-dirs'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
/** A path inside a CSS attribute value (a backslash there escapes the next character: Windows paths need theirs doubled). */
const cssPath = (path: string) => path.replace(/\\/g, '\\\\')
const REPLY = 'Noted.'

const SOURCE = [
  '// Totals for the cart',
  'export function total(items: number[]): number {',
  '  return items.reduce((sum, item) => sum + item, 0)',
  '}',
  'const count: number = "three"',
  'export { count }',
  '',
].join('\n')
const TYPE_ERROR = "Type 'string' is not assignable to type 'number'."

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

/** Optional screenshots for manual review (KR24_SCREENSHOTS=dir), at the window's own scale. */
async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.KR24_SCREENSHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await window.screenshot({ path: join(dir, `kr24-${name}.png`), scale: 'css' })
}

/** A chat with a reply, then `files` written to its session folder; returns the folder. */
async function sessionWithFiles(window: Page, profile: { configDir: string }, files: Record<string, string>): Promise<string> {
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })
  const [sessionDir] = findSessionDirs(profile.configDir)
  expect(sessionDir).toBeTruthy()
  for (const [name, content] of Object.entries(files)) writeFileSync(join(sessionDir!, name), content)
  return sessionDir!
}

/** Open a file of the session's folder in the editor (from Session info). */
async function openSessionFile(window: Page, name: string, text: string): Promise<void> {
  // The file list may have been read before the file was written: reopen it until it shows
  await expect(async () => {
    await window.getByRole('button', { name: 'Session info' }).click()
    try {
      await window.getByText(name, { exact: true }).click({ timeout: 3_000 })
    } catch (error) {
      await window.keyboard.press('Escape')
      throw error
    }
  }).toPass({ timeout: 30_000 })
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: new RegExp(name.replace('.', '\\.')) })).toHaveAttribute('aria-selected', 'true')
  await expect(workbench.locator('.view-lines')).toContainText(text)
}

test('a TypeScript error: squiggle, status bar, Problems view, jump to it, fix it, and #problems', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const sessionDir = await sessionWithFiles(window, profile, { 'cart.ts': SOURCE })
  const file = join(sessionDir, 'cart.ts')
  const bar = window.getByTestId('status-bar')
  const problems = bar.getByTestId('status-bar-problems')
  await expect(problems).toHaveAttribute('data-errors', '0')

  await openSessionFile(window, 'cart.ts', 'Totals for the cart')
  const workbench = window.getByTestId('workbench')

  // The language server's error: a squiggle under `count` and one error in the status bar
  await expect(workbench.locator('.squiggly-error')).toHaveCount(1, { timeout: 90_000 })
  await expect(problems).toHaveAttribute('data-errors', '1')
  await expect(problems).toHaveAttribute('data-warnings', '0')
  await expect(problems).toHaveAccessibleName('Problems: 1 error, 0 warnings')
  // Hovering the squiggle shows the server's message
  // (the text layer is on top of the decoration, so point at it rather than hover the element)
  const squiggle = await workbench.locator('.squiggly-error').first().boundingBox()
  expect(squiggle).toBeTruthy()
  await window.mouse.move(squiggle!.x + squiggle!.width / 2, squiggle!.y + squiggle!.height / 2)
  await expect(window.locator('.monaco-hover').filter({ hasText: TYPE_ERROR }).first()).toBeVisible({ timeout: 15_000 })
  await shot(window, 'editor-squiggle')
  await window.mouse.move(5, 5)
  await expect(bar.getByTestId('status-bar-cursor')).toHaveText('Ln 1, Col 1')

  // Cmd/Ctrl+Shift+M shows the Problems view beside the editor
  await window.keyboard.press(`${MOD}+Shift+M`)
  await expect(window.getByTestId('workbench-side-panel')).toHaveAttribute('data-side-view', 'problems')
  await expect(window.getByTestId('workbench-activity').getByRole('button', { name: 'Problems' })).toHaveAttribute('aria-pressed', 'true')
  const view = window.getByTestId('problems-view')
  await expect(view.getByTestId('problems-status')).toHaveText('1 problem in 1 file')
  await expect(view.getByTestId('problems-servers-running')).toHaveText('Language servers: TypeScript')
  const fileRow = view.getByTestId('problems-file')
  await expect(fileRow).toHaveAttribute('data-path', file)
  await expect(fileRow).toContainText('cart.ts')
  const item = view.getByTestId('problems-item')
  await expect(item).toHaveCount(1)
  await expect(item).toHaveAttribute('data-severity', 'error')
  await expect(item).toContainText(TYPE_ERROR)
  await expect(item).toContainText('typescript 2322 · [5, 7]')
  await expect(item).toHaveAccessibleName(`Error: ${TYPE_ERROR} (typescript 2322, line 5, column 7)`)
  await shot(window, 'problems-view')

  // The view passes the accessibility scan
  await window.waitForTimeout(300)
  const violations = (await scanAccessibility(window, '[data-testid="problems-view"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])

  // Severity filters: hiding errors hides the row; showing them again brings it back
  await view.getByTestId('problems-filter-error').click()
  await expect(view.getByTestId('problems-filter-error')).toHaveAttribute('aria-pressed', 'false')
  await expect(item).toHaveCount(0)
  await expect(view.getByTestId('problems-status')).toHaveText('No problems match the filters.')
  await view.getByTestId('problems-filter-error').click()
  await expect(item).toHaveCount(1)
  // The text filter matches messages and file names
  await view.getByTestId('problems-filter').fill('nothing like this')
  await expect(item).toHaveCount(0)
  await view.getByTestId('problems-filter').fill('cart')
  await expect(item).toHaveCount(1)
  await view.getByTestId('problems-filter').fill('')

  // Clicking the problem moves the editor's cursor to it
  await item.click()
  await expect(bar.getByTestId('status-bar-cursor')).toHaveText('Ln 5, Col 7')

  // From the keyboard: back in the list, Enter on the row does the same
  // The start of the file: Ctrl+Home, on macOS Cmd+Up
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
  await expect(bar.getByTestId('status-bar-cursor')).toHaveText('Ln 1, Col 1')
  await fileRow.focus()
  await window.keyboard.press('ArrowDown')
  await expect(item).toBeFocused()
  await window.keyboard.press('Enter')
  await expect(bar.getByTestId('status-bar-cursor')).toHaveText('Ln 5, Col 7')

  // Fixing the error clears the squiggle, the count and the row
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+End')
  await window.keyboard.type('const count: number = 3')
  await expect(problems).toHaveAttribute('data-errors', '0', { timeout: 60_000 })
  await expect(workbench.locator('.squiggly-error')).toHaveCount(0)
  await expect(item).toHaveCount(0)
  await expect(view.getByTestId('problems-status')).toHaveText('No problems have been detected in the workspace.')

  // Breaking it again, then the status bar's item opens the view (here after hiding it)
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+End')
  await window.keyboard.type('const count: number = 3\ncount.toFixed(2).nope()')
  await expect(problems).toHaveAttribute('data-errors', '1', { timeout: 60_000 })
  await window.getByTestId('workbench-activity').getByRole('button', { name: 'Problems' }).click()
  await expect(window.getByTestId('workbench-side-panel')).toHaveCount(0)
  await problems.click()
  await expect(window.getByTestId('workbench-side-panel')).toHaveAttribute('data-side-view', 'problems')
  await expect(view.getByTestId('problems-item')).toContainText("Property 'nope' does not exist on type 'string'.")

  // #problems: the # menu offers it, with the live count
  await composer(window).click()
  await window.keyboard.type('Please fix #prob')
  const option = window.getByRole('option', { name: /problems/ })
  await expect(option).toBeVisible()
  await expect(option).toContainText('errors: 1, warnings: 0')
  await option.click()
  await window.keyboard.type(' in my code')
  await window.getByRole('button', { name: 'Send message' }).click()
  const chatRequest = () => llm.requests.find(r => r.body?.stream === true && lastUserText(r.body).includes('Please fix #problems'))
  await expect.poll(() => !!chatRequest(), { timeout: 60_000 }).toBe(true)

  // The model receives the problems as a context block; the transcript shows a chip
  const request = chatRequest()
  expect(request, 'the chat request').toBeDefined()
  const sent = lastUserText(request!.body)
  expect(sent).toContain(`<context provider="problems" root="${sessionDir}" errors="1" warnings="0" files="1">`)
  expect(sent).toContain("cart.ts:6:18 error TS2339 [typescript] Property 'nope' does not exist on type 'string'.")
  await expect(window.getByText('Problems (1)').first()).toBeVisible()

  expect(pageErrors).toEqual([])
})

function hasPyright(): boolean {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', ['pyright-langserver'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test('Python with Pyright: errors in files that are not open are listed too', async ({ launch, profile }) => {
  test.skip(!hasPyright(), 'pyright-langserver is not on PATH (pip install pyright)')
  const { window, pageErrors } = await launch()
  const sessionDir = await sessionWithFiles(window, profile, {
    'main.py': 'from helpers import double\n\nprint(double(2))\n',
    'helpers.py': 'def double(x: int) -> int:\n    return x * 2\n\n\nlimit: int = "ten"\n',
  })
  await openSessionFile(window, 'main.py', 'print(double(2))')

  await window.keyboard.press(`${MOD}+Shift+M`)
  const view = window.getByTestId('problems-view')
  // helpers.py is not open, but Pyright checks the whole folder
  const fileRow = view.locator(`[data-testid="problems-file"][data-path="${cssPath(join(sessionDir, 'helpers.py'))}"]`)
  await expect(fileRow).toBeVisible({ timeout: 90_000 })
  const item = view.getByTestId('problems-item').filter({ hasText: '"Literal[\'ten\']" is not assignable to "int"' })
  await expect(item).toBeVisible()
  await expect(view.getByTestId('problems-servers-running')).toContainText('Python (Pyright)')
  await expect(window.getByTestId('status-bar-problems')).toHaveAttribute('data-errors', '1')

  // Clicking it opens the file at the error
  await item.click()
  await expect(window.getByTestId('workbench').getByRole('tab', { name: /helpers\.py/ })).toHaveAttribute('aria-selected', 'true')
  await expect(window.getByTestId('status-bar').getByTestId('status-bar-cursor')).toHaveText('Ln 5, Col 14')

  expect(pageErrors).toEqual([])
})

/** Answers what the editor asks at the start, and reports one error in each file that opens. */
const SMALL_SERVER = `
let rest = Buffer.alloc(0)
const send = (message) => { const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message })); process.stdout.write('Content-Length: ' + body.length + '\\r\\n\\r\\n'); process.stdout.write(body) }
process.stdin.on('data', (chunk) => {
  rest = Buffer.concat([rest, chunk])
  for (;;) {
    const head = rest.indexOf('\\r\\n\\r\\n')
    if (head < 0) return
    const length = Number(/Content-Length: (\\d+)/.exec(rest.subarray(0, head).toString())[1])
    if (rest.length < head + 4 + length) return
    const message = JSON.parse(rest.subarray(head + 4, head + 4 + length).toString())
    rest = rest.subarray(head + 4 + length)
    if (message.method === 'exit') process.exit(0)
    if (message.method === 'textDocument/didOpen') send({ method: 'textDocument/publishDiagnostics', params: { uri: message.params.textDocument.uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, severity: 1, message: 'No such star' }] } })
    if (message.id !== undefined) send({ id: message.id, result: message.method === 'initialize' ? { capabilities: { textDocumentSync: { openClose: true, change: 1 } } } : null })
  }
})
`

test('a language server that ends says why, and starts again without closing the file', async ({ launch, profile }) => {
  const script = join(profile.home, 'star server.cjs')
  writeFileSync(script, "process.stderr.write('stars: no catalogue found\\n    at internal (node:1)\\n'); process.exit(3)")
  mkdirSync(profile.configDir, { recursive: true })
  writeFileSync(join(profile.configDir, 'editor-settings.json'), JSON.stringify({
    'languageServers.servers': [{ id: 'stars', name: 'Stars', command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' }, languages: ['lua'], extensions: ['.lua'] }],
  }))
  const { window, pageErrors } = await launch()
  await sessionWithFiles(window, profile, { 'vega.lua': 'local vega = 1\n' })
  await openSessionFile(window, 'vega.lua', 'local vega')
  await window.keyboard.press(`${MOD}+Shift+M`)
  const view = window.getByTestId('problems-view')
  const failed = view.locator('[data-testid="problems-server"][data-server="stars"]')
  await expect(failed).toHaveText('Stars language server: Stars language server exited (code 3): stars: no catalogue foundStart again', { timeout: 60_000 })

  // The person repairs it and presses the button: the file stays open
  writeFileSync(script, SMALL_SERVER)
  await failed.getByRole('button', { name: 'Start again' }).click()
  await expect(view.getByTestId('problems-item')).toContainText('No such star', { timeout: 60_000 })
  await expect(view.getByTestId('problems-servers-running')).toContainText('Stars')
  await expect(failed).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
