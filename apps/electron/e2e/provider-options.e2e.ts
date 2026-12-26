/**
 * PRV-02: provider-specific options in the connection setup form. Amazon Bedrock
 * (auth method, custom ARN, cross-region / global inference, service tier, VPC
 * endpoint, prompt caching, 1M context), OpenAI Compatible (custom headers, Host
 * header, reasoning), Ollama (API key, num_ctx), OpenRouter routing, Mistral's
 * Codestral base URL, the Z.ai entrypoint and Anthropic's custom base URL and
 * Authorization header. The OpenAI-compatible and Anthropic ones chat against a local
 * fake server, so what reaches the wire is checked too.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendMessage } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { sendPrompt, startNewSession, transcriptMessage } from './support/chat'
import { openSettingsPage } from './support/settings-dialog'

let llm: FakeLlmServer | undefined
let anthropic: FakeAnthropicServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
  await anthropic?.close()
  anthropic = undefined
})

const SHOTS = process.env.PRV02_SCREENSHOTS
async function shot(window: Page, name: string): Promise<void> {
  if (SHOTS) await window.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })
}

/** "Choose your provider": opens its API Provider list. */
async function openProviderList(window: Page): Promise<void> {
  await window.getByTestId('api-provider').click()
}

async function finishOnboarding(window: Page): Promise<void> {
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible({ timeout: 90_000 })
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: /^Permissions:/ })).toBeVisible()
}

function connections(configDir: string): any[] {
  return (JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).llmConnections ?? []) as any[]
}

function chatRequests(server: FakeLlmServer) {
  return server.requests.filter(r => r.method === 'POST' && r.url === '/v1/chat/completions' && Array.isArray(r.body?.tools) && r.body.tools.length > 0)
}

test('OpenAI Compatible sends custom headers, the Host header and the reasoning effort', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'Hello with headers', model: 'fake-model' })
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill('sk-compat')
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill('fake-model')

  await expect(window.getByTestId('openai-compatible-options')).toBeVisible()
  // Headers, Host header and reasoning sit under "Advanced options", closed for a new connection
  await expect(window.getByRole('button', { name: 'Add header' })).toBeHidden()
  await window.getByRole('button', { name: 'Advanced options' }).click()
  await window.getByRole('button', { name: 'Add header' }).click()
  await window.getByTestId('custom-header-name-0').fill('X-Team')
  await window.getByTestId('custom-header-value-0').fill('platform')
  // A header name with a space is refused before saving
  await window.getByRole('button', { name: 'Add header' }).click()
  await window.getByTestId('custom-header-name-1').fill('Bad Name')
  await window.getByTestId('custom-header-value-1').fill('x')
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText(/not a valid header name/i)).toBeVisible()
  // So is a value that no request can carry, with the place to look at (#1803)
  await window.getByTestId('custom-header-name-1').fill('X-Key')
  await window.getByTestId('custom-header-value-1').fill('a “b”')
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText('The value of "X-Key" cannot be sent: a header has no line breaks, curly quotes, emoji or letters of other alphabets. Look at character 3.')).toBeVisible()
  await window.getByRole('button', { name: 'Remove header' }).nth(1).click()

  await window.getByLabel('Use custom Host header').check()
  await window.getByTestId('host-header').fill('llm.internal.example')
  await window.getByLabel('Enable Reasoning Effort').check()
  await shot(window, 'openai-compatible-options')

  await finishOnboarding(window)
  await sendMessage(window, 'hi with headers')
  await expect(window.getByRole('paragraph').filter({ hasText: 'Hello with headers' })).toBeVisible({ timeout: 60_000 })

  const chat = chatRequests(llm)
  expect(chat.length).toBeGreaterThan(0)
  for (const request of chat) {
    expect(request.headers['x-team']).toBe('platform')
    expect(request.headers.host).toBe('llm.internal.example')
    expect(request.headers.authorization).toBe('Bearer sk-compat')
    expect(typeof request.body?.reasoning_effort).toBe('string')
  }
  expect(pageErrors).toEqual([])
})

