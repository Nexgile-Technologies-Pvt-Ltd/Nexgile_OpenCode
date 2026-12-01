/**
 * WEB-05's connection states on the local stack (step 3), each on a running workspace open on its project:
 *
 * - the gateway's close codes, made with `page.routeWebSocket` (it forwards the page's socket to the gateway and
 *   closes the page side with a code, without touching the stack's processes): 4104 shows `ErrorScreen` with Retry,
 *   no further connection for 30 s and one crash report; 4105 five times in a row shows "The connection is limited"
 *   with Retry; 4106 lands on sign-in with no reconnect; 4102 on a stopped workspace reads it once, starts it once
 *   and shows "Waking the workspace";
 * - a refused upgrade (the socket closes with 1006 before it opened): signed out → sign-in; deleted → not found;
 *   otherwise a reconnect with backoff;
 * - a 4108 close just after a project chat message: the chat reads again and shows the coordinator's answer once
 *   (the runner no longer knew the tab, so the host tells it the workspace again);
 * - offline: no attempt while `navigator.onLine` is false, a reconnect within 5 s of coming back;
 * - the real gateway: signing out in another tab, and stopping the workspace from the Agents home in another tab;
 * - the task kill switch (OPS-16's `cloud.tasks.start`, off for this organisation only: `flags kill` would turn it off
 *   for every parallel test): a message in the project chat or in one of its chats shows the `web.flags.disabled`
 *   toast, keeps its text in the composer and the connection open; back on, the same message sends;
 * - axe on the page's own states, which are announced (`role="status"`), with Retry focused;
 * - `@nightly`, with a real model: the project chat's answer reaches the page once across a 4108 close.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { Page, Request, WebSocketRoute } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const RPC = /\/api\/v1\/orgs\/[^/]+\/workspaces\/[^/]+\/rpc$/

/**
 * Routes the page's runner sockets: each is forwarded to the gateway unless `refuse` names a code, in which case it
 * closes before it opens (what a refused upgrade looks like to a page). `attempts` counts them all.
 */
async function routeRunnerSockets(page: Page) {
  const state = { refuse: null as number | null, forwardServerCloses: true, attempts: 0, open: [] as WebSocketRoute[] }
  await page.routeWebSocket(RPC, (ws) => {
    state.attempts++
    if (state.refuse !== null) {
      void ws.close({ code: state.refuse })
      return
    }
    const server = ws.connectToServer()
    server.onClose((code, reason) => {
      if (state.forwardServerCloses) void ws.close({ code, reason })
    })
    state.open.push(ws)
    ws.onClose(() => {
      state.open = state.open.filter(s => s !== ws)
    })
  })
  return {
    get attempts() {
      return state.attempts
    },
    /** Every later socket closes with `code` before it opens; null forwards again. */
    refuse(code: number | null) {
      state.refuse = code
    },
    /** Whether a close from the gateway reaches the page (false: the test closes the page side itself). */
    forwardServerCloses(forward: boolean) {
      state.forwardServerCloses = forward
    },
    /** Closes the page side of the open sockets with `code`, as the gateway would. */
    async closeOpen(code: number, reason = '') {
      for (const ws of state.open.splice(0)) await ws.close({ code, reason })
    },
  }
}

/** The platform calls this page makes for its workspace, from now on. */
function recordWorkspaceCalls(page: Page, workspaceId: string) {
  const calls: Request[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.includes(`/workspaces/${workspaceId}`) && !path.endsWith('/rpc')) calls.push(request)
  })
  return {
    gets: () => calls.filter(r => r.method() === 'GET' && new URL(r.url()).pathname.endsWith(`/workspaces/${workspaceId}`)).length,
    starts: () => calls.filter(r => r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/start')).length,
  }
}

const reports = (page: Page) => page.evaluate(() => (window as unknown as { __nexgileWorkspaceReports?: Array<{ message: string; tags: Record<string, string> }> }).__nexgileWorkspaceReports ?? [])
const overlay = (page: Page, label: string) => page.locator(`[data-workspace-overlay="${label}"]`)
const projectHeading = (page: Page) => page.locator('[data-testid="project-name-menu"]')

async function waitForState(org: TestOrg, workspaceId: string, state: string): Promise<void> {
  await expect.poll(
    () => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state),
    { timeout: 120_000, intervals: [1_000] },
  ).toBe(state)
}

