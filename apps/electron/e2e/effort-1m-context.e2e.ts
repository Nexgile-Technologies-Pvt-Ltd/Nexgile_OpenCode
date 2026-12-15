/**
 * COW-04 (issue #217): the model picker's labels and the 1M context entry, in the running app on
 * the Claude Agent SDK backend. The effort control shows xhigh as "Extra" and marks the model's
 * recommended level "Default". With Extended Context (1M) on, a Claude model with a 1M window is
 * offered twice: the 1M entry sends 1M-context requests, the plain entry does not. A fake Anthropic
 * Messages server stands in for the API and records each request's headers.
 * The last model and effort chosen are remembered for new chats, unless Settings > AI says to
 * always start new chats on the default.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { startFakeLlmServer } from './support/fake-llm-server'
import { findSessionDirs } from './support/session-dirs'
import { startFakeAnthropicServer, type FakeAnthropicServer } from './support/fake-anthropic-server'
import { openSettingsPage } from './support/settings-dialog'

const NO_PROXY = { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' }
const CONTEXT_1M_BETA = 'context-1m-2025-08-07'
const visible = (locator: ReturnType<Page['locator']>) => locator.locator('visible=true').first()

async function executeMode(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

/** The agent loop's requests (they offer tools) from `from` on, with their headers. */
function agentRequests(server: FakeAnthropicServer, from: number) {
  return server.requests
    .map((body, i) => ({ body, headers: server.requestMeta[i]!.headers }))
    .slice(from)
    .filter(r => Array.isArray(r.body.tools) && r.body.tools.length > 0)
}

const betas = (headers: Record<string, unknown>) => String(headers['anthropic-beta'] ?? '')

/**
 * The context window the Claude Agent SDK reported running the session's last turn with
 * (its result's modelUsage, kept in the session header).
 */
function sessionContextWindow(configDir: string): number | undefined {
  for (const dir of findSessionDirs(configDir)) {
    const header = JSON.parse(readFileSync(join(dir, 'session.jsonl'), 'utf-8').split('\n')[0]!)
    if (header.tokenUsage?.contextWindow) return header.tokenUsage.contextWindow
  }
  return undefined
}

/** The composer's model chip (its accessible name is the model it shows). */
const modelChip = (window: Page) => window.getByRole('button', { name: /^(Opus|claude-opus)/ }).first()

test('the effort control shows Extra and marks Default; the 1M entry sends 1M requests, the plain entry does not', async ({ launch, profile }) => {
  test.setTimeout(360_000)
  const llm = await startFakeLlmServer({ reply: 'unused' })
  const anthropic = await startFakeAnthropicServer('echo COW04-PROBE')
  try {
    // Onboard, then make the connection an Anthropic API-key connection on the fake Anthropic server
    // with Opus 4.8 (1M window) as its one model, and turn Extended Context (1M) on.
    const first = await launch()
    await setUpFakeModel(first.window, llm)
    const configPath = join(profile.configDir, 'config.json')
    const config = JSON.parse(readFileSync(configPath, 'utf-8'))
    for (const connection of config.llmConnections) {
      Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: 'claude-opus-4-8', models: ['claude-opus-4-8'] })
      delete connection.customEndpoint
    }
    config.enable1MContext = true
    writeFileSync(configPath, JSON.stringify(config, null, 2))
    await first.app.close()

    const { window, pageErrors } = await launch({ env: NO_PROXY })
    await startNewSession(window)
    await executeMode(window)

    // The picker offers Opus 4.8 twice, the second with "1M context window" beneath it
    await modelChip(window).click()
    const oneM = visible(window.getByRole('menuitem', { name: /1M context window/ }))
    await expect(oneM).toBeVisible()
    await expect(window.getByRole('menuitem', { name: /1M context window/ })).toHaveCount(1)

    // The effort control: xhigh is "Extra", and "Default" marks Opus's recommended level
    await visible(window.getByRole('menuitem', { name: /Extended reasoning depth/ })).click()
    const extra = visible(window.getByRole('menuitem', { name: /^Extra/ }))
    await expect(extra).toBeVisible()
    await expect(extra.getByTestId('thinking-level-recommended')).toHaveText('Default')
    await expect(window.getByTestId('thinking-level-recommended').locator('visible=true')).toHaveCount(1)
    await expect(window.getByRole('menuitem', { name: /Extra High/ })).toHaveCount(0)
    // None (off) is kept
    await expect(visible(window.getByRole('menuitem', { name: /^None/ }))).toBeVisible()
    await window.keyboard.press('Escape')
    await window.keyboard.press('Escape')
    // The menu hands focus back to its chip as it closes: typing before then went to the chip, and nothing was sent
    // (macOS runner, Tests runs 48743191777 and 48764359716, both attempts)
    await expect(window.getByRole('menu')).toHaveCount(0)

    // The plain entry (the session's model): no 1M request
    await sendPrompt(window, 'plainprobe')
    await expect(transcriptMessage(window, 'Tool result: COW04-PROBE')).toBeVisible({ timeout: 120_000 })
    const plain = agentRequests(anthropic, 0)
    expect(plain.length).toBeGreaterThan(0)
    for (const { body, headers } of plain) {
      expect(body.model).toBe('claude-opus-4-8')
      expect(betas(headers)).not.toContain(CONTEXT_1M_BETA)
    }
    // The CLI ran the turn with the standard window (it would run first-party Opus with 1M by itself)
    await expect.poll(() => sessionContextWindow(profile.configDir), { timeout: 20_000 }).toBe(200_000)

    // The 1M entry: its requests ask for the 1M context window
    const before = anthropic.requests.length
    await modelChip(window).click()
    await visible(window.getByRole('menuitem', { name: /1M context window/ })).click()
    await expect(window.getByRole('button', { name: /^Opus 4\.8 · 1M/ })).toBeVisible()
    await expect(window.getByRole('menu')).toHaveCount(0)
    await sendPrompt(window, 'onemprobe')
    await expect.poll(() => agentRequests(anthropic, before).length, { timeout: 120_000 }).toBeGreaterThan(0)
    await expect.poll(() => anthropic.results.length, { timeout: 120_000 }).toBeGreaterThan(1)
    // The CLI ran the turn with the 1M window. Opus 4.8 has 1M by its own name, so the CLI sends it
    // without the context-1m beta (models that need the beta get it; the unit tests and the issue note say so).
    await expect.poll(() => sessionContextWindow(profile.configDir), { timeout: 20_000 }).toBe(1_000_000)
    for (const { body } of agentRequests(anthropic, before)) {
      expect(body.model).toBe('claude-opus-4-8')
    }

    // Back on the plain entry: no 1M request again
    const back = anthropic.requests.length
    await modelChip(window).click()
    await visible(window.getByRole('menuitem', { name: /^Opus/ }).filter({ hasNotText: '1M context window' })).click()
    // Wait for the menu to close and the chip to show the plain entry: the menu hands focus back to
    // its chip as it closes, so typing before then sends only the first few letters.
    await expect(window.getByRole('menu')).toHaveCount(0)
    await expect(window.getByRole('button', { name: /^Opus 4\.8 · 1M/ })).toHaveCount(0)
    await sendPrompt(window, 'plainagain')
    await expect.poll(() => anthropic.results.length, { timeout: 120_000 }).toBeGreaterThan(2)
    for (const { headers } of agentRequests(anthropic, back)) {
      expect(betas(headers)).not.toContain(CONTEXT_1M_BETA)
    }
    await expect.poll(() => sessionContextWindow(profile.configDir), { timeout: 20_000 }).toBe(200_000)
    expect(pageErrors).toEqual([])
  } finally {
    await anthropic.close()
    await llm.close()
  }
})

