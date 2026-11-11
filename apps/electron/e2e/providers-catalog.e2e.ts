/**
 * PRV-01: the providers the Coding Agent had and OpenCode did not (LM Studio, LiteLLM,
 * Requesty, Unbound, Poe, SambaNova, Fireworks AI, Baseten, Qwen Code, GCP Vertex AI), and
 * Microsoft Foundry (COW-03, chats in microsoft-foundry.e2e.ts).
 * Each one is picked in the provider list, set up with its own fields, and the
 * OpenAI-compatible ones list their models with Refresh Models and chat end to end.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { sendMessage } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import type { Page } from '@playwright/test'

const CATALOG_LABELS = [
  'Baseten',
  'Fireworks AI',
  'GCP Vertex AI',
  'LiteLLM',
  'LM Studio',
  'Microsoft Foundry',
  'Poe',
  'Qwen Code',
  'Requesty',
  'SambaNova',
  'Unbound',
]

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

async function openProviderList(window: Page): Promise<void> {
  await window.getByText('I use other provider').click()
  await window.getByRole('button', { name: 'Anthropic' }).click()
}

async function pickProvider(window: Page, label: string): Promise<void> {
  await window.getByRole('menuitem', { name: label, exact: true }).click()
}

/** The server root the user enters for LM Studio / LiteLLM (the app adds /v1). */
function serverRoot(server: FakeLlmServer): string {
  return server.baseUrl.replace(/\/v1$/, '')
}

async function finishOnboarding(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible({ timeout: 60_000 })
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: /^Permissions:/ })).toBeVisible()
}

test('Search providers narrows the provider list, says when nothing matches, and Enter picks the match', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  const search = window.getByRole('textbox', { name: 'Search providers' })
  await expect(search).toBeFocused()

  await search.fill('studio')
  await expect(window.getByRole('menuitem')).toHaveText(['Google AI Studio', 'LM Studio'])
  await search.fill('nothing like this')
  await expect(window.getByRole('menuitem')).toHaveCount(0)
  await expect(window.getByText('No providers found')).toBeVisible()

  await search.fill('samba')
  await search.press('Enter')
  await expect(window.getByRole('menu')).toHaveCount(0)
  await expect(window.getByText('SambaNova API Key', { exact: true })).toBeVisible()

  // Reopened, the list is whole again
  await window.getByRole('button', { name: 'SambaNova', exact: true }).click()
  await expect(window.getByRole('textbox', { name: 'Search providers' })).toHaveValue('')
  for (const label of ['Anthropic', 'LM Studio', 'Groq', 'Custom']) {
    await expect(window.getByRole('menuitem', { name: label, exact: true })).toBeVisible()
  }
  expect(pageErrors).toEqual([])
})

test('the provider list has every new provider, and existing ones keep their labels', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  for (const label of CATALOG_LABELS) {
    await expect(window.getByRole('menuitem', { name: label, exact: true })).toBeVisible()
  }
  for (const label of ['Anthropic', 'OpenAI', 'OpenRouter', 'Amazon Bedrock', 'Custom']) {
    await expect(window.getByRole('menuitem', { name: label, exact: true })).toBeVisible()
  }

  // SambaNova: fixed endpoint (no base URL field), its key name and "Get … API Key" link, its models
  await pickProvider(window, 'SambaNova')
  await expect(window.getByText('SambaNova API Key', { exact: true })).toBeVisible()
  await expect(window.getByRole('button', { name: 'Get SambaNova API Key' })).toBeVisible()
  await expect(window.locator('#base-url')).toHaveCount(0)
  await expect(window.getByRole('button', { name: 'MiniMax-M3' }).first()).toBeVisible()

  // Qwen Code: no key, the OAuth credentials file instead
  await window.getByRole('button', { name: 'SambaNova', exact: true }).click()
  await pickProvider(window, 'Qwen Code')
  await expect(window.locator('#api-key')).toHaveCount(0)
  await expect(window.locator('#qwen-oauth-path')).toHaveValue('~/.qwen/oauth_creds.json')
  await expect(window.getByText('OAuth Credentials Path')).toBeVisible()
  await expect(window.getByRole('button', { name: 'Setup Instructions' })).toBeVisible()

  // Fireworks AI: models from the Pi SDK catalog
  await window.getByRole('button', { name: 'Qwen Code', exact: true }).click()
  await pickProvider(window, 'Fireworks AI')
  await expect(window.getByText('Fireworks API Key', { exact: true })).toBeVisible()
  await expect(window.locator('#api-key')).toHaveAttribute('placeholder', 'fw_...')
  await expect(window.getByRole('button', { name: 'Get Fireworks API Key' })).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('LM Studio lists the local server models with Refresh Models and chats', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'Hello from LM Studio', models: ['qwen/qwen3-coder-30b', 'google/gemma-4'] })
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  await pickProvider(window, 'LM Studio')

  await expect(window.locator('#api-key')).toHaveCount(0)
  await expect(window.getByText('Base URL (optional)')).toBeVisible()
  await expect(window.getByText(/LM Studio allows you to run models locally/)).toBeVisible()
  await expect(window.getByRole('button', { name: 'quickstart guide' })).toBeVisible()

  await window.locator('#base-url').fill(serverRoot(llm))
  await window.getByRole('button', { name: 'Refresh Models' }).click()
  await expect(window.getByText('Models list refreshed successfully!')).toBeVisible()
  expect(llm.requests.some(r => r.method === 'GET' && r.url === '/v1/models')).toBe(true)
  // The tier pickers now offer the server's models (the first one, as none is the reference default)
  await expect(window.getByRole('button', { name: 'google/gemma-4' }).first()).toBeVisible()

  // Speculative decoding: a draft model from the server's list, sent as draft_model
  await window.getByLabel('Enable Speculative Decoding').check()
  await expect(window.getByText('Draft model must be from the same model family for speculative decoding to work correctly.')).toBeVisible()
  await window.getByRole('combobox', { name: 'Draft Model ID' }).click()
  await window.getByRole('option', { name: 'qwen/qwen3-coder-30b' }).click()

  await finishOnboarding(window)
  await sendMessage(window, 'hi lm studio')
  await expect(window.getByRole('paragraph').filter({ hasText: 'Hello from LM Studio' })).toBeVisible({ timeout: 60_000 })
  const chat = llm.requests.filter(r => r.method === 'POST' && r.url === '/v1/chat/completions')
  expect(chat.length).toBeGreaterThan(0)
  expect(chat.every(r => r.body?.model === 'google/gemma-4')).toBe(true)
  expect(chat.every(r => r.body?.draft_model === 'qwen/qwen3-coder-30b')).toBe(true)
  expect(pageErrors).toEqual([])
})

