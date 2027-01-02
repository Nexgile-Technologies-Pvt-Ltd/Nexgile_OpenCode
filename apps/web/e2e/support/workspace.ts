/**
 * Helpers for tests on the workspace page `/o/<slug>/agents/w/<id>` (WEB-05 step 12).
 *
 * - `asOwner(org, fn)`: the organisation owner's platform client for setting data up.
 * - `createReadyWorkspace(page, org, deps)`: installs the fake App, creates a workspace on `hello-world` through the
 *   platform, opens its page and `trustAndOpen`s it (steps 8.2 and 8.3 of WEB-05 for tests that start on the app).
 * - `trustAndOpen(page, model)`: on a workspace page in its start-up view, waits for the shared app, trusts every
 *   repository as the owner (`trustRepositories`), adds the model connection, and reloads onto the address's screen (the
 *   main repository's project unless the address names another).
 * - `runnerCall(page, target, channel, args)`: one request over a WebSocket the test opens by hand to the gateway.
 * - `addModelConnection(page, model)`: adds an "OpenAI compatible" AI connection to the workspace's runner and makes
 *   it the default, through the RPC the settings form and onboarding send (`settings:setupLlmConnection`, then
 *   `LLM_Connection:setDefault`), called on the mounted shared app's `window.electronAPI`. The payload is what
 *   `apiSetupMethodToConnectionSetup('pi_api_key', …)` builds for that form (as OPS-01's `runner-fake-llm` seed sends).
 *   Tests of other features use it to start fast; a new cloud workspace has no connection, so the shared app opens on
 *   onboarding until one exists, and a reload then opens the screen in the address.
 * - `addConnectionThroughForm(page, model, { key })`: the same connection added as a person adds it (WEB-06): the
 *   provider form of onboarding or of Settings > AI > Add connection, whichever is open; the runner tests the
 *   connection on the model before it saves it. The golden journey uses it.
 * - `allowFakeGithubFavicon(consoleGuard)`: for tests that visit the fake GitHub's install page in Firefox.
 * - `createSettledWorkspace(org, body)`: a workspace through the API for a test that only needs one to exist, back
 *   once its runner's start no longer changes the machine's networks.
 */
import type { Page } from '@playwright/test'
import type { AiModelDetails, PlatformClient, Workspace } from '@nexgile/platform-client'
import { setFlag } from './admin.ts'
import { expect, type FakeGithubHelpers, type InstalledApp, type TestOrg } from './fixtures.ts'
import { signedInRequestContext } from './people.ts'
import { stack } from './stack.ts'
import { platformClient } from './platform.ts'
import { noteTakenAway, type ConsoleGuard } from './guards.ts'
import { loadUntilShown } from './load.ts'
import { runnerContainers } from './runners.ts'
import { en } from './session-checks.ts'

/**
 * With `NEXGILE_E2E_THREADS_ON=own` the threads of every workspace that `createReadyWorkspace` makes work on machines of their own (MCH-2), so that
 * the tests of threads can be run once more like that: whatever a thread does looks the same from its workspace.
 */
export const THREADS_ON_OWN_MACHINES = process.env.NEXGILE_E2E_THREADS_ON === 'own'

/**
 * With `NEXGILE_E2E_ENGINE=claude` the connection that these helpers make is one to Anthropic, so the chats and threads of a test
 * run with the Claude program in place of our own engine. The test's script stays as it is (apps/electron/e2e/support/anthropic-shape.ts).
 */
export const WITH_CLAUDE = process.env.NEXGILE_E2E_ENGINE === 'claude'
/** Whether the stack answers in Anthropic's place. Only there does an organisation's connection run with the Claude program: one with an address of its own stays with our engine, which then speaks Anthropic's language. */
const ANTHROPIC_IS_FAKE = process.env.NEXGILE_DEV_ANTHROPIC === 'fake'

/** Anthropic's address is given without the version: the program adds it. */
const ofAnthropic = (baseUrl: string): string => baseUrl.replace(/\/v1\/?$/, '')

