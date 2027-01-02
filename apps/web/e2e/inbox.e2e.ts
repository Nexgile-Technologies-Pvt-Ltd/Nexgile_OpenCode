/**
 * WEB-15's bell, toasts, browser notifications, live stream and `/inbox` on the local stack, in Chromium, Firefox and
 * WebKit. Notifications come from platform-api's development script (`devNotify`, WEB-15 step 12), which calls
 * PLT-12's `notify()` as a product does; one test goes the real way, a thread scripted with `scriptedModel` that
 * finishes, so RUN-08's `notifyThreads` reaches PLT-15 and PLT-12's runner event sink makes `thread.finished`.
 *
 * Each test has a person of its own (`freshOwner`) with the test's organisation: the bell counts the person's
 * notifications of their current organisation, and two workers run at once in CI.
 *
 * - `thread.needs_you` for the person's workspace: the bell goes 0 → 1 within 3 s without a reload, a toast shows the
 *   thread's title, the polite live region reads the count out; a title that is an HTML `img` tag shows as text in
 *   the toast, the bell popover, the inbox and the browser notification, and the test fails on any `dialog`.
 * - PLT-12 refuses a `projectSlug` of `../../evil`; one that still reaches the page (put in the list's answer by
 *   `page.route`) gives a link under `/o/<slug>/agents/w/<id>`; `quota.warning` links to WEB-18's usage page.
 * - The inbox: newest first, "Load more", "Archive", and "Mark all as read" setting every open tab's count to 0
 *   within 3 s. "Load more" pressed with the keyboard keeps the focus while a page loads, and the last page moves it
 *   to the first new item (the button is gone).
 * - Four tabs hold one stream; closing the tab that holds it moves it to another within 5 s, and a notification sent
 *   during the switch appears once.
 * - The stream answered 503: the bell keeps its count with no error toast, the next open comes after PLT-12's
 *   `retry: 5000`, and once it opens a notification made meanwhile appears once with the right count.
 * - Hidden tabs, permission granted, WEB-02's switch on: one browser notification across three tabs; clicking it
 *   opens the workspace page on the project and the item is read. Playwright's permissions differ between browsers:
 *   the test grants `notifications` in each project and checks the browser notification where the page sees it
 *   granted: Chromium (through the Permissions API, see the test) and Firefox; Playwright's WebKit is skipped.
 *   A hidden tab that hears of nine at once shows three, and one for all.
 * - Isolation: another person's notification, and one of an organisation the person left, are not in their bell or
 *   inbox (the person's own there: their notice and PLT-04's `member.joined` for the member they added).
 * - Leaving pages while the bell, the toaster and the notification runtime still load (their code held back 1.5 s)
 *   leaves no error on the page (Firefox and WebKit reported the cancelled import as uncaught, and React the failed
 *   lazy bell), and the next page has the bell and the toaster.
 * - Stream event to visible count under 3 s at p95 over 50 events, and 500 items paged into the inbox at 390 px with
 *   "Load more" from the keyboard (`@slow`; each browser logs its longest frame gap per page). `@perf`: no Chromium
 *   long task (over 50 ms) while a page is added, on the built app (CI's built-app step; the development server's
 *   unbundled modules are not what the budget is for).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import type { BrowserContext, Locator, Page, Request } from '@playwright/test'
import type { NotificationItem, Workspace } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { pageOverWay } from './support/dead-lines.ts'
import { deleteOrg, expect, signedInRequestContext, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { devNotify, freshOwner, localStack, NEEDS_LOCAL_STACK } from './support/notifications.ts'
import { recordOrg } from './support/people.ts'
import { isDevelopmentVersion } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, gate, lastToolCallName, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'
import { createReadyWorkspace, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.use({ orgOwner: freshOwner('inbox') })
test.skip(!localStack(), NEEDS_LOCAL_STACK)

const XSS_TITLE = '<img src=x onerror=alert(1)>'
const STREAM = /\/api\/v1\/me\/notifications\/stream(\?|$)/

const bell = (page: Page) => page.locator('[data-notification-bell]')
const unread = (page: Page) => bell(page).getAttribute('data-unread')
const toasts = (page: Page) => page.locator('[data-sonner-toast]')
const inboxItems = (page: Page) => page.locator('[data-inbox-item]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const title = (type: string) => en(`web.notifications.types.${type}.title`)

/**
 * The test's organisation as the person's current one (the bell counts it), on its Agents home (loaded again if
 * Chromium cut its modules short when a runner's network came or went, support/load.ts).
 */
async function openAgents(page: Page, org: TestOrg): Promise<void> {
  await gotoReady(page, `/o/${org.slug}/agents`, () => expect(page.locator('h1').first()).toBeVisible())
  await expect(bell(page)).toHaveAttribute('data-unread', /^\d+$/)
}

/**
 * A workspace of the person in the organisation (created, not opened): `thread.*` notifications name it. With runner
 * containers it is back once its runner's start no longer changes the machine's networks.
 */
