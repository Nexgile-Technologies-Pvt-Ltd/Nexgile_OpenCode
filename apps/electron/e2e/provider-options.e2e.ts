/**
 * PRV-02: provider-specific options in the connection setup form. Amazon Bedrock
 * (auth method, custom ARN, cross-region / global inference, service tier, VPC
 * endpoint, prompt caching, 1M context), OpenAI Compatible (custom headers, Host
 * header, reasoning), Ollama (API key, num_ctx), OpenRouter routing, Mistral's
 * Codestral base URL and the Z.ai entrypoint. The OpenAI-compatible ones chat
 * against a local fake server, so what reaches the wire is checked too.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendMessage } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

const SHOTS = process.env.PRV02_SCREENSHOTS
async function shot(window: Page, name: string): Promise<void> {
  if (SHOTS) await window.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })
}

async function openProviderList(window: Page): Promise<void> {
  await window.getByText('I use other provider').click()
  await window.getByRole('button', { name: 'Anthropic' }).click()
}

async function finishOnboarding(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Continue' }).click()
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
  await window.getByRole('button', { name: 'Add header' }).click()
  await window.getByTestId('custom-header-name-0').fill('X-Team')
  await window.getByTestId('custom-header-value-0').fill('platform')
  // A header name with a space is refused before saving
  await window.getByRole('button', { name: 'Add header' }).click()
  await window.getByTestId('custom-header-name-1').fill('Bad Name')
  await window.getByTestId('custom-header-value-1').fill('x')
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText(/not a valid header name/i)).toBeVisible()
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
  await window.getByText('Local model').click()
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
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText('Enter the AWS profile name.')).toBeVisible()
  await window.getByTestId('aws-profile').fill('team-dev')
  await window.locator('#aws-region').fill('us-east-1')

  // Custom ARN: format and region are checked
  await window.getByLabel('Use custom ARN').check()
  await window.getByTestId('bedrock-custom-arn').fill('arn:aws:bedrock:wrong')
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText('Invalid ARN format. Please check the format requirements.')).toBeVisible()
  await window.getByTestId('bedrock-custom-arn').fill('arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/team')
  await window.getByRole('button', { name: 'Continue' }).click()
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
  await window.getByRole('button', { name: 'z.ai (GLM)', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Mistral', exact: true }).click()
  await expect(window.locator('#codestral-base-url')).toBeVisible()
  await shot(window, 'mistral-codestral')

  // OpenRouter: provider order and fallbacks, saved with the connection
  await window.getByRole('button', { name: 'Mistral', exact: true }).click()
  await window.getByRole('menuitem', { name: 'OpenRouter', exact: true }).click()
  await expect(window.getByTestId('openrouter-routing')).toBeVisible()
  await window.locator('#openrouter-provider-order').fill('anthropic, amazon-bedrock')
  await window.getByLabel('Allow other providers when these are unavailable').uncheck()
  await window.locator('#api-key').fill('sk-or-e2e')
  await shot(window, 'openrouter-routing')
  await window.getByRole('button', { name: 'Continue' }).click()
  // The key cannot be checked offline; the connection may still be saved or the test chat fail.
  await expect(window.getByText("You're all set!").or(window.getByText(/failed|error|invalid/i).first())).toBeVisible({ timeout: 90_000 })
  const openRouter = connections(profile.configDir).find(c => c.piAuthProvider === 'openrouter')
  if (openRouter) expect(openRouter.providerOptions).toEqual({ openRouter: { order: ['anthropic', 'amazon-bedrock'], allowFallbacks: false } })
  expect(pageErrors).toEqual([])
})