test('Refresh Models says so when the server lists no models (LiteLLM)', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'unused', emptyModelList: true })
  const { window } = await launch()
  await openProviderList(window)
  await pickProvider(window, 'LiteLLM')
  await expect(window.getByText('LiteLLM API Key')).toBeVisible()
  await expect(window.getByText('LiteLLM Base URL')).toBeVisible()
  await window.locator('#base-url').fill(serverRoot(llm))
  await window.getByRole('button', { name: 'Refresh Models' }).click()
  await expect(window.getByText(/^No models found/)).toBeVisible()
  // The model id can still be typed (prefilled with the reference default)
  await expect(window.locator('#connection-default-model')).toHaveValue('claude-sonnet-5')
})

test('Requesty sends its app headers and the key, at a custom base URL', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'Hello from Requesty', models: ['anthropic/claude-sonnet-5', 'openai/gpt-5'] })
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  await pickProvider(window, 'Requesty')

  await expect(window.getByRole('button', { name: 'Create new Requesty API Key' })).toBeVisible()
  await expect(window.locator('#base-url')).toHaveCount(0)
  await window.getByText('Use custom base URL').click()
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.locator('#api-key').fill('rq-e2e-key')
  await window.getByRole('button', { name: 'Refresh Models' }).click()
  await expect(window.getByText('Models list refreshed successfully!')).toBeVisible()
  // The reference default is preselected
  await expect(window.getByRole('button', { name: 'anthropic/claude-sonnet-5' }).first()).toBeVisible()

  await finishOnboarding(window)
  await sendMessage(window, 'hi requesty')
  await expect(window.getByRole('paragraph').filter({ hasText: 'Hello from Requesty' })).toBeVisible({ timeout: 60_000 })

  const modelsRequest = llm.requests.find(r => r.method === 'GET' && r.url === '/v1/models')
  expect(modelsRequest?.headers.authorization).toBe('Bearer rq-e2e-key')
  expect(modelsRequest?.headers['x-title']).toBe('Nexgile Code')
  const chat = llm.requests.filter(r => r.method === 'POST' && r.url === '/v1/chat/completions')
  expect(chat.length).toBeGreaterThan(0)
  for (const request of chat) {
    expect(request.headers.authorization).toBe('Bearer rq-e2e-key')
    expect(request.headers['x-title']).toBe('Nexgile Code')
    expect(request.headers['http-referer']).toBe('https://code.nexgile.com')
    expect(request.body?.model).toBe('anthropic/claude-sonnet-5')
  }
  expect(pageErrors).toEqual([])
})

test('GCP Vertex AI asks for a project and region, with Claude or Gemini models', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  await pickProvider(window, 'GCP Vertex AI')

  await expect(window.locator('#api-key')).toHaveCount(0)
  await expect(window.getByText('To use Google Cloud Vertex AI, you need to:')).toBeVisible()
  await expect(window.getByText('Google Cloud Credentials')).toBeVisible()
  await expect(window.getByText('Google Cloud Key File Path')).toBeVisible()
  await expect(window.locator('#vertex-region')).toHaveText('us-east5')
  // Claude models from the Vertex registry, the reference default first
  await expect(window.getByRole('button', { name: 'claude-opus-5', exact: true }).first()).toBeVisible()

  // No project id: the form says what is missing
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText('Enter your Google Cloud project ID.')).toBeVisible()

  // A malformed credentials JSON is refused by the server
  await window.locator('#vertex-project-id').fill('my-gcp-project')
  await window.locator('#vertex-credentials-json').fill('{"not": "a key"}')
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText(/no "type" field/)).toBeVisible()

  // Application default credentials: saved without a key
  await window.locator('#vertex-credentials-json').fill('')
  await window.locator('#vertex-region').click()
  await window.getByRole('option', { name: 'europe-west4' }).click()
  // 1M context window (Beta) is a Claude option, as in the reference
  const oneM = window.getByLabel('Enable 1M context window (Beta)')
  await expect(oneM).toBeVisible()
  await expect(window.getByText('Extends context window to 1 million tokens for Claude Sonnet 4.x / Claude Opus 4.6')).toBeVisible()
  await window.getByRole('button', { name: 'Gemini', exact: true }).click()
  await expect(oneM).toHaveCount(0)
  await window.getByRole('button', { name: 'Claude', exact: true }).click()
  await oneM.check()
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible({ timeout: 60_000 })
  const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { llmConnections?: Array<{ providerPreset?: string; vertex?: Record<string, unknown> }> }
  const vertex = config.llmConnections?.find(c => c.providerPreset === 'vertex')?.vertex
  expect(vertex).toMatchObject({ family: 'claude', projectId: 'my-gcp-project', region: 'europe-west4', enable1MContext: true })
  expect(pageErrors).toEqual([])
})