async function ownWorkspace(org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<Workspace> {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  return createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
}

/** The person's notifications on the server (every organisation unless one is named). */
async function serverItems(page: Page, orgId?: string): Promise<NotificationItem[]> {
  const { items } = await platformClient(page.request).call('me.notifications.list', { query: { limit: 100, ...(orgId ? { orgId } : {}) } })
  return [...items]
}

/** Turns `type`'s email off for every organisation, so a test that makes many sends no mail. */
async function noEmail(page: Page, type: string): Promise<void> {
  await platformClient(page.request).call('me.notificationPreferences.put', { body: { items: [{ orgId: null, type, channel: 'email', enabled: false }] } })
}

/** Fails the test on any `dialog` (an `alert` from markup that ran). */
function noDialogs(page: Page): void {
  page.on('dialog', (dialog) => {
    void dialog.dismiss()
    throw new Error(`a ${dialog.type()} opened: ${dialog.message().slice(0, 100)}`)
  })
}

/** The stream requests of a context, with the page that sent each and when. */
function recordStreams(context: BrowserContext): Array<{ page: Page | null; at: number; request: Request }> {
  const streams: Array<{ page: Page | null; at: number; request: Request }> = []
  context.on('request', (request) => {
    if (!STREAM.test(new URL(request.url()).pathname + new URL(request.url()).search)) return
    let page: Page | null = null
    try {
      page = request.frame().page()
    } catch {
      // A request of a worker has no frame
    }
    streams.push({ page, at: Date.now(), request })
  })
  return streams
}

test('who goes from a toast to a field stays in it, and gets back to the field before when the toast is closed (#1530)', async ({ page, org, browserName }) => {
  await gotoReady(page, '/orgs/new', () => expect(page.locator('h1').first()).toBeVisible())
  const [name, slug] = [page.getByLabel(en('web.orgs.create.name'), { exact: true }), page.getByLabel(en('web.orgs.create.slug'), { exact: true })]
  await name.fill('Example')
  const intoToast = async (label: string): Promise<Locator> => {
    await devNotify(org, org.owner.email, 'git.token_expiring', { label })
    const toast = toasts(page).filter({ hasText: label })
    await expect(toast).toBeVisible()
    await slug.focus()
    // The key of the toasts, which Tab reaches too when they are next on the page
    await page.keyboard.press('Alt+KeyT')
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.closest('[data-sonner-toaster]') !== null)).toBe(true)
    return toast
  }

  // Nobody has chosen another place: the field of before
  const toast = await intoToast('First')
  const close = toast.getByRole('button', { name: en('common.dismiss') })
  // large enough for a finger, whatever of the page lies beside it
  expect(await close.evaluate((button: HTMLElement) => [button.offsetWidth, button.offsetHeight])).toEqual([24, 24])
  await close.focus()
  await page.keyboard.press('Enter')
  await expect(toast).toHaveCount(0)
  await expect(slug).toBeFocused()

  // With the mouse: what is typed next stands in the field that was clicked
  await intoToast('Second')
  await name.click()
  await expect(name).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type(' team')
  await expect(name).toHaveValue('Example team')
  await expect(slug).toHaveValue('example-team')

  // With the keyboard: Shift+Tab leaves the toasts for what stands before them on the page, which is not the field of before
  await intoToast('Third')
  const before = () => page.evaluate(() => document.activeElement?.closest('[data-sonner-toaster]') === null)
  for (let press = 0; press < 12 && !(await before()); press++) await page.keyboard.press('Shift+Tab')
  expect(await before()).toBe(true)
  await expect(slug).not.toBeFocused()

  // Tab leaves the last toast, which is the end of the page, for the start of the page: no circle between the toast and the field of before
  await intoToast('Fourth')
  const stops = page.locator('[data-sonner-toaster] :is(li[tabindex="0"], a, button)')
  const presses = (await stops.count()) + 3
  for (let press = 0; press < presses && !(await before()); press++) await page.keyboard.press('Tab')
  await expect(slug).not.toBeFocused()
  if (browserName === 'firefox') {
    // From the end of a page Firefox goes to its own bar, where nothing here can press a key. Playwright's Firefox does not tell the page, whose
    // last stop then keeps the focus whatever is pressed: in a circle it would be the first one again, or the field of before
    if (!(await before())) await expect(stops.last()).toBeFocused()
    return
  }
  expect(await before()).toBe(true)
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).getBoundingClientRect().top)).toBeLessThan(80)
})

test('with Tab in a notice that stands behind another one, both of them open (#2215)', async ({ page, org }) => {
  await gotoReady(page, '/orgs/new', () => expect(page.locator('h1').first()).toBeVisible())
  const labels = ['First', 'Second']
  for (const label of labels) {
    await devNotify(org, org.owner.email, 'git.token_expiring', { label })
    await expect(toasts(page).filter({ hasText: label })).toBeAttached()
    // with the keyboard in the first one it does not go while the second is on its way
    if (label === 'First') await page.keyboard.press('Alt+KeyT')
  }
  await expect(toasts(page)).toHaveCount(2)
  // back on the page: one of them lies on the other
  await page.getByLabel(en('web.orgs.create.slug'), { exact: true }).focus()
  await expect(page.locator('[data-sonner-toast][data-expanded="true"]')).toHaveCount(0)

  const reached = new Set<string>()
  for (let press = 0; press < 60; press++) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(() => document.activeElement?.closest('[data-sonner-toast]')?.textContent ?? null)
    if (at === null) { if (reached.size > 0) break; continue }
    reached.add(labels.find((label) => at.includes(label))!)
    // what has the focus is what lies there, and not the notice in front of it
    await expect.poll(() => page.evaluate(() => {
      const own = document.activeElement!
      const { left, top, width, height } = own.getBoundingClientRect()
      const there = document.elementFromPoint(left + width / 2, top + height / 2)
      return there !== null && own.contains(there) && [...own.children].every((one) => getComputedStyle(one).opacity === '1')
    })).toBe(true)
  }
  expect([...reached].sort()).toEqual(labels)
  // once the keyboard is elsewhere they lie on each other again
  await expect(page.locator('[data-sonner-toast][data-expanded="true"]')).toHaveCount(0)
})

test('a notice gives way to what the keyboard is on, and who goes back from it to the page sees where they are (#2215)', async ({ page, org }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await gotoReady(page, '/orgs/new', () => expect(page.locator('h1').first()).toBeVisible())
  // a page that is longer than the window, with something to press where a notice comes and something at its end
  await page.locator('main').evaluate((main) => {
    const part = document.createElement('div')
    part.style.position = 'relative'
    part.innerHTML = '<div><a href="#there">What is there</a></div><div style="height: 2000px"></div><button type="button">The last one</button>'
    main.append(part)
    Object.assign((part.firstElementChild as HTMLElement).style, { position: 'absolute', right: '60px', top: `${innerHeight - 80 - part.getBoundingClientRect().top}px` })
  })
  const [there, last] = [page.getByRole('link', { name: 'What is there' }), page.getByRole('button', { name: 'The last one' })]
  const isOn = (one: Locator) => one.evaluate((it) => it === document.activeElement)
  await page.getByLabel(en('web.orgs.create.slug'), { exact: true }).focus()
  await devNotify(org, org.owner.email, 'git.token_expiring', { label: 'First' })
  const notice = toasts(page).filter({ hasText: 'First' })
  await expect(notice).toBeVisible()

  const isOverIt = async () => {
    const [on, over] = [(await there.boundingBox())!, (await notice.boundingBox())!]
    return over.y < on.y + on.height && over.y + over.height > on.y && over.x < on.x + on.width && over.x + over.width > on.x
  }
  await expect.poll(isOverIt).toBe(true)
  for (let press = 0; press < 40 && !(await isOn(there)); press++) await page.keyboard.press('Tab')
  await expect(there).toBeFocused()
  await expect.poll(isOverIt).toBe(false)

  // the notices stand at the end of the page, so Shift+Tab goes from them to its last button
  await page.keyboard.press('Alt+KeyT')
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-sonner-toaster]'))).toBe(true)
  for (let press = 0; press < 6 && !(await isOn(last)); press++) await page.keyboard.press('Shift+Tab')
  await expect(last).toBeFocused()
  await expect(last).toBeInViewport()
})

