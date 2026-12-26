/**
 * PRV-06 (issue #193): usage in the provider settings.
 *
 * - Signed in with ChatGPT, the profile shows "Usage Limits for Codex (Plus)" and each
 *   window ("5h limit", "Weekly limit") with "<n>% used • Resets in <time>", asked of the
 *   ChatGPT backend with the sign-in.
 * - An OpenRouter profile shows its remaining balance, and so does a Requesty one; the
 *   amount opens the provider's page (OpenRouter's API keys, Requesty's settings).
 * - A failed request says why, and Retry asks again.
 *
 * A local server stands in for the ChatGPT backend (`NEXGILE_CHATGPT_BACKEND_URL`) and, as
 * the profiles' base URL, for OpenRouter and Requesty.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from './support/fixtures'
import { setUpCustomEndpoint } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { openSettingsPage } from './support/settings-dialog'

interface UsageServer {
  baseUrl: string
  requests: Array<{ url: string; headers: IncomingHttpHeaders }>
  /** Answers to /credits: an error status until set to 0. */
  creditsFailures: number
  close(): Promise<void>
}

async function startUsageServer(): Promise<UsageServer> {
  const state: UsageServer = { baseUrl: '', requests: [], creditsFailures: 1, close: async () => {} }
  const server: Server = createServer((req, res) => {
    state.requests.push({ url: req.url ?? '', headers: req.headers })
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.url === '/backend-api/wham/usage') {
      const now = Math.floor(Date.now() / 1000)
      return send(200, {
        plan_type: 'plus',
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: { used_percent: 42, limit_window_seconds: 18_000, reset_after_seconds: 7_800, reset_at: now + 7_800 },
          secondary_window: { used_percent: 9, limit_window_seconds: 604_800, reset_after_seconds: 3 * 86_400 + 4 * 3_600 + 120, reset_at: now + 3 * 86_400 + 4 * 3_600 + 120 },
        },
      })
    }
    if (req.url === '/openrouter/api/v1/credits') {
      if (state.creditsFailures > 0) {
        state.creditsFailures--
        return send(503, { error: 'busy' })
      }
      return send(200, { data: { total_credits: 25, total_usage: 12.66 } })
    }
    if (req.url === '/x/apikey') return send(200, { name: 'e2e', org_balance: 42.5 })
    send(404, { error: 'not found' })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  state.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  state.close = () => new Promise(resolve => server.close(() => resolve()))
  return state
}

