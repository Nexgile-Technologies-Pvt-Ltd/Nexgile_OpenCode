/**
 * WEB-05's connection states on the local stack (step 3), each on a running workspace open on its project:
 *
 * - the gateway's close codes, made with `page.routeWebSocket` (it forwards the page's socket to the gateway and
 *   closes the page side with a code, without touching the stack's processes): 4104 shows `ErrorScreen` with Retry,
 *   no further connection for 30 s and one crash report; 4105 five times in a row shows "The connection is limited"
 *   with Retry; 4106 lands on sign-in with no reconnect; 4102 on a workspace that fell asleep reads it once, starts it
 *   once and shows "Waking the workspace";
 * - a refused upgrade (the socket closes with 1006 before it opened): signed out → sign-in; deleted → not found;
 *   otherwise a reconnect with backoff;
 * - a 4108 close just after a project chat message: the chat reads again and shows the coordinator's answer once
 *   (the runner no longer knew the tab, so the host tells it the workspace again);
 * - offline: no attempt while `navigator.onLine` is false, a reconnect within 5 s of coming back;
 * - the real gateway: signing out in another tab, and stopping the workspace from the Agents home in another tab (the
 *   page does not start it again by itself: it offers Start);
 * - the task kill switch (OPS-16's `cloud.tasks.start`, off for this organisation only: `flags kill` would turn it off
 *   for every parallel test): a message in the project chat or in one of its chats shows the `web.flags.disabled`
 *   toast, keeps its text in the composer and the connection open; back on, the same message sends;
 * - axe on the page's own states, which are announced (`role="status"`), with Retry focused;
 * - `@nightly`, with a real model: the project chat's answer reaches the page once across a 4108 close.
 *
 * Coming back (step 4), with the scripted model holding a reply open:
 * - a 20 s drop while a chat streams: the reconnecting banner, and the reply that finished meanwhile shows once, live
 *   and after a reload;
 * - a reload while the coordinator answers: still working after the reload, the project claimed again
 *   (`threads:openProject`), and the answer once;
 * - a thread working when the workspace stops (RUN-08's durable tasks) is working again or finished on the next visit
 *   without Resume; axe on the project page with that thread Working at 1280 and 390 px.
 *
 * Several tabs and several people (step 5): two tabs of one person on one project (no read-only banner, each sees the
 * other's message within 2 s); ten tabs of one person (PLT-08's per-person maximum) all connect and
 * `gateway_connections_open` rises by ten; a viewer sees "View only" and a refused send as one toast; when the owner
 * makes them an editor, the gateway's 4106 `role_changed` brings the page back with the new role (not to sign-in), and
 * when the owner takes the access away (4106 `access_removed`) the page is the not-found page.
 *
 * Threads in the web app (step 7 and the names criterion): a thread's More actions has no Copy wake link; a chat
 * message, a thread title and a file name holding an `img` tag with `onerror` show as text in the chat, the threads
 * panel and Review changes, and no dialog opens.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { Locator, Page, Request, WebSocketRoute } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { internalMetric, setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { isDevelopmentVersion } from './support/perf.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { CONNECTION_LOST, CUT_OFF_CHAT_READ, en } from './support/session-checks.ts'
import { askedBy, cardState, gate, hasTools, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { openTerminal } from './support/terminal.ts'
import { holds, steady } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall, sentByHand, THREADS_ON_OWN_MACHINES } from './support/workspace.ts'

const RPC = /\/api\/v1\/orgs\/[^/]+\/workspaces\/[^/]+\/rpc(\?|$)/

/**
 * Routes the page's runner sockets: each is forwarded to the gateway unless `refuse` names a code, in which case it
 * closes before it opens (what a refused upgrade looks like to a page). `attempts` counts them all.
 */
