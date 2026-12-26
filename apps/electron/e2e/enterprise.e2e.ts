/**
 * Enterprise controls: OpenTelemetry export of agent activity (CW-72, issue #80),
 * audit export of sessions and tool calls (CW-73, issue #81) and the optional
 * Nexgile account sign-in for licensing (KR-04, issue #82).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { breakKnownFolders } from './support/app'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { otlpAttr, startFakeOtlpCollector, type FakeOtlpCollector } from './support/fake-otlp-collector'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server'
import { fakeBrowser } from './support/fake-browser'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'
const REPLY = 'Telemetry reply from the fake model.'
const PROMPT = 'Confidential question about project Zeta'

let llm: FakeLlmServer
let collector: FakeOtlpCollector

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, model: MODEL })
  collector = await startFakeOtlpCollector()
})

test.afterEach(async () => {
  await llm.close()
  await collector.close()
})

/** Onboarding against the fake OpenAI-compatible model server. */
export async function setUpFakeModel(window: Page, baseUrl: string): Promise<void> {
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(MODEL)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
}

export async function openSettingsPage(window: Page, pageName: string): Promise<void> {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: pageName }).click()
}

export async function closeSettings(window: Page): Promise<void> {
  await window.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(window.getByRole('dialog')).toBeHidden()
}

test('exports agent activity to an OpenTelemetry collector over OTLP/protobuf without prompt content (CW-72)', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm.baseUrl)

  // Settings → Enterprise → OpenTelemetry
  await openSettingsPage(window, 'Enterprise')
  await expect(window.getByText('OpenTelemetry', { exact: true })).toBeVisible()
  await expect(window.getByTestId('otel-status')).toHaveText('Not exporting')
  await window.getByRole('switch', { name: 'Export agent activity' }).click()
  await window.getByPlaceholder('http://localhost:4318').fill(collector.endpoint)
  // A line that cannot be read is named and stays, instead of being left out of what is saved (#1113)
  await window.getByPlaceholder('Authorization: Bearer …').fill('Authorization Bearer e2e-token')
  await window.getByRole('button', { name: 'Save' }).click()
  await expect(window.getByText('Line 1 of the headers cannot be read. Write it as Name: value.')).toBeVisible()
  await expect(window.getByPlaceholder('Authorization: Bearer …')).toHaveValue('Authorization Bearer e2e-token')
  await window.getByPlaceholder('Authorization: Bearer …').fill('Authorization: Bearer e2e-token')
  // Content capture is off by default
  await expect(window.getByRole('switch', { name: 'Include prompt and tool content' })).toHaveAttribute('aria-checked', 'false')
  await window.getByRole('button', { name: 'Save' }).click()
  await expect(window.getByTestId('otel-status')).toContainText('Exported 0 events')

  // A test event reaches the collector with the configured header
  await window.getByRole('button', { name: 'Send test event' }).click()
  await expect(window.getByTestId('otel-test-result')).toHaveText('The collector accepted the test event.')
  const testRequest = collector.requests.find(r => r.signal === 'logs')
  expect(testRequest?.contentType).toBe('application/x-protobuf')
  expect(testRequest?.headers.authorization).toBe('Bearer e2e-token')
  expect(collector.logRecords().some(r => r.eventName === 'nexgile.test')).toBe(true)

  // A chat turn is exported as events, a trace and metrics
  await closeSettings(window)
  await window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New/ }).click()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(PROMPT)
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  await expect.poll(() => collector.logRecords().some(r => r.eventName === 'nexgile.api_request'), { timeout: 30_000 }).toBe(true)
  await expect.poll(() => collector.spans().some(s => s.name === 'nexgile.turn'), { timeout: 30_000 }).toBe(true)
  await expect.poll(() => collector.metrics().some(m => m.name === 'nexgile.token.usage'), { timeout: 30_000 }).toBe(true)

  const events = collector.logRecords()
  const names = events.map(r => r.eventName)
  expect(names).toContain('nexgile.session_start')
  expect(names).toContain('nexgile.user_prompt')
  const prompt = events.find(r => r.eventName === 'nexgile.user_prompt')!
  expect(otlpAttr(prompt, 'prompt_length')).toBe(PROMPT.length)
  expect(otlpAttr(prompt, 'prompt')).toBeUndefined()
  expect(otlpAttr(prompt, 'model')).toBe(MODEL)
  const request = events.find(r => r.eventName === 'nexgile.api_request')!
  expect(otlpAttr(request, 'outcome')).toBe('success')
  expect(Number(otlpAttr(request, 'input_tokens'))).toBeGreaterThan(0)
  const turn = collector.spans().find(s => s.name === 'nexgile.turn')!
  expect(otlpAttr(turn, 'session.id')).toBe(otlpAttr(prompt, 'session.id'))

  // Content capture is off: neither the prompt nor the reply left the app
  const everything = JSON.stringify(collector.requests.map(r => r.body))
  expect(everything).not.toContain('Zeta')
  expect(everything).not.toContain('Telemetry reply')

  // Resource identifies the app
  const resource = collector.requests[0]!.body.resourceLogs?.[0]?.resource ?? collector.requests[0]!.body.resourceSpans?.[0]?.resource
  expect(otlpAttr(resource, 'service.name')).toBe('nexgile-code')

  expect(pageErrors).toEqual([])
})