/** The effort row of the composer's model menu (its name starts with the session's level). */
const effortRow = (window: Page) => visible(window.getByRole('menuitem', { name: /Extended reasoning depth/ }))

test('a new chat starts on the model and effort chosen last, unless set to always start on the default', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const llm = await startFakeLlmServer({ reply: 'unused' })
  try {
    const first = await launch()
    await setUpFakeModel(first.window, llm)
    const configPath = join(profile.configDir, 'config.json')
    const config = JSON.parse(readFileSync(configPath, 'utf-8'))
    for (const connection of config.llmConnections) {
      Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', baseUrl: 'http://127.0.0.1:9', defaultModel: 'claude-opus-4-8', models: ['claude-opus-4-8', 'claude-sonnet-4-5'] })
      delete connection.customEndpoint
    }
    // New chats start on the defaults unless the person turned "Always start new chats on the default" off
    config.newSessionModelChoice = 'last'
    writeFileSync(configPath, JSON.stringify(config, null, 2))
    await first.app.close()

    const { window, pageErrors } = await launch({ env: NO_PROXY })
    await startNewSession(window)
    await expect(modelChip(window)).toBeVisible()
    const startEffort = /^(\S+)/.exec((await (async () => {
      await modelChip(window).click()
      const text = (await effortRow(window).innerText()).trim()
      return text
    })()))![1]!
    expect(startEffort).not.toBe('High')

    // Pick High, then Sonnet, in this chat
    await effortRow(window).click()
    await visible(window.getByRole('menuitem', { name: /^High/ })).click()
    await window.keyboard.press('Escape')
    await modelChip(window).click()
    await visible(window.getByRole('menuitem', { name: /^Sonnet/ })).click()
    const sonnetChip = window.getByRole('button', { name: /^(Sonnet|claude-sonnet)/ }).first()
    await expect(sonnetChip).toBeVisible()
    await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).lastSessionChoice).toMatchObject({ model: 'claude-sonnet-4-5', thinkingLevel: 'high' })

    // A new chat starts on them
    await startNewSession(window)
    await expect(sonnetChip).toBeVisible()
    await sonnetChip.click()
    await expect(effortRow(window)).toHaveText(/^High/)
    await window.keyboard.press('Escape')

    // Settings > AI: always start new chats on the default
    await openSettingsPage(window, 'AI Provider')
    const always = window.getByRole('dialog').getByRole('switch', { name: /^Always start new chats on the default/ })
    await expect(always).not.toBeChecked()
    await always.click()
    await expect(always).toBeChecked()
    await expect.poll(() => JSON.parse(readFileSync(configPath, 'utf-8')).newSessionModelChoice).toBe('default')
    await window.keyboard.press('Escape')
    await expect(window.getByRole('dialog')).toHaveCount(0)

    await startNewSession(window)
    await expect(modelChip(window)).toBeVisible()
    await modelChip(window).click()
    await expect(effortRow(window)).toHaveText(new RegExp(`^${startEffort}`))
    await window.keyboard.press('Escape')
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})
