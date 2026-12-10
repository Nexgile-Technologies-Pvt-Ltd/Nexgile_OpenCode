/**
 * HND-01 (#386) with the real app, a real cloud and a real model: the desktop app signs in to local staging
 * (`bun run cloud:dev`) through Settings → Account → Nexgile Cloud, and its agent, on DeepSeek, starts a work item and
 * comments on it with the workspace's `nexgile-specs` source, so through the cloud's `/mcp`. The item's history and
 * discussion, as the web app reads them, name the client the change came through: "via Nexgile Code desktop app" (the
 * first-party client's registered name), not what the agent's MCP client said in `initialize`.
 *
 * Skipped unless DEEPSEEK_API_KEY and NEXGILE_E2E_STAGING_URL (the staging web address, http://localhost:5180) are set;
 * the key is read from the environment and never printed. The person is NEXGILE_E2E_STAGING_EMAIL (default
 * editor@acme.test, an Editor of the seeded NEX project); the item is NEXGILE_E2E_STAGING_ITEM (default NEX-4), which
 * must be Ready and unassigned or assigned to that person.
 *
 *   NEXGILE_E2E_STAGING_URL=http://localhost:5180 xvfb-run -a bun run test:e2e -- work-items-cloud-live --trace off
 */
import { join } from 'node:path'
import { request as playwrightRequest, type APIRequestContext, type Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel } from './support/chat'
import { allowPrompts, turnEnds } from './support/live-model'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { stagingBrowser } from './support/staging-browser'

const apiKey = process.env.DEEPSEEK_API_KEY
const staging = process.env.NEXGILE_E2E_STAGING_URL?.replace(/\/+$/, '')
const EMAIL = process.env.NEXGILE_E2E_STAGING_EMAIL ?? 'editor@acme.test'
const ITEM = process.env.NEXGILE_E2E_STAGING_ITEM ?? 'NEX-4'
const DESKTOP_CLIENT_NAME = 'Nexgile Code desktop app'

interface ItemEvent { field: string; new: unknown; source: string; sourceRef: string | null; actorUserId: string | null }
interface ItemComment { body: string; source: string; sourceRef: string | null; authorUserId: string | null }

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** Types the rest of a prompt after what the composer holds, and sends it. */
async function sendTyped(window: Page, text: string): Promise<void> {
  await window.keyboard.type(text)
  await window.getByRole('button', { name: 'Send message' }).click()
}

/** The person's web session on staging (the development identity provider signs `EMAIL` in at once). */
async function webSession(): Promise<{ api: APIRequestContext; orgId: string; userId: string }> {
  const api = await playwrightRequest.newContext({ baseURL: staging })
  await api.get(`/api/v1/auth/sign-in?loginHint=${encodeURIComponent(EMAIL)}&returnTo=%2F`)
  // A person who has not accepted the current legal documents gets 403 legal_not_accepted until they do (OPS-14)
  let response = await api.get('/api/v1/me')
  if (response.status() === 403) {
    const legal = (await (await api.get('/api/v1/legal/required')).json()) as { csrfToken: string; required: Array<{ document: string; version: string }> }
    await api.post('/api/v1/legal/accept', { headers: { origin: staging!, 'x-csrf-token': legal.csrfToken }, data: legal.required.map(d => ({ document: d.document, version: d.version })) })
    response = await api.get('/api/v1/me')
  }
  expect(response.status(), `${EMAIL} signs in on staging`).toBe(200)
  const me = (await response.json()) as { user: { id: string }; memberships: Array<{ orgId: string; slug: string }> }
  const org = me.memberships.find(m => m.slug === 'acme-dev') ?? me.memberships[0]!
  return { api, orgId: org.orgId, userId: me.user.id }
}