test.describe('the connection', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('4104 shows the error screen with Retry focused, makes no further attempt for 30 s and reports once', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    consoleGuard.allow(/protocol_violation|4104/)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const before = sockets.attempts

    await sockets.closeOpen(4104, 'protocol_violation')
    const screen = overlay(page, 'protocol-error')
    await expect(screen.getByRole('heading', { name: en('cloud.connect.protocolError') })).toBeVisible()
    await expect(screen.getByRole('alert')).toContainText(en('cloud.connect.protocolErrorDescription'))
    await expect(screen.getByRole('button', { name: en('web.shell.retry') })).toBeFocused()
    await expectNoSeriousViolations(page)
    await holds(() => sockets.attempts, before, 30_000, 'the connection attempts after 4104')
    expect(await reports(page)).toEqual([{ message: expect.stringContaining('protocol_violation'), tags: { area: 'workspace' } }])

    // Retry is a full page load, which connects again
    await screen.getByRole('button', { name: en('web.shell.retry') }).click()
    await expect(projectHeading(page)).toBeVisible({ timeout: 60_000 })
    expect(sockets.attempts).toBeGreaterThan(before)
  })

  test('4105 five times in a row shows “The connection is limited” with Retry, which connects again', async ({ page, org, fakeGithub, fakeModel }) => {
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const before = sockets.attempts

    sockets.refuse(4105)
    await sockets.closeOpen(4105, 'rate_limited')
    const screen = overlay(page, 'limited')
    await expect(screen.getByText(en('cloud.connect.limited'))).toBeVisible({ timeout: 60_000 })
    // The first close and four refused attempts
    expect(sockets.attempts - before).toBe(4)
    await expect(screen.getByRole('status')).toContainText(en('cloud.connect.limitedDescription'))
    await expect(screen.getByRole('button', { name: en('web.shell.retry') })).toBeFocused()
    await expectNoSeriousViolations(page)
    // Held: nothing reconnects behind the screen
    await holds(() => sockets.attempts, before + 4, 5_000, 'the connection attempts behind the limited screen')

    sockets.refuse(null)
    await screen.getByRole('button', { name: en('web.shell.retry') }).click()
    await expect(screen).toHaveCount(0)
    await expect(projectHeading(page)).toBeVisible()
    await expect(page.getByText(en('transport.reconnecting'))).toHaveCount(0, { timeout: 15_000 })
  })

  test('4106 lands on sign-in with this page as returnTo, and makes no further attempt', async ({ page, org, fakeGithub, fakeModel }) => {
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const here = new URL(page.url())
    const before = sockets.attempts
    let landed: URL | null = null
    const signIn = page.waitForURL((url) => {
      if (url.pathname !== '/sign-in') return false
      landed = url
      return true
    }, { waitUntil: 'commit' })

    await sockets.closeOpen(4106, 'session_ended')
    await signIn
    const attemptsAtSignIn = sockets.attempts
    expect(landed!.searchParams.get('returnTo')).toBe(`${here.pathname}${here.search}`)
    expect(attemptsAtSignIn).toBe(before)
  })

  test('4102 on a stopped workspace reads it once, starts it once and shows “Waking the workspace” until it runs', async ({ page, org, fakeGithub, fakeModel }) => {
    const sockets = await routeRunnerSockets(page)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })

    // The page hears nothing of the stop; once the workspace is stopped, the test closes the page side with 4102 as
    // the gateway does, and refuses the attempts after it with 4101 (the gateway's answer while a runner starts)
    sockets.forwardServerCloses(false)
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await waitForState(org, workspace.id, 'stopped')
    const calls = recordWorkspaceCalls(page, workspace.id)
    sockets.refuse(4101)
    sockets.forwardServerCloses(true)
    await sockets.closeOpen(4102, 'workspace_stopped')
    const screen = overlay(page, 'waking')
    await expect(screen.getByRole('status')).toContainText(en('cloud.connect.waking'))
    await expect.poll(() => calls.starts(), { timeout: 15_000 }).toBe(1)
    expect(calls.gets()).toBe(1)
    await expectNoSeriousViolations(page)

    sockets.refuse(null)
    await expect(screen).toHaveCount(0, { timeout: 180_000 })
    await expect(projectHeading(page)).toBeVisible()
    expect(new URL(page.url()).searchParams.get('route')).toBe(route)
    expect(calls.starts()).toBe(1)
  })
})

