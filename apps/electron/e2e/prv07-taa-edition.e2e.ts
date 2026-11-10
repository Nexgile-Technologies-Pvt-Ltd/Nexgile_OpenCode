/**
 * PRV-07 (#194): the TAA edition. The build under test says which edition it is in
 * dist/.nexgile-edition (written by `bun run electron:build` / `electron:build:taa`).
 *
 * - Standard build: every provider is offered, as before.
 * - TAA build: DeepSeek, z.ai, Minimax, Kimi, Moonshot AI and Qwen Code are not offered;
 *   a Chinese-origin model is refused when a connection is set up; a saved connection to
 *   a restricted provider is marked in Settings > AI and refused with a clear message
 *   when it is used. NEXGILE_EDITION in the app's environment changes none of this.
 *
 * Run against a TAA build: bun run electron:build:taa && bun run test:e2e e2e/prv07-taa-edition.e2e.ts
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { REPO_ROOT } from './support/app'
import { E2E_API_KEY, sendPrompt, setUpFakeModel, startNewSession } from './support/chat'

const MARKER = join(REPO_ROOT, 'apps', 'electron', 'dist', '.nexgile-edition')
const EDITION = existsSync(MARKER) && readFileSync(MARKER, 'utf-8').trim() === 'nexgile-edition:taa' ? 'taa' : 'standard'
const SCREENSHOTS = process.env.PRV07_SCREENSHOTS

const RESTRICTED_LABELS = ['DeepSeek', 'z.ai (GLM)', 'Minimax Global', 'Minimax CN', 'Kimi (Coding)', 'Moonshot AI', 'Moonshot AI (CN)', 'Qwen Code']
const ALLOWED_LABELS = ['Anthropic', 'OpenAI', 'OpenRouter', 'Vercel AI Gateway', 'Mistral', 'SambaNova', 'LM Studio', 'Custom']

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

/** Text of every electron-log main.log under `dir` (the app writes it under its userData folder). */
function mainLogText(dir: string): string {
  if (!existsSync(dir)) return ''
  return readdirSync(dir, { withFileTypes: true }).map(entry => {
    const full = join(dir, entry.name)
    return entry.isDirectory() ? mainLogText(full) : entry.name === 'main.log' ? readFileSync(full, 'utf-8') : ''
  }).join('\n')
}

async function screenshot(window: Page, name: string): Promise<void> {
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, `prv07-${EDITION}-${name}.png`) })
}

async function openProviderList(window: Page): Promise<void> {
  await window.getByText('I use other provider').click()
  await expect(window.getByText('API Configuration')).toBeVisible()
  await window.getByRole('button', { name: 'Anthropic' }).click()
}

test('the provider list follows the edition the app was built as, not its environment', async ({ launch }) => {
  // An installed build's environment cannot switch the edition either way
  const { window, pageErrors } = await launch({ env: { NEXGILE_EDITION: EDITION === 'taa' ? 'standard' : 'taa', NEXGILE_EDITION_SOURCE: 'nexgile-build' } })
  await openProviderList(window)
  for (const label of ALLOWED_LABELS) {
    await expect(window.getByRole('menuitem', { name: label, exact: true })).toBeVisible()
  }
  for (const label of RESTRICTED_LABELS) {
    await expect(window.getByRole('menuitem', { name: label, exact: true })).toHaveCount(EDITION === 'taa' ? 0 : 1)
  }
  await window.getByRole('textbox', { name: 'Search providers' }).fill('deepseek')
  if (EDITION === 'taa') await expect(window.getByText('No providers found')).toBeVisible()
  else await expect(window.getByRole('menuitem', { name: 'DeepSeek', exact: true })).toBeVisible()
  await screenshot(window, 'provider-search')
  expect(pageErrors).toEqual([])
})

test('a TAA build refuses a Chinese-origin model at setup and a saved connection to a restricted provider', async ({ launch, profile }) => {
  test.skip(EDITION !== 'taa', 'needs a TAA build (bun run electron:build:taa)')
  test.setTimeout(240_000)
  const first = await launch()
  let window = first.window

  // A custom (Ollama-style) endpoint with a Qwen model: refused with the edition's message
  await window.getByText('I use other provider').click()
  await window.getByRole('button', { name: 'Anthropic' }).click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(E2E_API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill('qwen3-coder')
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText('The "qwen3-coder" model is not available in this edition of Nexgile Code.').first()).toBeVisible()
  await screenshot(window, 'setup-refused')
  // The main process logs which edition it was built as
  await expect.poll(() => mainLogText(profile.userDataDir) + mainLogText(profile.home)).toContain('[edition] nexgile-edition:taa')
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // Set up with a western model, then turn the saved connection into the Moonshot AI connection
  // a standard build would have saved (same slug, so its stored key stays)
  const second = await launch()
  await setUpFakeModel(second.window, llm)
  await second.app.close()
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  expect(config.llmConnections).toHaveLength(1)
  const saved = config.llmConnections[0]
  Object.assign(saved, {
    name: 'Moonshot AI (saved)',
    providerType: 'pi',
    authType: 'api_key',
    piAuthProvider: 'moonshotai',
    baseUrl: 'https://api.moonshot.ai/v1',
    defaultModel: 'pi/kimi-k2.6',
    models: ['pi/kimi-k2.6'],
  })
  delete saved.customEndpoint
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  const requestsBefore = llm.requests.length
  const third = await launch()
  window = third.window
  await startNewSession(window)
  await sendPrompt(window, 'hello from a TAA build')
  await expect(window.getByText('The "moonshotai" provider is not available in this edition of Nexgile Code.').first()).toBeVisible({ timeout: 30_000 })
  await screenshot(window, 'chat-refused')
  // Nothing was sent anywhere
  expect(llm.requests.slice(requestsBefore).filter(r => r.method === 'POST')).toHaveLength(0)

  // Settings > AI marks it
  await third.app.evaluate(({ app: electronApp }) => {
    electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, 'nexgilecode://settings/ai'], process.cwd(), {})
  })
  const row = window.getByText('Moonshot AI (saved)', { exact: true }).first()
  await expect(row).toBeVisible()
  const marked = window.getByText(/Not available in this edition/).first()
  await marked.scrollIntoViewIfNeeded()
  await expect(marked).toBeVisible()
  await screenshot(window, 'settings-ai')
  expect(third.pageErrors).toEqual([])
})