test('three notices under a pointer that rests close for whoever goes on through the page with Tab, and open again when it moves (#2215)', async ({ page, org }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await gotoReady(page, '/orgs/new', () => expect(page.locator('h1').first()).toBeVisible())
  await page.getByLabel(en('web.orgs.create.slug'), { exact: true }).focus()
  for (const label of ['First', 'Second', 'Third']) {
    await devNotify(org, org.owner.email, 'git.token_expiring', { label })
    await expect(toasts(page).filter({ hasText: label })).toBeVisible()
  }
  const isOpen = () => page.locator('[data-sonner-toaster] [data-expanded="true"]').count().then((count) => count > 0)
  const box = (await toasts(page).filter({ hasText: 'Third' }).boundingBox())!
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 3 })
  await expect.poll(isOpen).toBe(true)

  await page.keyboard.press('Shift+Tab')
  expect(await page.evaluate(() => document.activeElement?.closest('[data-sonner-toaster]') ?? null)).toBeNull()
  await expect.poll(isOpen).toBe(false)
  // and they stay so for as long as it rests
  await page.keyboard.press('Shift+Tab')
  await holds(isOpen, false, 700, 'the open notices')
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 3 })
  await expect.poll(isOpen).toBe(true)
})

test('thread.needs_you: the bell goes 0 → 1 within 3 s, a toast shows the title, the count is read out; HTML in a title stays text', async ({ page, org, fakeGithub }) => {
  noDialogs(page)
  const workspace = await ownWorkspace(org, fakeGithub)
  try {
    await openAgents(page, org)
    await expect(bell(page)).toHaveAttribute('data-unread', '0')
    const announce = page.locator('[data-notification-announce]')
    await expect(announce).toHaveAttribute('role', 'status')
    await expect(announce).toHaveAttribute('aria-live', 'polite')

    const threadTitle = `Checkout question ${randomBytes(3).toString('hex')}`
    await devNotify(org, org.owner.email, 'thread.needs_you', { title: threadTitle, projectSlug: 'hello-world' })
    const sent = Date.now()
    await expect(bell(page)).toHaveAttribute('data-unread', '1', { timeout: 3_000 })
    console.log(`[web-e2e] thread.needs_you: script to bell count in ${Date.now() - sent} ms`)
    const toast = toasts(page).filter({ hasText: threadTitle })
    await expect(toast).toBeVisible()
    await expect(toast).toContainText(title('thread.needs_you'))
    await expect(toast.getByRole('button', { name: en('web.notifications.toast.view') })).toBeVisible()
    await expect(announce).toHaveText(en('web.notifications.bell.announce_one', { count: 1 }))
    await shot(page, 'bell-and-toast')

    // An HTML title: literal text in the toast, the bell popover and the inbox
    await devNotify(org, org.owner.email, 'thread.needs_you', { title: XSS_TITLE, projectSlug: 'hello-world' })
    await expect(bell(page)).toHaveAttribute('data-unread', '2', { timeout: 3_000 })
    await expect(toasts(page).filter({ hasText: XSS_TITLE })).toBeVisible()
    await bell(page).click()
    const menu = page.locator('[data-notification-menu]')
    await expect(menu).toBeVisible()
    await expect(menu.locator('[data-notification-subject]', { hasText: XSS_TITLE })).toHaveText(XSS_TITLE)
    await expect(menu.locator('[data-notification-subject]', { hasText: threadTitle })).toBeVisible()
    await expectNoSeriousViolations(page, { include: '[data-notification-menu]' })
    await shot(page, 'bell-popover')
    await page.keyboard.press('Escape')

    // PLT-12 refuses a projectSlug that tries to climb out; one that still arrives (an older server, a bad row: set by
    // page.route on the list) gives a link that stays under the workspace's address. quota.warning opens the usage page
    await expect(devNotify(org, org.owner.email, 'thread.failed', { title: 'Climbing out', projectSlug: '../../evil' })).rejects.toThrow(/projectSlug/)
    await devNotify(org, org.owner.email, 'thread.failed', { title: 'Climbing out', projectSlug: 'hello-world' })
    await devNotify(org, org.owner.email, 'quota.warning')
    await page.route(/\/api\/v1\/me\/notifications\?/, async (route) => {
      const answer = await route.fetch()
      const body = (await answer.json()) as { items: Array<{ payload: Record<string, unknown> }> }
      for (const item of body.items) if (item.payload.title === 'Climbing out') item.payload.projectSlug = '../../evil'
      await route.fulfill({ response: answer, json: body })
    })
    await page.goto('/inbox')
    await expect(inboxItems(page)).toHaveCount(4)
    await expect(page.locator('[data-inbox-subject]', { hasText: XSS_TITLE })).toHaveText(XSS_TITLE)
    expect(await page.locator('img[src="x"]').count()).toBe(0)
    const climbing = inboxItems(page).filter({ hasText: 'Climbing out' }).locator('[data-inbox-link]')
    const href = (await climbing.getAttribute('href'))!
    expect(href).toBe(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent('projects/project/../../evil')}`)
    expect(new URL(href, stack.web).pathname).toBe(`/o/${org.slug}/agents/w/${workspace.id}`)
    const quota = inboxItems(page).filter({ hasText: title('quota.warning') })
    await expect(quota).toHaveCount(1)
    await expect(quota.locator('[data-inbox-link]')).toHaveAttribute('href', `/o/${org.slug}/settings/usage`)
    await expectNoSeriousViolations(page)
    await shot(page, 'inbox')
  } finally {
    // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
    // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
    await page.close()
    await deleteWorkspaces(org)
  }
})

test('the inbox: newest first, Load more, Archive; Mark all as read sets every open tab to 0 within 3 s', async ({ page, org, context }) => {
  await noEmail(page, 'git.token_expiring')
  // One page is 25 (INBOX_PAGE_SIZE): 26 make a second page
  for (let n = 1; n <= 26; n++) await devNotify(org, org.owner.email, 'git.token_expiring', { label: `Item ${String(n).padStart(2, '0')}` })
  await openAgents(page, org)
  await expect(bell(page)).toHaveAttribute('data-unread', '26')
  await expect(bell(page).locator('[data-notification-badge]')).toHaveText('26')
  const other = await context.newPage()
  await openAgents(other, org)

  await page.goto('/inbox')
  await expect(inboxItems(page)).toHaveCount(25)
  const subjects = () => page.locator('[data-inbox-subject]').allTextContents()
  // a Git connection is named with its host
  expect(await subjects()).toEqual(Array.from({ length: 25 }, (_, i) => `Item ${String(26 - i).padStart(2, '0')} · gitlab.example.test`))
  // With the keyboard: the last page takes "Load more" away, and the focus goes to the first new item, not the page
  await page.getByRole('button', { name: en('web.notifications.inbox.loadMore'), exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(inboxItems(page)).toHaveCount(26)
  expect((await subjects()).at(-1)).toBe('Item 01 · gitlab.example.test')
  await expect(page.locator('[data-inbox-more]')).toHaveCount(0)
  await expect(inboxItems(page).filter({ hasText: 'Item 01' }).locator(':focus')).toHaveCount(1)

  // Archive takes the item away, here and on the server
  const newest = inboxItems(page).filter({ hasText: 'Item 26' })
  await newest.getByRole('button', { name: en('web.notifications.inbox.archiveOf', { title: title('git.token_expiring') }) }).click()
  await expect(newest).toHaveCount(0)
  await expect.poll(async () => (await serverItems(page, org.id)).some(i => (i.payload as { label?: string }).label === 'Item 26')).toBe(false)
  await expect(bell(other)).toHaveAttribute('data-unread', '25', { timeout: 3_000 })

  await page.getByRole('button', { name: en('web.notifications.markAllRead'), exact: true }).click()
  const clicked = Date.now()
  await expect(bell(page)).toHaveAttribute('data-unread', '0', { timeout: 3_000 })
  await expect(bell(other)).toHaveAttribute('data-unread', '0', { timeout: 3_000 })
  console.log(`[web-e2e] mark all as read reached the other tab in ${Date.now() - clicked} ms`)
  await expect(page.locator('[data-inbox-item][data-unread]')).toHaveCount(0)
  expect((await serverItems(page, org.id)).every(i => i.readAt !== null)).toBe(true)
  await expectNoSeriousViolations(page)
})

test('four tabs hold one stream; closing its tab moves it within 5 s, and a notification sent meanwhile shows once', async ({ page, org, context }) => {
  await noEmail(page, 'git.token_expiring')
  const streams = recordStreams(context)
  const tabs = [page, await context.newPage(), await context.newPage(), await context.newPage()]
  for (const tab of tabs) await openAgents(tab, org)
  await expect.poll(() => streams.length).toBe(1)
  // Settled: still one two seconds later
  await holds(() => streams.length, 1, 2_000, 'stream requests of four tabs')
  const leader = streams[0]!.page
  expect(leader, 'the stream belongs to a tab').not.toBeNull()

  await leader!.close()
  const closed = Date.now()
  await devNotify(org, org.owner.email, 'git.token_expiring', { label: 'During the switch' })
  await expect.poll(() => streams.length, { timeout: 5_000 }).toBe(2)
  console.log(`[web-e2e] the stream moved to another tab in ${streams[1]!.at - closed} ms`)
  const rest = tabs.filter(t => t !== leader)
  expect(rest).toContain(streams[1]!.page)
  for (const tab of rest) await expect(bell(tab)).toHaveAttribute('data-unread', '1', { timeout: 10_000 })
  await rest[0]!.goto('/inbox')
  await expect(inboxItems(rest[0]!).filter({ hasText: 'During the switch' })).toHaveCount(1)
  await expect(inboxItems(rest[0]!)).toHaveCount(1)
})

test('stream answered 503: the count stays with no error toast, it retries after 5 s, and what came meanwhile shows once', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  await noEmail(page, 'git.token_expiring')
  await devNotify(org, org.owner.email, 'git.token_expiring', { label: 'Before the outage' })
  const opens: number[] = []
  await page.route(STREAM, async (route) => {
    opens.push(Date.now())
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Down', requestId: 'req_e2e' } }) })
  })
  await openAgents(page, org)
  await expect(bell(page)).toHaveAttribute('data-unread', '1')

  // Sent at once: after the third refusal in a row, about ten seconds after the first, the page asks for the count itself
  await devNotify(org, org.owner.email, 'git.token_expiring', { label: 'During the outage' })
  await holds(() => unread(page), '1', 1_000, 'the bell count during the outage')
  await expect.poll(() => opens.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  expect(opens[1]! - opens[0]!, 'the wait before the second open').toBeGreaterThanOrEqual(4_500)
  await expect(toasts(page).and(page.locator('[data-type="error"]'))).toHaveCount(0)

  await page.unroute(STREAM)
  await expect(bell(page)).toHaveAttribute('data-unread', '2', { timeout: 60_000 })
  await page.goto('/inbox')
  await expect(inboxItems(page).filter({ hasText: 'During the outage' })).toHaveCount(1)
  await expect(inboxItems(page)).toHaveCount(2)
  await expect(toasts(page).and(page.locator('[data-type="error"]'))).toHaveCount(0)
})

test('hidden tabs: one browser notification across three tabs; clicking it opens the workspace on the project and reads the item', async ({ page, org, context, browserName, fakeGithub, consoleGuard }) => {
  noDialogs(page)
  // The workspace the click opens is created, not started: its page's runner connection may be refused meanwhile
  consoleGuard.allow(/WebSocket connection to '.*\/workspaces\/[^/]+\/rpc(\?[^']*)?' failed/)
  // Playwright's permissions differ between browsers: confirm `notifications` in this one
  let granted = false
  try {
    await context.grantPermissions(['notifications'], { origin: stack.web })
    granted = true
  } catch (error) {
    console.log(`[web-e2e] ${browserName}: Playwright cannot grant notifications (${String(error).slice(0, 120)})`)
  }
  const tabs = [page, await context.newPage(), await context.newPage()]
  // Chromium's headless shell says `denied` after the grant: there the page reads the Permissions API's answer.
  // WebKit says `default`, and asking its Permissions API about notifications crashes Playwright's WebKit build after
  // a grant (the browser disconnects), so WebKit skips below.
  for (const tab of tabs) await tab.addInitScript(recordingNotifications, { askPermissionsApi: browserName === 'chromium' })
  await openAgents(page, org)
  const permission = await page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 100))
    return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  })
  console.log(`[web-e2e] ${browserName}: notifications granted by Playwright: ${granted}; permission the page reads: ${permission}`)
  test.skip(permission !== 'granted', `${browserName}: the page does not see Playwright's notifications grant (WebKit: see above)`)

  const workspace = await ownWorkspace(org, fakeGithub)
  try {
    for (const tab of tabs) await openAgents(tab, org)
    for (const tab of tabs) await tab.evaluate(() => (window as unknown as { __setHidden(v: boolean): void }).__setHidden(true))

    await devNotify(org, org.owner.email, 'thread.needs_you', { title: XSS_TITLE, projectSlug: 'hello-world' })
    for (const tab of tabs) await expect(bell(tab)).toHaveAttribute('data-unread', '1', { timeout: 5_000 })
    const shownIn = async () => Promise.all(tabs.map(tab => tab.evaluate(() => (window as unknown as { __shownNotifications: Array<{ title: string; body: string; tag: string }> }).__shownNotifications.map(n => ({ title: n.title, body: n.body, tag: n.tag })))))
    await expect.poll(async () => (await shownIn()).flat().length).toBe(1)
    await holds(async () => (await shownIn()).flat().length, 1, 1_000, 'browser notifications across the tabs')
    const all = await shownIn()
    expect(all.flat()).toHaveLength(1)
    const shown = all.flat()[0]!
    expect(shown.title).toBe(title('thread.needs_you'))
    expect(shown.body).toBe(XSS_TITLE)
    expect(shown.tag).toMatch(/^nexgile-notification-/)
    // A hidden tab shows no toast
    for (const tab of tabs) await expect(toasts(tab)).toHaveCount(0)

    const owner = tabs[all.findIndex(list => list.length === 1)]!
    await owner.evaluate(() => (window as unknown as { __shownNotifications: Array<{ click(): void }> }).__shownNotifications[0]!.click())
    await expect(owner).toHaveURL(`${stack.web}/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent('projects/project/hello-world')}`)
    await expect.poll(async () => (await serverItems(page, org.id))[0]?.readAt ?? null).not.toBeNull()
  } finally {
    // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
    // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
    await page.close()
    await deleteWorkspaces(org)
  }
})

test('a hidden tab whose network comes back after a night: three browser notifications, and one for all the others that leads to the inbox', async ({ browser, page: own, org, browserName }) => {
  const way = await pageOverWay(browser, await own.context().storageState())
  const { page } = way
  try {
    await page.context().grantPermissions(['notifications']).catch(() => {})
    await page.addInitScript(recordingNotifications, { askPermissionsApi: browserName === 'chromium' })
    await noEmail(own, 'git.token_expiring')
    const opened = page.waitForResponse(STREAM)
    await openAgents(page, org)
    await opened
    await holds(() => page.evaluate(() => typeof Notification), 'function', 200, 'the page has notifications')
    test.skip((await page.evaluate(() => Notification.permission)) !== 'granted', `${browserName}: the page does not see Playwright's notifications grant`)
    await page.evaluate(() => (window as unknown as { __setHidden(v: boolean): void }).__setHidden(true))
    const shown = () => page.evaluate(() => (window as unknown as { __shownNotifications: Array<{ title: string; body: string }> }).__shownNotifications.map(({ title, body }) => ({ title, body })))

    await page.context().setOffline(true)
    way.breaks(true)
    for (let i = 1; i <= 9; i++) await devNotify(org, org.owner.email, 'git.token_expiring', { label: `In the night ${i}` })
    expect(await shown()).toEqual([])
    await page.context().setOffline(false)

    await expect.poll(async () => (await shown()).at(-1)?.title, { timeout: 60_000 }).toBe(en('web.notifications.bell.announce_other', { count: 9 }))
    expect((await shown()).map(one => one.body.split(' · ')[0])).toEqual(['In the night 1', 'In the night 2', 'In the night 3', ''])
    await holds(async () => (await shown()).length, 4, 1_500, 'browser notifications after a night')
    await expect(toasts(page)).toHaveCount(0)

    await page.evaluate(() => (window as unknown as { __shownNotifications: Array<{ click(): void }> }).__shownNotifications.at(-1)!.click())
    await expect(page).toHaveURL(url => url.pathname === '/inbox')
    await expect(page.getByText('In the night 9').first()).toBeVisible()
  } finally {
    await way.close()
  }
})

/**
 * An init script: the tab's `Notification` records what it shows, and `__setHidden` makes the page hidden, as a tab in
 * the background is. The permission is the browser's own: `Notification.permission`, or with `askPermissionsApi`
 * (Chromium's headless shell, which leaves `Notification.permission` at `denied` although Playwright granted it) the
 * Permissions API's answer for `notifications`, which reports the grant.
 */
function recordingNotifications({ askPermissionsApi }: { askPermissionsApi: boolean }): void {
  const Real = window.Notification
  const shown: Array<{ title: string; body: string; tag: string; click(): void }> = []
  ;(window as unknown as { __shownNotifications: typeof shown }).__shownNotifications = shown
  if (Real) {
    let permission: string = Real.permission
    if (askPermissionsApi) {
      void navigator.permissions?.query({ name: 'notifications' as PermissionName }).then((status) => {
        if (status.state === 'granted') permission = 'granted'
      }).catch(() => {})
    }
    class Recording {
      onclick: ((this: unknown, ev: unknown) => unknown) | null = null
      constructor(title: string, options: { body?: string; tag?: string } = {}) {
        shown.push({ title, body: options.body ?? '', tag: options.tag ?? '', click: () => this.onclick?.call(this, {}) })
      }
      close() {}
      static get permission() { return permission }
      static requestPermission() { return Real.requestPermission() }
    }
    ;(window as unknown as { Notification: unknown }).Notification = Recording
  }
  let hidden = false
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  ;(window as unknown as { __setHidden(v: boolean): void }).__setHidden = (v) => {
    hidden = v
    document.dispatchEvent(new Event('visibilitychange'))
  }
}

test('isolation: another person\'s notification and one of an organisation the person left are not theirs', async ({ page, org, addMember }) => {
  await noEmail(page, 'git.token_expiring')
  await addMember(org, 'member@acme.test', 'editor')
  await devNotify(org, 'member@acme.test', 'git.token_expiring', { label: 'For the member only' })
  await devNotify(org, org.owner.email, 'git.token_expiring', { label: 'For the owner' })

  // An organisation of someone else that the person joins, gets a notification in, then leaves
  const other = await signedInRequestContext('owner@acme.test')
  const hex = randomBytes(4).toString('hex')
  const made = (await platformClient(other.request).call('orgs.create', { body: { name: `E2E inbox left ${hex}`, slug: `e2e-inbox-left-${hex}` } })).org
  const left: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: other.user.email, userId: other.user.id } }
  recordOrg(left)
  try {
    const personId = await addMember(left, org.owner.email, 'viewer')
    await devNotify(left, org.owner.email, 'git.token_expiring', { label: 'Before leaving' })
    expect((await serverItems(page)).map(i => (i.payload as { label?: string }).label)).toContain('Before leaving')
    await platformClient(page.request).call('orgs.members.remove', { params: { orgId: left.id, userId: personId } })

    // The person's own: their token notice and PLT-04's member.joined for member@acme.test
    const own = await platformClient(page.request).call('me.notifications.unreadCount', { query: { orgId: org.id } })
    expect(own.count).toBe(2)
    await openAgents(page, org)
    await expect(bell(page)).toHaveAttribute('data-unread', '2')
    await page.goto('/inbox')
    // With one organisation left the inbox offers no organisation choice
    const choose = page.locator('[data-inbox-org]')
    if (await choose.count()) await choose.selectOption('all')
    await expect(inboxItems(page)).toHaveCount(2)
    await expect(inboxItems(page).filter({ hasText: 'For the owner' })).toHaveCount(1)
    await expect(inboxItems(page).filter({ hasText: title('member.joined') })).toHaveCount(1)
    await expect(inboxItems(page).filter({ hasText: 'For the member only' })).toHaveCount(0)
    await expect(inboxItems(page).filter({ hasText: 'Before leaving' })).toHaveCount(0)
    const items = await serverItems(page)
    expect(items.map(i => i.orgId).every(id => id === org.id)).toBe(true)
    expect(items.map(i => (i.payload as { label?: string }).label).filter(Boolean)).toEqual(['For the owner'])
  } finally {
    await deleteOrg(left).catch(() => {})
    await other.request.dispose()
  }
})