/** The fake and scripted models accept any key; this one is not a secret. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'

export interface ModelEndpoint {
  /** The base URL as the runner reaches it (`fakeModel.baseUrl`, `scriptedModel(…).baseUrl`). */
  baseUrl: string
  model: string
  /** The connection's models, `model` first (default: `model` alone). */
  models?: string[]
  /** The connection's models take pictures, as a person marks them (default: they do not). */
  seesImages?: boolean
}

/** Adds the connection on the mounted shared app and makes it the default; resolves to its slug. */
export async function addModelConnection(page: Page, endpoint: ModelEndpoint): Promise<string> {
  await page.waitForFunction(() => typeof (window as unknown as { electronAPI?: unknown }).electronAPI === 'object')
  return page.evaluate(async ({ baseUrl, model, models, key, seesImages, claudeAt }) => {
    const api = (window as unknown as {
      electronAPI: {
        saveLlmConnection(connection: unknown): Promise<{ success: boolean; error?: string }>
        setupLlmConnection(setup: unknown): Promise<{ success: boolean; error?: string }>
        setDefaultLlmConnection(slug: string): Promise<{ success: boolean; error?: string }>
      }
    }).electronAPI
    const setup = {
      slug: 'pi-api-key',
      credential: key,
      baseUrl,
      defaultModel: model,
      models,
      piAuthProvider: 'openai',
      modelSelectionMode: 'userDefined3Tier',
      customEndpoint: { api: 'openai-completions', ...(seesImages ? { supportsImages: true } : {}) },
    }
    const saved = claudeAt ? await api.saveLlmConnection({ slug: setup.slug, name: 'Claude', providerType: 'anthropic', authType: 'api_key', baseUrl: claudeAt, defaultModel: model, models, createdAt: Date.now() }) : { success: true }
    if (!saved?.success) throw new Error(`saving the connection to Claude failed: ${saved?.error ?? 'no answer'}`)
    const added = await api.setupLlmConnection(claudeAt ? { slug: setup.slug, credential: key } : setup)
    if (!added?.success) throw new Error(`settings:setupLlmConnection failed: ${added?.error ?? 'no answer'}`)
    const made = await api.setDefaultLlmConnection(setup.slug)
    if (!made?.success) throw new Error(`LLM_Connection:setDefault failed: ${made?.error ?? 'no answer'}`)
    return setup.slug
  }, { baseUrl: endpoint.baseUrl, model: endpoint.model, models: endpoint.models ?? [endpoint.model], key: TEST_MODEL_KEY, seesImages: endpoint.seesImages, claudeAt: WITH_CLAUDE ? ofAnthropic(endpoint.baseUrl) : null })
}

/**
 * Adds an "OpenAI compatible" connection through the provider form, on onboarding's provider step or on Settings > AI
 * after Add connection (the same steps): picks the provider, types `key` (default: the fake models' test key), the
 * model and the base URL, then Finish, which has the runner test the connection on the model and save it; resolves
 * once the form is gone (onboarding's "Get started" clicked; Settings closes it by itself). A connection added in
 * Settings becomes the default (the first one is anyway).
 * Only `endpoint.model` is entered: the form takes one model for this provider.
 */
export async function addConnectionThroughForm(page: Page, endpoint: ModelEndpoint, options: { key?: string } = {}): Promise<void> {
  const provider = page.getByTestId('api-provider')
  await expect(provider).toBeVisible({ timeout: 60_000 })
  await provider.click()
  await page.getByRole('menu').locator('[data-provider="key:custom"]').click()
  // The form switches to the endpoint's layout (and clears the address) after the pick: type only once it has
  await expect(page.getByRole('button', { name: 'OpenAI Compatible', exact: true })).toBeVisible()
  const baseUrl = page.locator('#base-url')
  await expect(baseUrl).toHaveValue('')
  await page.locator('#api-key').fill(options.key ?? TEST_MODEL_KEY)
  await page.locator('#connection-default-model').fill(endpoint.model)
  await baseUrl.fill(endpoint.baseUrl)
  const finish = page.getByTestId('provider-finish')
  await expect(finish).toBeEnabled()
  // Settings > AI closes its form once the connection is saved; onboarding shows "Get started"
  const inSettings = await page.getByTestId('connection-setup').isVisible()
  await finish.click()
  if (inSettings) {
    await expect(page.getByTestId('connection-setup'), 'the form closes once the runner tested and saved the connection').toHaveCount(0, { timeout: 90_000 })
    return
  }
  const started = page.getByRole('button', { name: en('onboarding.welcome.getStarted') })
  await expect(started).toBeVisible({ timeout: 90_000 })
  await started.click()
  await expect(started).toHaveCount(0, { timeout: 30_000 })
}