test('Ollama takes an optional API key and a context window sent as num_ctx', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'Hello from Ollama', model: 'qwen3-coder' })
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  await window.getByRole('menuitem', { name: 'Local model', exact: true }).click()
  await window.getByTestId('provider-continue').click()
  await window.locator('#local-base-url').fill(llm.baseUrl)
  await window.locator('#local-model').fill('qwen3-coder')
  await window.getByTestId('local-api-key').fill('ollama-secret')
  await window.locator('#ollama-num-ctx').fill('64')
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText(/at least 128/i)).toBeVisible()
  await window.locator('#ollama-num-ctx').fill('32768')
  await shot(window, 'ollama-options')

  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible({ timeout: 60_000 })
  await window.getByRole('button', { name: 'Get Started' }).click()
  await sendMessage(window, 'hi ollama')
  await expect(window.getByRole('paragraph').filter({ hasText: 'Hello from Ollama' })).toBeVisible({ timeout: 60_000 })

  const chat = chatRequests(llm)
  expect(chat.length).toBeGreaterThan(0)
  for (const request of chat) {
    expect(request.headers.authorization).toBe('Bearer ollama-secret')
    expect(request.body?.options?.num_ctx).toBe(32768)
  }
  expect(pageErrors).toEqual([])
})

test('Amazon Bedrock options are checked and saved on the connection', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await openProviderList(window)
  await window.getByRole('menuitem', { name: 'Amazon Bedrock', exact: true }).click()

  // Four auth methods
  for (const method of ['iam_credentials', 'profile', 'api_key', 'environment']) {
    await expect(window.getByTestId(`bedrock-auth-${method}`)).toBeVisible()
  }
  await window.getByTestId('bedrock-auth-api_key').click()
  await expect(window.getByTestId('aws-bedrock-api-key')).toBeVisible()
  await window.getByTestId('bedrock-auth-profile').click()
  await expect(window.getByTestId('aws-bedrock-api-key')).toHaveCount(0)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText('Enter the AWS profile name.')).toBeVisible()
  await window.getByTestId('aws-profile').fill('team-dev')
  await window.locator('#aws-region').fill('us-east-1')

  // Custom ARN: format and region are checked
  await window.getByLabel('Use custom ARN').check()
  await window.getByTestId('bedrock-custom-arn').fill('arn:aws:bedrock:wrong')
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText('Invalid ARN format. Please check the format requirements.')).toBeVisible()
  await window.getByTestId('bedrock-custom-arn').fill('arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/team')
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText(/The region in your ARN \(eu-west-1\)/)).toBeVisible()
  const arn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/team'
  await window.getByTestId('bedrock-custom-arn').fill(arn)
  // An ARN names its own inference profile, so the inference scope does not apply
  await expect(window.getByLabel('Use cross-region inference')).toBeDisabled()
  await expect(window.getByLabel(/Use global inference/)).toBeDisabled()
  await shot(window, 'bedrock-custom-arn')
  await window.getByLabel('Use custom ARN').uncheck()

  // Cross-region inference stays the default; global inference replaces it
  await expect(window.getByLabel('Use cross-region inference')).toBeChecked()
  await window.getByLabel(/Use global inference/).check()
  await expect(window.getByLabel('Use cross-region inference')).not.toBeChecked()
  await window.getByTestId('bedrock-service-tier').click()
  await window.getByRole('option', { name: /^Flex/ }).click()
  await window.getByLabel('Use custom VPC endpoint').check()
  await window.getByTestId('bedrock-vpc-endpoint').fill('https://vpce-1.bedrock-runtime.us-east-1.vpce.amazonaws.com')
  await window.getByLabel('Enable prompt caching').uncheck()
  await window.getByLabel('Enable 1M context window (Beta)').check()
  await shot(window, 'bedrock-options')

  await finishOnboarding(window)
  const bedrock = connections(profile.configDir).find(c => c.piAuthProvider === 'amazon-bedrock')
  expect(bedrock?.authType).toBe('environment')
  expect(bedrock?.providerOptions?.bedrock).toEqual({
    region: 'us-east-1',
    profile: 'team-dev',
    globalInference: true,
    serviceTier: 'flex',
    vpcEndpoint: 'https://vpce-1.bedrock-runtime.us-east-1.vpce.amazonaws.com',
    promptCaching: false,
    enable1MContext: true,
  })
  expect(String(bedrock?.defaultModel)).toMatch(/^pi\/global\./)
  expect(pageErrors).toEqual([])
})

