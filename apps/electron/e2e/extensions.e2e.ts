/**
 * KR-08 (#67): VS Code-compatible extensions from an Open VSX registry set by policy.
 *
 * A fake Open VSX registry serves a demo extension (a language with a TextMate grammar, a color
 * theme, snippets, commands with a keybinding, and completion / hover / formatting providers). An
 * organization policy file (NEXGILE_POLICY_FILE) sets the registry and allows only the demo's
 * publisher. The test:
 * - sees the policy's registry on Settings > Extensions, searches it, and can't install the
 *   extension the policy doesn't allow;
 * - installs the demo, picks its color theme, and opens a file of its language: the grammar and
 *   theme color it, and the extension host activates the extension;
 * - runs its code: completions and snippets, hover, Format Document, commands from the command
 *   palette (a message with buttons that edits the file, a quick pick) and a keybinding;
 * - sees the extension's output, turns it off (its command goes away) and uninstalls it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { findSessionDirs } from './support/session-dirs'
import { demoVsix, DEMO_ID } from '../src/extension-host/__tests__/demo-extension'

const isMac = process.platform === 'darwin'
const MOD = isMac ? 'Meta' : 'Control'

interface FakeRegistry {
  url: string
  downloads: number
  close(): Promise<void>
}

/** An Open VSX-compatible registry with the demo and an extension the policy doesn't allow. */
async function startFakeRegistry(): Promise<FakeRegistry> {
  const vsix = Buffer.from(demoVsix('1.0.0'))
  let url = ''
  const state = { downloads: 0 }
  const entry = (namespace: string, name: string, displayName: string) => ({
    namespace, name, version: '1.0.0', displayName, description: `${displayName} for tests`,
    files: { download: `${url}/api/${namespace}/${name}/1.0.0/file/${namespace}.${name}-1.0.0.vsix` },
    downloadCount: 42, verified: true,
  })
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', url).pathname
    const json = (data: unknown, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(data))
    }
    if (path === '/api/-/search') return json({ offset: 0, totalSize: 2, extensions: [entry('nexgile-test', 'demo-language', 'Demo Language'), entry('blocked-pub', 'other', 'Blocked Extension')] })
    if (path === '/api/nexgile-test/demo-language') return json(entry('nexgile-test', 'demo-language', 'Demo Language'))
    if (path.endsWith('.vsix') && path.includes('demo-language')) {
      state.downloads++
      response.writeHead(200, { 'content-type': 'application/octet-stream' })
      return response.end(vsix)
    }
    json({ error: 'Not found' }, 404)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    get downloads() { return state.downloads },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

/** Text of the visible editor lines in screen order (Monaco reuses line nodes, so DOM order can differ). */
async function editorText(window: Page): Promise<string> {
  return window.getByTestId('workbench-code-editor').first().locator('.view-lines').evaluate((el) => {
    const lines = [...el.querySelectorAll<HTMLElement>('.view-line')]
      .sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
    return lines.map(line => (line.textContent ?? '').replace(/ /g, ' ')).join('\n')
  })
}

/** The color of the first rendered token with this text. */
async function tokenColor(window: Page, text: string): Promise<string | null> {
  return window.getByTestId('workbench-code-editor').first().locator('.view-lines').evaluate((el, wanted) => {
    const span = [...el.querySelectorAll<HTMLElement>('.view-line span span')].find(node => (node.textContent ?? '').replace(/\u00a0/g, ' ') === wanted)
    return span ? getComputedStyle(span).color : null
  }, text)
}

/** Runs a command from the code editor's command palette (F1). */
async function runEditorCommand(window: Page, label: string): Promise<void> {
  await window.keyboard.press('F1')
  const input = window.locator('.quick-input-widget input[role="combobox"]')
  await expect(input).toBeVisible()
  // Monaco's command palette is the ">" mode of its quick input
  await input.fill(`>${label}`)
  await expect(window.locator('.quick-input-widget .monaco-list-row').first()).toContainText(label)
  await window.keyboard.press('Enter')
}

let llm: FakeLlmServer
let registry: FakeRegistry

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.' })
  registry = await startFakeRegistry()
})