/** What `runnerCall` got: the answer, the runner's or gateway's error, or the close of a socket that never answered. */
export type RunnerCallOutcome =
  | { kind: 'result'; result: unknown }
  | { kind: 'error'; code: string | null; message: string | null }
  | { kind: 'closed'; code: number; reason: string }

/**
 * One request over a WebSocket the test opens by hand from `page` to the workspace's gateway URL (PLT-08: the
 * page's cookie session, no token): the handshake, then `channel` with `args`, then the socket is closed. It shows
 * what a person's own connection may do, whatever the page's screens offer (RUN-05's trust call, RUN-10's roles).
 */
export async function runnerCall(page: Page, target: { orgId: string; workspaceId: string }, channel: string, args: unknown[] = []): Promise<RunnerCallOutcome> {
  return page.evaluate(({ orgId, workspaceId, channel, args }) => new Promise<RunnerCallOutcome>((resolve) => {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${scheme}://${location.host}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`)
    const requestId = crypto.randomUUID()
    let done = false
    const finish = (outcome: RunnerCallOutcome) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(outcome)
      try {
        ws.close(1000)
      } catch {}
    }
    const timer = setTimeout(() => finish({ kind: 'closed', code: 0, reason: 'no answer within 30 s' }), 30_000)
    ws.onopen = () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: '1.0' }))
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { id?: string; type?: string; result?: unknown; error?: { code?: string; message?: string } }
      if (message.type === 'handshake_ack') ws.send(JSON.stringify({ id: requestId, type: 'request', channel, args }))
      else if (message.type === 'error' && message.id !== requestId) finish({ kind: 'error', code: message.error?.code ?? null, message: message.error?.message ?? null })
      else if (message.id === requestId) {
        finish(message.type === 'response' && !message.error ? { kind: 'result', result: message.result } : { kind: 'error', code: message.error?.code ?? null, message: message.error?.message ?? null })
      }
    }
    ws.onclose = event => finish({ kind: 'closed', code: event.code, reason: event.reason })
  }), { ...target, channel, args })
}

/** A message sent through the page's own functions, whatever its screens offer: what the page does with a refusal. */
export const sentByHand = (page: Page, text: string): Promise<'sent' | 'refused'> => page.evaluate((text) =>
  (window as unknown as { electronAPI: { sendMessage(sessionId: string, text: string): Promise<unknown> } }).electronAPI.sendMessage('sent-by-hand', text).then(() => 'sent' as const, () => 'refused' as const), text)

/** The organisation owner's platform client for `fn`, closed after it. */
export async function asOwner<T>(org: TestOrg, fn: (client: PlatformClient) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(org.owner.email)
  try {
    return await fn(platformClient(request))
  } finally {
    await request.dispose()
  }
}

/** `model` as the organisation's shared AI connection (`house`) and its default, so that a new workspace has one at once. */
export const shareModel = (org: TestOrg, model: ModelEndpoint): Promise<void> => shareModels(org, model, { [model.model]: {} }, model.model)

/** The same with several models of `model`'s address, each with what it can do and costs. */
export async function shareModels(org: TestOrg, { baseUrl }: Pick<ModelEndpoint, 'baseUrl'>, models: Readonly<Record<string, AiModelDetails>>, defaultModel: string): Promise<void> {
  await asOwner(org, async (client) => {
    const params = { orgId: org.id }
    const modelDetails = Object.fromEntries(Object.entries(models).filter(([, details]) => Object.keys(details).length > 0))
    await client.call('ai.connections.create', {
      params,
      body: { slug: 'house', name: 'House model', ...(WITH_CLAUDE ? { presetId: 'anthropic', providerType: 'anthropic', ...(!ANTHROPIC_IS_FAKE && { baseUrl: ofAnthropic(baseUrl) }) } : { presetId: 'custom', providerType: 'pi_compat', baseUrl }), models: Object.keys(models), modelDetails, defaultModel, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
    })
    const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
    await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'house' } })
  })
}