test('exports prompt content over OTLP/JSON only when content capture is turned on (CW-72)', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm.baseUrl)

  await openSettingsPage(window, 'Enterprise')
  await window.getByRole('switch', { name: 'Export agent activity' }).click()

  // A collector that does not answer: the status is a long sentence and wraps beside the button, inside its card
  await window.getByPlaceholder('http://localhost:4318').fill('http://127.0.0.1:9')
  await window.getByRole('button', { name: 'Save' }).click()
  await window.getByRole('button', { name: 'Send test event' }).click()
  await expect(window.getByTestId('otel-test-result')).toContainText('The test event was not accepted')
  const status = window.getByTestId('otel-status')
  await expect(status).toContainText('Last error')
  await status.scrollIntoViewIfNeeded()
  const card = (await window.locator('[data-layout="settings-row"]').filter({ has: status }).boundingBox())!
  const words = (await status.boundingBox())!
  const button = (await window.getByRole('button', { name: 'Send test event' }).boundingBox())!
  expect(words.x).toBeGreaterThanOrEqual(card.x)
  expect(words.x + words.width).toBeLessThanOrEqual(button.x)

  await window.getByPlaceholder('http://localhost:4318').fill(collector.endpoint)
  await window.getByRole('radio', { name: 'HTTP/JSON' }).click()
  await window.getByRole('switch', { name: 'Include prompt and tool content' }).click()
  await window.getByRole('button', { name: 'Save' }).click()
  await expect(window.getByTestId('otel-status')).toContainText('Exported')

  await closeSettings(window)
  await window.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New/ }).click()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(PROMPT)
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  await expect.poll(() => collector.logRecords().some(r => r.eventName === 'nexgile.api_request'), { timeout: 30_000 }).toBe(true)
  expect(collector.requests.every(r => r.contentType === 'application/json')).toBe(true)
  const prompt = collector.logRecords().find(r => r.eventName === 'nexgile.user_prompt')!
  expect(otlpAttr(prompt, 'prompt')).toBe(PROMPT)
  const request = collector.logRecords().find(r => r.eventName === 'nexgile.api_request')!
  expect(String(otlpAttr(request, 'response'))).toContain(REPLY)
  expect(pageErrors).toEqual([])
})