async function routeRunnerSockets(page: Page) {
  const state = { refuse: null as number | null, forwardServerCloses: true, swallow: null as string | null, swallowed: 0, cutAt: null as string | null, isCutLate: false, attempts: 0, open: [] as WebSocketRoute[] }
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
    ws.onMessage((message) => {
      const text = String(message)
      if (state.cutAt !== null && text.includes(`"channel":"${state.cutAt}"`)) {
        state.cutAt = null
        if (state.isCutLate) server.send(message)
        void ws.close({ code: 4108, reason: 'gateway_restarting' })
        void server.close()
      } else if (state.swallow !== null && text.includes(state.swallow)) state.swallowed++
      else server.send(message)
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
    /** Every later message of the page with `text` in it is lost on its way; null forwards again. */
    swallow(text: string | null) {
      state.swallow = text
    },
    get swallowed() {
      return state.swallowed
    },
    /** The connection breaks when the page asks this the next time, and the question is lost with it, or `late` arrives and only its answer is lost. */
    cutAt(channel: string, when: 'early' | 'late' = 'early') {
      state.cutAt = channel
      state.isCutLate = when === 'late'
    },
    /** Whether it still waits for that question. */
    get waitsToCut() {
      return state.cutAt !== null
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
  const isRead = (r: Request) => r.method() === 'GET' && new URL(r.url()).pathname.endsWith(`/workspaces/${workspaceId}`)
  const isStart = (r: Request) => r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/start')
  return {
    getsBeforeStart: () => calls.slice(0, calls.findIndex(isStart)).filter(isRead).length,
    starts: () => calls.filter(isStart).length,
  }
}

/**
 * The shared app's top bar (the button of its menu stands first in it) starts right below `above`: a banner of the page's
 * own (`data-view-only`, `data-timezone-notice`), or the products' bar when there is none. The app's bar is
 * position: fixed, and the page tells it where the app's box starts (--host-top-inset).
 */
async function expectTopBarBelow(page: Page, above: Locator): Promise<void> {
  // Polled: a banner that goes, or a window that changes its width, moves the bar a moment later
  await expect.poll(async () => {
    const over = await above.boundingBox()
    const menu = await page.locator('[data-workspace-app]').getByRole('button', { name: en('menu.craftMenu') }).first().boundingBox()
    if (!over || !menu) return 'not shown'
    const bottom = over.y + over.height
    if (menu.y < bottom - 1) return `the menu begins at ${menu.y}, over the bar that ends at ${bottom}`
    // in the bar right below it (the bar is 48 px tall, 56 px at phone width), not pushed down twice
    if (menu.y + menu.height > bottom + 56 + 1) return `the menu ends at ${menu.y + menu.height}, too far below ${bottom}`
    return 'right below'
  }, { message: 'the top bar of the app, against what is above it' }).toBe('right below')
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

/** Leaves the page first: it would log each read that the end of its workspace cuts off, and the console guard fails on that. */
async function leaveAndDelete(page: Page, org: TestOrg): Promise<void> {
  await page.goto('about:blank').catch(() => {})
  await deleteWorkspaces(org)
}

test.describe('the connection', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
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
    // the built app keeps no list of its reports (`WORKSPACE_REPORTS_GLOBAL`): there the error screen above stands for it
    if (await isDevelopmentVersion(page)) expect(await reports(page)).toEqual([{ message: expect.stringContaining('protocol_violation'), tags: { area: 'workspace' } }])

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
    await expect(page.getByText(en('transport.cloud.reconnecting'))).toHaveCount(0, { timeout: 15_000 })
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
    // The session itself did not end, so the sign-in page sends the person back to returnTo: off the page first, or
    // it reads the workspace afterEach deletes (a 404 the console guard sees, in WebKit)
    await page.goto('about:blank')
  })

  test('4102 on a workspace that fell asleep reads it once, starts it once and shows “Waking the workspace” until it runs', async ({ page, org, fakeGithub, fakeModel }) => {
    const sockets = await routeRunnerSockets(page)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })

    // The page hears nothing of the stop; once the workspace is stopped, the test closes the page side with 4102 as
    // the gateway does, and refuses the attempts after it with 4101 (the gateway's answer while a runner starts)
    sockets.forwardServerCloses(false)
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await waitForState(org, workspace.id, 'stopped')
    // Nobody stopped it, as far as this page hears: it fell asleep (an idle stop takes five minutes at least)
    await page.route(url => url.pathname.endsWith(`/workspaces/${workspace.id}`), async (route) => {
      const response = await route.fetch()
      const body = await response.json() as { workspace: { state: string; stateReason: string | null } }
      if (body.workspace.state === 'stopped') body.workspace.stateReason = 'idle'
      await route.fulfill({ response, json: body })
    })
    const calls = recordWorkspaceCalls(page, workspace.id)
    sockets.refuse(4101)
    sockets.forwardServerCloses(true)
    await sockets.closeOpen(4102, 'workspace_stopped')
    const screen = overlay(page, 'waking')
    await expect(screen.getByRole('status')).toContainText(en('cloud.connect.waking'))
    await expect(screen.getByRole('status')).toContainText(en('cloud.connect.wakingDescription'))
    await expect.poll(() => calls.starts(), { timeout: 15_000 }).toBe(1)
    // Afterwards each attempt that the gateway refuses reads it once more: a runner that failed says so only there
    expect(calls.getsBeforeStart()).toBe(1)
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

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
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
    // Deleted once the read answers 404 (the runner is gone). Until then it answers the workspace `deleting`, and a
    // refused upgrade goes to the Agents home instead ("deleted while open: gone", connection-watch.test.ts)
    await expect.poll(() => asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })
      .then(() => 200, (error: { status?: number }) => error.status ?? 0)), { timeout: 90_000, intervals: [500], message: 'the deleted workspace reads 404' }).toBe(404)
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
    await expect(page.getByText(en('transport.cloud.reconnecting'))).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => sockets.attempts - before, { timeout: 10_000 }).toBeGreaterThan(1)
    await holds(() => sockets.attempts - before <= 10, true, 60_000, 'at most 10 attempts in the first minute')
    expect(sockets.attempts - before).toBeGreaterThanOrEqual(4)

    sockets.refuse(null)
    await expect(page.getByText(en('transport.cloud.reconnecting'))).toHaveCount(0, { timeout: 60_000 })
    await expect(projectHeading(page)).toBeVisible()
  })
})

test.describe('a close while the coordinator answers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
  })

  test('4108 just after a project chat message: the chat comes back and shows the answer once, live and after a reload', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    // The close cuts off the shared app's read of the new chat, which it logs
    consoleGuard.allow(CUT_OFF_CHAT_READ)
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
    await expect(page.getByText(en('threads.loadFailed', { error: '' }).trim())).toHaveCount(0)
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(1)
    await page.reload()
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    await expect(answers).toHaveCount(1, { timeout: 30_000 })
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(1)
  })
})

