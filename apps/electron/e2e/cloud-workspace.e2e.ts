/**
 * HND-05 (#470) with the real app and the local cloud stack in provider mode: the desktop app opens a cloud workspace
 * from Nexgile Cloud (Add workspace → Open a cloud workspace), chats in it through the runner gateway, switches to a
 * workspace on this computer and back, and chats again. Folder trust follows the workspace: the runner's checkout is
 * trusted in the cloud workspace and not on this computer.
 *
 * Skipped unless NEXGILE_DEV_STACK_TESTS=1 with the stack running in runner containers (the desktop fixtures do not
 * start it):
 *
 *   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev
 *   NEXGILE_DEV_STACK_TESTS=1 xvfb-run -a bun run test:e2e -- cloud-workspace --trace off
 *
 * The stack's web address is NEXGILE_E2E_STAGING_URL (default http://localhost:5180). The person is owner@acme.test,
 * the owner of the seeded organisation Acme Dev; the test creates a workspace on acme-dev/hello-world, trusts its
 * repository as the web app's start-up view does, and deletes it at the end.
 *
 * The model of the cloud workspace: a runner reaches only the stack's fake model address
 * (`http://host.docker.internal:4120/v1`), so the test registers a `scripted-<8 hex>` model there that the fake model
 * forwards to a server on this machine (WEB-11's upstreams). With DEEPSEEK_API_KEY that server is the recording proxy
 * in front of DeepSeek, which adds the key on the way out: the key never reaches the stack, its logs or the runner,
 * and is never printed. Without it, a fake model with a fixed reply.
 *
 * The sign-in runs in the stand-in browser of `support/staging-browser.ts` (it signs the person in, accepts the legal
 * documents and presses Allow on the consent page). At the end the test reads the app's and platform-api's logs for
 * any access or refresh token (`ngat_`, `ngrt_`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { chromium, request as playwrightRequest, type APIRequestContext, type Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { DEEPSEEK_MODEL, startRealModelProxy, type RealModelProxy } from './support/real-model-proxy'
import { scanAccessibility, formatViolations } from './support/axe'
import { stagingBrowser } from './support/staging-browser'

const enabled = process.env.NEXGILE_DEV_STACK_TESTS === '1'
const STACK = (process.env.NEXGILE_E2E_STAGING_URL ?? 'http://localhost:5180').replace(/\/+$/, '')
const FAKE_LLM = `http://127.0.0.1:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}`
const FAKE_LLM_FOR_RUNNER = `http://host.docker.internal:${process.env.NEXGILE_DEV_LLM_PORT ?? '4120'}/v1`
const EMAIL = 'owner@acme.test'
const apiKey = process.env.DEEPSEEK_API_KEY
const LOCAL_REPLY = 'Reply from the model on this computer.'
const CLOUD_FAKE_REPLY = 'Reply from the cloud workspace model.'
const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..')

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** The owner's web session on the stack (the development identity provider signs `EMAIL` in at once). */
async function ownerSession(): Promise<{ api: APIRequestContext; orgId: string; csrf: string }> {
  const api = await playwrightRequest.newContext({ baseURL: STACK })
  await api.get(`/api/v1/auth/sign-in?loginHint=${encodeURIComponent(EMAIL)}&returnTo=%2F`)
  let me = await api.get('/api/v1/me')
  if (me.status() === 403) {
    const legal = (await (await api.get('/api/v1/legal/required')).json()) as { csrfToken: string; required: Array<{ document: string; version: string }> }
    await api.post('/api/v1/legal/accept', { headers: { origin: STACK, 'x-csrf-token': legal.csrfToken }, data: legal.required.map(d => ({ document: d.document, version: d.version })) })
    me = await api.get('/api/v1/me')
  }
  expect(me.status(), 'the owner signs in on the stack').toBe(200)
  const body = (await me.json()) as { csrfToken: string; memberships: Array<{ orgId: string; slug: string }> }
  const org = body.memberships.find(m => m.slug === 'acme-dev')
  if (!org) throw new Error(`${EMAIL} is not a member of acme-dev: is the stack seeded?`)
  return { api, orgId: org.orgId, csrf: body.csrfToken }
}