test('HND-01: the desktop app\'s agent on DeepSeek starts a work item through /mcp, and its history says "via Nexgile Code desktop app"', async ({ launch, profile }) => {
  test.skip(!apiKey || !staging, 'needs DEEPSEEK_API_KEY and NEXGILE_E2E_STAGING_URL (bun run cloud:dev)')
  test.setTimeout(900_000)
  const web = await webSession()
  const item = (key: string) => `/api/v1/orgs/${web.orgId}/work-items/${key}`
  const before = (await (await web.api.get(item(ITEM))).json()) as { status: string; assigneeId: string | null }
  expect(before.status, `${ITEM} must be Ready on staging`).toBe('ready')
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  try {
    const browser = stagingBrowser(profile.home, EMAIL)
    const { window, pageErrors } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: staging! } })
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)

    // Settings → Account → Nexgile Cloud: sign in (the browser signs the person in and allows)
    await openSettingsPage(window, 'Account')
    const section = window.getByTestId('cloud-section')
    await expect(section.getByRole('textbox', { name: 'Cloud address' })).toHaveValue(staging!)
    await section.getByTestId('cloud-sign-in').click()
    await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${EMAIL}`, { timeout: 180_000 })
    await expect(section.getByTestId('cloud-workspace-sign-out')).toBeVisible({ timeout: 120_000 })
    await closeSettings(window)

    // The agent, asked in a chat, uses the source's tools: it starts the item and says what it does first
    const marker = `desktop-${Date.now().toString(36)}`
    // @nexgile-specs in the composer turns the source on for this chat, as a person picks it from the menu
    await window.locator('[contenteditable="true"]').first().click()
    await window.keyboard.type('@nexgile-specs')
    const menu = window.locator('[data-inline-menu]')
    await expect(menu).toContainText(/nexgile/i, { timeout: 30_000 })
    await screenshot(window, 'hnd01-live-1-mention')
    await window.keyboard.press('Enter')
    await window.keyboard.type(' ')
    await sendTyped(window, [
      `Use the nexgile-specs source (Nexgile Cloud's MCP tools) for this.`,
      `First call update_work_item_status to set work item ${ITEM} to in_progress.`,
      `Then call add_comment on ${ITEM} with exactly this body: Started from the desktop app (${marker}).`,
      'Do not change anything else. Then answer with one short sentence.',
    ].join(' '))
    await screenshot(window, 'hnd01-live-2-sent')
    let ended = false
    const answering = allowPrompts(window, () => ended)
    await turnEnds(window, 600_000)
    ended = true
    await answering

    const calls = proxy.toolCalls().map(c => c.name)
    await screenshot(window, 'hnd01-live-3-answered')
    expect(calls.some(n => n.endsWith('update_work_item_status')), `the model's calls: ${calls.join(', ')}`).toBe(true)
    expect(calls.some(n => n.endsWith('add_comment')), `the model's calls: ${calls.join(', ')}`).toBe(true)

    // What the team sees in the web app: the item In progress and the person's, the change and the comment "via"
    // the desktop app's client
    const after = (await (await web.api.get(item(ITEM))).json()) as { status: string; assigneeId: string | null }
    expect(after).toMatchObject({ status: 'in_progress', assigneeId: web.userId })
    const events = ((await (await web.api.get(`${item(ITEM)}/events?limit=100`)).json()) as { items: ItemEvent[] }).items
    const started = events.filter(e => e.field === 'status' && e.new === 'in_progress').at(-1)
    expect(started).toMatchObject({ source: 'mcp', sourceRef: DESKTOP_CLIENT_NAME, actorUserId: web.userId })
    const comments = ((await (await web.api.get(`${item(ITEM)}/comments?limit=100`)).json()) as { items: ItemComment[] }).items
    const said = comments.find(c => c.body.includes(marker))
    expect(said).toMatchObject({ source: 'mcp', sourceRef: DESKTOP_CLIENT_NAME, authorUserId: web.userId })
    console.log(`[hnd01-live] ${ITEM}: status ${before.status} -> ${after.status}; history ${JSON.stringify({ source: started?.source, sourceRef: started?.sourceRef })}; comment ${JSON.stringify({ source: said?.source, sourceRef: said?.sourceRef, body: said?.body })}; model calls ${calls.join(', ')}`)
    expect(pageErrors).toEqual([])
  } finally {
    await proxy.close()
    await web.api.dispose()
  }
})