test.afterEach(async () => {
  await llm.close()
  await registry.close()
})

test('installs an extension from the policy registry and runs it in the code editor', async ({ launch, profile }) => {
  const policyFile = join(profile.configDir, '..', 'policy.json')
  writeFileSync(policyFile, JSON.stringify({ ExtensionRegistryUrl: registry.url, ExtensionsAllowed: ['nexgile-test'] }))

  const running = await launch({ env: { NEXGILE_POLICY_FILE: policyFile } })
  const { window } = running
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 90_000 })

  // Settings > Extensions: the organization's registry, which the user can't change
  await openSettingsPage(window, 'Extensions')
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByTestId('extensions-registry-url')).toHaveText(registry.url)
  await expect(dialog.getByText(`Set by your organization (${policyFile})`)).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Your registry' })).toHaveCount(0)
  await expect(dialog.getByTestId('extensions-policy')).toContainText('Your organization allows only: nexgile-test')

  // Search the registry: the extension the policy doesn't allow can't be installed
  await dialog.getByTestId('extensions-search').fill('demo')
  await dialog.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(dialog.getByText('Demo Language for tests')).toBeVisible()
  await expect(dialog.getByTestId('extension-install-blocked-pub.other')).toBeDisabled()
  await expect(dialog.getByText('Your organization doesn’t allow this extension.')).toBeVisible()

  // Install the demo from the registry
  await dialog.getByTestId(`extension-install-${DEMO_ID}`).click()
  await expect(window.getByText('Installed Demo Language')).toBeVisible()
  expect(registry.downloads).toBe(1)
  await expect(dialog.getByTestId(`extension-install-${DEMO_ID}`)).toHaveText('Installed')
  const row = dialog.getByTestId(`extension-row-${DEMO_ID}`)
  await expect(row).toContainText('Demo Language')
  await expect(row).toContainText('1 language, 1 theme, 4 commands, 1 snippet file')
  expect(existsSync(join(profile.configDir, 'extensions', `${DEMO_ID}-1.0.0`, 'out', 'extension.js'))).toBe(true)

  // Use the extension's color theme in the code editor
  await dialog.getByRole('button', { name: 'The app’s theme' }).click()
  await window.getByRole('button', { name: /Demo Midnight/ }).click()
  await expect(dialog.getByRole('button', { name: 'Demo Midnight', exact: true })).toBeVisible()
  await closeSettings(window)

  // Open a file of the extension's language
  const [sessionDir] = findSessionDirs(profile.configDir)
  const filePath = join(sessionDir!, 'hello.nxdemo')
  writeFileSync(filePath, 'let  x = 1   \nprint "hi" # note\n')
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('hello.nxdemo', { exact: true }).click()
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  await expect.poll(() => editorText(window)).toContain('print "hi" # note')

  // The TextMate grammar tokenizes it and the theme colors the scopes: keyword.control (#ff0088),
  // string and comment from the theme's included base file (#00cc66), on the theme's background
  await expect.poll(() => tokenColor(window, 'let')).toBe('rgb(255, 0, 136)')
  await expect.poll(() => tokenColor(window, '# note')).toBe('rgb(0, 204, 102)')
  await expect.poll(() => workbench.locator('.monaco-editor-background').first().evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(16, 16, 32)')

  // Opening the file activated the extension in the extension host
  await openSettingsPage(window, 'Extensions')
  await expect(row).toContainText('active')
  await expect(dialog.getByText('Extension host: running')).toBeVisible()
  await row.getByRole('button', { name: 'Output' }).click()
  await expect(dialog.getByTestId('extension-output')).toContainText('[Demo] Demo activated 1 time(s)')
  await closeSettings(window)

  // Format Document runs the extension's formatter (collapses spaces, trims line ends)
  await workbench.locator('.view-line').first().click()
  await runEditorCommand(window, 'Format Document')
  await expect.poll(() => editorText(window)).toMatch(/^let x = 1\nprint "hi" # note/)

  // Completions from the extension's provider and its snippets. The document's end: Ctrl+End, on macOS Cmd+Down
  // (Cmd+End does nothing there, and "nexg" went in before "let")
  await window.keyboard.press(isMac ? 'Meta+ArrowDown' : 'Control+End')
  await window.keyboard.type('nexg')
  await window.keyboard.press('Control+Space')
  const suggest = window.locator('.suggest-widget')
  await expect(suggest).toContainText('nexgileDemoWord')
  await window.keyboard.press('Enter')
  await expect.poll(() => editorText(window)).toContain('nexgileDemoWord(arg)')
  await window.keyboard.press('Escape')
  await window.keyboard.press('End')
  await window.keyboard.press('Enter')
  await window.keyboard.type('gree')
  await window.keyboard.press('Control+Space')
  await expect(suggest).toContainText('greet')
  await suggest.getByText('greet', { exact: true }).first().click()
  await expect.poll(() => editorText(window)).toContain('print "Hello, world"')
  await window.keyboard.press('Escape')

  // Hover from the extension's provider
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press('Home')
  await runEditorCommand(window, 'Show or Focus Hover')
  await expect(window.locator('.monaco-hover').filter({ hasText: 'Demo hover' })).toContainText('Demo hover: let')
  await window.keyboard.press('Escape')

  // A command from the command palette shows a message with buttons; "Insert" edits the file
  await window.keyboard.press(isMac ? 'Meta+ArrowUp' : 'Control+Home')
  await runEditorCommand(window, 'Demo: Say Hello')
  const toast = window.locator('[data-sonner-toast]').filter({ hasText: 'Hello from Nexgile!' })
  await expect(toast).toContainText('Demo Language')
  await toast.getByRole('button', { name: 'Insert' }).click()
  await expect.poll(() => editorText(window)).toMatch(/^hello Nexgilelet x = 1/)

  // A quick pick (back in the editor, where the cursor stayed after the insert)
  await workbench.locator('.monaco-editor textarea').first().focus()
  await runEditorCommand(window, 'Demo: Insert a Word')
  const pick = window.getByTestId('extension-quick-pick')
  await expect(pick).toBeVisible()
  await pick.getByPlaceholder('Pick a word').fill('gam')
  await pick.getByRole('option', { name: 'gamma' }).click()
  await expect.poll(() => editorText(window)).toMatch(/^hello Nexgilegammalet x = 1/)

  // The extension's keybinding (Cmd/Ctrl+Alt+U) upper-cases the selection
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press('Home')
  await window.keyboard.press('Shift+End')
  await window.keyboard.press(`${MOD}+Alt+u`)
  await expect.poll(() => editorText(window)).toMatch(/^HELLO NEXGILEGAMMALET X = 1\nprint "hi"/)

  // Save: the edits from the extension are real edits of the file
  await window.keyboard.press(`${MOD}+s`)
  await expect.poll(() => readFileSync(filePath, 'utf-8')).toMatch(/^HELLO NEXGILEGAMMALET X = 1\nprint "hi" # note\n/)

  // Turning the extension off removes its command from the palette ...
  await openSettingsPage(window, 'Extensions')
  await row.getByRole('switch', { name: 'Demo Language enabled' }).click()
  await expect(row).toContainText('turned off')
  await closeSettings(window)
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press('F1')
  await window.locator('.quick-input-widget input[role="combobox"]').fill('>Demo: Say Hello')
  await expect(window.locator('.quick-input-widget')).toContainText('0 Results')
  await expect(window.locator('.quick-input-widget .monaco-list-row').filter({ hasText: 'Demo: Say Hello' })).toHaveCount(0)
  await window.keyboard.press('Escape')

  // ... and uninstalling removes its files
  await openSettingsPage(window, 'Extensions')
  await row.getByRole('button', { name: 'Uninstall' }).click()
  await expect(window.getByText('Removed Demo Language')).toBeVisible()
  await expect(row).toHaveCount(0)
  expect(existsSync(join(profile.configDir, 'extensions', `${DEMO_ID}-1.0.0`))).toBe(false)

  expect(running.pageErrors).toEqual([])
})
