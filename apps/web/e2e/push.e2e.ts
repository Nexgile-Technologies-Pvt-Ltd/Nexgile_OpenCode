/**
 * Messages on phones and computers while the app is closed (EVR-1, the switch `cloud.push`), in Chromium with a real service worker and the
 * stack's made-up push service (`support/push.ts` says what is real and what is not). Notifications come from platform-api's development
 * script, which calls `notify()` as a product does.
 *
 * - The switch off: the page of the notifications has nothing of it, no service worker is registered, and the routes answer 403.
 * - On: allowed with one press, "Try" says that it arrived, the device is in the list with its name; "End" takes it off and gives the
 *   browser's address up; the page passes axe in both themes and fits a phone.
 * - A message with every page closed: its words by what the person and the organisation allow, the newest in the place of the one before, gone when it
 *   was read elsewhere, none for a kind that is off; a press opens the right page.
 * - The page in front: the toast of the app and no message.
 * - Signing out ends it at once: nothing is sent any more, what stood on the screen is gone, and the same person signs in again without a question.
 * - Without a connection a page of its own; the app itself is never kept.
 * - With a real workspace: the question of a thread arrives within seconds on two devices with its two answers, one press answers it once and takes it
 *   off the other device, the thread goes on, and what it finishes arrives as the next message. A question that somebody answered in the app leaves the screen.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, lastMessageRole, lastUserText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import type { PushPayload, Workspace } from '@nexgile/platform-client'
import { expect, signInAs, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { devNotify, freshOwner, localStack, NEEDS_LOCAL_STACK } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { closeTheApp, pushBrowser, WHOLE_CHROMIUM, type PushedBrowser } from './support/push.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, lastToolCallName, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'
import { createReadyWorkspace, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.use({ orgOwner: freshOwner('push'), channel: WHOLE_CHROMIUM })
test.skip(({ browserName }) => browserName !== 'chromium', 'the messages are handed over with the DevTools protocol')
test.skip(!localStack(), NEEDS_LOCAL_STACK)

const PAGE = '/account/notifications'
const part = (page: Page) => page.locator('[data-push-part]')
const device = (page: Page) => page.locator('[data-push-device]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const line = (title: string) => `The agent needs you: ${title}`
const registrations = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)

async function open(org: TestOrg): Promise<void> {
  await setFlag('cloud.push', '--enabled', 'true', '--allow-org', org.slug)
}

/** The switch on, this browser allowed, its page open, and the person wants the line itself (by default a message says only that something waits). */
async function allowed(page: Page, org: TestOrg): Promise<PushedBrowser> {
  const browser = await pushBrowser(page.context())
  await open(org)
  await expect(async () => {
    await page.goto(PAGE)
    await expect(part(page)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
  await page.getByRole('button', { name: en('web.notifications.push.devices.allow.computer') }).click()
  await expect(device(page)).toHaveCount(1)
  const client = platformClient(page.request)
  await client.call('me.push.settings.set', { body: { ...(await client.call('me.push.get', {})).settings!, shows: 'line' } })
  return browser
}

/** A workspace of the person: `thread.*` notifications name it. */
async function ownWorkspace(org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<Workspace> {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  return createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
}

/** A thread that is only made up, so without its project: a workspace that is asked about a thread it does not have says that nothing waits, and nothing is sent. */
const say = (org: TestOrg, type: string, data: Record<string, unknown>) => devNotify(org, org.owner.email, type, data)
/**
 * Waits until the platform has sent this browser one more message to show (or to take off the screen), and hands over what came. A page that opens at a
 * message counts it as read, and the platform then says that it goes: that one can come in between at any time.
 */
async function arrive(browser: PushedBrowser, what: PushPayload['do'] = 'show'): Promise<void> {
  const brought: PushPayload['do'][] = []
  await expect.poll(async () => (brought.push(...(await browser.bring()).map((m) => m.do)), brought), { timeout: 20_000, message: `a message of the platform: ${what}` }).toContain(what)
}
const titles = async (browser: PushedBrowser) => (await browser.shown()).map((n) => n.title)

test('off: the page has nothing of it, no worker is registered, and the routes refuse', async ({ page, org, consoleGuard }) => {
  await page.goto(PAGE)
  await expect(page.locator('[data-preferences]')).toBeVisible()
  await expect(page.locator('[data-preference-switch="thread.failed:email"]')).toBeVisible()
  await expect(part(page)).toHaveCount(0)
  await expect(page.locator('[data-preference-switch$=":push"]')).toHaveCount(0)
  await expect(page.getByText(en('web.notifications.push.each'))).toHaveCount(0)
  await page.goto(`/o/${org.slug}/settings/general`)
  await expect(page.getByRole('heading', { name: 'Time zone' })).toBeVisible()
  await expect(page.locator('[data-org-push]')).toHaveCount(0)
  expect(await registrations(page)).toBe(0)
  consoleGuard.allow(/status of 403/)
  const client = platformClient(page.request)
  expect(await client.call('me.push.get', {})).toMatchObject({ isOn: false, publicKey: null, devices: [] })
  expect(await client.call('orgs.push.get', { params: { orgId: org.id } }).catch((e: unknown) => e)).toMatchObject({ status: 403, code: 'feature_disabled' })
  const settings = { quiet: false, quietFrom: 0, quietTo: 60, quietWeekend: false, timeZone: 'UTC', shows: 'waits' as const }
  expect(await client.call('me.push.settings.set', { body: settings }).catch((e: unknown) => e)).toMatchObject({ status: 403, code: 'feature_disabled' })
})

test('on: allowed with one press, tried, and ended', async ({ page, org }) => {
  const browser = await allowed(page, org)
  await expect(device(page)).toContainText('This computer, Chrome')
  await shot(page, 'allowed')
  await device(page).getByRole('button', { name: /^Try/ }).click()
  await arrive(browser)
  await expect(device(page)).toContainText(en('web.notifications.push.devices.tried.arrived'))
  await expect.poll(() => browser.shown()).toHaveLength(1)
  await shot(page, 'tried')
  // it is still the same device after the page is loaded again
  await page.reload()
  await expect(device(page)).toContainText('This computer, Chrome')
  await expect(device(page)).toHaveCount(1)
  const other = await page.context().newPage()
  await other.goto(PAGE)
  await expect(device(other)).toHaveCount(1)
  await device(page).getByRole('button', { name: /^End/ }).click()
  await expect(device(page)).toHaveCount(0)
  await expect.poll(() => browser.shown()).toEqual([])
  // another tab with the same page says it too, as soon as the person looks at it (Playwright gives each page the focus from its start)
  await other.evaluate(() => void window.dispatchEvent(new Event('focus')))
  await expect(device(other)).toHaveCount(0)
  await other.close()
  await page.reload()
  await expect(page.getByRole('button', { name: en('web.notifications.push.devices.allow.computer') })).toBeVisible()

  // a browser that can install the app says so early, on whatever page: the button is there then, and the browser asks
  await page.goto('/account')
  await expect(page.getByLabel(en('web.account.name.label'))).toBeVisible()
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt'), { prompt: async () => void document.documentElement.setAttribute('data-e2e-asked', ''), userChoice: Promise.resolve({ outcome: 'accepted' }) })
    window.dispatchEvent(event)
  })
  await page.getByRole('tab', { name: 'Notifications' }).or(page.getByRole('link', { name: 'Notifications', exact: true })).first().click()
  await page.getByRole('button', { name: en('web.notifications.push.install.button.computer') }).click()
  await expect(page.locator('html[data-e2e-asked]')).toHaveCount(1)
  await expect(page.getByText(en('web.notifications.push.install.done.computer'))).toBeVisible()
})

test('every page closed: a message says what the person and the organisation allow, the newest stands in the place of the one before, and it goes when it was read elsewhere', async ({ page, org, fakeGithub }) => {
  const workspace = await ownWorkspace(org, fakeGithub)
  try {
    const browser = await allowed(page, org)
    const client = platformClient(page.request)
    const threadId = 'thread-1'
    await closeTheApp(page.context())

    await say(org, 'thread.needs_you', { threadId, title: 'Move the tests' })
    await arrive(browser)
    await expect.poll(() => browser.shown()).toMatchObject([{ title: line('Move the tests'), actions: [] }])
    await say(org, 'thread.needs_you', { threadId, title: 'Move the tests, again' })
    await arrive(browser)
    await expect.poll(() => titles(browser)).toEqual([line('Move the tests, again')])

    // read in the app, on another device: it goes
    const { items } = await client.call('me.notifications.list', { query: { orgId: org.id, limit: 10 } })
    await client.call('me.notifications.read', { body: { ids: items.map((i) => i.id) } })
    await arrive(browser, 'close')
    await expect.poll(() => browser.shown()).toEqual([])

    // only that something waits: neither the thread nor the organisation's words
    const settings = (await client.call('me.push.get', {})).settings!
    await client.call('me.push.settings.set', { body: { ...settings, shows: 'waits' } })
    await say(org, 'thread.needs_you', { threadId, title: 'A secret name' })
    await arrive(browser)
    await expect.poll(() => browser.shown()).toMatchObject([{ title: 'Something waits for you', body: 'Open the app to see it' }])
    expect(JSON.stringify(await browser.messages())).not.toContain('A secret name')

    // the person wants the line again, and the organisation does not allow it
    await client.call('me.push.settings.set', { body: { ...settings, shows: 'line' } })
    await client.call('orgs.push.set', { params: { orgId: org.id }, body: { shows: 'waits' } })
    await say(org, 'thread.needs_you', { threadId: 'thread-2', title: 'Another secret name' })
    await arrive(browser)
    expect(JSON.stringify(await browser.messages())).not.toContain('Another secret name')

    // a kind that is off: the next one of another kind arrives alone
    await client.call('me.notificationPreferences.put', { body: { items: [{ orgId: null, type: 'thread.failed', channel: 'push', enabled: false }] } })
    await say(org, 'thread.failed', { threadId: 'thread-3', title: 'Off' })
    await say(org, 'thread.needs_you', { threadId: 'thread-4', title: 'On' })
    await arrive(browser)
    await expect.poll(async () => (await browser.messages()).at(-1)).toMatchObject({ title: 'Something waits for you' })
    expect(await titles(browser)).not.toContain('Something is finished')
    expect(workspace.id).toBeTruthy()
  } finally {
    await deleteWorkspaces(org)
  }
})

test('a press opens where the thread runs: in a new window when the app is closed, in the open page when there is one, and beside a page in which somebody writes', async ({ page, org, fakeGithub }) => {
  const workspace = await ownWorkspace(org, fakeGithub)
  try {
    const browser = await allowed(page, org)
    const context = page.context()
    const away = await context.newPage()
    await away.goto('about:blank')
    await away.bringToFront()
    const where = `/o/${org.slug}/agents/w/${workspace.id}`

    await say(org, 'thread.needs_you', { threadId: 'thread-9', title: 'Open me' })
    await arrive(browser)
    await expect.poll(async () => (await browser.shown())[0]?.path).toBe(where)
    // the page of the app takes it
    expect(await browser.press(line('Open me'))).toEqual([])
    await expect(page).toHaveURL(new RegExp(where))
    await expect.poll(() => browser.shown()).toEqual([])

    // somebody writes there: their page stays
    await page.goto('/account')
    await page.getByLabel(en('web.account.name.label')).fill('A name that is still being typed')
    // and then looks at another page. Typing gives a page the focus, and in the one in front the app says it itself. Chromium takes the focus
    // away only when the other page was not already the last one brought to the front
    await page.bringToFront()
    await away.bringToFront()
    await say(org, 'thread.needs_you', { threadId: 'thread-9', title: 'Open me beside' })
    await arrive(browser)
    await expect.poll(() => titles(browser)).toEqual([line('Open me beside')])
    expect(await browser.press(line('Open me beside'))).toEqual([expect.stringContaining(where)])
    await expect(page.getByLabel(en('web.account.name.label'))).toHaveValue('A name that is still being typed')

    // the app is closed
    await page.close()
    await say(org, 'thread.needs_you', { threadId: 'thread-9', title: 'Open the app' })
    await arrive(browser)
    await expect.poll(() => titles(browser)).toEqual([line('Open the app')])
    expect(await browser.press(line('Open the app'))).toEqual([expect.stringContaining(where)])
  } finally {
    await deleteWorkspaces(org)
  }
})

test('the page in front says it itself: a toast, and no message', async ({ page, org, fakeGithub }) => {
  await ownWorkspace(org, fakeGithub)
  try {
    const browser = await allowed(page, org)
    await browser.ready()
    await page.bringToFront()
    await say(org, 'thread.needs_you', { threadId: 'thread-5', title: 'Told in the app' })
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Told in the app' })).toBeVisible()
    await arrive(browser)
    await holds(async () => (await browser.shown()).length, 0, 1_500, 'messages on the screen beside the toast')
  } finally {
    await deleteWorkspaces(org)
  }
})

test('signing out ends it at once, and the same person has it again after signing in, without a question', async ({ page, org, fakeGithub }) => {
  await ownWorkspace(org, fakeGithub)
  try {
    const browser = await allowed(page, org)
    const away = await page.context().newPage()
    await away.bringToFront()
    await say(org, 'thread.needs_you', { threadId: 'thread-6', title: 'Before' })
    await arrive(browser)
    await expect.poll(() => titles(browser)).toEqual([line('Before')])

    await page.bringToFront()
    await page.goto('/account')
    const before = (await browser.messages()).length
    await page.getByRole('button', { name: en('web.signOut.action'), exact: true }).click()
    await expect(page).toHaveURL(/\/sign-in/)
    await expect.poll(() => browser.shown()).toEqual([])
    await say(org, 'thread.needs_you', { threadId: 'thread-6', title: 'While signed out' })
    // the platform sends a second and a half after something happened
    await holds(async () => (await browser.messages()).length, before, 4_000, 'messages for a browser that is signed out')

    await signInAs(page, org.owner.email, PAGE)
    // one device, not the one before beside it
    await expect(device(page)).toContainText('This computer, Chrome')
    await expect(device(page)).toHaveCount(1)
    await away.bringToFront()
    await say(org, 'thread.needs_you', { threadId: 'thread-7', title: 'After' })
    await arrive(browser)
    await expect.poll(() => titles(browser)).toEqual([line('After')])
    expect(JSON.stringify(await browser.messages())).not.toContain('While signed out')
  } finally {
    await deleteWorkspaces(org)
  }
})

test('without a connection there is a page that says so, and nothing of the app is kept', async ({ page, org, consoleGuard }) => {
  await allowed(page, org)
  consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|status of 503|Failed to fetch|net::ERR/)
  await page.context().setOffline(true)
  try {
    await page.goto('/inbox').catch(() => undefined)
    await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'no-connection')
    expect(await page.evaluate(() => caches.keys())).toEqual([])
  } finally {
    await page.context().setOffline(false)
  }
  await page.getByRole('link', { name: 'Try again' }).click()
  await expect(page.locator('[data-inbox], main')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No connection' })).toHaveCount(0)
})

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: the page of the notifications and the organisation's choice pass axe, and fit a phone`, async ({ page, org }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await allowed(page, org)
    await expectNoSeriousViolations(page)
    await page.getByRole('switch', { name: en('web.notifications.push.quiet.title') }).click()
    await expect(page.getByLabel(en('web.notifications.push.quiet.fromLabel'))).toBeVisible()
    await expect(part(page).locator('[data-push-saved]')).toHaveText(en('web.notifications.preferences.saved'))
    await expectNoSeriousViolations(page)
    await shot(page, `${scheme}-wide`)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await shot(page, `${scheme}-phone`)
    await page.setViewportSize({ width: 320, height: 640 })
    expect(await sideways(page)).toEqual([])
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`/o/${org.slug}/settings/general`)
    const choice = page.locator('[data-org-push]')
    await expect(choice).toBeVisible()
    await expectNoSeriousViolations(page)
    await choice.getByRole('radio', { name: /Only that something waits/ }).check()
    await expect.poll(async () => (await platformClient(page.request).call('orgs.push.get', { params: { orgId: org.id } })).shows).toBe('waits')
    await page.goto(PAGE)
    await expect(part(page)).toContainText(en('web.notifications.push.shows.fixed'))
  })
}