test.describe('a refused upgrade', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('signed out: the page goes to sign-in', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    consoleGuard.allow(/status of 401/)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await page.context().clearCookies()
    sockets.refuse(1006)
    await sockets.closeOpen(4108, 'gateway_restarting')
    await page.waitForURL(url => url.pathname === '/sign-in', { timeout: 30_000 })
  })

  test('deleted through the platform: the not-found page', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    consoleGuard.allow(/status of 404/)
    // The gateway's own close of the deleted workspace is kept from the page (it would go to the Agents home), and
    // the page's messages meanwhile go to a closed socket, which Playwright's forwarding logs
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    const sockets = await routeRunnerSockets(page)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    sockets.forwardServerCloses(false)
    await asOwner(org, client => client.call('workspaces.delete', { params: { orgId: org.id, workspaceId: workspace.id }, body: { confirmName: workspace.name } }))
    sockets.refuse(1006)
    await sockets.closeOpen(4108, 'gateway_restarting')
    await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 30_000 })
    await expectNoSeriousViolations(page)
  })

  test('neither: it reconnects with backoff, at most 10 attempts in the first minute', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(180_000)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const before = sockets.attempts
    sockets.refuse(1006)
    await sockets.closeOpen(4108, 'gateway_restarting')
    await expect(page.getByText(en('transport.reconnecting'))).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => sockets.attempts - before, { timeout: 10_000 }).toBeGreaterThan(1)
    await holds(() => sockets.attempts - before <= 10, true, 60_000, 'at most 10 attempts in the first minute')
    expect(sockets.attempts - before).toBeGreaterThanOrEqual(4)

    sockets.refuse(null)
    await expect(page.getByText(en('transport.reconnecting'))).toHaveCount(0, { timeout: 60_000 })
    await expect(projectHeading(page)).toBeVisible()
  })
})

test.describe('a close while the coordinator answers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('4108 just after a project chat message: the chat comes back and shows the answer once, live and after a reload', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    // The close cuts off the shared app's read of the new chat, which it logs
    consoleGuard.allow(/Failed to handle session_created event: Error: Connection lost/)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const input = page.getByTestId('project-chat-input')
    await input.fill('Hello from the reconnect test')
    await input.press('Enter')
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(1, { timeout: 30_000 })
    const attempts = sockets.attempts
    await sockets.closeOpen(4108, 'gateway_restarting')
    await expect.poll(() => sockets.attempts, { timeout: 10_000 }).toBeGreaterThan(attempts)
    // The runner no longer knew this tab (a stale reconnect): it is told the workspace again and the chat reads again
    const answers = page.locator('[data-chat-kind="coordinator"]')
    await expect(answers).toHaveCount(1, { timeout: 30_000 })
    await expect(page.getByText(en('threads.loadFailed', { error: 'Connection lost' }))).toHaveCount(0)
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(1)
    await page.reload()
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    await expect(answers).toHaveCount(1, { timeout: 30_000 })
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(1)
  })
})

test.describe('offline and other tabs', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('offline for 10 s: the reconnecting banner, no attempt while offline, connected within 5 s of coming back', async ({ page, context, org, fakeGithub, fakeModel, consoleGuard }) => {
    // The Agents data the switcher polls fails while offline
    consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError|network/i)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await context.setOffline(true)
    // A routed socket is not the network's: close it as going offline would
    await sockets.closeOpen(1001, 'offline')
    await expect(page.getByText(/^(Reconnecting to remote server|Connection to remote server lost)$/)).toBeVisible({ timeout: 10_000 })
    const offlineAt = sockets.attempts
    await holds(() => sockets.attempts, offlineAt, 10_000, 'the connection attempts while offline')

    const back = Date.now()
    await context.setOffline(false)
    await expect.poll(() => sockets.attempts, { timeout: 5_000 }).toBeGreaterThan(offlineAt)
    await expect(page.getByText(/^(Reconnecting to remote server|Connection to remote server lost)$/)).toHaveCount(0, { timeout: 5_000 })
    expect(Date.now() - back).toBeLessThan(5_000 + 1_000)
    await expect(projectHeading(page)).toBeVisible()
  })

  test('signing out in another tab shows the sign-in page within 5 s', async ({ page, context, org, fakeGithub, fakeModel }) => {
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    // The sign-out goes to the platform only (no message between the tabs): the gateway closes this page's socket
    const other = await context.newPage()
    await other.goto('/account')
    const signedOutAt = Date.now()
    await platformClient(other.request).call('auth.signOut', {})
    await page.waitForURL(url => url.pathname === '/sign-in', { timeout: 5_000 })
    expect(Date.now() - signedOutAt).toBeLessThan(5_000)
  })

  test('stopping the workspace from the Agents home in another tab shows “Waking the workspace”, then the same screen', async ({ page, context, org, fakeGithub, fakeModel }) => {
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const other = await context.newPage()
    await other.goto(`/o/${org.slug}/agents`)
    const row = other.locator(`tr[data-workspace-id="${workspace.id}"]`)
    await row.getByRole('button', { name: en('cloud.agents.action.stop') }).click()
    const stoppedAt = Date.now()
    await expect(overlay(page, 'waking').getByRole('status')).toContainText(en('cloud.connect.waking'), { timeout: 10_000 })
    expect(Date.now() - stoppedAt).toBeLessThan(10_000)
    await expectNoSeriousViolations(page)

    // The page wakes it (once), and the shared app comes back on the same screen
    await expect(overlay(page, 'waking')).toHaveCount(0, { timeout: 180_000 })
    await expect(projectHeading(page)).toBeVisible()
    expect(new URL(page.url()).searchParams.get('route')).toBe(route)
    await page.reload()
    await expect(projectHeading(page)).toBeVisible({ timeout: 60_000 })
    expect(new URL(page.url()).searchParams.get('route')).toBe(route)
  })
})