/** An OpenAI access token carrying a ChatGPT account (not signed: the fake backend reads it as is). */
function fakeAccessToken(accountId: string): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${enc({ alg: 'none', typ: 'JWT' })}.${enc({ 'https://api.openai.com/auth': { chatgpt_account_id: accountId }, exp: Math.floor(Date.now() / 1000) + 3_600 })}.sig`
}

let llm: FakeLlmServer | undefined
let usage: UsageServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await usage?.close()
  llm = undefined
  usage = undefined
})

test('Codex rate limits for a ChatGPT sign-in, and the OpenRouter and Requesty balance, in Settings → AI (PRV-06)', async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'ok' })
  usage = await startUsageServer()
  const { app, window, pageErrors } = await launch({ env: { NEXGILE_CHATGPT_BACKEND_URL: `${usage.baseUrl}/backend-api` } })
  // Links the app hands to the OS browser are recorded instead of opened
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __prv06Opened?: string[] }).__prv06Opened = opened
    shell.openExternal = async (url: string) => { opened.push(url) }
  })
  await setUpCustomEndpoint(window, llm.baseUrl)

  // Three more profiles next to the custom endpoint (pi-api-key): signed in with ChatGPT, OpenRouter and Requesty (keys and sign-in as the setup stores them)
  const token = fakeAccessToken('acct-e2e')
  const results = await window.evaluate(async ({ token, base }) => {
    const api = (window as unknown as { electronAPI: { setupLlmConnection(setup: unknown): Promise<{ success: boolean; error?: string }> } }).electronAPI
    return [
      await api.setupLlmConnection({ slug: 'chatgpt-plus', credential: token }),
      await api.setupLlmConnection({ slug: 'pi-api-key-2', piAuthProvider: 'openrouter', credential: 'sk-or-e2e', baseUrl: `${base}/openrouter/api/v1` }),
      await api.setupLlmConnection({
        slug: 'pi-api-key-3',
        providerPreset: 'requesty',
        credential: 'rq-e2e',
        baseUrl: `${base}/v1`,
        defaultModel: 'anthropic/claude-sonnet-5',
        models: ['anthropic/claude-sonnet-5'],
      }),
    ]
  }, { token, base: usage.baseUrl })
  for (const result of results) expect(result, JSON.stringify(result)).toMatchObject({ success: true })

  await openSettingsPage(window, 'AI Provider')
  const settings = window.getByRole('dialog')

  // ChatGPT: each window with its used % and reset time, and the plan
  const codex = settings.getByTestId('codex-rate-limits')
  await expect(codex).toBeVisible({ timeout: 30_000 })
  await expect(codex).toContainText('Usage Limits for Codex (Plus)')
  const fiveHour = codex.getByTestId('codex-window-fiveHour')
  await expect(fiveHour).toContainText('5h limit')
  await expect(fiveHour).toContainText(/42% used • Resets in 2h \d+m/)
  await expect(fiveHour.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42')
  const weekly = codex.getByTestId('codex-window-weekly')
  await expect(weekly).toContainText('Weekly limit')
  await expect(weekly).toContainText('9% used')
  await expect(weekly).toContainText(/Resets in 3d 4h/)
  // Asked with the sign-in and its ChatGPT account
  const asked = usage.requests.find(r => r.url === '/backend-api/wham/usage')
  expect(asked?.headers.authorization).toBe(`Bearer ${token}`)
  expect(asked?.headers['chatgpt-account-id']).toBe('acct-e2e')

  // OpenRouter: the first request fails, the row says why, Retry shows the balance
  const openRouter = settings.getByTestId('provider-usage-pi-api-key-2')
  await expect(openRouter.getByRole('alert')).toContainText("Couldn't load the balance: the provider answered with error 503")
  await openRouter.getByRole('button', { name: 'Retry' }).click()
  await expect(openRouter.getByTestId('provider-balance')).toHaveText('Balance: $12.34')
  // The amount opens OpenRouter's API keys page
  await openRouter.getByTestId('provider-balance-link').click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __prv06Opened?: string[] }).__prv06Opened ?? [])).toContain('https://openrouter.ai/settings/keys')
  expect(usage.requests.filter(r => r.url === '/openrouter/api/v1/credits').every(r => r.headers.authorization === 'Bearer sk-or-e2e')).toBe(true)

  // Requesty: the remaining balance
  const requesty = settings.getByTestId('provider-usage-pi-api-key-3')
  await expect(requesty.getByTestId('provider-balance')).toHaveText('Balance: $42.50')
  await requesty.getByTestId('provider-balance-link').click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __prv06Opened?: string[] }).__prv06Opened ?? [])).toContain('https://app.requesty.ai/settings')
  expect(usage.requests.find(r => r.url === '/x/apikey')?.headers.authorization).toBe('Bearer rq-e2e')

  if (process.env.PRV06_SCREENSHOTS) await settings.screenshot({ path: `${process.env.PRV06_SCREENSHOTS}/provider-usage.png` })

  // The custom endpoint profile shows none (its name stands in the row of the default connection too, which has no menu)
  await expect(settings.locator('[data-layout="settings-row"]').filter({ hasText: '127.0.0.1' }).filter({ has: window.getByRole('button', { name: 'More', exact: true }) })).toHaveCount(3)
  expect(await settings.getByTestId(/^provider-usage-/).count()).toBe(3)
  await expect(settings.getByTestId('provider-usage-pi-api-key')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