test('what is unread in another organisation: the bell and the inbox of this one say it, and one press shows it (END-5, #2215)', async ({ page, org, addMember }) => {
  await noEmail(page, 'git.token_expiring')
  const other = await signedInRequestContext('owner@acme.test')
  const hex = randomBytes(4).toString('hex')
  const made = (await platformClient(other.request).call('orgs.create', { body: { name: `E2E inbox second ${hex}`, slug: `e2e-inbox-second-${hex}` } })).org
  const second: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: other.user.email, userId: other.user.id } }
  recordOrg(second)
  const line = (count: number) => en('web.notifications.elsewhere', { unread: count })
  const dot = page.locator('[data-notification-elsewhere-dot]')
  try {
    await addMember(second, org.owner.email, 'editor')
    await openAgents(page, org)
    await expect(bell(page)).toHaveAttribute('data-unread', '0')
    await expect(dot).toHaveCount(0)
    for (const label of ['First of the other', 'Second of the other']) await devNotify(second, org.owner.email, 'git.token_expiring', { label })

    // it comes without a reload; the number stays that of the organisation whose page is open
    await expect(bell(page)).toHaveAccessibleName(`${en('web.notifications.bell.label', { unread: 0 })}. ${line(2)}`)
    await expect(bell(page)).toHaveAttribute('data-unread', '0')
    await expect(dot).toBeVisible()
    await bell(page).click()
    const menu = page.locator('[data-notification-menu]')
    await expect(menu).toContainText(en('web.notifications.emptyHere'))
    await expect(menu).not.toContainText(en('web.notifications.empty'))
    await expectNoSeriousViolations(page)
    await shot(page, 'bell-elsewhere')
    await menu.locator('[data-notification-elsewhere]').click()
    await expect(page).toHaveURL(/\/inbox\?all$/)
    await expect(inboxItems(page)).toHaveCount(2)
    await expect(inboxItems(page).first()).toContainText(second.name)

    // the inbox of this one says so too
    await page.goto('/inbox')
    const elsewhere = page.locator('[data-inbox-elsewhere]')
    await expect(elsewhere).toContainText(line(2))
    await expect(page.locator('[data-inbox-empty]')).toContainText(en('web.notifications.emptyHere'))
    await expectNoSeriousViolations(page)
    await shot(page, 'inbox-elsewhere')
    await elsewhere.getByRole('button').click()
    await expect(inboxItems(page)).toHaveCount(2)
    await expect(elsewhere).toHaveCount(0)
    await page.locator('[data-inbox-mark-all]').click()
    await openAgents(page, org)
    await expect(dot).toHaveCount(0)
    await expect(bell(page)).toHaveAccessibleName(en('web.notifications.bell.label', { unread: 0 }))
  } finally {
    await deleteOrg(second).catch(() => {})
    await other.request.dispose()
  }
})

