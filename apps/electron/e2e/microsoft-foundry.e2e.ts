/**
 * COW-03: Claude on Microsoft Foundry. The provider is set up in the provider list with a
 * resource or endpoint, a key or Microsoft Entra ID, and deployment names; a chat runs on the
 * Claude Agent SDK's Foundry route (`CLAUDE_CODE_USE_FOUNDRY`), uses a tool and reports usage.
 * A fake Anthropic Messages server stands in for the Foundry endpoint.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { transcriptMessage, sendPrompt } from './support/chat'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { findSessionDirs } from './support/session-dirs'
import { openSettingsPage } from './support/settings-dialog'

const TOOL_OUTPUT = 'FOUNDRY-TOOL-OK'
const NO_PROXY = { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }

let foundry: FakeAnthropicServer | undefined

test.afterEach(async () => {
  await foundry?.close()
  foundry = undefined
})

async function pickFoundry(window: Page): Promise<void> {
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: 'Microsoft Foundry', exact: true }).click()
}

async function finishOnboarding(window: Page): Promise<void> {
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible({ timeout: 60_000 })
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: /^Permissions:/ })).toBeVisible()
}

async function executeMode(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

/** Requests of the agent loop (they offer tools), not the title or summary calls. */
const agentRequests = (server: FakeAnthropicServer) =>
  server.requests.map((body, i) => ({ body, meta: server.requestMeta[i]! })).filter(r => Array.isArray(r.body.tools) && r.body.tools.length > 0)

function storedConnection(configDir: string): Record<string, any> | undefined {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { llmConnections?: Array<Record<string, any>> }
  return config.llmConnections?.find(c => c.providerPreset === 'microsoft-foundry')
}

function sessionUsage(configDir: string): Record<string, number> | undefined {
  for (const dir of findSessionDirs(configDir)) {
    const header = JSON.parse(readFileSync(join(dir, 'session.jsonl'), 'utf-8').split('\n')[0]!)
    if (header.tokenUsage?.inputTokens > 0) return header.tokenUsage
  }
  return undefined
}