/** The model that the open workspace was set up with goes: that of the organisation takes its place, with its prices. It may come some seconds later, and the only one stays. */
export async function onlySharedModels(page: Page): Promise<void> {
  const takeAway = () => page.evaluate(async () => {
    const { success, error } = await (window as unknown as { electronAPI: { deleteLlmConnection(slug: string): Promise<{ success: boolean; error?: string }> } }).electronAPI.deleteLlmConnection('pi-api-key')
    return success ? 'gone' : error
  })
  await expect.poll(takeAway, { timeout: 90_000, intervals: [1_000], message: "the workspace's own model is gone" }).toBe('gone')
}

/** Takes that model away again, where the organisation outlives the test: the personal space of a seeded person. */
export async function takeModelBack(org: TestOrg): Promise<void> {
  await asOwner(org, async (client) => {
    const params = { orgId: org.id }
    const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
    await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: null } })
    const house = (await client.call('ai.connections.list', { params })).items.find(({ slug }) => slug === 'house')
    if (house) await client.call('ai.connections.delete', { params: { ...params, connectionId: house.id } })
  })
}

/**
 * Trusts every repository of the workspace that is open on `page`, as its owner: the call of the chat's question and of
 * the notice in the project (`cloud-workspace:trust-repository`, with the commit that was looked at). The page loads what
 * the repositories bring at its next load.
 */
export async function trustRepositories(page: Page): Promise<void> {
  const [, slug, workspaceId] = /^\/o\/([^/]+)\/agents\/w\/([0-9a-f-]{36})/.exec(new URL(page.url()).pathname) ?? []
  const orgs = await (await page.request.get('/api/v1/orgs')).json() as { items: Array<{ id: string; slug: string }> }
  const target = { orgId: orgs.items.find(org => org.slug === slug)!.id, workspaceId: workspaceId! }
  const ask = async <T>(channel: string, args: unknown[] = []): Promise<T> => {
    const outcome = await runnerCall(page, target, channel, args)
    if (outcome.kind !== 'result') throw new Error(`${channel} was not answered: ${JSON.stringify(outcome)}`)
    return outcome.result as T
  }
  const { repositories } = await ask<{ repositories: Array<{ path: string; trusted: unknown }> }>('cloud-workspace:get-status')
  for (const { path, trusted } of repositories) {
    if (trusted) continue
    const { headSha } = await ask<{ headSha: string }>('cloud-workspace:get-trust-summary', [path])
    await ask('cloud-workspace:trust-repository', [path, headSha])
  }
}

/**
 * On the page of a workspace that starts, as its owner: waits until its repositories are checked out and the shared app
 * is there (on onboarding: a new workspace has no AI connection), trusts them, adds `model` and reloads. Resolves
 * once the shared app shows the project in the address (`?route=`), which it returns. The first load and the reload go
 * through `loadUntilShown` (`guard`: the test's `consoleGuard`).
 */
export async function trustAndOpen(page: Page, model: ModelEndpoint, options: { guard?: ConsoleGuard } = {}): Promise<string> {
  // The shared app loads its modules once the last repository is there: one that a network change cut short leaves
  // the shell's error page, which `loadUntilShown` loads again
  await loadUntilShown(page, async () => {}, page.locator('[data-workspace-app]'), { guard: options.guard, timeout: 120_000 })
  const route = new URL(page.url()).searchParams.get('route')
  if (!route) throw new Error(`the workspace page opened without a route in its address: ${page.url()}`)
  await trustRepositories(page)
  await addModelConnection(page, model)
  // The project's screen is a module of its own, loaded after the shared app's: the page is ready once it shows
  await loadUntilShown(page, () => page.reload(), page.locator('[data-testid="project-name-menu"]'), { guard: options.guard, timeout: 60_000 })
  return route
}

/**
 * The HTTP status the gateway answers a WebSocket upgrade of `url` with, sent from the test process with `cookies`
 * (a browser's WebSocket never exposes it: the page sees a close with 1006). 101 when it upgrades.
 */
