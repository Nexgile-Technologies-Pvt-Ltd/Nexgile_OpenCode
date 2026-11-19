/**
 * Design systems (ART-32, #265), end to end:
 *
 * - In a folder whose Tailwind config defines `primary: '#0f766e'`, the UI Designer's system prompt
 *   (recorded by the fake model) carries the DESIGN SYSTEM section with that colour.
 * - Settings → Artifacts → Design system lists the folder's tokens, each with its source file.
 * - Save as my default, then a folder with no tokens: the saved default is in use.
 * - Light and dark screenshots of the page.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type RecordedRequest } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { pickMode } from './support/modes'
import { openSettingsPage, closeSettings } from './support/settings-dialog'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

const TAILWIND = `module.exports = {
  theme: {
    extend: {
      colors: { primary: '#0f766e', sand: '#f5f0e6' },
      fontFamily: { sans: ['Inter', 'sans-serif'], heading: ['Fraunces', 'serif'] },
      borderRadius: { md: '0.5rem' },
    },
  },
}
`

test('design system: the UI Designer is told the folder\'s tokens; Settings lists them with their files; Save as my default', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'brand-app')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'tailwind.config.js'), TAILWIND)
  writeFileSync(join(project, 'tokens.css'), ':root { --accent: #b45309; }\n')
  const plain = join(profile.home, 'plain-folder')
  mkdirSync(plain, { recursive: true })

  llm = await startFakeLlmServer({ reply: 'Product sheet ready.' })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // The workspace's chats work in the Tailwind project
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  // UI Designer: the recorded system prompt has the DESIGN SYSTEM section with the brand colour
  await pickMode(window, 'ui-designer')
  const from = llm.requests.length
  await sendPrompt(window, 'a one-page product sheet PRODUCT_SHEET')
  let turn: RecordedRequest | undefined
  await expect.poll(() => {
    turn = llm!.requests.slice(from).find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes('PRODUCT_SHEET'))
    return !!turn
  }, { timeout: 90_000 }).toBe(true)
  const prompt = systemPromptText(turn!.body)
  expect(prompt).toContain('DESIGN SYSTEM')
  expect(prompt).toContain("In force: the tokens the project's code defines")
  expect(prompt).toContain('primary #0f766e')
  expect(prompt).toContain('read from tailwind.config.js')

  // Settings → Artifacts: the folder's tokens, each with the file it came from
  await openSettingsPage(window, 'Artifacts')
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByTestId('design-system-in-force')).toHaveText("Tokens from this folder's code")
  const primary = dialog.locator('[data-testid="design-system-token"][data-token="primary"]')
  await expect(primary).toContainText('#0f766e')
  await expect(primary.getByTestId('design-system-source')).toHaveText('from tailwind.config.js')
  await expect(dialog.locator('[data-testid="design-system-token"][data-token="accent"]').getByTestId('design-system-source')).toHaveText('from tokens.css')
  await expect(dialog.locator('[data-testid="design-system-token"][data-token="heading"]')).toContainText('bundled')
  await expect(dialog.getByRole('img', { name: 'primary: #0f766e' })).toBeVisible()
  // Every token row names a file
  const sources = await dialog.getByTestId('design-system-source').allTextContents()
  expect(sources.length).toBeGreaterThan(4)
  for (const source of sources) expect(source).toMatch(/^from \S/)
  await window.screenshot({ path: test.info().outputPath('settings-design-system-light.png') })

  // Save as my default: written to the config folder's design-system/
  await dialog.getByRole('button', { name: 'Save as my default' }).click()
  await expect(dialog.getByRole('status')).toContainText('Saved as your default')
  const userTokens = join(profile.configDir, 'design-system', 'tokens.json')
  await expect.poll(() => existsSync(userTokens)).toBe(true)
  expect(JSON.parse(readFileSync(userTokens, 'utf-8')).themes.light.primary).toBe('#0f766e')

  // A folder without tokens now uses the saved default
  await app.evaluate(({ dialog: electronDialog }, dir) => {
    electronDialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof electronDialog.showOpenDialog
  }, plain)
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByTestId('design-system-in-force')).toHaveText('Your default')
  await expect(dialog.locator('[data-testid="design-system-found"]')).toHaveAttribute('data-level', 'user')
  await expect(dialog.locator('[data-testid="design-system-token"][data-token="primary"]').getByTestId('design-system-source')).toHaveText(`from ${userTokens}`)

  // Dark theme screenshot of the same page
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await window.waitForTimeout(400)
  await window.screenshot({ path: test.info().outputPath('settings-design-system-dark.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })

  await closeSettings(window)
  expect(pageErrors).toEqual([])
})
