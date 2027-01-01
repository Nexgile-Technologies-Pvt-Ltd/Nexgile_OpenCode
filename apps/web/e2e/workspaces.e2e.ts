/**
 * WEB-04's Agents home on the local stack: the new workspace's row (state, repositories, owner, last activity) follows
 * Stop, Start and Delete without a reload; the delete dialog's exact name; a workspace deleted elsewhere; what a viewer
 * and an admin who was not added see; polling while the server fails and while the tab is hidden; 200 workspaces;
 * names with HTML as text; axe at 1280 px and 390 px; a Start and an open refused at capacity (OPS-13).
 *
 * The switcher inside the shared app and the workspace URL of another organisation use WEB-05's workspace page. The
 * tests that wait for a running workspace need runner containers (`NEXGILE_DEV_RUNNERS=provider`,
 * `support/runners.ts`) and skip in the default host mode.
 */
import type { Page } from '@playwright/test'
import type { PlatformClient, Workspace } from '@nexgile/platform-client'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { signedInRequestContext } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { runnerCall, trustAndOpen, upgradeStatus } from './support/workspace.ts'

/** The owner's platform client for the test, closed after it. */
async function asOwner<T>(org: TestOrg, fn: (client: PlatformClient) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(org.owner.email)
  try {
    return await fn(platformClient(request))
  } finally {
    await request.dispose()
  }
}

async function createWorkspace(org: TestOrg, installed: InstalledApp, name = 'hello-world', repositories = [installed.repositories[0]!.id]): Promise<Workspace> {
  return asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name, repositoryIds: repositories } })).workspace)
}