test.describe('audit export', () => {
  let toolLlm: ToolCallLlmServer

  test.beforeEach(async () => {
    toolLlm = await startToolCallLlmServer({
      rules: [{ match: 'say hello', tool: 'bash', arguments: { command: 'echo hello-from-audit' } }],
    })
  })

  test.afterEach(async () => {
    await toolLlm.close()
  })

  test('exports sessions and tool calls as a verifiable audit record, and detects tampering (CW-73)', async ({ launch, profile }) => {
    test.setTimeout(200_000)
    const { app, window, pageErrors } = await launch()
    await setUpCustomEndpoint(window, toolLlm.baseUrl)
    await sendMessage(window, 'please say hello')
    await expect(window.getByText(/TOOL RESULT: hello-from-audit/).first()).toBeVisible({ timeout: 60_000 })

    mkdirSync(profile.home, { recursive: true })
    const jsonl = join(profile.home, 'audit.jsonl')
    const csv = join(profile.home, 'audit.csv')
    const stubDialogs = (savePath: string) => app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog
    }, savePath)

    // Windows can fail to resolve Documents (Electron's getPath throws): exporting still works.
    await breakKnownFolders(app)

    // JSON Lines, content off (the default)
    await stubDialogs(jsonl)
    await openSettingsPage(window, 'Enterprise')
    await expect(window.getByText('Audit export', { exact: true })).toBeVisible()
    await expect(window.getByRole('switch', { name: 'Include message and tool content' })).toHaveAttribute('aria-checked', 'false')
    await window.getByRole('button', { name: 'Export…' }).click()
    await expect(window.getByTestId('audit-result')).toContainText('1 sessions')
    await expect(window.getByTestId('audit-result')).toContainText(jsonl)

    const text = readFileSync(jsonl, 'utf8')
    const records = text.trim().split('\n').map(line => JSON.parse(line))
    expect(records[0]).toMatchObject({ seq: 1, type: 'audit_export', filters: { includeContent: false } })
    expect(records.at(-1)).toMatchObject({ type: 'audit_export_end', counts: { sessions: 1 } })
    const session = records.find(r => r.type === 'session')
    expect(session).toMatchObject({ model: 'fake-model', toolCallCount: 1 })
    const toolCall = records.find(r => r.type === 'tool_call')
    expect(toolCall).toMatchObject({ sessionId: session.sessionId, isError: false, inputKeys: expect.arrayContaining(['command']) })
    expect(toolCall.toolName.toLowerCase()).toBe('bash')
    expect(records.some(r => r.type === 'message' && r.role === 'user' && r.contentLength === 'please say hello'.length)).toBe(true)
    // No content without the toggle
    expect(text).not.toContain('hello-from-audit')
    expect(text).not.toMatch(/please say hello/i)
    expect(existsSync(`${jsonl}.sha256`)).toBe(true)

    // The untouched file verifies
    await window.getByRole('button', { name: 'Verify a file…' }).click()
    await expect(window.getByTestId('audit-verify-result')).toHaveText(`Intact: all ${records.length} records match their hash chain.`)

    // An edited record is detected
    const lines = text.trim().split('\n')
    const toolLine = lines.findIndex(line => line.includes('"type":"tool_call"'))
    lines[toolLine] = lines[toolLine]!.replace('"isError":false', '"isError":true')
    writeFileSync(jsonl, `${lines.join('\n')}\n`)
    await window.getByRole('button', { name: 'Verify a file…' }).click()
    await expect(window.getByTestId('audit-verify-result')).toHaveText(`Not intact at line ${toolLine + 1}: record was changed`)

    // A file picker left open longer than the 30 s request timeout still gets its answer (QA item 7:
    // a valid file used to show "Not intact at line -: Request timeout: audit:verify (30000ms)")
    writeFileSync(jsonl, text)
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (() => new Promise(resolve => setTimeout(() => resolve({ canceled: false, filePaths: [path] }), 35_000))) as typeof dialog.showOpenDialog
    }, jsonl)
    await window.getByRole('button', { name: 'Verify a file…' }).click()
    await expect(window.getByRole('button', { name: 'Verifying…' })).toBeDisabled()
    await expect(window.getByTestId('audit-verify-result')).toHaveText(`Intact: all ${records.length} records match their hash chain.`, { timeout: 45_000 })

    // CSV with content
    await stubDialogs(csv)
    await window.getByRole('radio', { name: 'CSV' }).click()
    await window.getByRole('switch', { name: 'Include message and tool content' }).click()
    await window.getByRole('button', { name: 'Export…' }).click()
    await expect(window.getByTestId('audit-result')).toContainText(csv)
    const csvText = readFileSync(csv, 'utf8')
    expect(csvText.split('\n')[0]).toContain('seq,type,timestamp,workspace_id,session_id')
    // (the composer capitalizes the first letter)
    expect(csvText).toMatch(/please say hello/i)
    expect(csvText).toContain('hello-from-audit')

    expect(pageErrors).toEqual([])
  })
})