test('a Foundry deployment of Claude chats with the resource key, uses a tool and reports usage', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  foundry = await startFakeAnthropicServer(`echo ${TOOL_OUTPUT}`)
  const { window, pageErrors } = await launch({ env: NO_PROXY })
  await pickFoundry(window)

  await expect(window.getByText('To use Claude on Microsoft Foundry, you need to:')).toBeVisible()
  await expect(window.getByText('Foundry API Key', { exact: true })).toBeVisible()
  // The generic model field is replaced by the deployment names
  await expect(window.locator('#connection-default-model')).toHaveCount(0)

  // What is missing is said in the form
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText('Enter your Foundry resource name or endpoint.')).toBeVisible()
  await window.locator('#foundry-endpoint').fill(foundry.url)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText('Enter the name of at least one Claude deployment.')).toBeVisible()
  await window.locator('#foundry-deployments').fill('claude-sonnet-5, claude-haiku-5-5')
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText('Enter your Foundry API key, or choose Microsoft Entra ID.')).toBeVisible()

  await window.locator('#api-key').fill('test-foundry-key')
  await finishOnboarding(window)

  const connection = storedConnection(profile.configDir)
  expect(connection).toMatchObject({
    name: 'Microsoft Foundry',
    providerType: 'anthropic',
    authType: 'api_key',
    foundry: { baseUrl: foundry.url, auth: 'api_key' },
    defaultModel: 'claude-sonnet-5',
  })
  expect(connection?.baseUrl).toBeUndefined()
  // The key is in the credential store, never in config.json
  expect(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).not.toContain('test-foundry-key')

  await executeMode(window)
  await sendPrompt(window, 'Run the Foundry probe')
  await expect(transcriptMessage(window, `Tool result: ${TOOL_OUTPUT}`)).toBeVisible({ timeout: 120_000 })

  // The agent loop went to the Foundry endpoint (only ANTHROPIC_FOUNDRY_BASE_URL names it) with the
  // deployment name and the resource key
  const requests = agentRequests(foundry)
  expect(requests.length).toBeGreaterThanOrEqual(2)
  for (const { body, meta } of requests) {
    expect(meta.path).toBe('/v1/messages')
    expect(body.model).toBe('claude-sonnet-5')
    // Foundry's Anthropic endpoint takes the resource key as x-api-key
    expect(meta.headers['x-api-key']).toBe('test-foundry-key')
    expect(meta.headers.authorization).toBeUndefined()
  }
  // Every request, the CLI's own side requests included, names one of the deployments
  expect(new Set(foundry.requests.map(r => r.model))).toEqual(new Set(['claude-sonnet-5', 'claude-haiku-5-5']))
  // The Bash tool ran and its result went back to the model
  expect(foundry.results.some(r => r.includes(TOOL_OUTPUT))).toBe(true)

  // Usage is reported for the session
  // (the context size is saved as the reply streams; the turn's output once its result is in)
  await expect.poll(() => sessionUsage(profile.configDir)?.outputTokens ?? 0, { timeout: 20_000 }).toBeGreaterThan(0)
  expect(sessionUsage(profile.configDir)).toMatchObject({ inputTokens: expect.any(Number), outputTokens: expect.any(Number) })
  expect(sessionUsage(profile.configDir)!.inputTokens).toBeGreaterThan(0)

  // Validate Connection tests the Foundry route itself (key and deployment), not ANTHROPIC_API_KEY. The chat's side
  // requests can still be coming in (macOS, Tests run 48861475829): count from when none has come for 2 s
  let seen = -1
  await expect.poll(() => {
    const quiet = foundry!.requests.length === seen
    seen = foundry!.requests.length
    return quiet
  }, { intervals: [2_000], timeout: 30_000 }).toBe(true)
  const before = foundry.requests.length
  await openSettingsPage(window, 'AI Provider')
  const settings = window.getByRole('dialog')
  const row = settings.locator('[data-layout="settings-row"]').filter({ hasText: /^Microsoft Foundry/ })
  const more = row.getByRole('button', { name: 'More' })
  await expect(async () => {
    if (await more.getAttribute('data-state') !== 'open') await more.click()
    await expect(window.getByRole('menuitem', { name: 'Validate Connection' })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await window.getByRole('menuitem', { name: 'Validate Connection' }).click()
  await expect(settings.getByText('Connection valid')).toBeVisible({ timeout: 60_000 })
  const check = foundry.requests.slice(before).map((body, i) => ({ body, meta: foundry!.requestMeta[before + i]! }))
  expect(check.length).toBeGreaterThan(0)
  expect(check.map(r => [r.body.model, r.meta.headers['x-api-key'] === 'test-foundry-key'])).toEqual(check.map(() => ['claude-sonnet-5', true]))
  expect(pageErrors).toEqual([])
})

test('a Foundry connection can sign in with Microsoft Entra ID instead of a key', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  foundry = await startFakeAnthropicServer(`echo ${TOOL_OUTPUT}`)
  // No Azure sign-in in the test machine: the SDK is told to skip getting an Entra ID token
  const { window, pageErrors } = await launch({ env: { ...NO_PROXY, CLAUDE_CODE_SKIP_FOUNDRY_AUTH: '1' } })
  await pickFoundry(window)

  await window.getByRole('button', { name: 'Microsoft Entra ID', exact: true }).click()
  await expect(window.locator('#api-key')).toHaveCount(0)
  await expect(window.getByText(/Signs in with your Azure credentials/)).toBeVisible()
  await window.locator('#foundry-endpoint').fill(`${foundry.url}/v1/messages`)
  await window.locator('#foundry-deployments').fill('team-claude')
  await finishOnboarding(window)

  expect(storedConnection(profile.configDir)).toMatchObject({
    authType: 'environment',
    foundry: { baseUrl: foundry.url, auth: 'entra_id' },
    models: ['team-claude'],
    defaultModel: 'team-claude',
  })

  await executeMode(window)
  await sendPrompt(window, 'Run the Foundry probe')
  await expect(transcriptMessage(window, `Tool result: ${TOOL_OUTPUT}`)).toBeVisible({ timeout: 120_000 })
  const requests = agentRequests(foundry)
  expect(requests.length).toBeGreaterThanOrEqual(2)
  for (const { body, meta } of requests) {
    expect(body.model).toBe('team-claude')
    expect(meta.headers['x-api-key']).toBeUndefined()
    expect(meta.headers['api-key']).toBeUndefined()
  }
  expect(foundry.requests.every(r => r.model === 'team-claude')).toBe(true)
  expect(pageErrors).toEqual([])
})