test('OpenRouter routing, the Codestral base URL and the Z.ai entrypoint are offered and saved', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await openProviderList(window)

  // Z.ai: the entrypoint picks the base URL (no base URL field)
  await window.getByRole('menuitem', { name: 'z.ai (GLM)', exact: true }).click()
  await expect(window.getByTestId('zai-entrypoint')).toBeVisible()
  await expect(window.locator('#base-url')).toHaveCount(0)
  await window.getByTestId('zai-entrypoint-trigger').click()
  for (const name of ['International Coding Plan', 'International Standard', 'China Coding Plan', 'China Standard']) {
    await expect(window.getByRole('option', { name: new RegExp(name, 'i') })).toBeVisible()
  }
  await window.keyboard.press('Escape')
  await shot(window, 'zai-entrypoint')

  // Mistral: optional Codestral base URL
  await expect(window.getByTestId('api-provider')).toHaveText('z.ai (GLM)')
  await openProviderList(window)
  await window.getByRole('menuitem', { name: 'Mistral', exact: true }).click()
  await expect(window.locator('#codestral-base-url')).toBeVisible()
  await shot(window, 'mistral-codestral')

  // OpenRouter: provider order and fallbacks, saved with the connection
  await expect(window.getByTestId('api-provider')).toHaveText('Mistral')
  await openProviderList(window)
  await window.getByRole('menuitem', { name: 'OpenRouter', exact: true }).click()
  await expect(window.getByTestId('openrouter-routing')).toBeVisible()
  await window.locator('#openrouter-provider-order').fill('anthropic, amazon-bedrock')
  await window.getByLabel('Allow other providers when these are unavailable').uncheck()
  await window.locator('#api-key').fill('sk-or-e2e')
  await shot(window, 'openrouter-routing')
  await window.getByTestId('provider-finish').click()
  // The key cannot be checked offline; the connection may still be saved or the test chat fail.
  await expect(window.getByText("You're all set!").or(window.getByTestId('setup-error'))).toBeVisible({ timeout: 90_000 })
  const openRouter = connections(profile.configDir).find(c => c.piAuthProvider === 'openrouter')
  if (openRouter) expect(openRouter.providerOptions).toEqual({ openRouter: { order: ['anthropic', 'amazon-bedrock'], allowFallbacks: false } })
  expect(pageErrors).toEqual([])
})