test('a toast from an organisation that the person came into while the page was open names it, and View leads there', async ({ page, org, addMember }) => {
  await openAgents(page, org)
  const other = await signedInRequestContext('owner@acme.test')
  const hex = randomBytes(4).toString('hex')
  const made = (await platformClient(other.request).call('orgs.create', { body: { name: `E2E inbox joined ${hex}`, slug: `e2e-inbox-joined-${hex}` } })).org
  const joined: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: other.user.email, userId: other.user.id } }
  recordOrg(joined)
  try {
    const userId = await addMember(joined, org.owner.email, 'editor')
    const client = platformClient(other.request)
    const project = await client.call('specs.projects.create', { params: { orgId: joined.id }, body: { key: 'NEW', name: 'Web shop', visibility: 'private', description: null } })
    await client.call('specs.members.put', { params: { orgId: joined.id, projectId: project.id, userId }, body: { role: 'editor' } })

    // the page was never loaded again: it learns where the person belongs from the notification
    const toast = toasts(page).filter({ hasText: title('specs.member.added') })
    await expect(toast).toContainText('Web shop')
    await expect(toast).toContainText(joined.name)
    await toast.getByRole('button', { name: en('web.notifications.toast.view') }).click()
    await expect(page).toHaveURL((url) => url.pathname.startsWith(`/o/${joined.slug}/specs/NEW`))
    await expect(page.getByRole('main')).toBeVisible()
  } finally {
    await deleteOrg(joined).catch(() => {})
    await other.request.dispose()
  }
})

