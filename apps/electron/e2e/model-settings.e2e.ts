/**
 * PRV-04 (issue #191): profile model settings. "Model Settings..." on a profile
 * in Settings → AI sets verbosity, a custom temperature, the rate limit, the
 * error limit and custom model info with prices; the chat then sends that
 * temperature and verbosity, waits the rate limit between requests, prices the
 * session's cost with the profile's prices and stops after the error limit.
 * Minimal reasoning is offered for a model that takes it and sent as `minimal`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, sendPrompt, transcriptMessage } from './support/chat'
import { lastMessageRole, startFakeLlmServer, type FakeLlmServer, type FakeResponder } from './support/fake-llm-server'
import { findSessionDirs } from './support/session-dirs'
import { openSettingsPage, closeSettings } from './support/settings-dialog'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

function readConfig(configDir: string): any {
  return JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
}

function writeConfig(configDir: string, config: unknown): void {
  writeFileSync(join(configDir, 'config.json'), JSON.stringify(config, null, 2))
}

/** Whether a request's conversation mentions `prompt` (the composer capitalizes a message's first letter). */
function mentions(body: any, prompt: string): boolean {
  return JSON.stringify(body?.messages ?? []).toLowerCase().includes(prompt.toLowerCase())
}

/** Agent requests (those that offer tools) whose conversation includes `prompt`. */
function agentRequests(server: FakeLlmServer, prompt: string) {
  return server.requests.filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && mentions(r.body, prompt))
}

const profileRow = (settings: Locator, name: string) =>
  settings.locator('[data-layout="settings-row"]').filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })

async function openModelSettings(window: Page, name: string): Promise<Locator> {
  const settings = window.getByRole('dialog')
  const more = profileRow(settings, name).getByRole('button', { name: 'More' })
  await expect(async () => {
    if (await more.getAttribute('data-state') !== 'open') await more.click()
    await expect(window.getByRole('menuitem', { name: 'Model Settings...' })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await window.getByRole('menuitem', { name: 'Model Settings...' }).click()
  const dialog = window.getByTestId('profile-model-settings')
  await expect(dialog).toBeVisible()
  return dialog
}

/** Answers the first agent request of a turn with a shell call, the next one with text; notes when each started. */
function toolThenReply(trigger: string, starts: number[]): FakeResponder {
  return (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    if (!mentions(body, trigger)) return undefined
    starts.push(Date.now())
    if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: 'bash', arguments: { command: 'echo rate-limited' } }] }
    return { content: 'Done after the tool.' }
  }
}