test.describe('Nexgile account', () => {
  let provider: FakeOidcServer

  test.beforeEach(async () => {
    provider = await startFakeOidcServer()
  })

  test.afterEach(async () => {
    await provider.close()
  })

  test('signs in to a Nexgile account for licensing only; models keep using the own provider (KR-04)', async ({ launch, profile }) => {
    // A fake browser: follows the sign-in page's redirect back to the app's loopback callback
    const browser = fakeBrowser(profile.home)
    const env = { NEXGILE_ACCOUNT_ISSUER: provider.issuer, ...browser.env }

    const { app, window, pageErrors } = await launch({ env })
    await setUpFakeModel(window, llm.baseUrl)

    // Settings → Account: signed out, the account server comes from NEXGILE_ACCOUNT_ISSUER
    await openSettingsPage(window, 'Account')
    await expect(window.getByTestId('account-status')).toHaveText('Not signed in')
    await expect(window.getByTestId('account-server')).toHaveText(provider.issuer)
    await expect(window.getByText('Set by NEXGILE_ACCOUNT_ISSUER')).toBeVisible()
    await expect(window.getByText('Your own providers', { exact: true })).toBeVisible()

    // Sign in through the browser
    await window.getByRole('button', { name: 'Sign in with Nexgile' }).click()
    await expect(window.getByTestId('account-status')).toContainText('Dev User', { timeout: 20_000 })
    await expect(window.getByTestId('account-status')).toContainText('dev@example.com')
    await expect(window.getByText('Example Org')).toBeVisible()
    await expect(window.getByTestId('account-license')).toContainText('Pro · Active')
    await expect(window.getByTestId('account-license')).toContainText('5 seats')
    await expect(window.getByTestId('account-last-checked')).toBeVisible()

    // The browser opened the account server's authorize page once, with PKCE and a loopback redirect
    const opened = browser.opened()
    expect(opened).toHaveLength(1)
    const authorize = new URL(opened[0]!)
    expect(authorize.origin).toBe(provider.issuer)
    expect(authorize.searchParams.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+\/callback$/)
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
    expect(provider.licenseRequests.length).toBeGreaterThan(0)

    // Tokens are in the encrypted credential store, not in account.json
    const saved = readFileSync(join(profile.configDir, 'account.json'), 'utf-8')
    expect(JSON.parse(saved)).toMatchObject({ issuer: provider.issuer, profile: { id: 'user-123' }, license: { plan: 'Pro' } })
    expect(saved).not.toMatch(/access_token|refreshToken|"value"/)

    // Model access is unchanged: the chat goes to the user's own provider with the user's own key
    await closeSettings(window)
    await sendMessage(window, PROMPT)
    await expect(window.getByText(REPLY).first()).toBeVisible({ timeout: 60_000 })
    expect(llm.requests.length).toBeGreaterThan(0)
    expect(llm.requests.map(r => r.headers.authorization)).toEqual(llm.requests.map(() => `Bearer ${API_KEY}`))

    // The audit record names the signed-in account
    mkdirSync(profile.home, { recursive: true })
    const jsonl = join(profile.home, 'audit-account.jsonl')
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog
    }, jsonl)
    await openSettingsPage(window, 'Enterprise')
    await window.getByRole('button', { name: 'Export…' }).click()
    await expect(window.getByTestId('audit-result')).toContainText(jsonl)
    const header = JSON.parse(readFileSync(jsonl, 'utf8').split('\n')[0]!)
    expect(header.account).toEqual({ id: 'user-123', email: 'dev@example.com' })
    await closeSettings(window)
    await app.close()

    // Still signed in after a restart
    const second = await launch({ env })
    await openSettingsPage(second.window, 'Account')
    await expect(second.window.getByTestId('account-status')).toContainText('Dev User')

    // Check license picks up a change on the server
    provider.setLicense({ status: 'trial', plan: 'Team', expires_at: '2099-01-01T00:00:00Z' })
    await second.window.getByRole('button', { name: 'Check license' }).click()
    await expect(second.window.getByTestId('account-license')).toContainText('Team · Trial')

    // Sign out: tokens revoked and removed
    await second.window.getByRole('button', { name: 'Sign out' }).click()
    await expect(second.window.getByTestId('account-status')).toHaveText('Not signed in')
    expect(provider.revoked.map(r => r.hint)).toEqual(['refresh_token', 'access_token'])
    expect(existsSync(join(profile.configDir, 'account.json'))).toBe(false)

    expect(pageErrors).toEqual([])
    expect(second.pageErrors).toEqual([])
  })
})