export async function upgradeStatus(url: string, cookies: ReadonlyArray<{ name: string; value: string }>, origin = new URL(url).origin): Promise<number> {
  const { request } = await import('node:http')
  const { randomBytes } = await import('node:crypto')
  return new Promise<number>((resolve, reject) => {
    const req = request(url, {
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        Origin: origin,
        Cookie: cookies.map(c => `${c.name}=${c.value}`).join('; '),
      },
      timeout: 15_000,
    })
    req.on('upgrade', (res, socket) => {
      socket.destroy()
      resolve(res.statusCode ?? 101)
    })
    req.on('response', (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('timeout', () => req.destroy(new Error(`no answer to the upgrade of ${url} within 15 s`)))
    req.on('error', reject)
    req.end()
  })
}

/**
 * A running workspace on the fake App's `hello-world` (or another fixture `repository`), open on its page with the shared
 * app on the project. `files` (path → text) are committed to the organisation's copy of the repository before the workspace clones it. With
 * `deps.guard` (the test's `consoleGuard`), a load of the page that a network change cut short is loaded again.
 */
export async function createReadyWorkspace(
  page: Page,
  org: TestOrg,
  deps: { fakeGithub: FakeGithubHelpers; model: ModelEndpoint; guard?: ConsoleGuard },
  options: { name?: string; repository?: string; files?: Record<string, string>; others?: { repository: string; files: Record<string, string> }[]; resourceClass?: 'small' | 'medium' | 'large'; runsOn?: 'cloud' | 'own_machines' } = {},
): Promise<{ workspace: Workspace; installed: InstalledApp; route: string }> {
  const { repository = 'hello-world', others = [] } = options
  if (THREADS_ON_OWN_MACHINES) await setFlag('cloud.thread_machines', '--enabled', 'true', '--allow-org', org.slug)
  const installed = await deps.fakeGithub.installApp(org, { repositories: [repository, ...others.map(o => o.repository)] })
  for (const [i, other] of others.entries()) await deps.fakeGithub.pushCommit(installed.repositories[i + 1]!.fullName, other.files, 'Files for this test')
  if (options.files) await deps.fakeGithub.pushCommit(installed.repositories[0]!.fullName, options.files, 'Files for this test')
  const { workspace, route } = await createAndOpen(page, org, deps, {
    name: options.name ?? repository, repositoryIds: installed.repositories.map(r => r.id), ...(options.resourceClass ? { resourceClass: options.resourceClass } : {}), ...(options.runsOn ? { runsOn: options.runsOn } : {}),
  })
  if (THREADS_ON_OWN_MACHINES) {
    await page.evaluate(async (projectSlug) => {
      const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { updateProjectSettings(workspaceId: string, slug: string, patch: object): Promise<unknown> } } }).electronAPI
      const [opened] = await api.getWorkspaces()
      await api.threads.updateProjectSettings(opened!.id, projectSlug, { worksOn: { own: true } })
    }, route.split('/').at(-1)!)
    // The page reads the project again after the change: a test that cuts the connection right away would cut off that read
    await loadUntilShown(page, () => page.reload(), page.locator('[data-testid="project-name-menu"]'), { guard: deps.guard, timeout: 60_000 })
  }
  return { workspace, installed, route }
}