test('PRV-04: model settings are saved on the profile and change the requests, their pacing and the cost', async ({ launch, profile }) => {
  const PROMPT = 'run-the-paced-tool'
  const starts: number[] = []
  llm = await startFakeLlmServer({ reply: 'OK', respond: toolThenReply(PROMPT, starts) })
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const name = readConfig(profile.configDir).llmConnections[0].name as string

  await openSettingsPage(window, 'AI Provider')
  const dialog = await openModelSettings(window, name)
  // Model info of the profile's model, with a Refresh Models button
  await expect(dialog.getByTestId('profile-model-info')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Refresh Models' })).toBeVisible()

  // Verbosity
  await dialog.getByTestId('profile-verbosity').click()
  await window.getByRole('option', { name: 'Low' }).click()
  // Custom temperature: off by default, the slider appears once checked
  await expect(dialog.getByTestId('profile-use-temperature')).not.toBeChecked()
  await dialog.getByTestId('profile-use-temperature').check()
  await dialog.locator('input[type="range"]').fill('0.4')
  await expect(dialog.getByTestId('profile-temperature-value')).toHaveText('0.40')
  // Rate limit and error limit: 0 errors means no limit and warns
  await dialog.getByTestId('profile-rate-limit').fill('3')
  await dialog.getByTestId('profile-mistake-limit').fill('0')
  await expect(dialog.getByTestId('profile-mistake-limit-warning')).toBeVisible()
  await dialog.getByTestId('profile-mistake-limit').fill('5')
  await expect(dialog.getByTestId('profile-mistake-limit-warning')).toBeHidden()
  // Custom model info and prices (USD per million tokens)
  await dialog.getByTestId('profile-max-tokens').fill('4096')
  await dialog.getByTestId('profile-context-window').fill('64000')
  await dialog.getByTestId('profile-input-price').fill('100000')
  await dialog.getByTestId('profile-output-price').fill('200000')
  // Prompt cache: breakpoints on the OpenAI-compatible requests
  await dialog.getByTestId('profile-supports-prompt-cache').check()
  // A bad number is refused
  await dialog.getByTestId('profile-cache-reads-price').fill('-1')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await dialog.getByTestId('profile-cache-reads-price').fill('')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  const saved = readConfig(profile.configDir).llmConnections[0].modelSettings
  expect(saved).toMatchObject({
    verbosity: 'low',
    temperature: 0.4,
    rateLimitSeconds: 3,
    consecutiveMistakeLimit: 5,
    customModelInfo: { maxTokens: 4096, contextWindow: 64000, inputPrice: 100000, outputPrice: 200000, supportsPromptCache: true },
  })
  expect(saved.customModelInfo.cacheReadsPrice).toBeUndefined()

  // Reopening shows the saved values
  const again = await openModelSettings(window, name)
  await expect(again.getByTestId('profile-rate-limit')).toHaveValue('3')
  await expect(again.getByTestId('profile-input-price')).toHaveValue('100000')
  await again.getByRole('button', { name: 'Cancel' }).click()
  await expect(again).toBeHidden()
  await closeSettings(window)

  // A chat on the profile: the tool call and the reply are at least the rate limit apart
  await sendPrompt(window, PROMPT)
  await expect(transcriptMessage(window, 'Done after the tool.')).toBeVisible({ timeout: 60_000 })
  expect(starts.length).toBe(2)
  expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(2_900)

  // Temperature and verbosity reach the wire
  const requests = agentRequests(llm, PROMPT)
  expect(requests.length).toBe(2)
  for (const request of requests) {
    expect(request.body.temperature).toBe(0.4)
    expect(request.body.verbosity).toBe('low')
    // Prompt cache: the system prompt and the last two user messages carry a cache breakpoint
    const messages: any[] = request.body.messages
    const system = messages.find(m => m.role === 'system' || m.role === 'developer')
    expect(system.content.at(-1).cache_control).toEqual({ type: 'ephemeral' })
    const users = messages.filter(m => m.role === 'user').slice(-2)
    for (const user of users) {
      const texts = (user.content as any[]).filter(part => part.type === 'text')
      expect(texts.at(-1).cache_control).toEqual({ type: 'ephemeral' })
    }
  }

  // The cost comes from the profile's prices: each request is 10 input and 5 output tokens
  // → 10 × 0.1 + 5 × 0.2 = 2 USD per request, 4 USD for the turn.
  await expect.poll(() => {
    const costs = findSessionDirs(profile.configDir).map(dir => {
      const header = JSON.parse(readFileSync(join(dir, 'session.jsonl'), 'utf-8').split('\n')[0]!)
      return header.tokenUsage?.costUsd as number | undefined
    })
    return costs.find(cost => typeof cost === 'number' && cost > 0)
  }, { timeout: 30_000 }).toBeCloseTo(4, 5)

  expect(pageErrors).toEqual([])
})

test('PRV-04: the agent stops after the error limit of failed tool calls in a row', async ({ launch, profile }) => {
  const PROMPT = 'keep-failing-please'
  llm = await startFakeLlmServer({
    reply: 'OK',
    // Auto, the default permission level, has its reviewer check each action: allow the ones asked for
    autoModeReview: 'allow',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      if (!mentions(body, PROMPT)) return undefined
      // Never gives up on its own: every request fails another shell command
      return { toolCalls: [{ name: 'bash', arguments: { command: 'exit 3' } }] }
    },
  })
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  const config = readConfig(profile.configDir)
  config.llmConnections[0].modelSettings = { consecutiveMistakeLimit: 3 }
  writeConfig(profile.configDir, config)
  await first.app.close()

  const { window, pageErrors } = await launch()
  await sendPrompt(window, PROMPT)
  await expect(window.getByText(/The agent stopped after 3 tool calls in a row failed/)).toBeVisible({ timeout: 60_000 })
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  // Three failed calls, and no fourth request after the stop
  await window.waitForTimeout(1_000)
  expect(agentRequests(llm, PROMPT).length).toBe(3)
  expect(pageErrors).toEqual([])
})

test('PRV-04: Minimal reasoning is offered for a model that takes it and sent as minimal', async ({ launch, profile }) => {
  const PROMPT = 'think-a-little'
  llm = await startFakeLlmServer({ reply: 'Minimal reply', model: 'gpt-5' })
  const first = await launch()
  await setUpFakeModel(first.window, llm, 'gpt-5')
  const config = readConfig(profile.configDir)
  const connection = config.llmConnections[0]
  connection.customEndpoint = { ...connection.customEndpoint, reasoning: true }
  writeConfig(profile.configDir, config)
  await first.app.close()

  const { window, pageErrors } = await launch()
  await window.getByRole('button', { name: /gpt-5/ }).first().click()
  await window.getByText('Extended reasoning depth').hover()
  await window.getByRole('menuitem', { name: /^Minimal/ }).click()
  await expect(window.getByRole('button', { name: /gpt-5.*Minimal/ }).first()).toBeVisible()
  await sendPrompt(window, PROMPT)
  await expect(transcriptMessage(window, 'Minimal reply')).toBeVisible({ timeout: 60_000 })
  const requests = agentRequests(llm, PROMPT)
  expect(requests.length).toBeGreaterThan(0)
  expect(requests[0]!.body.reasoning_effort).toBe('minimal')
  expect(pageErrors).toEqual([])
})
