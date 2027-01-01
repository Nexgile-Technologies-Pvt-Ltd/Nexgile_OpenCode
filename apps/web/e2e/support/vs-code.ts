/**
 * SHW-6: what the tests of VS Code in the browser do with it, as a person does: open it from a file, a command, an extension, a commit.
 * The editor is the real one. Its archive and the made-up store of its extensions come from the local stack (`infra/dev/layer-files.ts`,
 * `infra/dev/fake-editor-store.ts`); the first test on a machine fetches the archive (about 220 MB) once.
 */
import type { FrameLocator, Page } from '@playwright/test'
import { setFlag } from './admin.ts'
import { expect, test, type TestOrg } from './fixtures.ts'
import type { ConsoleGuard, RequestGuard } from './guards.ts'
import { en } from './session-checks.ts'
import { stack } from './stack.ts'

export const w = (key: string, values?: Record<string, string | number>) => en(`cloud.webEditor.${key}`, values)
export const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
export const pane = (page: Page) => page.locator('[data-web-editor]')
export const code = (page: Page): FrameLocator => page.frameLocator('[data-web-editor] iframe')

export const SHOP = {
  'go.mod': 'module example.test/shop\n\ngo 1.22\n',
  'cart/total.go': 'package cart\n\n// Item is one line of a basket.\ntype Item struct {\n\tPrice int\n\tCount int\n}\n\n// Total adds up a basket, in cents.\nfunc Total(items []Item, voucher int) int {\n\tsum := 0\n\tfor _, item := range items {\n\t\tsum += item.Price * item.Count\n\t}\n\trest := sum - voucher\n\treturn rest\n}\n',
  'cart/total_test.go': 'package cart\n\nimport "testing"\n\nfunc TestTotal(t *testing.T) {\n\tif got := Total([]Item{{Price: 825, Count: 3}}, 0); got != 2475 {\n\t\tt.Fatalf("got %d", got)\n\t}\n}\n',
}

export async function editorOn(org: Pick<TestOrg, 'slug'>): Promise<void> {
  await setFlag('cloud.web_editor', '--allow-org', org.slug)
}