/** One runner call over the gateway from a signed-in page of the web app (as WEB-05's tests do). */
async function runnerCall(page: Page, orgId: string, workspaceId: string, channel: string, args: unknown[] = []): Promise<any> {
  const outcome = await page.evaluate(({ orgId, workspaceId, channel, args }) => new Promise<{ ok: boolean; result?: unknown; error?: string }>((done) => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`)
    const id = crypto.randomUUID()
    const timer = setTimeout(() => done({ ok: false, error: 'no answer within 30 s' }), 30_000)
    const finish = (value: { ok: boolean; result?: unknown; error?: string }) => { clearTimeout(timer); try { ws.close(1000) } catch {} done(value) }
    ws.onopen = () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: '1.0' }))
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { id?: string; type?: string; result?: unknown; error?: { code?: string; message?: string } }
      if (message.type === 'handshake_ack') ws.send(JSON.stringify({ id, type: 'request', channel, args }))
      else if (message.id === id) finish(message.type === 'response' && !message.error ? { ok: true, result: message.result } : { ok: false, error: `${message.error?.code}: ${message.error?.message}` })
    }
    ws.onclose = event => finish({ ok: false, error: `closed ${event.code} ${event.reason}` })
  }), { orgId, workspaceId, channel, args })
  if (!outcome.ok) throw new Error(`${channel}: ${outcome.error}`)
  return outcome.result
}

/** Every file under `dir` (logs), for the token check. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

test.describe('HND-05: a cloud workspace opened from the desktop', () => {
  test.skip(!enabled, 'needs the local cloud stack in provider mode and NEXGILE_DEV_STACK_TESTS=1 (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)')

  test('Open a cloud workspace, chat in it through the gateway, switch to this computer and back, chat again; no token in the logs', async ({ launch, profile }) => {
    test.setTimeout(900_000)
    const owner = await ownerSession()
    const name = `desktop-${Date.now().toString(36)}`
    let workspaceId: string | null = null
    const model = `scripted-${randomBytes(4).toString('hex')}`
    const local: FakeLlmServer = await startFakeLlmServer({ reply: LOCAL_REPLY })
    let upstream: FakeLlmServer | RealModelProxy | null = null
    const web = await chromium.launch()
    try {
      // The cloud workspace's model, reached by the runner through the stack's fake model address
      upstream = apiKey ? await startRealModelProxy({ apiKey, model: DEEPSEEK_MODEL }) : await startFakeLlmServer({ reply: CLOUD_FAKE_REPLY })
      const registered = await fetch(`${FAKE_LLM}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: upstream.baseUrl }) })
      expect(registered.ok, 'the stack\'s fake model takes the upstream').toBe(true)

      // A running cloud workspace on acme-dev/hello-world with its repository trusted (the web app's start-up view)
      const repositories = (await (await owner.api.get(`/api/v1/orgs/${owner.orgId}/repositories`)).json()) as { items: Array<{ id: string; fullName: string }> }
      const helloWorld = repositories.items.find(r => r.fullName === 'acme-dev/hello-world')
      expect(helloWorld, 'acme-dev/hello-world is seeded').toBeTruthy()
      const created = await owner.api.post(`/api/v1/orgs/${owner.orgId}/workspaces`, {
        headers: { origin: STACK, 'x-csrf-token': owner.csrf },
        data: { name, repositoryIds: [helloWorld!.id] },
      })
      expect(created.status(), await created.text()).toBe(201)
      workspaceId = ((await created.json()) as { workspace: { id: string } }).workspace.id
      await expect.poll(async () => ((await (await owner.api.get(`/api/v1/orgs/${owner.orgId}/workspaces/${workspaceId}`)).json()) as { workspace: { state: string } }).workspace.state, {
        timeout: 240_000,
        intervals: [1_000, 2_000],
        message: 'the new cloud workspace runs',
      }).toBe('running')
      const webPage = await (await web.newContext()).newPage()
      await webPage.goto(`${STACK}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(EMAIL)}&returnTo=%2F`)
      let checkout = ''
      await expect.poll(async () => {
        const status = await runnerCall(webPage, owner.orgId, workspaceId!, 'cloud-workspace:get-status').catch(() => null) as { repositories?: Array<{ path: string; state: string; trusted?: unknown }> } | null
        const repo = status?.repositories?.[0]
        if (!repo || repo.state !== 'ready') return repo?.state ?? 'no status'
        checkout = repo.path
        if (!repo.trusted) {
          const summary = await runnerCall(webPage, owner.orgId, workspaceId!, 'cloud-workspace:get-trust-summary', [repo.path]) as { headSha: string }
          await runnerCall(webPage, owner.orgId, workspaceId!, 'cloud-workspace:trust-repository', [repo.path, summary.headSha]).catch(() => null)
          return 'trusting'
        }
        return 'trusted'
      }, { timeout: 180_000, intervals: [2_000], message: 'the repository is ready and trusted' }).toBe('trusted')

      // The desktop app, its own workspace on the fake model of this computer
      const browser = stagingBrowser(profile.home, EMAIL)
      const { window, pageErrors, mainLog } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: STACK } })
      await setUpFakeModel(window, local)
      const switcher = window.getByRole('button', { name: 'Select Workspace' }).first()
      // A fresh profile's workspace on this computer
      const localName = 'My Workspace'
      await expect(switcher).toContainText(localName)

      // Add workspace → Open a cloud workspace: sign in (the stand-in browser allows), pick the workspace, Open
      await switcher.click()
      await window.getByRole('menuitem', { name: 'Add Workspace…' }).click()
      await window.getByTestId('add-workspace-open-cloud').click()
      await window.getByTestId('open-cloud-sign-in').click()
      const workspaces = window.getByTestId('open-cloud-workspaces')
      await expect(workspaces.getByText(name)).toBeVisible({ timeout: 180_000 })
      const stepViolations = await scanAccessibility(window)
      expect(stepViolations, formatViolations(stepViolations)).toEqual([])
      await screenshot(window, 'hnd05-1-open-cloud-step')
      await workspaces.getByText(name).click()
      await window.getByTestId('open-cloud-open').click()
      await expect(window.getByText(`Opened workspace "${name}"`)).toBeVisible()

      // The window shows the cloud workspace, with its badge in the switcher
      await expect(switcher).toContainText(name, { timeout: 60_000 })
      await expect(switcher.getByTestId('cloud-workspace-badge')).toBeVisible()
      await expect.poll(() => window.evaluate(() => (window as unknown as { electronAPI: { getActiveCloudWorkspace?(): { workspaceId: string } | null } }).electronAPI.getActiveCloudWorkspace?.()?.workspaceId ?? null)).toBe(workspaceId)
      // Folder trust is the runner's: its checkout is trusted there (the owner trusted it above), not on this computer
      const folderTrusted = (path: string) => window.evaluate((p) => (window as unknown as { electronAPI: { isFolderTrusted(path: string): Promise<boolean> } }).electronAPI.isFolderTrusted(p), path)
      expect(await folderTrusted(checkout)).toBe(true)
      await switcher.click()
      await expect(window.getByRole('menuitem').filter({ hasText: name }).getByTestId('cloud-workspace-badge')).toBeVisible()
      // The open menu (Radix hides the rest of the window from assistive tech while it is open)
      const switcherViolations = await scanAccessibility(window, '[role="menu"]')
      expect(switcherViolations, formatViolations(switcherViolations)).toEqual([])
      await screenshot(window, 'hnd05-2-switcher-badge')
      await window.keyboard.press('Escape')

      // Its model: a connection on the runner (the same RPC as the provider form), through the routed client
      await window.evaluate(async ({ baseUrl, model }) => {
        const api = (window as unknown as { electronAPI: { setupLlmConnection(setup: unknown): Promise<{ success: boolean; error?: string }>; setDefaultLlmConnection(slug: string): Promise<{ success: boolean; error?: string }> } }).electronAPI
        const setup = { slug: 'pi-api-key', credential: 'e2e-fake-model-key', baseUrl, defaultModel: model, models: [model], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' } }
        const added = await api.setupLlmConnection(setup)
        if (!added?.success) throw new Error(`setupLlmConnection: ${added?.error}`)
        const made = await api.setDefaultLlmConnection(setup.slug)
        if (!made?.success) throw new Error(`setDefaultLlmConnection: ${made?.error}`)
      }, { baseUrl: FAKE_LLM_FOR_RUNNER, model })

      // A chat in the cloud workspace: the reply streams in from the runner
      // (A question whose answer is not in it, so the reply is not the prompt's own paragraph)
      const firstPrompt = apiKey ? 'What is 7 times 6? Answer with the number only.' : 'Hello from the desktop'
      const firstReply = apiKey ? /\b42\b/ : CLOUD_FAKE_REPLY
      await window.locator('[data-tutorial="new-chat-button"]').first().click()
      await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
      await window.locator('[contenteditable="true"]').first().click()
      await window.keyboard.type(firstPrompt)
      await window.getByRole('button', { name: 'Send message' }).click()
      await expect(transcriptMessage(window, firstReply)).toBeVisible({ timeout: 180_000 })
      await screenshot(window, 'hnd05-3-cloud-reply')

      // To the workspace on this computer and back: both keep working
      await switcher.click()
      await window.getByRole('menuitem').filter({ hasText: localName }).first().click()
      await expect(switcher).toContainText(localName, { timeout: 30_000 })
      await expect(switcher.getByTestId('cloud-workspace-badge')).toHaveCount(0)
      expect(await folderTrusted(checkout)).toBe(false)
      await switcher.click()
      await window.getByRole('menuitem').filter({ hasText: name }).first().click()
      await expect(switcher).toContainText(name, { timeout: 60_000 })

      const secondPrompt = apiKey ? 'What is 9 times 9? Answer with the number only.' : 'Hello again from the desktop'
      const secondReply = apiKey ? /\b81\b/ : CLOUD_FAKE_REPLY
      await window.locator('[data-tutorial="new-chat-button"]').first().click()
      await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
      await window.locator('[contenteditable="true"]').first().click()
      await window.keyboard.type(secondPrompt)
      await window.getByRole('button', { name: 'Send message' }).click()
      await expect(transcriptMessage(window, secondReply).last()).toBeVisible({ timeout: 180_000 })
      await screenshot(window, 'hnd05-4-cloud-reply-after-switch')

      // The workspace is shared: an empty chat that somebody made in the browser stays when this window leaves it, and
      // the person's own messages carry no name
      const emptyChat = await runnerCall(webPage, owner.orgId, workspaceId!, 'sessions:create', [((await runnerCall(webPage, owner.orgId, workspaceId!, 'workspaces:get')) as Array<{ id: string }>)[0]!.id, {}]) as { id: string }
      await window.getByText('New chat', { exact: true }).first().click()
      await expect(transcriptMessage(window, secondReply)).toHaveCount(0)
      await window.locator('[data-session-id]', { hasNotText: 'New chat' }).first().click()
      await expect(transcriptMessage(window, firstReply).or(transcriptMessage(window, secondReply)).last()).toBeVisible({ timeout: 60_000 })
      await expect(window.getByTestId('user-message-author')).toHaveCount(0)
      const left = await runnerCall(webPage, owner.orgId, workspaceId!, 'sessions:get') as Array<{ id: string }>
      expect(left.map(s => s.id), 'the empty chat made in the browser').toContain(emptyChat.id)

      // The chats ran on the runner's model, never on this computer's
      const cloudChats = apiKey ? (upstream as RealModelProxy).responses.filter(r => r.status === 200).length : (upstream as FakeLlmServer).requests.filter(r => r.method === 'POST').length
      expect(cloudChats, 'requests the cloud workspace\'s model answered').toBeGreaterThanOrEqual(2)
      expect(local.requests.some(r => JSON.stringify(r.body ?? '').includes(firstPrompt))).toBe(false)

      // No access or refresh token in the app's output and logs, nor in platform-api's log
      const logs = [
        ...mainLog,
        ...filesUnder(join(profile.configDir, 'logs')).map(file => readFileSync(file, 'utf8')),
        ...filesUnder(join(REPO_ROOT, 'infra/.data/logs')).filter(file => /api|platform/.test(file)).map(file => readFileSync(file, 'utf8')),
      ].join('\n')
      expect(logs.match(/ng(at|rt)_[A-Za-z0-9_-]{8,}/g) ?? []).toEqual([])
      expect(logs).toContain('[cloud-workspace] gateway token for')
      if (apiKey) expect(logs).not.toContain(apiKey)
      console.log(`[hnd05-e2e] workspace ${workspaceId} (${name}); model ${apiKey ? `DeepSeek ${DEEPSEEK_MODEL} through ${model}` : `fake through ${model}`}; cloud chat requests ${cloudChats}`)
      expect(pageErrors).toEqual([])
    } finally {
      await fetch(`${FAKE_LLM}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
      await upstream?.close()
      await local.close()
      await web.close()
      if (workspaceId) {
        await owner.api.delete(`/api/v1/orgs/${owner.orgId}/workspaces/${workspaceId}`, { headers: { origin: STACK, 'x-csrf-token': owner.csrf }, data: { confirmName: name } }).catch(() => {})
      }
      await owner.api.dispose()
    }
  })
})