async function deleteWorkspaces(org: TestOrg): Promise<void> {
  await asOwner(org, async (client) => {
    const { items } = await client.call('workspaces.list', { params: { orgId: org.id }, query: { kind: 'interactive', limit: 100 } })
    for (const ws of items) await client.call('workspaces.delete', { params: { orgId: org.id, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => {})
  })
}

/** The size test's marks, on the page's `window` (`performance.now()`). */
interface SizeMarks { secondPageAt?: number; shownAt?: number }

const row = (page: Page, id: string) => page.locator(`tr[data-workspace-id="${id}"]`)
const stateOf = (page: Page, id: string) => row(page, id).locator('[data-state]').first()

test.describe('with a workspace', () => {
  let installed: InstalledApp

  test.beforeEach(async ({ org, fakeGithub }) => {
    installed = await fakeGithub.installApp(org)
  })

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('the row follows Stop, Start and Delete without a reload, and the deleted workspace answers 404', async ({ page, org, consoleGuard }) => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    const ws = await createWorkspace(org, installed)
    // The new workspace's runner networks come up while the page loads: a load they cut short loads again
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), row(page, ws.id), { guard: consoleGuard })
    const yours = page.locator('[data-group="yours"]')
    await expect(yours.getByRole('heading', { name: en('cloud.agents.group.yours') })).toBeVisible()
    await expect(row(page, ws.id)).toContainText(`${installed.account}/hello-world`)
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.running'), { timeout: 60_000 })
    await expect(row(page, ws.id).getByText(en('cloud.agents.ownerUnknown'))).toHaveCount(0)
    await expectNoSeriousViolations(page)

    await row(page, ws.id).getByRole('button', { name: en('cloud.agents.action.stop') }).click()
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.stopped'), { timeout: 60_000 })
    await row(page, ws.id).getByRole('button', { name: en('cloud.agents.action.start') }).click()
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.running'), { timeout: 60_000 })

    await row(page, ws.id).getByRole('button', { name: en('cloud.agents.action.delete') }).click()
    const dialog = page.getByRole('dialog', { name: en('cloud.workspace.delete.title') })
    await expect(dialog).toContainText(en('cloud.workspace.delete.deletes'))
    await expect(dialog).toContainText(en('cloud.workspace.delete.keeps'))
    const field = dialog.getByRole('textbox')
    const confirm = dialog.getByRole('button', { name: en('cloud.workspace.delete.confirm') })
    for (const wrong of ['Hello-world', 'hello-world ', ' hello-world', 'hello']) {
      await field.fill(wrong)
      await expect(confirm).toBeDisabled()
    }
    await field.fill('hello-world')
    await expect(confirm).toBeEnabled()
    await expectNoSeriousViolations(page)
    await confirm.click()
    await expect(row(page, ws.id)).toHaveCount(0)
    // PLT-07 answers 404 once the delete has gone through (the row is gone at once)
    const status = () => asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: ws.id } }).then(() => 200, (e: { status?: number }) => e.status ?? 0))
    await expect.poll(status, { timeout: 60_000 }).toBe(404)
  })

  test('a wrong confirmName answers 400 confirm_mismatch and the row stays; a workspace deleted elsewhere disappears at the next poll, and Stop on it before then says it is gone', async ({ page, org, consoleGuard }) => {
    // The browser logs the Stop's 404, which is what this test is about
    consoleGuard.allow(/status of 404/)
    const ws = await createWorkspace(org, installed)
    // As above: in Cloud CI on 6c8a5603e a runner network cut 28 of the page's modules and the app never started
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), row(page, ws.id), { guard: consoleGuard })
    const refused = await asOwner(org, client => client.call('workspaces.delete', { params: { orgId: org.id, workspaceId: ws.id }, body: { confirmName: 'Hello-world' } }).catch((e: unknown) => e))
    expect(refused).toMatchObject({ status: 400, code: 'confirm_mismatch' })
    await expect(row(page, ws.id)).toBeVisible()

    // Stop the polling between reads, delete elsewhere, then press Stop on the row that is still shown
    await page.clock.install()
    await page.reload()
    await expect(stateOf(page, ws.id)).toBeVisible()
    await asOwner(org, client => client.call('workspaces.delete', { params: { orgId: org.id, workspaceId: ws.id }, body: { confirmName: 'hello-world' } }))
    const stop = row(page, ws.id).getByRole('button', { name: en('cloud.agents.action.stop') })
    const start = row(page, ws.id).getByRole('button', { name: en('cloud.agents.action.start') })
    await (await stop.count() ? stop : start).click()
    await expect(page.getByRole('alert')).toHaveText(en('cloud.workspace.gone'))
    await expect(row(page, ws.id)).toHaveCount(0)
  })

  // OPS-13 (WEB-11 case): the platform's refusal at the environment's cap. The cap is PLATFORM_MAX_RUNNING_RUNNERS, a
  // setting the stack starts with (the refusal itself: platform-api's capacity tests), so the start answers it here as
  // the platform does: 503 capacity_full, Retry-After 60, details.max.
  test('a Start or an open refused at capacity says cloud.capacity.full, in a toast on the home and as an alert on the workspace page', async ({ page, org, consoleGuard }) => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    // The browser logs each refused start (the 503 this test answers) as a failed resource
    consoleGuard.allow(/status of 503/)
    const ws = await createWorkspace(org, installed)
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), row(page, ws.id), { guard: consoleGuard })
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.running'), { timeout: 60_000 })
    await row(page, ws.id).getByRole('button', { name: en('cloud.agents.action.stop') }).click()
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.stopped'), { timeout: 60_000 })

    let refused = 0
    await page.route(`**/api/v1/orgs/${org.id}/workspaces/${ws.id}/start`, (route) => {
      refused += 1
      return route.fulfill({
        status: 503,
        headers: { 'content-type': 'application/json', 'retry-after': '60' },
        body: JSON.stringify({ error: { code: 'capacity_full', message: 'Every runner the environment may run is running.', requestId: 'req_e2e_capacity', details: { max: 2, retryAfterSeconds: 60 } } }),
      })
    })
    await row(page, ws.id).getByRole('button', { name: en('cloud.agents.action.start') }).click()
    // the home says what passes by itself in a toast (request-toasts.ts), the start-up view below where the workspace would be
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('cloud.capacity.full') })).toBeVisible()
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.stopped'))
    await expectNoSeriousViolations(page)

    // The workspace page starts a stopped workspace when it opens: the start-up view says the same, once
    await page.goto(`/o/${org.slug}/agents/w/${ws.id}`)
    await expect(page.getByRole('alert').filter({ hasText: en('cloud.capacity.full') })).toHaveCount(1, { timeout: 30_000 })
    // the page goes on reading the stopped workspace, and the reason stays
    for (let read = 0; read < 2; read++) await page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/workspaces/${ws.id}`))
    await expect(page.getByRole('alert').filter({ hasText: en('cloud.capacity.full') })).toHaveCount(1)
    await expect(page.getByRole('button', { name: en('cloud.agents.action.start') })).toBeVisible()
    await expectNoSeriousViolations(page)
    expect(refused).toBe(2)

    // At the cap no longer: Start starts it, and the alert goes
    await page.unroute(`**/api/v1/orgs/${org.id}/workspaces/${ws.id}/start`)
    await page.getByRole('button', { name: en('cloud.agents.action.start') }).click()
    await expect(page.getByRole('alert').filter({ hasText: en('cloud.capacity.full') })).toHaveCount(0)
  })

  test('a deleted workspace disappears at the next poll', async ({ page, org, consoleGuard }) => {
    const ws = await createWorkspace(org, installed)
    await page.clock.install()
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), row(page, ws.id), { guard: consoleGuard })
    await asOwner(org, client => client.call('workspaces.delete', { params: { orgId: org.id, workspaceId: ws.id }, body: { confirmName: 'hello-world' } }))
    await page.clock.runFor(31_000)
    await expect(row(page, ws.id)).toHaveCount(0)
  })

  test('a viewer of the organisation sees no New workspace; added as a workspace viewer, only Open; a create is refused', async ({ page, org, addMember, signInAs }) => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    const ws = await createWorkspace(org, installed)
    const hidden = await createWorkspace(org, installed, 'not-shared', [installed.repositories[1]!.id])
    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: ws.id, userId: viewerId }, body: { role: 'viewer' } }))

    await signInAs(page, 'viewer@acme.test', `/o/${org.slug}/agents`)
    const shared = page.locator('[data-group="shared"]')
    await expect(shared.getByRole('heading', { name: en('cloud.agents.group.shared') })).toBeVisible()
    await expect(row(page, ws.id)).toContainText(en('cloud.agents.role.viewer'))
    await expect(row(page, hidden.id)).toHaveCount(0)
    await expect(page.getByRole('button', { name: en('cloud.agents.newWorkspace') })).toHaveCount(0)
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.running'), { timeout: 60_000 })
    await expect(row(page, ws.id).getByRole('button')).toHaveText([en('cloud.agents.action.open')])
    await expectNoSeriousViolations(page)

    const { request } = await signedInRequestContext('viewer@acme.test')
    try {
      const refused = await platformClient(request).call('workspaces.create', { params: { orgId: org.id }, body: { name: 'x', repositoryIds: [installed.repositories[0]!.id] } }).catch((e: unknown) => e)
      expect(refused).toMatchObject({ status: 403 })
    } finally {
      await request.dispose()
    }
    await page.goto(`/o/${org.slug}/agents/new`)
    await expect(page.getByRole('alert')).toHaveText(en('cloud.common.notAllowed'))
  })

  test('an admin who was not added sees the workspace under Other workspaces with Stop, Settings and Delete, without Open', async ({ page, org, addMember, signInAs }) => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    const ws = await createWorkspace(org, installed)
    await addMember(org, 'admin@acme.test', 'admin')
    await signInAs(page, 'admin@acme.test', `/o/${org.slug}/agents`)
    const other = page.locator('[data-group="other"]')
    await expect(other.getByRole('heading', { name: en('cloud.agents.group.other') })).toBeVisible()
    await expect(stateOf(page, ws.id)).toHaveText(en('cloud.workspace.state.running'), { timeout: 60_000 })
    await expect(row(page, ws.id).getByRole('button')).toHaveText([en('cloud.agents.action.stop'), en('cloud.agents.action.settings'), en('cloud.agents.action.delete')])
    await expect(page.locator('[data-group="yours"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  test('names with HTML are text on the home, and no dialog opens', async ({ page, org, consoleGuard }) => {
    const name = '<img src=x onerror=alert(1)>'
    const ws = await createWorkspace(org, installed, name)
    page.on('dialog', dialog => { throw new Error(`a dialog opened: ${dialog.message()}`) })
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), row(page, ws.id), { guard: consoleGuard })
    await expect(row(page, ws.id).getByRole('rowheader')).toContainText(name)
    await expect(page.locator('img[src="x"]')).toHaveCount(0)
  })

  for (const width of [1280, 390]) {
    test(`axe on the home with rows at ${width} px`, async ({ page, org, consoleGuard }) => {
      await page.setViewportSize({ width, height: 900 })
      const ws = await createWorkspace(org, installed)
      await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), row(page, ws.id), { guard: consoleGuard })
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath(`agents-home-rows-${width}.png`), fullPage: true })
    })
  }
})

test.describe('polling', () => {
  test('three failed reads show "Can’t reach the server, retrying" and the next read comes 30 s later; the next success clears it', async ({ page, org, consoleGuard }) => {
    // The browser logs each 503 this test answers
    consoleGuard.allow(/status of 503/)
    await page.clock.install()
    const reads: number[] = []
    let failing = false
    await page.route(`**/api/v1/orgs/${org.id}/workspaces?**`, async (route) => {
      reads.push(Date.now())
      if (failing) return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'test', requestId: 'req_e2e' } } })
      return route.fallback()
    })
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), page.getByText(en('cloud.agents.empty.title')), { guard: consoleGuard })
    failing = true
    const before = reads.length
    // 30 s, then 2 s and 2 s (the client itself retries a GET twice inside each read)
    await page.clock.runFor(30_000)
    await page.clock.runFor(5_000)
    await page.clock.runFor(5_000)
    await expect(page.getByRole('status').filter({ hasText: en('cloud.agents.retrying') })).toBeVisible()
    const afterThird = reads.length
    expect(afterThird).toBeGreaterThan(before)
    await page.clock.runFor(10_000)
    expect(reads.length, 'no read 2 s after the third failure').toBe(afterThird)
    failing = false
    await page.clock.runFor(25_000)
    await expect(page.getByText(en('cloud.agents.retrying'))).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('agents-home-polling.png') })
  })

  test('a hidden tab sends no list request', async ({ page, org, consoleGuard }) => {
    await page.clock.install()
    let reads = 0
    await page.route(`**/api/v1/orgs/${org.id}/workspaces?**`, async (route) => {
      reads += 1
      return route.fallback()
    })
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), page.getByText(en('cloud.agents.empty.title')), { guard: consoleGuard })
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const hiddenAt = reads
    await page.clock.runFor(2 * 60_000)
    expect(reads).toBe(hiddenAt)
  })
})

test.describe('size', () => {
  test('@speed 200 workspaces in two pages render in under 500 ms after the data arrives', async ({ page, org, consoleGuard }) => {
    const base = { kind: 'interactive', stateReason: null, stateChangedAt: '2026-11-30T00:00:00.000Z', resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', owner: { userId: org.owner.userId, displayName: 'Owner', left: false }, createdAt: '2026-11-30T00:00:00.000Z', myAccess: 'owner' }
    const items = Array.from({ length: 200 }, (_, i) => ({
      ...base,
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      name: `workspace-${i}`,
      state: i % 2 ? 'running' : 'stopped',
      desiredState: i % 2 ? 'running' : 'stopped',
      repositories: [{ id: `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`, fullName: `acct/repo-${i}`, removed: false }],
      lastActiveAt: new Date(Date.parse('2026-11-30T00:00:00.000Z') - i * 60_000).toISOString(),
    }))
    await page.route(`**/api/v1/orgs/${org.id}/workspaces?**`, async (route) => {
      const cursor = new URL(route.request().url()).searchParams.get('cursor')
      return route.fulfill({ json: cursor ? { items: items.slice(100), nextCursor: null } : { items: items.slice(0, 100), nextCursor: 'page-2' } })
    })
    // Both marks are the page's own clock: when the second page's response reached the page's `fetch`, and the first
    // frame with the 200 rows. Taken in the test process, the time also held the route's hand-over of the response and
    // the test's polling; WebKit's took 583 to 778 ms on CI runners where Chromium's took 120 to 156.
    await page.addInitScript(() => {
      if (window !== window.top) return
      const marks = window as unknown as SizeMarks
      const send = window.fetch
      window.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await send.call(window, input, init)
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
        if (/\/workspaces$/.test(url.pathname) && url.searchParams.has('cursor')) marks.secondPageAt ??= performance.now()
        return response
      }, send)
      const frame = () => {
        if (marks.secondPageAt !== undefined && document.querySelectorAll('[data-group="yours"] tbody tr').length === 200) marks.shownAt = performance.now()
        else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    // With the machine to itself (support/alone.ts): in CI the other worker's test and the stack share its cores
    const timed = await alone(async () => {
      await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), page.locator('[data-group="yours"]'), { guard: consoleGuard })
      await page.waitForFunction(() => (window as unknown as SizeMarks).shownAt !== undefined, undefined, { timeout: 30_000 })
      return page.evaluate(() => {
        const marks = window as unknown as SizeMarks
        return marks.shownAt! - marks.secondPageAt!
      })
    })
    const ms = Math.round(timed.value)
    console.log(`[web-04] 200 workspaces shown ${ms} ms after the second page (waited ${timed.waitedMs} ms for the machine, busy ${timed.busy === null ? '?' : `${Math.round(timed.busy * 100)} %`})`)
    if (await budgetCounts(page)) expect(ms).toBeLessThan(500)
  })
})

test.describe('on the workspace page', () => {
  let installed: InstalledApp

  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.beforeEach(async ({ org, fakeGithub }) => {
    installed = await fakeGithub.installApp(org)
  })

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('inside the shared app, the switcher lists the workspaces and New workspace, and has no Add or Remove workspace', async ({ page, org, fakeModel }) => {
    page.on('dialog', dialog => { throw new Error(`a dialog opened: ${dialog.message()}`) })
    const ws = await createWorkspace(org, installed)
    const other = await createWorkspace(org, installed, '<img src=x onerror=alert(1)>', [installed.repositories[1]!.id])
    await page.goto(`/o/${org.slug}/agents/w/${ws.id}`)
    await trustAndOpen(page, fakeModel)
    await expectNoSeriousViolations(page)

    // axe runs with the menu closed: an open menu hides the rest of the page from assistive technology on purpose
    await page.locator('[data-workspace-switcher]').first().click()
    const menu = page.getByRole('menu')
    await expect(menu.locator(`[data-workspace-item="${ws.id}"]`)).toContainText('hello-world')
    await expect(menu.locator(`[data-workspace-item="${ws.id}"]`).getByLabel(en('cloud.agents.switcher.current'))).toBeVisible()
    await expect(menu.locator(`[data-workspace-item="${other.id}"]`)).toContainText('<img src=x onerror=alert(1)>')
    await expect(page.locator('img[src="x"]')).toHaveCount(0)
    await expect(menu.getByRole('menuitem', { name: en('cloud.agents.switcher.all') })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: en('cloud.agents.newWorkspace') })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: en('cloud.agents.switcher.account') })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: en('cloud.agents.switcher.signOut') })).toBeVisible()
    await expect(menu.getByText(en('workspace.addWorkspace'))).toHaveCount(0)
    await expect(menu.getByText(en('workspace.removeWorkspace'))).toHaveCount(0)

    // Another workspace is a full page load of its own workspace page
    await menu.locator(`[data-workspace-item="${other.id}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/${other.id}$`))
    // its start-up view opens it by itself, and what comes next (no AI provider yet) has the name in the tab's title
    await expect(page).toHaveTitle(/<img src=x onerror=alert\(1\)>/, { timeout: 60_000 })
    await expect(page.locator('img[src="x"]')).toHaveCount(0)
  })

  test('a workspace of another organisation is the not-found page, with no name and no WebSocket', async ({ page, org, addMember, signInAs, consoleGuard }) => {
    // The browser logs the platform's 404 for the workspace, which is what this test is about
    consoleGuard.allow(/status of 404/)
    const ws = await createWorkspace(org, installed, 'secret-project')
    const sockets: string[] = []
    page.on('websocket', socket => sockets.push(socket.url()))
    const notFound = async () => {
      await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('secret-project')).toHaveCount(0)
      expect(await page.title()).not.toContain('secret-project')
    }

    // A member of another organisation, with their own organisation's slug and with this one's
    await signInAs(page, 'member@globex.test', `/o/globex-dev/agents/w/${ws.id}`)
    await notFound()
    await page.goto(`/o/${org.slug}/agents/w/${ws.id}`)
    await notFound()

    // An admin of this organisation who was not added (`myAccess: 'manage'`)
    await addMember(org, 'admin@acme.test', 'admin')
    await signInAs(page, 'admin@acme.test', `/o/${org.slug}/agents/w/${ws.id}`)
    await notFound()
    await expectNoSeriousViolations(page)
    expect(sockets.filter(url => /\/rpc(\?|$)/.test(url))).toEqual([])

    // A WebSocket opened by hand with the admin's cookie is refused before the upgrade: PLT-08 answers 403, which the
    // page only sees as a close with 1006 (and the browser logs)
    consoleGuard.allow(/WebSocket connection to .*\/rpc(\?[^']*)?' failed/)
    const byHand = await runnerCall(page, { orgId: org.id, workspaceId: ws.id }, 'cloud-workspace:get-status')
    expect(byHand).toMatchObject({ kind: 'closed', code: 1006 })
    const rpcUrl = `${stack.web}/api/v1/orgs/${org.id}/workspaces/${ws.id}/rpc`
    expect(await upgradeStatus(rpcUrl, await page.context().cookies(stack.web))).toBe(403)
  })
})

