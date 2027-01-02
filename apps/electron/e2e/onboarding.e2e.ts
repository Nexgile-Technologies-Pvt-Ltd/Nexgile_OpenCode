import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { startFakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { completeOnboardingWithFakeLlm, enterWithoutConnection, PROVIDER_FORM_TITLE } from './support/setup'

/** The page is loaded again, and its first two tries to reach the app's own server fail (one did on GitHub's Windows). */
async function loadWithoutConnection(app: ElectronApplication, window: Page): Promise<() => Promise<number>> {
  await app.evaluate(({ BrowserWindow }) => {
    const { webRequest } = BrowserWindow.getAllWindows()[0]!.webContents.session
    const seen = { tries: 0 }
    Object.assign(globalThis, { triesOfTheConnection: seen })
    webRequest.onBeforeRequest({ urls: ['ws://127.0.0.1/*', 'ws://127.0.0.1:*/*'] }, (_details, callback) => callback({ cancel: ++seen.tries <= 2 }))
  })
  await window.reload()
  return () => app.evaluate(() => (globalThis as unknown as { triesOfTheConnection: { tries: number } }).triesOfTheConnection.tries)
}

test.describe('first launch', () => {
  test('shows "Choose your provider" and keeps all app state in the configured folder', async ({ launch, profile }) => {
    const { window, pageErrors } = await launch()

    await expect(window).toHaveTitle('Nexgile Code')
    await expect(window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
    await expect(window.getByText('Nexgile Code needs an AI provider to work. Choose one to get started; you can add more later.')).toBeVisible()
    // One form: the API Provider list, and Continue stays off until a provider is chosen
    await expect(window.getByTestId('api-provider')).toBeVisible()
    await expect(window.getByTestId('provider-continue')).toBeDisabled()

    // The list offers each way to connect: the subscriptions, the API-key providers, a local model
    await window.getByTestId('api-provider').click()
    await expect(window.getByPlaceholder('Search providers')).toBeVisible()
    for (const choice of ['Claude Pro / Max', 'Codex · ChatGPT Plus', 'Anthropic', 'OpenAI', 'Custom', 'Local model']) {
      await expect(window.getByRole('menuitem', { name: choice, exact: true })).toBeVisible()
    }
    await expect(window.getByRole('menuitem', { name: 'GitHub Copilot', exact: true })).toHaveCount(0)
    await window.keyboard.press('Escape')
    await expect(window.getByRole('menu')).toHaveCount(0)

    // State goes to NEXGILE_CONFIG_DIR, never to a default or upstream folder in the home directory.
    await expect.poll(() => existsSync(join(profile.configDir, 'config.json'))).toBe(true)
    expect(existsSync(join(profile.home, '.nexgile-opencode'))).toBe(false)
    expect(existsSync(join(profile.home, '.nexgile'))).toBe(false)
    expect(existsSync(join(profile.home, '.craft-agent'))).toBe(false)

    expect(pageErrors).toEqual([])
  })

  test('a key typed for one provider is not in the form of the next one chosen', async ({ launch }) => {
    const { window, pageErrors } = await launch()
    const choose = async (name: string) => {
      await window.getByTestId('api-provider').click()
      await window.getByRole('menuitem', { name, exact: true }).click()
    }
    const key = window.locator('#api-key')
    await choose('OpenAI')
    await key.fill('a key of OpenAI')
    await choose('Anthropic')
    await expect(key).toHaveValue('')
    expect(pageErrors).toEqual([])
  })

  test('there is no "Setup later": the app needs a connection, even after an earlier version put setup off', async ({ launch, profile }) => {
    const first = await launch()
    await expect(first.window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
    await expect(first.window.getByTestId('api-provider')).toBeVisible()
    await expect(first.window.getByText('Setup later')).toHaveCount(0)
    await expect(first.window.getByText('I use other provider')).toHaveCount(0)
    expect(first.pageErrors).toEqual([])
    await first.app.close()

    // A "Setup later" an earlier version saved (setupDeferred in config.json) no longer opens the app
    // without a connection. Only end-to-end runs (NEXGILE_E2E=1) still honour it (isSetupDeferred in
    // packages/shared/src/config/storage/app-state.ts), so this launch runs as a user's app would.
    const configPath = join(profile.configDir, 'config.json')
    writeFileSync(configPath, JSON.stringify({ ...JSON.parse(readFileSync(configPath, 'utf-8')), setupDeferred: true }, null, 2))
    const second = await launch({ env: { NEXGILE_E2E: '0' } })
    await expect(second.window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
    await expect(second.window.getByTestId('api-provider')).toBeVisible()
    await expect(second.window.getByRole('button', { name: 'Select Workspace' })).toHaveCount(0)
    expect(second.pageErrors).toEqual([])
  })

  // The persistence check stays for the end-to-end-only deferral: many suites (background, browser
  // settings, OAuth, …) open the app with no connection through enterWithoutConnection, and some
  // relaunch on the same profile expecting the app, not onboarding.
  test('end-to-end runs can still open the default workspace without a connection, and it stays open after a restart', async ({ launch }) => {
    const first = await launch()
    await enterWithoutConnection(first.window)

    await expect(first.window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
    await expect(first.window.getByText('No sessions yet')).toBeVisible()
    await expect(first.window.getByRole('button', { name: /New Session/ }).first()).toBeVisible()
    expect(first.pageErrors).toEqual([])
    await first.app.close()

    const second = await launch()
    await expect(second.window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
    await expect(second.window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeHidden()
    expect(second.pageErrors).toEqual([])
  })

  test('where the first connection to the app\'s own server fails, the form and "Finish" wait for the next one, and so does the app that is set up', async ({ launch }) => {
    const llm = await startFakeLlmServer({ reply: 'Noted.' })
    try {
      const { app, window, pageErrors } = await launch()
      const first = await loadWithoutConnection(app, window)
      await completeOnboardingWithFakeLlm(window, llm)
      expect(await first()).toBe(3)

      const second = await loadWithoutConnection(app, window)
      await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
      await expect(window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeHidden()
      await expect(window.getByRole('button', { name: 'Select Workspace' })).toContainText('My Workspace')
      expect(await second()).toBe(3)
      expect(pageErrors).toEqual([])
    } finally {
      await llm.close()
    }
  })
})