/** Creates a workspace from repositories that are connected already, waits until it runs, and opens the shared app on its project. */
export async function createAndOpen(page: Page, org: TestOrg, deps: { model: ModelEndpoint; guard?: ConsoleGuard }, body: { name: string; repositoryIds: string[]; resourceClass?: 'small' | 'medium' | 'large'; runsOn?: 'cloud' | 'own_machines' }): Promise<{ workspace: Workspace; route: string }> {
  const workspace = await asOwner(org, async (client) => {
    const created = (await client.call('workspaces.create', {
      params: { orgId: org.id },
      body,
    })).workspace
    // A runner container starts behind RUN-09's egress gateway, whose Docker networks are made as the workspace
    // starts. A network added on this machine makes Chromium fail the requests in flight (net::ERR_NETWORK_CHANGED),
    // which would cut the app's first load short, so the page opens once the workspace runs.
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, {
      timeout: 120_000,
      intervals: [500, 1_000],
      message: 'the new workspace runs',
    }).toBe('running')
    return created
  })
  const opened = page.locator('[data-startup], [data-workspace-app]').filter({ visible: true }).first()
  await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}`), opened, { guard: deps.guard, timeout: 60_000 })
  const route = await trustAndOpen(page, deps.model, { guard: deps.guard })
  return { workspace, route }
}

/**
 * Creates a workspace through the API, for a test that needs one to exist but not to run. Where runners are containers
 * (support/runners.ts) the workspace starts at once, and its runner's Docker networks behind RUN-09's egress gateway
 * would cut short the requests of a page that loads meanwhile (net::ERR_NETWORK_CHANGED, as `createReadyWorkspace`
 * says), so this returns once the workspace has settled: running, or failed. In host mode it stays starting and
 * nothing on the machine changes, so this returns at once.
 */
export async function createSettledWorkspace(org: TestOrg, body: { name: string; repositoryIds: string[] }): Promise<Workspace> {
  return asOwner(org, async (client) => {
    const { workspace } = await client.call('workspaces.create', { params: { orgId: org.id }, body })
    if (runnerContainers()) {
      await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state, {
        timeout: 120_000,
        intervals: [500, 1_000],
        message: `workspace ${workspace.name} runs or fails, and its networks are made`,
      }).toMatch(/^(running|failed)$/)
    }
    return workspace
  })
}

/** Deletes the organisation's workspaces (a test's `afterEach`). */
export async function deleteWorkspaces(org: TestOrg): Promise<void> {
  await asOwner(org, client => deleteWorkspacesAs(client, org.id))
}

/** The same with a client of somebody who may: for an owner who is none of the seeded people. */
export async function deleteWorkspacesAs(client: PlatformClient, orgId: string): Promise<void> {
  const { items } = await client.call('workspaces.list', { params: { orgId }, query: { kind: 'interactive', limit: 100 } })
  for (const ws of items) noteTakenAway(ws.id)
  for (const ws of items) await client.call('workspaces.delete', { params: { orgId, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => {})
  // A workspace reads deleted once its runner and RUN-09's gateway network are gone. A network taken off this machine
  // makes Chromium fail the requests in flight (net::ERR_NETWORK_CHANGED), so the next test waits for that (at most
  // 60 s; a slower delete is only logged, as cleanup never fails a test).
  const until = Date.now() + 60_000
  for (const ws of items) {
    for (;;) {
      const state = await client.call('workspaces.get', { params: { orgId, workspaceId: ws.id } })
        .then(r => r.workspace.state as string, (err: { status?: number }) => (err.status === 404 ? 'deleted' : `error ${err.status ?? '?'}`))
      if (state === 'deleted') break
      if (Date.now() > until) {
        console.warn(`[web-e2e] workspace ${ws.id} still reads ${state} 60 s after its delete`)
        break
      }
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
}

/**
 * Firefox's own favicon loader on the fake GitHub's install page, whose CSP (`default-src 'none'`) blocks its
 * /favicon.ico, logs that as an error of the page; only that file of the fake is allowed.
 */
export function allowFakeGithubFavicon(consoleGuard: { allow(pattern: RegExp): void }): void {
  const favicon = `${new URL(stack.fakeGithub).origin}/favicon.ico`.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  consoleGuard.allow(new RegExp(`^\\[JavaScript Error: "Content-Security-Policy: .*\\(img-src\\) at ${favicon} because`))
}

/**
 * Waits until no call waits for the runner (the development build's call counter), so a page whose workspace goes at
 * the end of a test leaves no read of Settings > AI to fail with "Connection lost".
 */
export async function settled(page: Page): Promise<void> {
  const waiting = () => page.evaluate(() => ((window as unknown as { __nexgileWebPendingCalls?: () => Array<{ channel: string }> }).__nexgileWebPendingCalls?.() ?? []).map(call => call.channel))
  await expect.poll(waiting, { timeout: 30_000, message: 'calls still waiting for the runner' }).toEqual([])
}