/** Opens a file in the app's own editor, at a line. */
export async function openFile(page: Page, name: string, line: number): Promise<void> {
  const panel = page.getByRole('complementary', { name: en('workbench.title'), exact: true })
  if (await panel.count() === 0 && await page.getByRole('button', { name: en('workbench.toggle') }).count() === 0) {
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  }
  if (await panel.count() === 0) await page.getByRole('button', { name: en('workbench.toggle') }).click()
  await page.keyboard.press('Control+p')
  const quickOpen = page.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
  await quickOpen.getByRole('combobox').fill(name)
  await expect(quickOpen.getByRole('option', { name: new RegExp(name.replace('.', '\\.')) }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('tab', { name: new RegExp(name.replace('.', '\\.')), selected: true })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('workbench-code-editor').filter({ visible: true }).locator('.view-line').first()).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Control+p')
  await quickOpen.getByRole('combobox').fill(`:${line}`)
  await page.keyboard.press('Enter')
  await expect(quickOpen).toHaveCount(0)
}

/** What the editor says to the browser's console by itself, in every page of it, and when its page goes while it still loads or reads something. */
const ITS_OWN_WORDS = [/^%c +ERR color: #f33 Canceled: Canceled/, /\/static\/node_modules\/vsda\//, /Long running operations during shutdown/, /focus-without-user-activation/, /Unable to (read|write) file 'vscode-remote:.*\(Canceled: Canceled\)/, /^ +ERR close event of \[object WebSocket\]/, /Failed to fetch dynamically imported module: https?:\/\/[\w-]+\.previews\./, /^%c +ERR color: #f33 CloseEvent$/, /Timed out waiting for authentication provider 'github' to register/]
export const allowItsOwnWords = (consoleGuard: ConsoleGuard): void => { for (const words of ITS_OWN_WORDS) consoleGuard.allow(words) }
/** What it says when its store, its server or its whole workspace is away, or when it cannot save. */
const IN_TROUBLE = [
  /%c +ERR color:/, /^Failed to save '/, /^Failed to load resource: .* 50\d/, /^WebSocket connection to 'wss?:\/\/[\w-]+\.previews\./,
  // the same in Firefox
  /^ +ERR /, /^\[JavaScript Error: "(The connection to|Firefox can’t establish a connection to the server at) wss?:\/\/[\w-]+\.previews\./,
]
export const allowTrouble = (consoleGuard: ConsoleGuard): void => { for (const words of IN_TROUBLE) consoleGuard.allow(words) }

export interface Guards {
  consoleGuard: ConsoleGuard
  requestGuard: RequestGuard
}

/** Presses **Start VS Code** where the workspace is small, and waits until the editor is there: in the page, or for a tab of its own. */
export async function untilStarted(page: Page): Promise<void> {
  await expect(pane(page)).toHaveAttribute('data-face', /asks|waits|shows|apart/, { timeout: 120_000 })
  const start = pane(page).getByRole('button', { name: w('start') })
  await expect(async () => {
    if (await start.isVisible()) await start.click()
    await expect(pane(page)).toHaveAttribute('data-face', /shows|failed|apart/, { timeout: 500 })
  }).toPass({ timeout: 300_000 })
}

export async function untilOpen(page: Page, { consoleGuard, requestGuard }: Guards): Promise<FrameLocator> {
  await untilStarted(page)
  await expect(pane(page)).toHaveAttribute('data-face', 'shows')
  requestGuard.allow(new URL((await pane(page).locator('iframe').getAttribute('src'))!).origin)
  allowItsOwnWords(consoleGuard)
  return code(page)
}

/** A command of the editor by its English name. */
export async function command(page: Page, name: string): Promise<void> {
  await code(page).locator('.monaco-workbench').press('F1')
  const box = code(page).locator('.quick-input-widget input')
  await box.fill(`>${name}`)
  await code(page).locator('.quick-input-list .monaco-list-row', { hasText: name }).first().click()
}

/** A file of the open folder, at a line, by its name. */
export async function goTo(page: Page, name: string, line = 1): Promise<void> {
  await code(page).locator('.monaco-workbench').press('Control+p')
  await code(page).locator('.quick-input-widget input').fill(`${name}:${line}`)
  await expect(code(page).locator('.quick-input-list .monaco-list-row', { hasText: name }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(code(page).locator('.statusbar')).toContainText(`Ln ${line}, Col 1`)
}

/** Installs an extension from the made-up store, and says that its publisher is trusted. */
export async function install(page: Page, words: string, name: string): Promise<void> {
  const editor = code(page)
  await editor.locator('.monaco-workbench').press('Control+Shift+X')
  await editor.locator('.extensions-viewlet .monaco-editor').first().click()
  await page.keyboard.type(words)
  await editor.locator('.extension-list-item', { hasText: name }).first().getByRole('button', { name: 'Install', exact: true }).click()
  await editor.locator('.monaco-dialog-box').getByRole('button', { name: /^Trust Publisher/ }).click()
}

/** Commits everything that changed, as a person does: the message, then the keys that the box names. */
export async function commit(page: Page, message: string, changes = 1): Promise<void> {
  const editor = code(page)
  // The editor's own Git looks at the project a moment after the window is there
  await expect(editor.locator('.activitybar .badge', { hasText: String(changes) })).toBeVisible({ timeout: 30_000 })
  await command(page, 'Git: Stage All Changes')
  await editor.locator('.monaco-workbench').press('Control+Shift+G')
  await expect(editor.locator('.scm-view .monaco-list-row', { hasText: 'Staged Changes' })).toBeVisible()
  await editor.locator('.scm-view .scm-editor').first().click()
  await page.keyboard.type(message)
  await expect(editor.locator('.scm-view .scm-editor')).toContainText(message)
  await page.keyboard.press('Control+Enter')
}

/** The button of the app's editor, and VS Code beside it. */
export async function openInBrowser(page: Page, guards: Guards): Promise<FrameLocator> {
  await page.getByTestId('open-this-file-in').getByRole('button', { name: en('workbench.vsCode.inBrowser') }).click()
  const editor = await untilOpen(page, guards)
  await expect(editor.locator('.monaco-editor .view-line').first()).toBeVisible({ timeout: 60_000 })
  return editor
}

export async function closePane(page: Page): Promise<void> {
  await pane(page).getByRole('button', { name: w('close') }).click()
  await expect(pane(page)).toHaveCount(0)
}

/** How the made-up store of extensions answers. The tests of one file run one after the other, and only `web-editor.e2e.ts` uses it. */
export async function storeAnswers(state: 'ok' | 'away' | 'slow'): Promise<void> {
  const answer = await fetch(`${stack.fakeOauthMcp}/_dev/editor-store`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state }) })
  expect(answer.status).toBe(200)
}

/** A file of the project as the runner has it. */
export const textOf = (page: Page, path: string): Promise<string> =>
  page.evaluate(async (file) => {
    const { electronAPI } = globalThis as unknown as { electronAPI: { workbenchReadTextFile(path: string): Promise<{ content: string }> } }
    const open = document.querySelector('[data-testid="workbench-code-editor"]')!.getAttribute('data-path')!
    return (await electronAPI.workbenchReadTextFile(open.replace(/cart\/total\.go$/, file))).content
  }, path)