/** The app's runner sockets (opened by the page, not by `runnerCall`), and whether each has closed. */
function recordRunnerSockets(page: Page): Array<{ closed: boolean }> {
  const sockets: Array<{ closed: boolean }> = []
  page.on('websocket', (ws) => {
    if (!RPC.test(new URL(ws.url()).pathname)) return
    const entry = { closed: false }
    sockets.push(entry)
    ws.on('close', () => {
      entry.closed = true
    })
  })
  return sockets
}

/**
 * The code a gated `channel` answers with now on this page's own connection: FEATURE_DISABLED while the switch is
 * off; otherwise the runner's own refusal (`args` name nothing, so nothing is sent or created).
 */
function gateProbe(page: Page, target: { orgId: string; workspaceId: string }, channel: string, args: unknown[]) {
  return async () => {
    const outcome = await runnerCall(page, target, channel, args)
    return outcome.kind === 'error' ? outcome.code : outcome.kind
  }
}

test.describe('the task kill switch', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  const toastOf = (page: Page, key: string) => page.locator('[data-sonner-toast]').filter({ hasText: en(key) })

  test('project chat: with cloud.tasks.start off, the toast within 30 s, the text and the connection kept; back on, it sends', async ({ page, org, fakeGithub, fakeModel }) => {
    const sockets = recordRunnerSockets(page)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const app = sockets.at(-1)!
    expect(app.closed).toBe(false)
    const probe = gateProbe(page, { orgId: org.id, workspaceId: workspace.id }, 'threads:sendMessage', ['no-such-workspace', 'none', ''])
    const input = page.getByTestId('project-chat-input')
    const text = 'Kill switch check: list the files in this repository.'
    const sent = page.locator('[data-chat-kind="user"]').filter({ hasText: text })

    const killedAt = Date.now()
    await setFlag('cloud.tasks.start', '--deny-org', org.slug)
    try {
      // The gateway reads its flags every 10 s (FLAG_REFRESH_MS)
      await expect.poll(probe, { timeout: 30_000 }).toBe('FEATURE_DISABLED')
      await input.fill(text)
      await input.press('Enter')
      await expect(toastOf(page, 'web.flags.disabled')).toBeVisible({ timeout: 10_000 })
      expect(Date.now() - killedAt).toBeLessThan(30_000)
      // Not the generic "could not send" toast, whose description would carry the gateway's same words
      await expect(toastOf(page, 'threads.chat.sendFailed')).toHaveCount(0)
      await expect(input).toHaveValue(text)
      await expect(sent).toHaveCount(0)
      expect(app.closed).toBe(false)
      await expect(page.getByText(en('transport.reconnecting'))).toHaveCount(0)
      await expect(overlay(page, 'protocol-error')).toHaveCount(0)
    } finally {
      await setFlag('cloud.tasks.start', '--remove-deny-org', org.slug)
    }

    await expect.poll(probe, { timeout: 30_000 }).not.toBe('FEATURE_DISABLED')
    await expect(input).toHaveValue(text)
    await input.press('Enter')
    await expect(sent).toHaveCount(1, { timeout: 30_000 })
    await expect(input).toHaveValue('')
    expect(app.closed).toBe(false)
  })

  test('a chat of the project: the toast, the text back in the composer and no error turn; back on, it sends', async ({ page, org, fakeGithub, fakeModel }) => {
    const sockets = recordRunnerSockets(page)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    // The chat exists before the switch goes off (making one is gated too: sessions:create)
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    const send = page.getByRole('button', { name: en('shortcuts.sendMessage') })
    await expect(send).toBeVisible()
    const app = sockets.at(-1)!
    const probe = gateProbe(page, { orgId: org.id, workspaceId: workspace.id }, 'sessions:sendMessage', ['no-such-session', ''])
    const composer = page.locator('[contenteditable="true"]').first()
    const text = 'Kill switch check in a chat: what is in README?'
    // The message's paragraph in the transcript (not the one in the composer)
    const turn = page.locator('p:not([contenteditable="true"] p)', { hasText: text })

    await setFlag('cloud.tasks.start', '--deny-org', org.slug)
    try {
      await expect.poll(probe, { timeout: 30_000 }).toBe('FEATURE_DISABLED')
      await composer.click()
      await page.keyboard.type(text)
      await send.click()
      await expect(toastOf(page, 'web.flags.disabled')).toBeVisible({ timeout: 10_000 })
      // Nothing was sent: no turn for it and no "Failed to send message" turn, and the text is back in the box
      await expect(composer).toContainText(text)
      await expect(turn).toHaveCount(0)
      await expect(page.getByText(/^Failed to send message/)).toHaveCount(0)
      expect(app.closed).toBe(false)
      await expect(page.getByText(en('transport.reconnecting'))).toHaveCount(0)
    } finally {
      await setFlag('cloud.tasks.start', '--remove-deny-org', org.slug)
    }

    await expect.poll(probe, { timeout: 30_000 }).not.toBe('FEATURE_DISABLED')
    await send.click()
    await expect(turn).toHaveCount(1, { timeout: 30_000 })
    await expect(composer).not.toContainText(text)
    expect(app.closed).toBe(false)
  })
})