test.describe('offline and other tabs', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
  })

  test('offline for 10 s: the banner says so, no attempt while offline, connected within 5 s of coming back', async ({ page, context, org, fakeGithub, fakeModel, consoleGuard }) => {
    // The Agents data the switcher polls, and the bell's unread count, fail while offline. WebKit's words for a request
    // the offline browser fails are "WebKit encountered an internal error"
    consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError|network|WebKit encountered an internal error/i)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await context.setOffline(true)
    // A routed socket is not the network's: close it as going offline would
    await sockets.closeOpen(1001, 'offline')
    const banner = page.getByText(en('transport.cloud.offline'), { exact: true })
    await expect(banner).toBeVisible({ timeout: 10_000 })
    const offlineAt = sockets.attempts
    await holds(() => sockets.attempts, offlineAt, 10_000, 'the connection attempts while offline')

    const back = Date.now()
    await context.setOffline(false)
    await expect.poll(() => sockets.attempts, { timeout: 5_000 }).toBeGreaterThan(offlineAt)
    await expect(banner).toHaveCount(0, { timeout: 5_000 })
    await expect(page.getByText(en('transport.cloud.reconnecting'), { exact: true })).toHaveCount(0, { timeout: 5_000 })
    expect(Date.now() - back).toBeLessThan(5_000 + 1_000)
    await expect(projectHeading(page)).toBeVisible()
  })

  test('signing out in another tab shows the sign-in page within 5 s', async ({ page, context, org, fakeGithub, fakeModel, signInAs }) => {
    // A session of its own: signed out, the owner's shared one would be gone from the tests that run beside this one
    await signInAs(page, org.owner.email, '/account', { fresh: true })
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    // The sign-out goes to the platform only (no message between the tabs): the gateway closes this page's socket
    const other = await context.newPage()
    await other.goto('/account')
    const signedOutAt = Date.now()
    await platformClient(other.request).call('auth.signOut', {})
    // The closed socket and the next request can both lead there, and the second ends the first on its way: `waitForURL`
    // takes that for a failure at once, and so does `toHaveURL` with a function. So the address itself is asked
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 5_000 }).toBe('/sign-in')
    expect(Date.now() - signedOutAt).toBeLessThan(5_000)
  })

  test('stopping the workspace from the Agents home in another tab offers Start here; started here or there, the page comes back on the same screen', async ({ page, context, org, fakeGithub, fakeModel }) => {
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const other = await context.newPage()
    await other.goto(`/o/${org.slug}/agents`)
    const row = other.locator(`tr[data-workspace-id="${workspace.id}"]`)
    await row.getByRole('button', { name: en('cloud.agents.action.stop') }).click()
    const stoppedAt = Date.now()
    const stopped = overlay(page, 'stopped')
    await expect(stopped).toBeVisible({ timeout: 10_000 })
    expect(Date.now() - stoppedAt).toBeLessThan(10_000)
    const start = stopped.getByRole('button', { name: en('cloud.agents.action.start') })
    await expect(start).toBeVisible({ timeout: 60_000 })
    await expectNoSeriousViolations(page)
    // The app's own bar lies under the words too. The products' bar above the workspace stays: it leads away from here
    expect(await page.evaluate(() => {
      const words = document.querySelector('[data-workspace-overlay="stopped"]')!
      const top = words.getBoundingClientRect().top + 12
      return [0.02, 0.5, 0.98].every(x => words.contains(document.elementFromPoint(innerWidth * x, top)))
    })).toBe(true)
    // Nothing of the app behind the words can be reached: the first Tab is on Start
    await page.bringToFront()
    await page.keyboard.press('Tab')
    await expect(start).toBeFocused()

    // Start, and the shared app comes back on the same screen
    await start.press('Enter')
    await expect(stopped).toHaveCount(0, { timeout: 180_000 })
    await expect(projectHeading(page)).toBeVisible()
    expect(new URL(page.url()).searchParams.get('route')).toBe(route)

    // Somebody else stops it and starts it: this page asks for no start, and goes on by itself
    const calls = recordWorkspaceCalls(page, workspace.id)
    await row.getByRole('button', { name: en('cloud.agents.action.stop') }).click()
    await expect(start).toBeVisible({ timeout: 60_000 })
    await row.getByRole('button', { name: en('cloud.agents.action.start') }).click()
    await expect(stopped).toHaveCount(0, { timeout: 180_000 })
    expect(calls.starts()).toBe(0)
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

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
  })

  const toastOf = (page: Page, key: string) => page.locator('[data-sonner-toast]').filter({ hasText: en(key) })

  test('project chat: with cloud.tasks.start off, the toast within 30 s, the text and the connection kept; back on, it sends', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    const sockets = recordRunnerSockets(page)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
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
      await expect(page.getByText(en('transport.cloud.reconnecting'))).toHaveCount(0)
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

  test('a chat of the project: the toast, the text back in the composer and no error turn; back on, it sends', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    const sockets = recordRunnerSockets(page)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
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
      await expect(page.getByText(en('transport.cloud.reconnecting'))).toHaveCount(0)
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

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
  })

  test('the project chat’s answer reaches the page once across a 4108 close while it is being written', async ({ page, org, fakeGithub, realModel, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(CUT_OFF_CHAT_READ)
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
    await expect(page.getByText(en('transport.cloud.reconnecting'))).toHaveCount(0, { timeout: 30_000 })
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

    test.afterEach(async ({ page, org }) => {
      await leaveAndDelete(page, org)
    })

    test('axe on the waking overlay, the limited screen and the 4104 error screen', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
      test.setTimeout(360_000)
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
      await expect(overlay(page, 'waking').getByRole('status')).toContainText(en('cloud.connect.starting'))
      await expectNoSeriousViolations(page)
      await shot('waking')

      sockets.refuse(4105)
      // Five refused attempts in a row. The waking ones before them have grown the client's backoff (at most 30 s
      // apart, server-core's transport client), more of them in a slower browser while the scan above runs: 5 × 30 s
      await expect(overlay(page, 'limited').getByRole('button', { name: en('web.shell.retry') })).toBeFocused({ timeout: 180_000 })
      await expectNoSeriousViolations(page)
      await shot('limited')

      sockets.refuse(null)
      await overlay(page, 'limited').getByRole('button', { name: en('web.shell.retry') }).click()
      await expect(overlay(page, 'limited')).toHaveCount(0)
      await expect(page.getByText(en('transport.cloud.reconnecting'))).toHaveCount(0, { timeout: 15_000 })
      await sockets.closeOpen(4104, 'protocol_violation')
      await expect(overlay(page, 'protocol-error').getByRole('button', { name: en('web.shell.retry') })).toBeFocused()
      await expectNoSeriousViolations(page)
      await shot('protocol-error')
    })
  })
}

/** A coordinator that starts one thread when the person's message holds `cue`, and says nothing otherwise. */
function coordinatorStarting(thread: { cue: string; title: string; task: string }) {
  let started = false
  return (body: unknown): FakeTurn => {
    if (!started && personSaid(body).includes(thread.cue)) {
      started = true
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: thread.title, task: thread.task } }] }
    }
    return { content: 'NO_REPLY' }
  }
}

/** The channels this page's runner sockets sent requests on, from now on (every socket, also after a reload). */
function recordSentChannels(page: Page): string[] {
  const channels: string[] = []
  page.on('websocket', (ws) => {
    if (!RPC.test(new URL(ws.url()).pathname)) return
    ws.on('framesent', ({ payload }) => {
      try {
        const message = JSON.parse(String(payload)) as { type?: string; channel?: string }
        if (message.type === 'request' && message.channel) channels.push(message.channel)
      } catch {
        // not a JSON message
      }
    })
  })
  return channels
}