test.describe('with a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a question arrives on two devices with its two answers, one press answers it once, it leaves the other device, and the thread goes on', async ({ page, org, fakeGithub, scriptedModel, browser: chromium }) => {
    test.setTimeout(420_000)
    const hex = randomBytes(3).toString('hex')
    const title = `Payments ${hex}`
    const question = `Which provider should checkout use ${hex}?`
    const isIn = (body: unknown) => askedBy(body) === 'thread' && allMessagesText(body).includes(title)
    const report = (body: unknown, args: Record<string, unknown>) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: args }] })
    let started = 0
    let askedAt = 0
    const model = await scriptedModel((body) => {
      if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
      if (askedBy(body) === 'coordinator') {
        if (started > 0 || !personSaid(body).includes(hex)) return { content: 'NO_REPLY' }
        started++
        return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: 'Set up payments for checkout.' } }] }
      }
      if (!isIn(body)) return undefined
      if (lastMessageRole(body) === 'tool' && lastToolCallName(body)?.endsWith('report_to_project')) return { content: 'Reported.' }
      if (lastMessageRole(body) === 'user' && lastUserText(body).includes('PayPal')) return report(body, { outcome: 'finished', summary: 'Checkout uses PayPal.', did: 'Set up PayPal.' })
      askedAt = Date.now()
      return report(body, { outcome: 'blocked', summary: 'Needs the payment provider.', did: 'Read checkout.', waits_on: 'Which provider to use', question: { text: question, suggestions: ['Stripe', 'PayPal'] } })
    })
    try {
      const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
      await startThreadsWithoutAsking(page, route)
      const browser = await allowed(page, org)
      // a second computer of the same person, with a sign-in of its own
      const elsewhere = await chromium.newContext({ baseURL: stack.web })
      const second = await pushBrowser(elsewhere)
      const there = await elsewhere.newPage()
      await signInAs(there, org.owner.email, PAGE, { fresh: true })
      await there.getByRole('button', { name: en('web.notifications.push.devices.allow.computer') }).click()
      await expect(device(there)).toHaveCount(2)
      await closeTheApp(elsewhere)
      const address = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
      await page.goto(address)
      const input = page.getByTestId('project-chat-input')
      await expect(input).toBeVisible({ timeout: 60_000 })
      await input.fill(`Set up payments ${hex}`)
      await input.press('Enter')
      await expect.poll(() => started, { timeout: 60_000 }).toBe(1)
      await closeTheApp(page.context())

      await expect.poll(async () => (await browser.messages()).length, { timeout: 90_000, intervals: [200] }).toBe(1)
      console.log(`[push] question → message at the push service: ${Date.now() - askedAt} ms`)
      await browser.bring()
      await expect.poll(() => browser.shown()).toMatchObject([{ title: question, body: expect.stringContaining(title), actions: ['Stripe', 'PayPal'] }])
      await expect.poll(async () => (await second.bring(), titles(second)), { timeout: 20_000 }).toEqual([question])

      await browser.press(question, 1)
      await expect.poll(async () => (await second.bring(), titles(second)), { timeout: 60_000 }).not.toContain(question)
      const client = platformClient(page.context().request)
      const finished = async () => (await client.call('me.notifications.list', { query: { orgId: org.id, limit: 20 } })).items.filter((i) => i.type === 'thread.finished').length
      await expect.poll(finished, { timeout: 60_000 }).toBe(1)
      // the question is taken off the screen, and what came of it is there
      for (const one of [browser, second]) await expect.poll(async () => (await one.bring(), titles(one)), { timeout: 20_000 }).toEqual([`The agent finished: ${title}`])
      await elsewhere.close()

      const again = await page.context().newPage()
      await again.goto(address)
      await expect(cardState(again, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
      await threadCard(again, title).getByTestId('thread-card-open').first().click()
      await expect(again.getByTestId('thread-pane').getByText('PayPal').first()).toBeVisible()
      expect(again.url()).toContain(stack.web)
    } finally {
      await deleteWorkspaces(org)
    }
  })
})