test.describe('with a real model @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the project chat’s answer reaches the page once across a 4108 close while it is being written', async ({ page, org, fakeGithub, realModel, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(/Failed to handle session_created event: Error: Connection lost/)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: realModel })
    const input = page.getByTestId('project-chat-input')
    await input.fill('Reply with the single word pong, in lowercase, and nothing else. Do not start a thread.')
    await input.press('Enter')
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(1, { timeout: 30_000 })
    // The gateway restarts under the page while the model answers: the client reconnects and the runner replays
    await sockets.closeOpen(4108, 'gateway_restarting')
    const answer = page.locator('[data-chat-kind="coordinator"]').filter({ hasText: /pong/i })
    await expect(answer).toHaveCount(1, { timeout: 180_000 })
    await expect(page.getByText(en('transport.reconnecting'))).toHaveCount(0, { timeout: 30_000 })
    expect(realModel.proxy.responses.length).toBeGreaterThan(0)
    expect(realModel.proxy.responses.every(r => r.status === 200)).toBe(true)
    // After a reload the chat still has one question and one answer
    await page.reload()
    await expect(page.locator('[data-chat-kind="coordinator"]').filter({ hasText: /pong/i })).toHaveCount(1, { timeout: 60_000 })
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(1)
  })
})

for (const width of [1280, 390]) {
  test.describe(`at ${width} px`, () => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    test.use({ viewport: { width, height: 844 } })

    test.afterEach(async ({ org }) => {
      await deleteWorkspaces(org)
    })

    test('axe on the waking overlay, the limited screen and the 4104 error screen', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
      consoleGuard.allow(/protocol_violation|4104/)
      // The shared app refreshes its sessions after the reconnect; the 4104 may cut that refresh off
      consoleGuard.allow(/Failed to refresh session list metadata after reconnect/)
      const sockets = await routeRunnerSockets(page)
      await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
      const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`workspace-${name}-${width}.png`) })
      await expectNoSeriousViolations(page)
      await shot('project')

      sockets.refuse(4101)
      await sockets.closeOpen(4101, 'workspace_starting')
      await expect(overlay(page, 'waking').getByRole('status')).toContainText(en('cloud.connect.waking'))
      await expectNoSeriousViolations(page)
      await shot('waking')

      sockets.refuse(4105)
      await expect(overlay(page, 'limited').getByRole('button', { name: en('web.shell.retry') })).toBeFocused({ timeout: 60_000 })
      await expectNoSeriousViolations(page)
      await shot('limited')

      sockets.refuse(null)
      await overlay(page, 'limited').getByRole('button', { name: en('web.shell.retry') }).click()
      await expect(overlay(page, 'limited')).toHaveCount(0)
      await expect(page.getByText(en('transport.reconnecting'))).toHaveCount(0, { timeout: 15_000 })
      await sockets.closeOpen(4104, 'protocol_violation')
      await expect(overlay(page, 'protocol-error').getByRole('button', { name: en('web.shell.retry') })).toBeFocused()
      await expectNoSeriousViolations(page)
      await shot('protocol-error')
    })
  })
}