const chatTurns = (page: Page, kind: 'user' | 'coordinator', text: string) => page.locator(`[data-chat-kind="${kind}"]`).filter({ hasText: text })
/** The shared app's transport banner, while it reconnects or after it gave a try up. */
const transportBanner = (page: Page) => page.getByText(new RegExp(`^(${en('transport.cloud.reconnecting')}|${en('transport.cloud.failed')})$`))
const workspaceAddress = (org: TestOrg, workspaceId: string, route: string) => `/o/${org.slug}/agents/w/${workspaceId}?route=${encodeURIComponent(route)}`

test.describe('coming back', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
  })

  test('a 20 s drop while a chat streams: the reconnecting banner, then the reply that finished meanwhile, once, live and after a reload', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    const question = 'Drop check: answer in two sentences.'
    const firstPart = 'The first sentence streamed before the drop.'
    const reply = `${firstPart} The turn finished while the page was away.`
    const release = gate()
    let answered = false
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      // The chat's own turn is offered tools; the title and suggestion requests that quote the question are not
      if (who === 'chat' && hasTools(body) && lastMessageRole(body) === 'user' && lastUserText(body).includes(question)) {
        // Once: the stream holds after its text until the test lets it finish
        if (answered) return { content: 'Asked twice.' }
        answered = true
        return { content: reply, holdUntil: release.promise }
      }
      return undefined
    })
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    const composer = page.locator('[contenteditable="true"]').first()
    await composer.click()
    await page.keyboard.type(question)
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
    // The reply's text is on screen and its turn still runs (the model holds the stream open). A streaming answer has
    // no message id yet, so the transcript is read by its words; each of the person's messages has its time above it
    const replyShown = page.getByText(firstPart)
    const replies = page.getByText(reply)
    const questions = page.getByTestId('user-message-time')
    await expect(replyShown).toHaveCount(1, { timeout: 60_000 })
    await expect(page.getByTestId('processing-indicator')).toBeVisible()

    // The connection drops: the open socket and every new one close with 4108 at once, for 20 s
    sockets.refuse(4108)
    await sockets.closeOpen(4108, 'gateway_restarting')
    const droppedAt = Date.now()
    await expect(transportBanner(page)).toBeVisible({ timeout: 15_000 })
    // The reply finishes on the runner while the page is away
    release.open()
    await holds(async () => (await transportBanner(page).count()) > 0, true, 20_000 - (Date.now() - droppedAt), 'the reconnecting banner during the drop')
    expect(sockets.attempts).toBeGreaterThan(1)

    sockets.refuse(null)
    await expect(transportBanner(page)).toHaveCount(0, { timeout: 60_000 })
    await expect(page.getByTestId('processing-indicator')).toHaveCount(0, { timeout: 30_000 })
    await expect(replies).toHaveCount(1)
    await expect(questions).toHaveCount(1)
    await holds(() => replyShown.count(), 1, 3_000, 'the reply shown once after the reconnect')
    expect(model.requests.filter(r => askedBy(r.body) === 'chat' && hasTools(r.body) && lastUserText(r.body).includes(question))).toHaveLength(1)

    await page.reload()
    await expect(replies).toHaveCount(1, { timeout: 60_000 })
    await expect(page.locator('[data-message-id]').filter({ hasText: reply })).toHaveCount(1)
    await expect(questions).toHaveCount(1)
  })

  test('a message that does not reach the workspace is back in the box, with its file: sent while there is no connection, and lost on its way', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(/Failed to send message/)
    // What the page was still loading when the connection went: each says so once, and is asked again after the reconnect
    consoleGuard.allow(new RegExp(CONNECTION_LOST))
    const model = await scriptedModel(body => (askedBy(body) === 'chat' && hasTools(body) ? { content: `Read: ${lastUserText(body).includes('two trains') ? 'the note' : 'the question'}.` } : undefined))
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    const composer = page.locator('[contenteditable="true"]').first()
    const send = page.getByRole('button', { name: en('shortcuts.sendMessage') })
    const sent = page.getByTestId('user-message-time')
    const notSent = page.getByText(en('chat.messageNotSent_one'), { exact: true })
    const connected = () => expect(transportBanner(page)).toHaveCount(0, { timeout: 60_000 })

    // The chat is there before the connection goes
    await expect(page).toHaveURL(/session/, { timeout: 30_000 })
    await expect(page.locator('input[type="file"]').first()).toBeAttached({ timeout: 30_000 })

    // No connection: nothing leaves the page
    sockets.refuse(4108)
    await sockets.closeOpen(4108, 'gateway_restarting')
    await expect(transportBanner(page)).toBeVisible({ timeout: 15_000 })
    await page.locator('input[type="file"]').first().setInputFiles({ name: 'platform-note.txt', mimeType: 'text/plain', buffer: Buffer.from('two trains on platform 4') })
    await composer.click()
    await page.keyboard.type('What does the note say?')
    await send.click()
    await expect(notSent).toBeVisible()
    await expect(composer).toContainText('What does the note say?')
    await expect(page.getByText('platform-note.txt')).toHaveCount(1)
    await expect(sent).toHaveCount(0)
    sockets.refuse(null)
    await connected()
    await expect(composer).toContainText('What does the note say?')
    await send.click()
    await expect(page.getByText(/^Read: /)).toHaveCount(1, { timeout: 60_000 })
    await expect(sent).toHaveCount(1)
    await expect(page.getByText('platform-note.txt', { exact: true })).toHaveCount(1)
    expect(model.requests.some(r => askedBy(r.body) === 'chat' && lastUserText(r.body).includes('platform-note.txt'))).toBe(true)

    // Lost on its way: only the chat as the workspace has it tells, after the reconnect
    const second = 'And on Sunday, with the replacement bus?'
    sockets.swallow(second)
    await composer.click()
    await page.keyboard.type(second)
    await send.click()
    await expect.poll(() => sockets.swallowed).toBe(1)
    sockets.refuse(4108)
    await sockets.closeOpen(4108, 'gateway_restarting')
    await expect(transportBanner(page)).toBeVisible({ timeout: 15_000 })
    sockets.swallow(null)
    sockets.refuse(null)
    await connected()
    await expect(composer).toContainText(second, { timeout: 30_000 })
    await expect(sent).toHaveCount(1)
    await send.click()
    await expect(page.getByText(/^Read: /)).toHaveCount(2, { timeout: 60_000 })
    await expect(sent).toHaveCount(2)

    // The service hangs: nobody answers in time, and only later the connection goes
    const third = 'And on the way back?'
    sockets.swallow(third)
    await composer.click()
    await page.keyboard.type(third)
    await send.click()
    await expect(page.getByText(/^Failed to send message: Request timeout/)).toBeVisible({ timeout: 45_000 })
    sockets.refuse(4108)
    await sockets.closeOpen(4108, 'gateway_restarting')
    await expect(transportBanner(page)).toBeVisible({ timeout: 15_000 })
    sockets.swallow(null)
    sockets.refuse(null)
    await connected()
    await expect(composer).toContainText(third, { timeout: 30_000 })
    await expect(sent).toHaveCount(2)
    await send.click()
    await expect(page.getByText(/^Read: /)).toHaveCount(3, { timeout: 60_000 })
    await page.reload()
    await expect(sent).toHaveCount(3, { timeout: 60_000 })
  })

  test('a command that somebody types into a terminal while the connection breaks runs whole, and once', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    consoleGuard.allow(CONNECTION_LOST)
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const terminal = await openTerminal(page)
    const screen = page.locator('[data-terminal-view] .xterm-rows')
    for (const when of ['early', 'late', 'early'] as const) {
      const attempts = sockets.attempts
      await terminal.run('clear', /\$\s*$/)
      await page.keyboard.type('printf "%s-%s\\n" $((40 + 2)) ', { delay: 20 })
      sockets.cutAt('terminal:write', when)
      await page.keyboard.type('"typed while the connection broke" ; echo "$((50 + 3)) at the end"', { delay: 20 })
      await page.keyboard.press('Enter')
      await expect(screen).toContainText('53 at the end', { timeout: 30_000 })
      await expect(screen).toContainText('42-typed while the connection broke')
      expect((await screen.textContent())!.split('53 at the end').length, when).toBe(2)
      expect([when, sockets.waitsToCut, sockets.attempts > attempts]).toEqual([when, false, true])
    }
  })

  test('a message that is lost on its way while the page loads again is back in the box, also when the first question whether it arrived gets no answer', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(new RegExp(`${CONNECTION_LOST}|Request timeout: sessions:getMessages`))
    const model = await scriptedModel(body => (askedBy(body) === 'chat' && hasTools(body) ? { content: `Heard: ${lastUserText(body).includes('ferry') ? 'the ferry' : 'the first one'}.` } : undefined))
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    const composer = page.locator('[contenteditable="true"]').first()
    const sent = page.getByTestId('user-message-time')
    await expect(page).toHaveURL(/session/, { timeout: 30_000 })
    await composer.click()
    await page.keyboard.type('Does the tram run?')
    await page.keyboard.press('Enter')
    await expect(page.getByText('Heard: the first one.')).toHaveCount(1, { timeout: 60_000 })

    const words = 'And the ferry, in the evening?'
    sockets.swallow(words)
    await page.keyboard.type(words)
    await page.keyboard.press('Enter')
    await expect.poll(() => sockets.swallowed).toBe(1)
    // The workspace is busy: it says nothing about this chat to the page that comes, until that page has given up waiting for it
    sockets.swallow('"channel":"sessions:getMessages"')
    await page.reload()
    await expect.poll(() => sockets.swallowed, { timeout: 60_000 }).toBeGreaterThan(1)
    await expect(composer).toBeVisible()
    sockets.swallow(null)
    await expect(composer).toContainText(words, { timeout: 90_000 })
    await expect(sent).toHaveCount(1)
    await composer.press('Enter')
    await expect(page.getByText('Heard: the ferry.')).toHaveCount(1, { timeout: 60_000 })
    await expect(sent).toHaveCount(2)
  })

  test('the connection breaks while the page opens, at each thing that it asks first: the chats, the model and what was typed are there once it is back', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(300_000)
    // What a read says that is asked again. A call that nobody catches ("uncaught") is not in it
    consoleGuard.allow(new RegExp(`^\\[[\\w-]+\\] .*${CONNECTION_LOST}`, 's'))
    consoleGuard.allow('[App] Treating session load failure as transport fallback')
    // Chromium, of what the page sends between the break and the moment when it hears of it
    consoleGuard.allow('WebSocket is already in CLOSING or CLOSED state.')
    const sockets = await routeRunnerSockets(page)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect(page).toHaveURL(/session/, { timeout: 30_000 })
    const composer = page.locator('[contenteditable="true"]').first()
    const chats = page.locator('[data-workspace-app]').getByText('New chat')
    await composer.click()
    await page.keyboard.type('When do we open on Sunday?')
    // kept by the workspace, so that the next page finds it there
    await expect.poll(() => page.evaluate(async () => JSON.stringify(await (window as unknown as { electronAPI: { getAllDrafts(): Promise<unknown> } }).electronAPI.getAllDrafts()))).toContain('When do we open on Sunday?')
    const address = page.url()
    const model = page.locator('[data-composer-actions]').getByText(fakeModel.model)
    await expect(model).toBeVisible()
    await expect(chats.first()).toBeVisible()
    for (const question of ['workspaces:get', 'window:switchWorkspace', 'sessions:get', 'LLM_Connection:listWithStatus', 'drafts:getAll', 'workspaceSettings:get']) {
      await page.goto('about:blank')
      sockets.cutAt(question)
      await page.goto(address)
      await expect.poll(() => sockets.waitsToCut, { timeout: 30_000, message: `the page asks ${question}` }).toBe(false)
      await expect(composer, question).toContainText('When do we open on Sunday?', { timeout: 30_000 })
      await expect(model, question).toBeVisible({ timeout: 15_000 })
      await expect(chats.first(), question).toBeVisible({ timeout: 15_000 })
    }
  })

  test('the connection breaks while another page of the workspace opens: a creation, the hooks and the settings look as they did without the break', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow('WebSocket is already in CLOSING or CLOSED state.')
    const sockets = await routeRunnerSockets(page)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const creation = await page.evaluate(async () => {
      const api = (window as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createArtifact(workspace: string, input: object): Promise<{ id: string }> } }).electronAPI
      return (await api.createArtifact(await api.getWindowWorkspace(), { name: 'Opening hours', content: '<h1>Opening hours</h1>', type: 'html', description: 'When we open', icon: 'chart' })).id
    })
    const app = page.locator('[data-workspace-app]')
    const open = async (route: string) => {
      await page.goto('about:blank')
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    }
    for (const [route, there, questions] of [
      [`artifacts/${creation}`, () => app.locator('iframe'), ['artifacts:get', 'artifacts:getVersion']],
      ['hooks', () => app.getByText(en('hooks.emptyTitle')), ['hooks:list']],
      // a window over the page, which is not in the app's own element
      ['settings/permissions', () => page.getByRole('dialog').getByRole('heading', { name: en('settings.permissions.title'), exact: true, level: 2 }), ['permissions:getDefaults', 'workspace:getPermissions']],
    ] as const) {
      await open(route)
      await expect(there()).toBeVisible({ timeout: 30_000 })
      const whole = async () => (await (route.startsWith('settings') ? page.getByRole('dialog') : app).ariaSnapshot()).replace(/\b\d+ ?(?:s|m|min|sec|seconds?|minutes?)\b(?: ago)?|just now/gi, '#')
      const before = await steady(whole, 1_500, { timeout: 30_000, what: route })
      for (const question of questions) {
        sockets.cutAt(question)
        await open(route)
        await expect.poll(() => sockets.waitsToCut, { timeout: 30_000, message: `the page asks ${question}` }).toBe(false)
        await expect(there(), question).toBeVisible({ timeout: 20_000 })
        await expect.poll(whole, { timeout: 20_000, message: `as before, with a break at ${question}` }).toBe(before)
      }
    }
  })

  test('a reload while the coordinator answers: still working after it, the project claimed again, and the answer once', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(240_000)
    const question = 'Reload check: what is in this repository?'
    const answer = 'A greeting function and its failing test.'
    const after = 'After the reload: is the chat still mine?'
    const afterAnswer = 'Yes, the chat takes your messages.'
    const release = gate()
    const model = await scriptedModel((body) => {
      if (askedBy(body) !== 'coordinator') return undefined
      const said = personSaid(body)
      if (said.includes(question)) return { content: answer, holdUntil: release.promise }
      if (said.includes(after)) return { content: afterAnswer }
      return { content: 'NO_REPLY' }
    })
    const { route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    const input = page.getByTestId('project-chat-input')
    await input.fill(question)
    await input.press('Enter')
    await expect(page.getByTestId('project-chat-working')).toBeVisible({ timeout: 60_000 })
    await expect.poll(() => model.requests.some(r => personSaid(r.body).includes(question)), { timeout: 30_000 }).toBe(true)

    const channels = recordSentChannels(page)
    await page.reload()
    await expect(projectHeading(page)).toBeVisible({ timeout: 60_000 })
    expect(new URL(page.url()).searchParams.get('route')).toBe(route)
    // A fresh client: the chat reads again, shows the turn still working, and the page claims the project again
    await expect(chatTurns(page, 'user', question)).toHaveCount(1, { timeout: 30_000 })
    await expect(page.getByTestId('project-chat-working')).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => channels.includes('threads:openProject'), { timeout: 30_000 }).toBe(true)
    await expect(page.getByTestId('project-running-elsewhere')).toHaveCount(0)

    release.open()
    await expect(chatTurns(page, 'coordinator', answer)).toHaveCount(1, { timeout: 30_000 })
    await expect(page.getByTestId('project-chat-working')).toHaveCount(0, { timeout: 30_000 })
    // Claimed: the composer sends, and the coordinator answers
    await input.fill(after)
    await input.press('Enter')
    await expect(chatTurns(page, 'user', after)).toHaveCount(1, { timeout: 30_000 })
    await expect(input).toHaveValue('')
    await expect(chatTurns(page, 'coordinator', afterAnswer)).toHaveCount(1, { timeout: 30_000 })
    await expect(page.getByTestId('project-running-elsewhere')).toHaveCount(0)

    await page.reload()
    await expect(chatTurns(page, 'coordinator', afterAnswer)).toHaveCount(1, { timeout: 60_000 })
    await expect(chatTurns(page, 'coordinator', answer)).toHaveCount(1)
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(2)
  })

  test('a thread working when the workspace stops works again or is finished on the next visit, without Resume; axe with it Working', async ({ page, context, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(600_000)
    const title = 'Durable task check'
    const summary = 'Read the repository after the workspace woke.'
    const coordinator = coordinatorStarting({ cue: title, title, task: 'Say what is in README.md, then report.' })
    let stopped = false
    let reported = false
    // Never let go: the stop cuts that request off
    const never = gate()
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return coordinator(body)
      if (who !== 'thread') return undefined
      // Before the stop the thread's turn holds, so it is Working when the workspace stops
      if (!stopped) return { content: 'Reading the repository.', holdUntil: never.promise }
      if (reported || lastMessageRole(body) === 'tool') return { content: 'Reported.' }
      reported = true
      const report = offeredToolName(body, /report_to_project$/)!
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary, did: 'Read README.md.' } }] }
    })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    await startThreadsWithoutAsking(page, route)
    const input = page.getByTestId('project-chat-input')
    await input.fill(title)
    await input.press('Enter')
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'working', { timeout: 60_000 })
    await expect.poll(() => model.requests.filter(r => askedBy(r.body) === 'thread').length, { timeout: 60_000 }).toBeGreaterThan(0)

    // axe on the project page with the thread Working
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(page.getByTestId('project-chat-input')).toBeVisible()
      // The owner's time zone notice, when it is offered, sits above the app's top bar at both widths
      const notice = page.locator('[data-timezone-notice]')
      if (await notice.isVisible()) await expectTopBarBelow(page, notice)
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath(`project-thread-working-${width}.png`) })
    }

    // The person leaves; the workspace stops (as an idle stop does) while the thread works
    await page.close()
    stopped = true
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await waitForState(org, workspace.id, 'stopped')

    // The next visit wakes it; the runner resumes the thread by itself (RUN-08): nobody presses Resume
    const again = await context.newPage()
    await again.goto(workspaceAddress(org, workspace.id, route))
    await expect(projectHeading(again)).toBeVisible({ timeout: 240_000 })
    await expect(cardState(again, title)).toHaveAttribute('data-thread-state', /^(working|finished)$/, { timeout: 60_000 })
    await expect(cardState(again, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
    // Under its card: the stop (the runner going away cut it off), then its report from after the wake. A thread on a
    // machine of its own goes on while the workspace sleeps (MCH-2), so there is no stop to tell
    const reports = again.locator('[data-chat-kind="thread-report"]')
    if (!THREADS_ON_OWN_MACHINES) await expect(reports.filter({ hasText: en('threads.state.stoppedAppClosed') })).toHaveAttribute('data-outcome', 'stopped')
    await expect(reports.and(again.locator('[data-outcome="finished"]'))).toContainText(summary)
    await expect(reports).toHaveCount(THREADS_ON_OWN_MACHINES ? 1 : 2)
    expect(reported).toBe(true)
  })
})