test('leaving pages while the notification code loads leaves no error, and the next page has the bell', async ({ page, org }) => {
  // The dev server's module or the built chunk of each part, and the store they share
  const late = /\/(?:NotificationBell|ShellToaster|runtime|inbox-store)[^/]*\.(?:tsx?|js)(?:\?|$)/
  // Held back only while `holding` (a route removed while its requests wait made WebKit fail the next page's own
  // scripts once in nine runs)
  let holding = true
  await page.route(late, async (route) => {
    if (holding) await new Promise(resolve => setTimeout(resolve, 1_500))
    await route.continue().catch(() => {})
  })
  for (let visit = 0; visit < 3; visit++) {
    await page.goto(`/o/${org.slug}/settings/general?visit=${visit}`)
    await expect(page.locator('h1').first()).toBeVisible()
  }
  holding = false
  await page.goto(`/o/${org.slug}/settings/members`)
  await expect(bell(page)).toBeVisible()
  await expect(page.locator('section[aria-label^="Notifications"]')).toBeAttached()
  // consoleGuard: no uncaught error and no React error for the parts that never arrived
})

test('stream event to visible count: under 3 s at p95 over 50 events @slow', async ({ page, org }) => {
  test.setTimeout(240_000)
  await noEmail(page, 'git.token_expiring')
  await openAgents(page, org)
  const timings: number[] = []
  for (let n = 1; n <= 50; n++) {
    await devNotify(org, org.owner.email, 'git.token_expiring', { label: `Timing ${n}` })
    const sent = Date.now()
    await expect(bell(page)).toHaveAttribute('data-unread', String(n), { timeout: 10_000 })
    timings.push(Date.now() - sent)
  }
  const sorted = [...timings].sort((a, b) => a - b)
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!
  console.log(`[web-e2e] stream to count over 50 events: median ${sorted[24]} ms, p95 ${p95} ms, max ${sorted.at(-1)} ms`)
  expect(p95).toBeLessThan(3_000)

  // fifty notices of their own, one behind the other, would lie over the page for more than eight minutes
  const all = toasts(page).filter({ hasText: en('web.notifications.bell.announce_other', { count: 50 }) })
  await expect(all).toHaveCount(1)
  await expect(toasts(page)).toHaveCount(3)
  for (const subject of ['Timing 49', 'Timing 50']) await expect(toasts(page).filter({ hasText: subject })).toHaveCount(1)
  await toasts(page).first().hover()
  await shot(page, 'very-many-at-once')
  await all.getByRole('button', { name: en('web.notifications.toast.view') }).click()
  await expect(page).toHaveURL(/\/inbox\?all$/)
  await expect(inboxItems(page).first()).toContainText('Timing 50')
})

