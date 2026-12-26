/**
 * What the editor asks the language servers (issue #28): Go to Definition into a file that is not open, the list of uses
 * with the text of closed files, Rename Symbol in all files (open ones keep it unsaved, closed ones are saved), and
 * Format Document. With the real TypeScript language server that ships with the app.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { findSessionDirs } from './support/session-dirs'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const REPLY = 'Noted.'

const PRICE = 'export function gross(net: number): number {\n  return net * 1.2\n}\n'
const CARD = "import { gross } from './price'\nexport const card = gross(10)\n"
const PAGE = "import { gross } from './price'\r\nexport const page = gross(1) + gross(2)\r\n"

let llm: FakeLlmServer
test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: REPLY }) })
test.afterEach(async () => { await llm.close() })

/** Opens a file of the chat's folder with Quick Open's address and puts the cursor at a place. */
async function openAt(page: Page, path: string, line: number, column: number): Promise<void> {
  await page.evaluate(([file, at]) => {
    window.dispatchEvent(new CustomEvent('nexgile:editor-reveal', { detail: { path: file, ...(at as { line: number; column: number }) } }))
  }, [path, { line, column }] as const)
}

test('definition, uses, rename and format reach files that are not open', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })
  const [folder] = findSessionDirs(profile.configDir)
  mkdirSync(join(folder!, 'shop'), { recursive: true })
  const file = (name: string) => join(folder!, name)
  writeFileSync(file('tsconfig.json'), '{ "compilerOptions": { "strict": true, "module": "esnext", "moduleResolution": "bundler", "noEmit": true } }\n')
  writeFileSync(file('price.ts'), PRICE)
  writeFileSync(file('card.ts'), CARD)
  writeFileSync(file('shop/page.ts'), PAGE.replace('./price', '../price'))

  // Open card.ts from Session info
  await expect(async () => {
    await window.getByRole('button', { name: 'Session info' }).click()
    try {
      await window.getByText('card.ts', { exact: true }).click({ timeout: 3_000 })
    } catch (error) {
      await window.keyboard.press('Escape')
      throw error
    }
  }).toPass({ timeout: 30_000 })
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  const text = workbench.locator('.view-lines')
  const cursor = window.getByTestId('status-bar').getByTestId('status-bar-cursor')
  await expect(text).toContainText('gross')
  await workbench.locator('.view-lines').click({ position: { x: 5, y: 5 } })
  await window.keyboard.press(`${MOD}+Shift+M`)
  await expect(window.getByTestId('problems-servers-running')).toHaveText('Language servers: TypeScript', { timeout: 90_000 })

  // F12 on the call opens the file it is defined in, with the name selected
  await openAt(window, file('card.ts'), 2, 22)
  await expect(cursor).toHaveText('Ln 2, Col 22')
  await window.keyboard.press('F12')
  await expect(workbench.getByRole('tab', { name: /price\.ts/ })).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 })
  await expect(text).toContainText('return net * 1.2')
  await expect(cursor).toHaveText(/^Ln 1, Col (17|22)( \(5 selected\))?$/)

  // Shift+F12 lists the uses of all three files, and shows the text of the one that is not open
  await openAt(window, file('price.ts'), 1, 18)
  await window.keyboard.press('Shift+F12')
  const list = window.locator('.monaco-editor .zone-widget')
  await expect(list).toBeVisible({ timeout: 30_000 })
  await expect(list).toContainText('References (6)')
  await expect(list.getByRole('treeitem', { name: /page\.ts/ })).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(list).toHaveCount(0)

  // F2 on the definition: open files change and stay unsaved, the closed one is changed and saved with its line ends
  await openAt(window, file('price.ts'), 1, 18)
  await window.keyboard.press('F2')
  const box = window.locator('.rename-box input')
  await expect(box).toHaveValue('gross')
  await box.fill('withTax')
  await window.keyboard.press('Enter')
  await expect(text).toContainText('withTax')
  await expect(window.getByText('Renamed in 3 files')).toBeVisible()
  await expect(window.getByText('1 file that was not open was changed and saved. The open ones are not saved yet.')).toBeVisible()
  await expect.poll(() => readFileSync(file('shop/page.ts'), 'utf8')).toBe("import { withTax } from '../price'\r\nexport const page = withTax(1) + withTax(2)\r\n")
  expect(readFileSync(file('price.ts'), 'utf8')).toBe(PRICE)
  await window.keyboard.press(`${MOD}+S`)
  await expect.poll(() => readFileSync(file('price.ts'), 'utf8')).toContain('function withTax')
  await workbench.getByRole('tab', { name: /card\.ts/ }).click()
  await expect(text).toContainText('withTax(10)')
  expect(readFileSync(file('card.ts'), 'utf8')).toBe(CARD)
  // A click on the tab gives the text the focus, so the key is for the file
  await window.keyboard.press(`${MOD}+S`)
  await expect.poll(() => readFileSync(file('card.ts'), 'utf8')).toBe("import { withTax } from './price'\nexport const card = withTax(10)\n")

  // A place without a name: said so, nothing changes
  await openAt(window, file('card.ts'), 2, 30)
  await window.keyboard.press('F2')
  await box.fill('x')
  await window.keyboard.press('Enter')
  await expect(window.getByText('There is nothing to rename here.')).toBeVisible()
  await expect(text).toContainText('withTax(10)')

  // Format Document
  await window.keyboard.press(`${MOD}+End`)
  await window.keyboard.type('export function late( ) {return   1}')
  await window.keyboard.press(process.platform === 'linux' ? 'Control+Shift+I' : 'Shift+Alt+F')
  await expect(text).toContainText('export function late() { return 1 }')
  expect(pageErrors).toEqual([])
})