test.describe('several tabs and several people', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
  })

  test('two tabs of one person on one project: both send, neither is read-only, and each shows the other’s message within 2 s', async ({ page, context, org, fakeGithub, fakeModel }) => {
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const second = await context.newPage()
    await second.goto(workspaceAddress(org, workspace.id, route))
    await expect(projectHeading(second)).toBeVisible({ timeout: 60_000 })

    for (const [from, to, text] of [[page, second, 'Sent from the first tab'], [second, page, 'Sent from the second tab']] as const) {
      const input = from.getByTestId('project-chat-input')
      await input.fill(text)
      const seen = chatTurns(to, 'user', text).first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => Date.now())
      const sentAt = Date.now()
      await input.press('Enter')
      await expect(chatTurns(from, 'user', text)).toHaveCount(1, { timeout: 30_000 })
      await expect(input).toHaveValue('')
      expect((await seen) - sentAt, `the other tab showing “${text}”`).toBeLessThan(2_000)
    }
    for (const tab of [page, second]) {
      await expect(chatTurns(tab, 'user', 'Sent from the')).toHaveCount(2)
      await expect(tab.getByTestId('project-running-elsewhere')).toHaveCount(0)
      await expect(tab.getByTestId('project-chat-input')).toBeEditable()
    }
  })

  test('ten tabs of one person all connect, and gateway_connections_open rises by ten', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(300_000)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    // A seeded person no other web test signs in: PLT-08's maximum counts one person's connections in every organisation
    const person = 'owner@globex.test'
    const userId = await addMember(org, person, 'editor')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } }))
    const address = workspaceAddress(org, workspace.id, route)
    const before = await internalMetric('gateway_connections_open')

    const theirs = await browser.newContext()
    try {
      const tabs = [await theirs.newPage()]
      await signInAs(tabs[0]!, person, address)
      for (let i = 1; i < 10; i++) tabs.push(await theirs.newPage())
      await Promise.all(tabs.slice(1).map(tab => tab.goto(address)))
      for (const tab of tabs) await expect(projectHeading(tab)).toBeVisible({ timeout: 120_000 })
      await expect.poll(async () => (await internalMetric('gateway_connections_open')) - before, { timeout: 30_000 }).toBe(10)
      for (const tab of tabs) {
        await expect(transportBanner(tab)).toHaveCount(0)
        await expect(overlay(tab, 'limited')).toHaveCount(0)
      }
    } finally {
      await theirs.close()
    }
    // Closed tabs give their connections back
    await expect.poll(() => internalMetric('gateway_connections_open'), { timeout: 30_000 }).toBe(before)
  })

  test('a viewer sees “View only”, a refused send is one toast and the page stays usable; made an editor, the banner goes; access removed, not found', async ({ page, org, fakeGithub, fakeModel, addMember, signInAs, consoleGuard }) => {
    // Once the access is gone, the page reads the workspace the person may no longer see (403 for a member of the
    // organisation who is not on the workspace), and nothing else: no reconnect, so no refused WebSocket
    consoleGuard.allow(/the server responded with a status of 403/)
    // The gateway ends the connection when the owner changes the access (4106): a project read in flight then fails
    // (in Firefox it often is: the change also reloads the project), as calls cut off by any close do, and so does
    // one made before the page connects again (WebKit); the page then loads again with the new role, or shows not
    // found. Chromium's text goes on with the error's stack, one line per frame, so the first line is matched whole
    // and the rest left out
    consoleGuard.allow(new RegExp(`^(${CONNECTION_LOST}|\\[ProjectInfoPage\\] Failed to load project: Error(: ${CONNECTION_LOST})?)(\\n|$)`))
    // The same for the read of a chat that was made just before
    consoleGuard.allow(CUT_OFF_CHAT_READ)
    test.setTimeout(300_000)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    // An editor of the organisation and a viewer of the workspace (an organisation viewer could not be made a
    // workspace editor later)
    const viewerId = await addMember(org, 'viewer@acme.test', 'editor')
    const setRole = (role: 'viewer' | 'editor') => asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: viewerId }, body: { role } }))
    await setRole('viewer')
    // Off the owner's page first: it would follow its own session ending (the sign-in clears cookies) mid-navigation
    await page.goto('about:blank')
    await signInAs(page, 'viewer@acme.test', workspaceAddress(org, workspace.id, route))
    await expect(projectHeading(page)).toBeVisible({ timeout: 120_000 })

    const banner = page.locator('[data-view-only]')
    await expect(banner).toBeVisible()
    await expect(banner).toHaveAttribute('role', 'status')
    await expect(banner).toContainText(en('cloud.workspace.viewOnly'))
    await expect(banner).toContainText(en('cloud.workspace.viewOnlyDescription'))
    // Above the shared app's screens
    expect((await banner.boundingBox())!.y).toBeLessThan((await projectHeading(page).boundingBox())!.y)
    // The same screens, read: nothing refused just by opening the project
    const toasts = page.locator('[data-sonner-toast]')
    await holds(() => toasts.count(), 0, 3_000, 'the toasts on opening')
    await expect(page.locator('[data-chat-kind="user"]')).toHaveCount(0)

    // In the place of the message box stands why there is none. A change that is sent all the same is refused (FORBIDDEN_ROLE), and the page says so once
    const input = page.getByTestId('project-chat-input')
    const text = 'A viewer tries to send this.'
    await expect(page.getByTestId('looks-only')).toHaveText(en('cloud.workspace.viewOnlyDescription'))
    await expect(input).toHaveCount(0)
    expect(await sentByHand(page, text)).toBe('refused')
    await expect(toasts.filter({ hasText: en('cloud.workspace.viewOnlyRefused') })).toHaveCount(1, { timeout: 15_000 })
    await holds(() => toasts.count(), 1, 2_000, 'the toasts after a refused send')
    await expect(chatTurns(page, 'user', text)).toHaveCount(0)
    await expect(overlay(page, 'protocol-error')).toHaveCount(0)
    await expect(transportBanner(page)).toHaveCount(0)
    // Still usable: the threads panel opens and closes
    await page.getByTestId('project-threads-button').click()
    await expect(page.getByTestId('threads-panel')).toBeVisible()
    await page.getByTestId('project-threads-button').click()
    // Closed as a person would: at 390 px toasts are top-center (design D10), over the top bar's bell until they go
    await toasts.getByRole('button', { name: 'Close toast' }).click()
    await expect(toasts).toHaveCount(0)
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(banner).toBeVisible()
      await expectTopBarBelow(page, banner)
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath(`view-only-${width}.png`) })
    }
    await page.setViewportSize({ width: 1280, height: 844 })

    // The owner makes them an editor: the gateway ends the connection for the role (4106 role_changed), the page reads
    // the workspace again and comes back with the new role, not on the sign-in page
    await setRole('editor')
    await expect(banner).toHaveCount(0, { timeout: 60_000 })
    await expect(projectHeading(page)).toBeVisible({ timeout: 60_000 })
    expect(new URL(page.url()).pathname).toBe(`/o/${org.slug}/agents/w/${workspace.id}`)
    // The app's bar follows the banner up, to the products' bar: the time zone is the owner's to change, so an editor is offered none
    await expect(page.locator('[data-timezone-notice]')).toHaveCount(0)
    await expectTopBarBelow(page, page.locator('.shell-header'))
    await input.fill(text)
    await input.press('Enter')
    await expect(chatTurns(page, 'user', text)).toHaveCount(1, { timeout: 30_000 })
    await expect(toasts.filter({ hasText: en('cloud.workspace.viewOnlyRefused') })).toHaveCount(0)

    // The owner takes the access away (4106 access_removed): the not-found page, nothing of the workspace left
    await asOwner(org, client => client.call('workspaces.access.remove', { params: { orgId: org.id, workspaceId: workspace.id, userId: viewerId } }))
    await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 30_000 })
    await expect(projectHeading(page)).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })
})