/**
 * The inbox at 390 px with `count` items in pages of 25 (from `page.route`: PLT-12 allows 10 notifications a minute per type and
 * person); `at` says when the n-th was made
 */
async function openSyntheticInbox(page: Page, org: TestOrg, count: number, at: (n: number) => number): Promise<void> {
  const all = Array.from({ length: count }, (_, n) => ({
    id: randomUUID(),
    orgId: org.id,
    type: 'git.token_expiring',
    createdAt: new Date(at(n)).toISOString(),
    readAt: null,
    actor: null,
    resource: null,
    payload: { installationId: randomUUID(), host: 'gitlab.example.test', label: `Synthetic ${n + 1}`, expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
  }))
  await page.route(/\/api\/v1\/me\/notifications\?/, async (route) => {
    const url = new URL(route.request().url())
    const start = Number(url.searchParams.get('cursor') ?? '0')
    const limit = Number(url.searchParams.get('limit') ?? '25')
    await route.fulfill({ json: { items: all.slice(start, start + limit), nextCursor: start + limit < all.length ? String(start + limit) : null } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await openAgents(page, org)
  await gotoReady(page, '/inbox', () => expect(inboxItems(page)).toHaveCount(25))
}

/**
 * 500 items, paged into the inbox at 390 px with "Load more" pressed from the keyboard: the focus goes on at the first item of each
 * page, which came where the button was (`focusNewLinesIn` of @nexgile/ui), and with the last page, which takes the
 * button away, to the first control of it. Returns the longest gap between two animation frames while each page was
 * added (every browser) and Chromium's long tasks (over 50 ms).
 */
async function pageThroughSyntheticInbox(page: Page, org: TestOrg): Promise<{ gaps: number[]; longTasks: number[] }> {
  const now = Date.now()
  await openSyntheticInbox(page, org, 500, (n) => now - n * 60_000)
  await page.evaluate(() => {
    const w = window as unknown as { __longTasks: number[]; __maxFrameGap: number; __frames: boolean }
    w.__longTasks = []
    w.__maxFrameGap = 0
    if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      new PerformanceObserver(list => { for (const e of list.getEntries()) w.__longTasks.push(e.duration) }).observe({ type: 'longtask' })
    }
    let last = performance.now()
    const tick = (t: number) => {
      if (w.__frames) w.__maxFrameGap = Math.max(w.__maxFrameGap, t - last)
      last = t
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const more = page.getByRole('button', { name: en('web.notifications.inbox.loadMore'), exact: true })
  const gaps: number[] = []
  for (let shown = 50; shown <= 500; shown += 25) {
    await page.evaluate(() => {
      const w = window as unknown as { __maxFrameGap: number; __frames: boolean }
      w.__maxFrameGap = 0
      w.__frames = true
    })
    // Pressed with the keyboard
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(inboxItems(page)).toHaveCount(shown)
    if (shown < 500) await expect(inboxItems(page).nth(shown - 25)).toBeFocused()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    gaps.push(await page.evaluate(() => {
      const w = window as unknown as { __maxFrameGap: number; __frames: boolean }
      w.__frames = false
      return Math.round(w.__maxFrameGap)
    }))
  }
  await expect(more).toHaveCount(0)
  // The last page took the button away: the focus is on the first of its items
  await expect(inboxItems(page).nth(475).locator(':focus')).toHaveCount(1)
  await expect(inboxItems(page).nth(475)).toContainText('Synthetic 476')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const longTasks = await page.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks.map(Math.round))
  return { gaps, longTasks }
}

test('500 items: "Load more" from the keyboard adds each page and goes on at its first item, at 390 px @slow', async ({ page, org, browserName }) => {
  test.setTimeout(180_000)
  const { gaps, longTasks } = await pageThroughSyntheticInbox(page, org)
  console.log(`[web-e2e] ${browserName}: 500 items; longest frame gap per page ${JSON.stringify(gaps)}; long tasks ${JSON.stringify(longTasks)}`)
})

// A new day is a list of its own under its own heading: its first item is no neighbour of the items that were there
test('"Load more" from the keyboard goes on at the first item of the page that begins a new day', async ({ page, org }) => {
  const noon = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 3.5 * 86_400_000
  await openSyntheticInbox(page, org, 75, (n) => noon - Math.floor(n / 25) * 86_400_000 - n * 1_000)
  const more = page.getByRole('button', { name: en('web.notifications.inbox.loadMore'), exact: true })
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(inboxItems(page)).toHaveCount(50)
  await expect(page.locator('main section')).toHaveCount(2)
  await expect(inboxItems(page).nth(25)).toBeFocused()
  await expect(inboxItems(page).nth(25)).toBeInViewport()
  await expect(more).not.toBeInViewport()
})

// The budget is the built app's (the production bundle people get): CI runs @perf against `cloud:dev --web=dist` in
// Chromium, not on the stack jobs' development version of the app, which is not what the budget measures;
// on a development version (support/perf.ts) it skips
test('@perf 500 items: no Chromium long task (over 50 ms) while "Load more" adds each page, at 390 px', async ({ page, org, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.setTimeout(180_000)
  await openAgents(page, org)
  test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  const { gaps, longTasks } = await pageThroughSyntheticInbox(page, org)
  await writeFile(testInfo.outputPath('inbox-paging.json'), JSON.stringify({ pages: gaps.length, gaps, longTasks }))
  console.log(`[web-15] inbox paging (${testInfo.project.name}): longest frame gap per page ${JSON.stringify(gaps)}; long tasks ${JSON.stringify(longTasks)}`)
  expect(longTasks, 'Chromium long tasks (each over 50 ms) while pages were added').toEqual([])
})

test.describe('the real way', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a scripted thread that finishes makes thread.finished, which reaches the bell @slow', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    const hex = randomBytes(3).toString('hex')
    const threadTitle = `Tidy the readme ${hex}`
    const cue = `Please tidy the readme ${hex}`
    let started = false
    const left = gate()
    const model = await scriptedModel((body) => {
      if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
      if (!started && askedBy(body) === 'coordinator' && personSaid(body).includes(cue)) {
        started = true
        return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: threadTitle, task: 'Tidy the README.' } }] }
      }
      if (askedBy(body) === 'thread' && allMessagesText(body).includes(threadTitle)) {
        if (lastMessageRole(body) === 'tool' && lastToolCallName(body)?.endsWith('report_to_project')) return { content: 'Reported.' }
        return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The README is tidy.', did: 'Tidied the README.' } }], holdUntil: left.promise }
      }
      return askedBy(body) === 'coordinator' ? { content: 'NO_REPLY' } : undefined
    }, { reply: 'OK.' })
    try {
      const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
      await startThreadsWithoutAsking(page, route)
      const input = page.getByTestId('project-chat-input')
      await input.fill(cue)
      await input.press('Enter')
      await expect(threadCard(page, threadTitle)).toBeVisible({ timeout: 60_000 })
      // The thread finishes while the person is elsewhere: what the page in front shows is read at once (alerts.test.ts)
      const project = page.url()
      await page.evaluate(() => globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'artifacts' }, bubbles: true })))
      await expect(page).toHaveURL(/route=artifacts/)
      left.open()

      // PLT-12 made thread.finished from the runner's event; the header of the shell has the bell above the workspace too
      await expect.poll(async () => (await serverItems(page, org.id)).filter(i => i.type === 'thread.finished').length, { timeout: 60_000 }).toBeGreaterThanOrEqual(1)
      const item = (await serverItems(page, org.id)).find(i => i.type === 'thread.finished')!
      expect((item.payload as { workspaceId?: string }).workspaceId).toBe(workspace.id)
      await expect(bell(page)).not.toHaveAttribute('data-unread', '0', { timeout: 10_000 })
      await gotoReady(page, project, () => expect(cardState(page, threadTitle)).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 }))
      // The shell's bell and the inbox say the same
      await page.goto('/inbox')
      await expect(inboxItems(page).filter({ hasText: title('thread.finished') }).first()).toBeVisible()
      await expect(bell(page)).not.toHaveAttribute('data-unread', '0')
      // Also the time the page needs to load the rest of its code: closed while it still does, WebKit reports each
      // import it cut as an uncaught error
      await expectNoSeriousViolations(page)
    } finally {
      left.open()
      // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
      // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
      await page.close()
      await deleteWorkspaces(org)
    }
  })
})