test('Anthropic: a custom base URL and the key as the Authorization header, on the Pi backend and on Claude', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  anthropic = await startFakeAnthropicServer('echo PRV02-ANTHROPIC')

  // The API key screen's Anthropic preset (the Pi backend), set up in the form
  const first = await launch()
  const form = first.window
  await openProviderList(form)
  await form.getByRole('menuitem', { name: 'Anthropic', exact: true }).click()
  await expect(form.getByTestId('api-provider')).toHaveText('Anthropic')
  await expect(form.getByTestId('anthropic-options')).toBeVisible()
  await expect(form.getByTestId('anthropic-base-url')).toHaveCount(0)
  await form.locator('#api-key').fill('sk-ant-e2e')
  await form.getByLabel('Use custom base URL').check()
  // A base URL that is no http(s) URL is refused before saving
  await form.getByTestId('anthropic-base-url').fill('gateway.example.com')
  await form.getByTestId('provider-finish').click()
  await expect(form.getByTestId('provider-options-error')).toHaveText('Enter a base URL that starts with http:// or https://.')
  await form.getByTestId('anthropic-base-url').fill(anthropic.url)
  await form.getByLabel('Pass Anthropic API Key as Authorization header instead of X-Api-Key').check()
  await shot(form, 'anthropic-options')
  await finishOnboarding(form)

  const saved = connections(profile.configDir).find(c => c.piAuthProvider === 'anthropic')
  expect(saved?.providerOptions).toEqual({ anthropic: { baseUrl: anthropic.url, useAuthToken: true } })
  await sendMessage(form, 'hi anthropic')
  await expect(form.getByRole('paragraph').filter({ hasText: 'OK' }).first()).toBeVisible({ timeout: 60_000 })
  // The connection test and the chat both went to the custom base URL with Bearer, never x-api-key
  expect(anthropic.requestMeta.length).toBeGreaterThan(1)
  for (const { path, headers } of anthropic.requestMeta) {
    expect(path).toBe('/v1/messages')
    expect(headers.authorization).toBe('Bearer sk-ant-e2e')
    expect(headers['x-api-key']).toBeUndefined()
  }
  expect(first.pageErrors).toEqual([])

  // Editing the connection shows the options it has
  await openEditFirstConnection(form)
  await expect(form.getByTestId('anthropic-base-url')).toHaveValue(anthropic.url)
  await expect(form.getByLabel('Pass Anthropic API Key as Authorization header instead of X-Api-Key')).toBeChecked()
  await first.app.close()

  // Claude (Anthropic API Key): the same options reach the Claude Code CLI as ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  for (const connection of config.llmConnections) {
    Object.assign(connection, {
      providerType: 'anthropic', authType: 'api_key', defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'],
      providerOptions: { anthropic: { baseUrl: anthropic.url, useAuthToken: true } },
    })
    delete connection.baseUrl
    delete connection.piAuthProvider
    delete connection.customEndpoint
  }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  const before = anthropic.requestMeta.length
  const { window, pageErrors } = await launch({
    env: {
      NO_PROXY: '127.0.0.1,localhost',
      no_proxy: '127.0.0.1,localhost',
      // When the tests themselves run inside a hosted Claude session, the CLI would use that
      // session's own credentials instead of the connection's key; a user's machine has none.
      CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '',
      CLAUDE_CODE_REMOTE: '',
      CLAUDE_SESSION_INGRESS_TOKEN_FILE: '',
      CLAUDE_CODE_OAUTH_TOKEN: '',
      CLAUDE_CODE_SESSION_ACCESS_TOKEN: '',
    },
  })
  await startNewSession(window)
  await sendPrompt(window, 'hi claude')
  await expect(transcriptMessage(window, 'Tool result: PRV02-ANTHROPIC')).toBeVisible({ timeout: 120_000 })
  const claude = anthropic.requestMeta.slice(before)
  expect(claude.length).toBeGreaterThan(0)
  for (const { headers } of claude) {
    expect(headers.authorization).toBe('Bearer sk-ant-e2e')
    expect(headers['x-api-key']).toBeUndefined()
  }
  expect(pageErrors).toEqual([])
})

/** Settings → AI → the first profile's menu → Edit. */
async function openEditFirstConnection(window: Page): Promise<void> {
  await openSettingsPage(window, 'AI Provider')
  const more = window.getByRole('dialog').locator('[data-layout="settings-row"]').getByRole('button', { name: 'More' }).first()
  await expect(async () => {
    if (await more.getAttribute('data-state') !== 'open') await more.click()
    await expect(window.getByRole('menuitem', { name: 'Edit', exact: true })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await window.getByRole('menuitem', { name: 'Edit', exact: true }).click()
}