test.describe('threads in the web app', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await leaveAndDelete(page, org)
  })

  test('HTML in a message, a thread title and a file name shows as text in the chat, the threads panel and Review changes; More actions has no Copy wake link', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(420_000)
    const name = '<img src=x onerror=alert(1)>'
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message())
      void dialog.dismiss()
    })
    const cue = 'Names check'
    const coordinator = coordinatorStarting({ cue, title: name, task: `Make a file named ${name} in the top folder, then report.` })
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return coordinator(body)
      if (who !== 'thread') return undefined
      const results = ((body as { messages?: Array<{ role?: string }> }).messages ?? []).filter(m => m?.role === 'tool').length
      if (results === 0) return { toolCalls: [{ name: offeredToolName(body, /(^|_)write$/)!, arguments: { path: name, content: 'A file whose name holds HTML.\n' } }] }
      if (results === 1) {
        return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: `Made ${name}.`, did: 'One new file.' } }] }
      }
      return { content: 'Reported.' }
    })
    const { route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    await startThreadsWithoutAsking(page, route)
    const input = page.getByTestId('project-chat-input')
    await input.fill(`${cue}: ${name}`)
    await input.press('Enter')

    // The chat: the person's message and the thread's card, as text
    await expect(chatTurns(page, 'user', `${cue}: ${name}`)).toHaveCount(1, { timeout: 30_000 })
    await expect(cardState(page, name)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
    await expect(threadCard(page, name).getByText(name, { exact: true }).first()).toBeVisible()
    // The threads panel
    await page.getByTestId('project-threads-button').click()
    await expect(page.getByTestId('threads-panel').locator('li[data-thread-id]').filter({ hasText: name })).toHaveCount(1)
    await page.getByTestId('project-threads-button').click()
    // Review changes
    await threadCard(page, name).getByText(name, { exact: true }).first().click()
    const pane = page.getByTestId('thread-pane')
    await expect(pane).toBeVisible()
    await page.getByTestId('thread-pane-review').click()
    const file = page.getByTestId('thread-review').locator('[data-review-file]').filter({ hasText: name })
    await expect(file).toHaveCount(1, { timeout: 30_000 })
    await expect(file).toHaveAttribute('data-review-file', name)
    await expect(file).toHaveAttribute('data-status', 'added')

    // Desktop-only: no Copy wake link among the thread's other actions
    await pane.getByTestId('thread-pane-more').click()
    await expect(page.getByTestId('thread-pane-steps')).toBeVisible()
    await expect(page.getByTestId('thread-pane-copy-wake-link')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // Nothing ran: no dialog, and no image element made from the names
    expect(dialogs).toEqual([])
    await expect(page.locator('img[src="x"]')).toHaveCount(0)
  })
})
